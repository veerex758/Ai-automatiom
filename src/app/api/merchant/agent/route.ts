import { createHmac, randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getCommerceAgentSystemPrompt, makeCommerceAgentIdempotencyKey, validateCommerceAgentResponse } from '@/lib/commerce-agent';
import { parseCommerceAiJson } from '@/lib/commerce-ai-drafts';
import { canManageCatalogue, type MerchantRole } from '@/lib/merchant-permissions';
import { getConfiguredPaymentProviderSecret } from '@/lib/payments/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type JsonRecord = Record<string, unknown>;
function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-origin agent requests are not allowed.' }, { status: 403 });

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 6000) return NextResponse.json({ error: 'The agent request is too large.' }, { status: 413 });
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'A valid agent request is required.' }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.prompt !== 'string' || body.prompt.trim().length < 5 || body.prompt.trim().length > 2000) {
    return NextResponse.json({ error: 'Describe the operational task in 5 to 2,000 characters.' }, { status: 400 });
  }
  if (body.request_id !== undefined && (typeof body.request_id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.request_id))) {
    return NextResponse.json({ error: 'The agent request ID must be a valid UUID.' }, { status: 400 });
  }
  const requestId = typeof body.request_id === 'string' ? body.request_id : randomUUID();

  let supabase;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return NextResponse.json({ error: 'Commerce authentication is temporarily unavailable because this environment is not configured.' }, { status: 503 });
  }
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return NextResponse.json({ error: 'Sign in to use the Commerce agent.' }, { status: 401 });

  const { data: membership, error: membershipError } = await supabase
    .from('commerce_workspace_members')
    .select('workspace_id,role')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (membershipError || !membership) return NextResponse.json({ error: 'Your Commerce workspace could not be verified.' }, { status: 403 });

  const role = membership.role as MerchantRole;
  if (!canManageCatalogue(role)) return NextResponse.json({ error: 'Your role cannot propose catalogue or inventory actions.' }, { status: 403 });

  const apiKey = process.env.COMMERCE_AI_API_KEY;
  const endpoint = process.env.COMMERCE_AI_ENDPOINT;
  const model = process.env.COMMERCE_AI_MODEL;
  const serviceSecret = process.env.COMMERCE_SUPABASE_SECRET_KEY;
  if (!apiKey || !endpoint || !model || !serviceSecret) {
    return NextResponse.json({ error: 'The operational agent is not configured in this Commerce environment. No action was taken.' }, { status: 503 });
  }

  let endpointUrl: URL;
  try { endpointUrl = new URL(endpoint); }
  catch { return NextResponse.json({ error: 'The configured AI endpoint is invalid.' }, { status: 503 }); }
  if ((endpointUrl.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && endpointUrl.hostname === 'localhost'))
    || endpointUrl.username || endpointUrl.password || endpointUrl.hash || endpointUrl.search) {
    return NextResponse.json({ error: 'The AI endpoint must be a secure HTTPS endpoint without embedded credentials.' }, { status: 503 });
  }

  try {
    const admin = createCommerceAdminClient();
    const rateKey = createHmac('sha256', serviceSecret).update('commerce-agent:' + user.id).digest('hex');
    const { data: rateAllowed, error: rateError } = await admin.rpc('consume_commerce_ai_request_rate_limit', { p_rate_limit_key: rateKey });
    if (rateError) return NextResponse.json({ error: 'Agent rate limiting is temporarily unavailable.' }, { status: 503 });
    if (rateAllowed !== true) return NextResponse.json({ error: 'You have reached the Commerce agent limit. Try again later.' }, { status: 429 });
  } catch {
    return NextResponse.json({ error: 'Agent rate limiting is temporarily unavailable.' }, { status: 503 });
  }

  // Only bounded catalogue and inventory data is sent to the model. Customer PII,
  // delivery addresses, payment references and secrets are deliberately excluded.
  const [workspaceResult, productsResult, variantsResult, inventoryResult, locationsResult, reorderRulesResult, categoriesResult, storesResult, deliveryRatesResult] = await Promise.all([
    supabase.from('commerce_workspaces').select('default_currency').eq('id', membership.workspace_id).single(),
    supabase.from('commerce_products').select('id,title,description,status,category,category_id,tags,media_object_path').eq('workspace_id', membership.workspace_id).limit(100),
    supabase.from('commerce_product_variants').select('id,product_id,sku,title,price_minor,currency,option_values').eq('workspace_id', membership.workspace_id).limit(200),
    supabase.from('commerce_inventory_levels').select('variant_id,location_id,quantity_on_hand,quantity_reserved').eq('workspace_id', membership.workspace_id).limit(500),
    supabase.from('commerce_inventory_locations').select('id,name').eq('workspace_id', membership.workspace_id).order('created_at', { ascending: true }).limit(50),
    supabase.from('commerce_inventory_reorder_rules').select('variant_id,location_id,reorder_point,target_quantity,lead_time_days,preferred_supplier_name,is_active').eq('workspace_id', membership.workspace_id).limit(500),
    supabase.from('commerce_product_categories').select('id,name,slug,parent_id,description,sort_order,is_active').eq('workspace_id', membership.workspace_id).order('sort_order', { ascending: true }).limit(500),
    supabase.from('commerce_stores').select('id,name,slug,status').eq('workspace_id', membership.workspace_id).order('created_at', { ascending: true }).limit(50),
    supabase.from('commerce_store_delivery_rates').select('store_id,state,delivery_fee_minor,estimated_days_min,estimated_days_max,is_active').eq('workspace_id', membership.workspace_id).limit(500)
  ]);
  if (workspaceResult.error || productsResult.error || variantsResult.error || inventoryResult.error || locationsResult.error || reorderRulesResult.error || categoriesResult.error || storesResult.error || deliveryRatesResult.error) {
    return NextResponse.json({ error: 'Workspace catalogue context could not be loaded safely.' }, { status: 503 });
  }

  const variantsByProduct = new Map<string, Array<{
    variant_id: string; sku: string | null; variant_title: string; price_minor: number; currency: string; option_values: Record<string, string> | null;
  }>>();
  for (const variant of variantsResult.data ?? []) {
    const list = variantsByProduct.get(variant.product_id) ?? [];
    list.push({
      variant_id: variant.id, sku: variant.sku, variant_title: variant.title,
      price_minor: variant.price_minor, currency: variant.currency, option_values: variant.option_values
    });
    variantsByProduct.set(variant.product_id, list);
  }
  const context = {
    workspace_currency: workspaceResult.data.default_currency,
    products: (productsResult.data ?? []).map(product => ({
      product_id: product.id,
      title: product.title,
      description: product.description,
      status: product.status,
      category: product.category,
      category_id: product.category_id,
      tags: product.tags,
      has_image: Boolean(product.media_object_path),
      variants: variantsByProduct.get(product.id) ?? []
    })),
    inventory: inventoryResult.data ?? [],
    locations: locationsResult.data ?? [],
    reorder_rules: reorderRulesResult.data ?? [],
    categories: categoriesResult.data ?? [],
    stores: storesResult.data ?? [],
    delivery_rates: deliveryRatesResult.data ?? [],
    payment_checkout_readiness: {
      paystack_ready: getConfiguredPaymentProviderSecret('paystack') !== null,
      flutterwave_ready: getConfiguredPaymentProviderSecret('flutterwave') !== null,
      credentials_included: false,
      configuration_is_read_only: true
    }
  };

  try {
    const response = await fetch(endpointUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(25000),
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 1800,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: getCommerceAgentSystemPrompt() },
          { role: 'user', content: 'Workspace snapshot (authoritative only for the supplied records; payment readiness is boolean-only, and no payment credentials, customer PII or dispatch addresses are present): ' + JSON.stringify(context) + '\n\nMerchant task: ' + body.prompt.trim() }
        ]
      })
    });
    if (!response.ok) return NextResponse.json({ error: 'The AI provider could not complete the task. No action was taken.' }, { status: 502 });
    const responseText = await response.text();
    if (responseText.length > 50000) return NextResponse.json({ error: 'The AI provider returned an oversized response.' }, { status: 502 });
    let providerResult: unknown;
    try { providerResult = JSON.parse(responseText); }
    catch { return NextResponse.json({ error: 'The AI provider returned an unreadable response.' }, { status: 502 }); }
    if (!isRecord(providerResult) || !Array.isArray(providerResult.choices) || !isRecord(providerResult.choices[0])
      || !isRecord(providerResult.choices[0].message)) {
      return NextResponse.json({ error: 'The AI provider returned an unreadable response.' }, { status: 502 });
    }

    const parsed = parseCommerceAiJson(providerResult.choices[0].message.content);
    const plan = validateCommerceAgentResponse(parsed);
    if (!plan) return NextResponse.json({ error: 'The proposed agent plan failed tool and argument validation. No action was taken.' }, { status: 502 });

    const proposals: Array<{ id: string; tool_key: string; rationale: string; status: string }> = [];
    for (const action of plan.actions) {
      const { data, error } = await supabase.rpc('request_commerce_ai_action_approval', {
        p_workspace_id: membership.workspace_id,
        p_tool_key: action.tool_key,
        p_arguments: action.arguments,
        p_rationale: action.rationale,
        p_idempotency_key: makeCommerceAgentIdempotencyKey(user.id, membership.workspace_id, requestId, action)
      });
      if (error || typeof data !== 'string') {
        return NextResponse.json({ error: 'The agent plan could not be fully recorded for approval. Review the pending approvals before retrying.' }, { status: 503 });
      }
      proposals.push({ id: data, tool_key: action.tool_key, rationale: action.rationale, status: 'pending' });
    }

    return NextResponse.json({ message: plan.message, proposals, request_id: requestId, actions_executed: 0 }, {
      headers: { 'Cache-Control': 'no-store' }
    });
  } catch {
    return NextResponse.json({ error: 'The AI provider could not be reached. No saved catalogue, inventory or order data was changed.' }, { status: 502 });
  }
}
