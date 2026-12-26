import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getActiveWorkspaceMembership } from '@/lib/merchant-workspace';
import type { MerchantRole } from '@/lib/merchant-permissions';

export async function getMerchantContext() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();

  if (userError || !user) {
    redirect('/login');
  }

  const { membership, memberships } = await getActiveWorkspaceMembership(supabase, user.id);

  if (!membership) {
    redirect('/onboarding');
  }

  const workspaceIds = [...new Set(memberships.map((item) => item.workspace_id))];
  const { data: workspaceRows, error: workspacesError } = await supabase
    .from('commerce_workspaces')
    .select('id,name,slug,default_currency,public_id')
    .in('id', workspaceIds);

  if (workspacesError || !workspaceRows) {
    throw new Error('Your commerce workspaces could not be loaded.');
  }

  const workspace = workspaceRows.find((item) => item.id === membership.workspace_id);
  if (!workspace) {
    throw new Error('Your active commerce workspace could not be loaded.');
  }

  const membershipRoles = new Map(memberships.map((item) => [item.workspace_id, item.role]));
  const availableWorkspaces = workspaceRows
    .map((item) => ({
      id: item.id,
      name: item.name,
      slug: item.slug,
      role: membershipRoles.get(item.id) ?? 'staff'
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const [accountResult] = await Promise.all([
    supabase.from('commerce_accounts').select('account_id').eq('user_id', user.id).maybeSingle()
  ]);

  return {
    supabase,
    user,
    workspace,
    availableWorkspaces,
    accountId: accountResult.data?.account_id ?? null,
    businessId: workspace.public_id ?? null,
    role: membership.role as MerchantRole
  };
}
