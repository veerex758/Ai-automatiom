import 'server-only';

import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { hashDeveloperApiCredential, isDeveloperApiCredential, type DeveloperApiScope } from './developer-api';

type ApiKeyRow = {
  id: string;
  workspace_id: string;
  scopes: DeveloperApiScope[];
  expires_at: string;
};

export async function authenticateDeveloperApiRequest(
  request: Request,
  requiredScope: DeveloperApiScope
): Promise<
  | { ok: true; admin: ReturnType<typeof createCommerceAdminClient>; apiKey: ApiKeyRow }
  | { ok: false; status: number; error: string }
> {
  const authorization = request.headers.get('authorization') ?? '';
  const match = authorization.match(/^Bearer (.+)$/i);
  const token = match?.[1] ?? '';
  if (!isDeveloperApiCredential(token)) {
    return { ok: false, status: 401, error: 'A valid Commerce API bearer token is required.' };
  }

  let admin: ReturnType<typeof createCommerceAdminClient>;
  try {
    admin = createCommerceAdminClient();
  } catch {
    return { ok: false, status: 503, error: 'The Commerce Developer API is not configured.' };
  }

  const { data, error } = await admin
    .from('commerce_api_keys')
    .select('id,workspace_id,scopes,expires_at')
    .eq('key_hash', hashDeveloperApiCredential(token))
    .is('revoked_at', null)
    .maybeSingle();

  if (error) return { ok: false, status: 503, error: 'The Developer API credential store is unavailable.' };
  if (!data || new Date(data.expires_at).getTime() <= Date.now()) {
    return { ok: false, status: 401, error: 'The API credential is invalid, expired or revoked.' };
  }

  const apiKey = data as ApiKeyRow;
  if (!Array.isArray(apiKey.scopes) || !apiKey.scopes.includes(requiredScope)) {
    return { ok: false, status: 403, error: 'This API credential does not include the required scope.' };
  }

  const { data: allowed, error: limitError } = await admin.rpc('consume_commerce_api_rate_limit', {
    p_api_key_id: apiKey.id,
    p_limit: 60
  });
  if (limitError || typeof allowed !== 'boolean') {
    return { ok: false, status: 503, error: 'API rate limiting is temporarily unavailable.' };
  }
  if (!allowed) return { ok: false, status: 429, error: 'The API request limit has been reached. Retry in the next minute.' };

  // Last-use telemetry is helpful but must not make otherwise valid reads unavailable.
  await admin.from('commerce_api_keys')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', apiKey.id)
    .eq('key_hash', hashDeveloperApiCredential(token));

  return { ok: true, admin, apiKey };
}
