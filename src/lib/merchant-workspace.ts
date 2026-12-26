import { cookies } from 'next/headers';
import type { createSupabaseServerClient } from '@/lib/supabase/server';
import type { MerchantRole } from './merchant-permissions';

export const ACTIVE_WORKSPACE_COOKIE = 'commerce-active-workspace';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type WorkspaceMembership = {
  workspace_id: string;
  role: MerchantRole;
  created_at?: string;
};

type CommerceSupabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/**
 * Selects only from memberships returned by the authenticated database query.
 * The cookie is a preference, never an authorization credential.
 */
export function selectActiveWorkspaceMembership(
  memberships: WorkspaceMembership[],
  preferredWorkspaceId: string | null | undefined
): WorkspaceMembership | null {
  if (!memberships.length) return null;
  if (preferredWorkspaceId && UUID_PATTERN.test(preferredWorkspaceId)) {
    const selected = memberships.find((item) => item.workspace_id === preferredWorkspaceId);
    if (selected) return selected;
  }
  return memberships[0] ?? null;
}

export async function getActiveWorkspaceMembership(
  supabase: CommerceSupabase,
  userId: string
): Promise<{ membership: WorkspaceMembership | null; memberships: WorkspaceMembership[] }> {
  const { data, error } = await supabase
    .from('commerce_workspace_members')
    .select('workspace_id,role,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });

  if (error) throw new Error('Your workspace memberships could not be loaded.');
  const memberships = (data ?? []) as WorkspaceMembership[];
  const preferredWorkspaceId = (await cookies()).get(ACTIVE_WORKSPACE_COOKIE)?.value;
  return {
    membership: selectActiveWorkspaceMembership(memberships, preferredWorkspaceId),
    memberships
  };
}
