import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { MerchantRole } from '@/lib/merchant-permissions';

export async function getMerchantContext() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();

  if (userError || !user) {
    redirect('/login');
  }

  const { data: membership, error: membershipError } = await supabase
    .from('commerce_workspace_members')
    .select('workspace_id, role')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (membershipError) {
    throw new Error('Your workspace membership could not be loaded.');
  }

  if (!membership) {
    redirect('/onboarding');
  }

  const { data: workspace, error: workspaceError } = await supabase
    .from('commerce_workspaces')
    .select('id, name, slug, default_currency')
    .eq('id', membership.workspace_id)
    .single();

  if (workspaceError || !workspace) {
    throw new Error('Your commerce workspace could not be loaded.');
  }

  // These lookups are deliberately optional during staged rollout. The new
  // migration backfills every current user and workspace before these IDs
  // become part of the normal merchant experience.
  const [accountResult, businessResult] = await Promise.all([
    supabase.from('commerce_accounts').select('account_id').eq('user_id', user.id).maybeSingle(),
    supabase.from('commerce_workspaces').select('public_id').eq('id', workspace.id).maybeSingle()
  ]);

  return {
    supabase,
    user,
    workspace,
    accountId: accountResult.data?.account_id ?? null,
    businessId: businessResult.data?.public_id ?? null,
    role: membership.role as MerchantRole
  };
}
