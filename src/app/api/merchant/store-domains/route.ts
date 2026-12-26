import { NextResponse } from 'next/server';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getStoreDomainDnsRecords, normalizeStoreDomain } from '@/lib/store-domains';
import { inspectStoreDomainSsl } from '@/lib/store-domain-ssl';

export const dynamic = 'force-dynamic';

type VercelConfig = { token: string; projectId: string; teamId?: string };


function vercelConfig(): VercelConfig | null {
  const token = process.env.COMMERCE_VERCEL_TOKEN?.trim();
  const projectId = process.env.COMMERCE_VERCEL_PROJECT_ID?.trim();
  const teamId = process.env.COMMERCE_VERCEL_TEAM_ID?.trim();
  if (!token || !projectId) return null;
  return { token, projectId, ...(teamId ? { teamId } : {}) };
}

function queryTeam(teamId?: string) {
  return teamId ? '?teamId=' + encodeURIComponent(teamId) : '';
}

async function vercelRequest(path: string, config: VercelConfig, init: RequestInit = {}) {
  const response = await fetch('https://api.vercel.com' + path, {
    ...init,
    cache: 'no-store',
    redirect: 'error',
    signal: init.signal ?? AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Bearer ' + config.token,
      'Content-Type': 'application/json',
      ...(init.headers ?? {})
    }
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const errorObject = body && typeof body === 'object'
      ? (body as Record<string, unknown>).error
      : null;
    const errorCode = errorObject && typeof errorObject === 'object'
      ? String((errorObject as Record<string, unknown>).code ?? 'vercel_error')
      : 'vercel_error';
    throw Object.assign(new Error(errorCode), { status: response.status, code: errorCode });
  }
  return body as Record<string, unknown> | null;
}

