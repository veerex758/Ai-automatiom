import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { canManageCatalogue, canManageTeam, type MerchantRole } from '@/lib/merchant-permissions';
import { getActiveWorkspaceMembership } from '@/lib/merchant-workspace';

export const dynamic = 'force-dynamic';

function isMissingSchemaObject(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const code = String((error as { code?: unknown }).code ?? '');
  return ['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'].includes(code);
}


function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

async function getContext() {
  let supabase;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return { denied: true as const, status: 503 };
  }
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return { denied: true as const, status: 401 };
  let activeWorkspace;
  try { activeWorkspace = await getActiveWorkspaceMembership(supabase, user.id); }
  catch { return { denied: true as const, status: 503 }; }
  const membership = activeWorkspace.membership;
  if (!membership) return { denied: true as const, status: 403 };
  return { denied: false as const, supabase, user, workspaceId: membership.workspace_id, role: membership.role as MerchantRole };
}

export async function GET() {
  const context = await getContext();
  if (context.denied) return NextResponse.json({ error: 'Sign in with a Commerce workspace to view agent proposals.' }, { status: context.status });
  if (!canManageCatalogue(context.role)) return NextResponse.json({ error: 'Your role cannot view agent proposals.' }, { status: 403 });

  const { data, error } = await context.supabase.from('commerce_ai_action_approvals')
    .select('id,requested_by,decided_by,tool_key,arguments,rationale,status,created_at,expires_at,decided_at,executed_at,result')
    .eq('workspace_id', context.workspaceId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return NextResponse.json({
    error: isMissingSchemaObject(error)
      ? 'Commerce AI approvals are not installed in this database. Apply the AI approvals and catalogue-operations migrations after Database CI passes.'
      : 'Agent approvals could not be loaded for this workspace.'
  }, { status: 503 });

  const approvals = data ?? [];
  const productIds = [...new Set(approvals.map(item => typeof item.arguments.product_id === 'string' ? item.arguments.product_id : null).filter((id): id is string => Boolean(id)))];
  const variantIds = [...new Set(approvals.map(item => typeof item.arguments.variant_id === 'string' ? item.arguments.variant_id : null).filter((id): id is string => Boolean(id)))];
  const locationIds = [...new Set(approvals.map(item => typeof item.arguments.location_id === 'string' ? item.arguments.location_id : null).filter((id): id is string => Boolean(id)))];
  const storeIds = [...new Set(approvals.map(item => typeof item.arguments.store_id === 'string' ? item.arguments.store_id : null).filter((id): id is string => Boolean(id)))];
  const categoryIds = [...new Set(approvals.flatMap(item => {
    const args = item.arguments as Record<string, unknown>;
    const expected = args.expected_category && typeof args.expected_category === 'object' ? args.expected_category as Record<string, unknown> : {};
    return [args.category_id, args.expected_category_id, args.parent_id, expected.parent_id]
      .filter((id): id is string => typeof id === 'string');
  }))];
  const [productsResult, variantsResult, locationsResult, storesResult, categoriesResult] = await Promise.all([
    productIds.length ? context.supabase.from('commerce_products').select('id,title').eq('workspace_id', context.workspaceId).in('id', productIds) : Promise.resolve({ data: [], error: null }),
    variantIds.length ? context.supabase.from('commerce_product_variants').select('id,title,product_id').eq('workspace_id', context.workspaceId).in('id', variantIds) : Promise.resolve({ data: [], error: null }),
    locationIds.length ? context.supabase.from('commerce_inventory_locations').select('id,name').eq('workspace_id', context.workspaceId).in('id', locationIds) : Promise.resolve({ data: [], error: null }),
    storeIds.length ? context.supabase.from('commerce_stores').select('id,name').eq('workspace_id', context.workspaceId).in('id', storeIds) : Promise.resolve({ data: [], error: null }),
    categoryIds.length ? context.supabase.from('commerce_product_categories').select('id,name').eq('workspace_id', context.workspaceId).in('id', categoryIds) : Promise.resolve({ data: [], error: null })
  ]);
  const productNames = new Map((productsResult.data ?? []).map(item => [item.id, item.title]));
  const variants = new Map((variantsResult.data ?? []).map(item => [item.id, item]));
  const locationNames = new Map((locationsResult.data ?? []).map(item => [item.id, item.name]));
  const storeNames = new Map((storesResult.data ?? []).map(item => [item.id, item.name]));
  const categoryNames = new Map((categoriesResult.data ?? []).map(item => [item.id, item.name]));
  const dataWithLabels = approvals.map(item => {
    const args = item.arguments as Record<string, unknown>;
    const variant = typeof args.variant_id === 'string' ? variants.get(args.variant_id) : undefined;
    const productId = typeof args.product_id === 'string' ? args.product_id : variant?.product_id;
    const expectedCategory = args.expected_category && typeof args.expected_category === 'object' ? args.expected_category as Record<string, unknown> : null;
    const parentCategoryId = typeof args.parent_id === 'string' ? args.parent_id : typeof expectedCategory?.parent_id === 'string' ? expectedCategory.parent_id : null;
    const storeId = typeof args.store_id === 'string' ? args.store_id : null;
    return {
      ...item,
      display: {
        product_title: productId ? productNames.get(productId) ?? '' : '',
        variant_title: variant?.title ?? '',
        location_name: typeof args.location_id === 'string' ? locationNames.get(args.location_id) ?? '' : '',
        category_name: typeof args.category_id === 'string' ? categoryNames.get(args.category_id) ?? '' : typeof args.name === 'string' ? args.name : '',
        expected_category_name: typeof expectedCategory?.name === 'string' ? expectedCategory.name : typeof args.expected_category_id === 'string' ? categoryNames.get(args.expected_category_id) ?? '' : '',
        parent_category_name: parentCategoryId ? categoryNames.get(parentCategoryId) ?? '' : 'Top-level',
        store_name: storeId ? storeNames.get(storeId) ?? '' : ''
      }
    };
  });
  return NextResponse.json({ data: dataWithLabels, can_decide: context.role === 'owner' || context.role === 'admin' }, {
    headers: { 'Cache-Control': 'no-store' }
  });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-origin approval requests are not allowed.' }, { status: 403 });
  const context = await getContext();
  if (context.denied) return NextResponse.json({ error: 'Sign in with a Commerce workspace to manage agent approvals.' }, { status: context.status });
  if (!canManageTeam(context.role)) return NextResponse.json({ error: 'Only workspace owners and admins can approve or reject agent actions.' }, { status: 403 });

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 2000) return NextResponse.json({ error: 'The approval request is too large.' }, { status: 413 });
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'A valid approval decision is required.' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'A valid approval decision is required.' }, { status: 400 });
  const input = body as Record<string, unknown>;
  if (typeof input.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.id)
    || (input.decision !== 'approve' && input.decision !== 'reject')) {
    return NextResponse.json({ error: 'Provide an approval ID and choose approve or reject.' }, { status: 400 });
  }

  const { data, error } = await context.supabase.rpc('decide_commerce_ai_action_approval', {
    p_workspace_id: context.workspaceId,
    p_approval_id: input.id,
    p_decision: input.decision
  });
  if (error) {
    const status = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : error.code === '23514' ? 409 : 503;
    return NextResponse.json({ error: status === 403 ? 'You cannot approve this request. A different workspace owner or admin must decide it.' : status === 404 ? 'The agent approval was not found.' : status === 409 ? 'This approval is no longer pending.' : 'The agent decision could not be completed.' }, { status });
  }
  return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } });
}