function safeRequestBody(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

async function readBody(request: Request) {
  const raw = await request.text();
  if (raw.length > 4096) return null;
  try { return safeRequestBody(JSON.parse(raw)); } catch { return null; }
}

async function getContext() {
  const merchant = await getMerchantContext();
  if (!canManageStores(merchant.role)) return { denied: true as const };
  let admin;
  try { admin = createCommerceAdminClient(); } catch { return { unavailable: true as const }; }
  return { denied: false as const, merchant, admin };
}

function sameOrigin(request: Request) {
  const expected = new URL(request.url).origin;
  const origin = request.headers.get('origin');
  if (origin) {
    try { return new URL(origin).origin === expected; } catch { return false; }
  }
  const referer = request.headers.get('referer');
  if (!referer) return false;
  try { return new URL(referer).origin === expected; } catch { return false; }
}

function resultDomainStatus(verified: boolean, config: Record<string, unknown> | null) {
  return verified && config?.misconfigured === false ? 'active' : 'pending_dns';
}

async function refreshVercelState(domain: string, config: VercelConfig) {
  const team = queryTeam(config.teamId);
  const details = await vercelRequest(
    '/v9/projects/' + encodeURIComponent(config.projectId) + '/domains/' + encodeURIComponent(domain) + team,
    config
  );
  const dnsConfig = await vercelRequest(
    '/v6/domains/' + encodeURIComponent(domain) + '/config' + team,
    config
  );
  const verified = details?.verified === true;
  const dnsVerified = dnsConfig?.misconfigured === false;
  return {
    details,
    dnsConfig,
    verified,
    dnsVerified,
    status: resultDomainStatus(verified, dnsConfig),
    records: getStoreDomainDnsRecords(details, dnsConfig)
  };
}

export async function GET() {
  const auth = await getContext();
  if ('denied' in auth && auth.denied) return NextResponse.json({ error: 'Only workspace owners and admins can manage custom domains.' }, { status: 403 });
  if ('unavailable' in auth) return NextResponse.json({ error: 'Commerce server credentials are not configured.' }, { status: 503 });

  const { data, error } = await auth.admin.from('commerce_store_domains')
    .select('id,domain,store_id,status,vercel_verified,dns_verified,required_dns_records,last_checked_at,last_error_code,ssl_status,ssl_valid_from,ssl_expires_at,ssl_fingerprint,ssl_last_checked_at,ssl_error_code,removed_at,created_at')
    .eq('workspace_id', auth.merchant.workspace.id)
    .order('created_at', { ascending: false });

  if (error) return NextResponse.json({ error: 'Custom domain storage is unavailable. Apply the custom-domain migration first.' }, { status: 503 });
  return NextResponse.json({ data: data ?? [] }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-origin domain management requests are not allowed.' }, { status: 403 });
  const auth = await getContext();
  if ('denied' in auth && auth.denied) return NextResponse.json({ error: 'Only workspace owners and admins can manage custom domains.' }, { status: 403 });
  if ('unavailable' in auth) return NextResponse.json({ error: 'Commerce server credentials are not configured.' }, { status: 503 });

  const config = vercelConfig();
  if (!config) return NextResponse.json({
    error: 'Configure COMMERCE_VERCEL_TOKEN and COMMERCE_VERCEL_PROJECT_ID as server-only Vercel project variables before using custom domains.'
  }, { status: 503 });

  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: 'A valid request body is required.' }, { status: 400 });
  const action = typeof body.action === 'string' ? body.action : 'add';
  const { admin, merchant } = auth;
  const workspace = merchant.workspace;
  const projectPath = '/v10/projects/' + encodeURIComponent(config.projectId) + '/domains';

  if (action === 'add') {
    const domain = normalizeStoreDomain(typeof body.domain === 'string' ? body.domain : '');
    const storeId = typeof body.store_id === 'string' ? body.store_id : '';
    if (!domain || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storeId)) {
      return NextResponse.json({ error: 'Enter a valid domain and select a store.' }, { status: 400 });
    }

    const { data: store, error: storeError } = await admin.from('commerce_stores')
      .select('id,slug,status')
      .eq('workspace_id', workspace.id)
      .eq('id', storeId)
      .maybeSingle();
    if (storeError || !store || store.status !== 'active') {
      return NextResponse.json({ error: 'A domain can only be attached to an active store in this workspace.' }, { status: 400 });
    }

    const { data: existing, error: existingError } = await admin.from('commerce_store_domains')
      .select('id,workspace_id,status')
      .eq('domain', domain)
      .maybeSingle();
    if (existingError) return NextResponse.json({ error: 'Domain ownership could not be checked.' }, { status: 503 });
    if (existing && (existing.workspace_id !== workspace.id || existing.status !== 'removed')) {
      return NextResponse.json({ error: 'This domain is already registered to a Commerce workspace.' }, { status: 409 });
    }

    const { count, error: countError } = await admin.from('commerce_store_domains')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspace.id)
      .neq('status', 'removed');
    if (countError) return NextResponse.json({ error: 'Workspace domain limits could not be checked.' }, { status: 503 });
    if ((count ?? 0) >= 20) return NextResponse.json({ error: 'A workspace can connect up to twenty domains.' }, { status: 409 });

    let added: Record<string, unknown> | null;
    try {
      added = await vercelRequest(projectPath + queryTeam(config.teamId), config, {
        method: 'POST',
        body: JSON.stringify({ name: domain })
      });
    } catch (error) {
      const status = Number((error as { status?: number }).status ?? 502);
      const message = status === 409 ? 'That domain is already attached to another Vercel project or account.' :
        status === 403 ? 'The Vercel token does not have permission to add project domains.' :
        'Vercel could not add this domain to the Commerce project.';
      return NextResponse.json({ error: message }, { status: status >= 400 && status < 500 ? status : 502 });
    }

    let snapshot: Awaited<ReturnType<typeof refreshVercelState>> | null = null;
    try {
      snapshot = await refreshVercelState(domain, config);
    } catch {
      // Retain pending state and the TXT verification information so the
      // merchant can retry after Vercel's project-domain record propagates.
    }

    const verified = snapshot?.verified ?? (added?.verified === true);
    const dnsVerified = snapshot?.dnsVerified ?? false;
    const records = snapshot?.records ?? getStoreDomainDnsRecords(added, null);
    const status = resultDomainStatus(verified, snapshot?.dnsConfig ?? null);

    const recordValues = {
      workspace_id: workspace.id,
      store_id: store.id,
      domain,
      workspace_slug: workspace.slug,
      store_slug: store.slug,
      status,
      vercel_verified: verified,
      dns_verified: dnsVerified,
      required_dns_records: records,
      vercel_project_domain_id: typeof added?.id === 'string' ? added.id : null,
      last_checked_at: new Date().toISOString(),
      last_error_code: status === 'active' ? null : snapshot ? 'dns_or_ownership_pending' : 'provider_check_pending',
      ssl_status: 'pending', ssl_valid_from: null, ssl_expires_at: null,
      ssl_fingerprint: null, ssl_last_checked_at: null, ssl_error_code: null,
      removed_at: null, removed_by: null,
      updated_at: new Date().toISOString()
    };
    const persistence = existing
      ? await admin.from('commerce_store_domains').update(recordValues).eq('id', existing.id).eq('workspace_id', workspace.id)
          .select('id,domain,store_id,status,vercel_verified,dns_verified,required_dns_records,last_checked_at,last_error_code,ssl_status,ssl_valid_from,ssl_expires_at,ssl_fingerprint,ssl_last_checked_at,ssl_error_code,removed_at,created_at').single()
      : await admin.from('commerce_store_domains').insert({ ...recordValues, created_by: merchant.user.id })
          .select('id,domain,store_id,status,vercel_verified,dns_verified,required_dns_records,last_checked_at,last_error_code,ssl_status,ssl_valid_from,ssl_expires_at,ssl_fingerprint,ssl_last_checked_at,ssl_error_code,removed_at,created_at').single();
    const { data, error } = persistence;

    if (error || !data) {
      // Avoid automatically removing an existing/possibly live Vercel domain.
      return NextResponse.json({
        error: 'Vercel accepted the domain, but Commerce could not persist its workspace record. Operator reconciliation is required before retrying.'
      }, { status: 503 });
    }
    return NextResponse.json({
      data,
      message: status === 'active' ? 'Vercel ownership and DNS checks passed.' : 'Domain added. Apply the listed DNS and ownership records, then verify again.'
    }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  const id = typeof body.id === 'string' ? body.id : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'A valid domain record ID is required.' }, { status: 400 });
  }
  const { data: row, error: rowError } = await admin.from('commerce_store_domains')
    .select('id,domain,status,store_id')
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();
  if (rowError || !row) return NextResponse.json({ error: 'Domain record was not found in this workspace.' }, { status: 404 });
  if (row.status === 'removed' && action !== 'reconnect') {
    return NextResponse.json({ error: 'A removed domain must be explicitly reconnected before it can be verified or changed.' }, { status: 409 });
  }

  if (action === 'remove') {
    try {
      await vercelRequest(
        '/v9/projects/' + encodeURIComponent(config.projectId) + '/domains/' + encodeURIComponent(row.domain) + queryTeam(config.teamId),
        config,
        { method: 'DELETE' }
      );
    } catch (error) {
      const status = Number((error as { status?: number }).status ?? 502);
      if (status !== 404) return NextResponse.json({ error: 'Vercel did not confirm domain removal. The Commerce routing record was left unchanged.' }, { status: 502 });
    }
    const { error } = await admin.from('commerce_store_domains')
      .update({ status: 'removed', removed_at: new Date().toISOString(), removed_by: merchant.user.id, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('workspace_id', workspace.id);
    if (error) return NextResponse.json({ error: 'Vercel removed the domain, but Commerce could not update its routing record. Operator reconciliation is required.' }, { status: 503 });
    return NextResponse.json({ data: { id, status: 'removed' } }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (action === 'reconnect') {
    if (row.status !== 'removed') return NextResponse.json({ error: 'Only a removed domain can be reconnected.' }, { status: 409 });
    const { data: store } = await admin.from('commerce_stores').select('id,slug,status')
      .eq('id', row.store_id).eq('workspace_id', workspace.id).maybeSingle();
    if (!store || store.status !== 'active') return NextResponse.json({ error: 'Activate the store before reconnecting its domain.' }, { status: 409 });
    let added: Record<string, unknown> | null;
    try {
      added = await vercelRequest(projectPath + queryTeam(config.teamId), config, { method: 'POST', body: JSON.stringify({ name: row.domain }) });
    } catch (error) {
      const status = Number((error as { status?: number }).status ?? 502);
      return NextResponse.json({ error: status === 409 ? 'Vercel reports that this domain is attached elsewhere.' : 'Vercel could not reconnect this domain.' }, { status: status >= 400 && status < 500 ? status : 502 });
    }
    let snapshot: Awaited<ReturnType<typeof refreshVercelState>> | null = null;
    try { snapshot = await refreshVercelState(row.domain, config); } catch { /* Keep the domain inactive until rechecked. */ }
    const verified = snapshot?.verified ?? (added?.verified === true);
    const dnsVerified = snapshot?.dnsVerified ?? false;
    const records = snapshot?.records ?? getStoreDomainDnsRecords(added, null);
    const status = store.status === 'active' && verified && dnsVerified ? 'active' : 'pending_dns';
    const { data, error } = await admin.from('commerce_store_domains').update({
      status, vercel_verified: verified, dns_verified: dnsVerified, required_dns_records: records,
      workspace_slug: workspace.slug, store_slug: store.slug,
      vercel_project_domain_id: typeof added?.id === 'string' ? added.id : null,
      last_checked_at: new Date().toISOString(),
      last_error_code: status === 'active' ? null : 'dns_or_ownership_pending',
      ssl_status: 'pending', ssl_valid_from: null, ssl_expires_at: null,
      ssl_fingerprint: null, ssl_last_checked_at: null, ssl_error_code: null,
      removed_at: null, removed_by: null, updated_at: new Date().toISOString()
    }).eq('id', id).eq('workspace_id', workspace.id)
      .select('id,domain,store_id,status,vercel_verified,dns_verified,required_dns_records,last_checked_at,last_error_code,ssl_status,ssl_valid_from,ssl_expires_at,ssl_fingerprint,ssl_last_checked_at,ssl_error_code,removed_at,created_at').single();
    if (error || !data) return NextResponse.json({ error: 'Vercel accepted the domain but Commerce could not restore its record. Operator reconciliation is required.' }, { status: 503 });
    return NextResponse.json({ data, message: status === 'active' ? 'Domain reconnected and verified.' : 'Domain reconnected. Complete the displayed DNS and ownership checks.' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (action === 'ssl') {
    if (row.status !== 'active') return NextResponse.json({ error: 'SSL can be checked only after domain ownership and DNS are verified.' }, { status: 409 });
    const { data: store } = await admin.from('commerce_stores').select('status')
      .eq('id', row.store_id).eq('workspace_id', workspace.id).maybeSingle();
    if (!store || store.status !== 'active') return NextResponse.json({ error: 'The store is not active.' }, { status: 409 });
    const ssl = await inspectStoreDomainSsl(row.domain);
    const { data, error } = await admin.from('commerce_store_domains').update({
      ssl_status: ssl.status, ssl_valid_from: ssl.validFrom, ssl_expires_at: ssl.expiresAt,
      ssl_fingerprint: ssl.fingerprint, ssl_last_checked_at: ssl.checkedAt,
      ssl_error_code: ssl.errorCode, updated_at: new Date().toISOString()
    }).eq('id', id).eq('workspace_id', workspace.id)
      .select('id,domain,store_id,status,vercel_verified,dns_verified,required_dns_records,last_checked_at,last_error_code,ssl_status,ssl_valid_from,ssl_expires_at,ssl_fingerprint,ssl_last_checked_at,ssl_error_code,removed_at,created_at').single();
    if (error || !data) return NextResponse.json({ error: 'SSL state could not be saved.' }, { status: 503 });
    return NextResponse.json({ data, message: ssl.status === 'active' ? 'The HTTPS certificate is valid.' : ssl.status === 'expiring' ? 'The HTTPS certificate is approaching expiry. Vercel renewal should be monitored.' : 'The HTTPS certificate needs attention: ' + (ssl.errorCode ?? ssl.status) }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (action !== 'verify') return NextResponse.json({ error: 'Unknown custom-domain action.' }, { status: 400 });
  try {
    await vercelRequest(
      '/v9/projects/' + encodeURIComponent(config.projectId) + '/domains/' + encodeURIComponent(row.domain) + '/verify' + queryTeam(config.teamId),
      config,
      { method: 'POST', body: '{}' }
    );
  } catch {
    // The verification call can report an incomplete TXT check. Read the
    // latest state below and keep the route inactive until both signals pass.
  }

  let snapshot: Awaited<ReturnType<typeof refreshVercelState>>;
  try {
    snapshot = await refreshVercelState(row.domain, config);
  } catch {
    return NextResponse.json({ error: 'Vercel status could not be retrieved. The domain remains unchanged and inactive.' }, { status: 502 });
  }

  const { data: verifyStore } = await admin.from('commerce_stores').select('status')
    .eq('id', row.store_id).eq('workspace_id', workspace.id).maybeSingle();
  const nextStatus = verifyStore?.status === 'active' ? snapshot.status : 'disabled';
  const { data, error } = await admin.from('commerce_store_domains').update({
    status: nextStatus,
    vercel_verified: snapshot.verified,
    dns_verified: snapshot.dnsVerified,
    required_dns_records: snapshot.records,
    last_checked_at: new Date().toISOString(),
    last_error_code: nextStatus === 'active' ? null : verifyStore?.status !== 'active' ? 'store_not_active' : snapshot.dnsVerified ? 'ownership_verification_pending' : 'dns_configuration_pending',
    updated_at: new Date().toISOString()
  }).eq('id', id).eq('workspace_id', workspace.id)
    .select('id,domain,store_id,status,vercel_verified,dns_verified,required_dns_records,last_checked_at,last_error_code,ssl_status,ssl_valid_from,ssl_expires_at,ssl_fingerprint,ssl_last_checked_at,ssl_error_code,removed_at,created_at').single();
  if (error || !data) return NextResponse.json({ error: 'Verified domain status could not be saved.' }, { status: 503 });
  return NextResponse.json({
    data,
    message: nextStatus === 'active' ? 'Vercel ownership and DNS checks passed. The domain is now active.' : verifyStore?.status !== 'active' ? 'The store is not active, so the domain remains disabled.' : 'The domain still needs DNS configuration or ownership verification.'
  }, { headers: { 'Cache-Control': 'no-store' } });
}
