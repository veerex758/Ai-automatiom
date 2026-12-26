import { redirect } from 'next/navigation';
import { revokeStaffInvitationAction } from '@/app/actions/invitations';
import {
  createWorkspaceCustomRoleAction,
  setWorkspaceMemberRoleAction
} from '@/app/actions/business-operations';
import { getMerchantContext } from '@/lib/merchant';
import { canManageTeam } from '@/lib/merchant-permissions';
import TeamInviteForm from './invite-form';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

type Props = { searchParams: Promise<{ error?: string; revoked?: string; role?: string; custom?: string }> };
type InvitationRow = {
  id: string; email: string; role: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  created_at: string; expires_at: string;
};
type MemberRow = { user_id: string; role: string; custom_role_id: string | null };
type CustomRole = { id: string; name: string; slug: string; description: string | null; is_active: boolean };
type Permission = { permission_key: string; category: string; description: string };

const OPERATIONAL_ROLES = [
  ['admin','Admin'],['owner','Owner'],['manager','Manager'],['staff','Staff'],['cashier','Cashier'],
  ['warehouse_operator','Warehouse operator'],['inventory_clerk','Inventory clerk'],
  ['purchasing_agent','Purchasing agent'],['purchasing_manager','Purchasing manager'],
  ['finance_manager','Finance manager'],['accountant','Accountant'],['sales_agent','Sales agent'],
  ['customer_support','Customer support'],['analyst','Analyst'],['custom','Custom role']
] as const;

export default async function TeamPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role, user } = await getMerchantContext();
  if (!canManageTeam(role)) redirect('/dashboard');

  const [invitationResult, memberResult, roleResult, permissionResult] = await Promise.all([
    supabase.from('commerce_workspace_invitations')
      .select('id,email,role,status,created_at,expires_at')
      .eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(50),
    supabase.from('commerce_workspace_members')
      .select('user_id,role,custom_role_id').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_workspace_roles')
      .select('id,name,slug,description,is_active').eq('workspace_id', workspace.id).eq('is_active', true).order('name'),
    supabase.from('commerce_permission_catalog')
      .select('permission_key,category,description').order('category').order('permission_key')
  ]);

  const invitations = (invitationResult.data ?? []) as InvitationRow[];
  const members = (memberResult.data ?? []) as MemberRow[];
  const customRoles = (roleResult.data ?? []) as CustomRole[];
  const permissions = (permissionResult.data ?? []) as Permission[];
  const admin = createCommerceAdminClient();
  const directoryResult = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const userDirectory = new Map<string, { name: string | null; email: string | null }>();
  for (const account of directoryResult.data?.users ?? []) {
    const metadata = account.user_metadata as Record<string, unknown> | null;
    const displayName = [metadata?.full_name, metadata?.name, metadata?.display_name]
      .find((value) => typeof value === 'string' && value.trim().length > 0);
    userDirectory.set(account.id, {
      name: typeof displayName === 'string' ? displayName.trim() : null,
      email: account.email ?? null
    });
  }
  const now = Date.now();
  const permittedRoles = role === 'owner'
    ? OPERATIONAL_ROLES
    : OPERATIONAL_ROLES.filter(([value]) => value !== 'owner' && value !== 'admin');

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">PEOPLE & ACCESS</p>
          <h1>Team & permissions</h1>
          <p className="muted">Manage workspace members, operational roles and fine-grained permission bundles for {workspace.name}.</p>
        </div>
      </div>

      {params.revoked ? <p className="notice-success">Invitation revoked. Its link can no longer be used.</p> : null}
      {params.role ? <p className="notice-success">Workspace member role updated.</p> : null}
      {params.custom ? <p className="notice-success">Custom role created.</p> : null}
      {params.error ? <p className="notice-error">The staff change could not be completed. Check permissions and workspace membership.</p> : null}
      {invitationResult.error || memberResult.error || roleResult.error || permissionResult.error
        ? <p className="notice-error">Some team and permission records could not be loaded.</p> : null}

      <section className="surface-card">
        <div className="section-heading">
          <div><h2>Workspace members</h2><p className="muted">{members.length} active memberships. Names and email addresses are loaded from the Commerce authentication directory.</p></div>
        </div>
        <div className="invitation-list">
          {members.map((member) => (
            <article className="invitation-row" key={member.user_id}>
              <div className="invitation-details">
                <strong>{member.user_id === user.id ? 'You' : userDirectory.get(member.user_id)?.name || 'Workspace member'}</strong>
                <small>{userDirectory.get(member.user_id)?.email || 'Email unavailable'} · {member.role.replaceAll('_',' ')}{member.custom_role_id ? ' · Custom permission set' : ''}</small>
                <small>Account ID: {member.user_id}</small>
              </div>
              {member.user_id === user.id ? (
                <p className="notice-info">Your own role cannot be changed here. Another workspace owner must make any role change.</p>
              ) : (
                <details className="workflow-inline-disclosure"><summary>Manage member access<span>Change the role and custom permission set.</span></summary><form action={setWorkspaceMemberRoleAction} className="stack-form" style={{ minWidth: '230px' }}>

                <input type="hidden" name="user_id" value={member.user_id} />
                <label>Role
                  <select name="role" defaultValue={member.role}>
                    {permittedRoles.map(([value,label]) => <option value={value} key={value}>{label}</option>)}
                  </select>
                </label>
                <label>Custom role (when selected)
                  <select name="custom_role_id" defaultValue={member.custom_role_id ?? ''}>
                    <option value="">Choose a custom role</option>
                    {customRoles.map((custom) => <option value={custom.id} key={custom.id}>{custom.name}</option>)}
                  </select>
                </label>
                <button className="table-action" type="submit">Update role</button>

                </form></details>
              )}
            </article>
          ))}
          {!members.length ? <div className="empty-state"><strong>No members listed</strong><p>Workspace memberships will appear here.</p></div> : null}
        </div>
      </section>

      <div className="content-columns">
        <details className="surface-card workflow-disclosure">
<summary><span><strong>Invite a team member</strong><small>Create a secure, single-use invitation link.</small></span><b>Open section ⌄</b></summary><div className="workflow-disclosure-body">    </div>
          <TeamInviteForm />
          <p className="fine-print">Only owners and admins can issue invitations. Owner/admin privileges cannot be granted by an invitation. All invitation tokens are single-use and expire after seven days.</p>
        </div></details>

        <details className="surface-card workflow-disclosure">
<summary><span><strong>Create a custom role</strong><small>Build a least-privilege permission set for a specific job.</small></span><b>Open section ⌄</b></summary><div className="workflow-disclosure-body">    </div>
          <form action={createWorkspaceCustomRoleAction} className="stack-form">
            <label>Role name<input name="name" minLength={2} maxLength={80} required placeholder="e.g. Stock auditor" /></label>
            <label>Role slug<input name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" required placeholder="stock-auditor" /></label>
            <label>Description<input name="description" maxLength={300} placeholder="Read inventory and reconcile counts" /></label>
            <div className="stack-form">
              <strong>Allowed permissions</strong>
              {permissions.map((permission) => (
                <label key={permission.permission_key} className="checkbox-row">
                  <input type="checkbox" name="permissions" value={permission.permission_key} />
                  <span><strong>{permission.permission_key}</strong><small>{permission.description}</small></span>
                </label>
              ))}
            </div>
            <button className="primary-button" type="submit">Create custom role</button>
          </form>
        </div></details>
      </div>

      <section className="surface-card">
        <div className="section-heading">
          <div><h2>Invitations</h2><p className="muted">{invitations.length} recent invitations</p></div>
        </div>
        {invitations.length ? (
          <div className="invitation-list">
            {invitations.map((invitation) => {
              const expired = invitation.status === 'pending' && new Date(invitation.expires_at).getTime() <= now;
              const status = expired ? 'expired' : invitation.status;
              return (
                <article className="invitation-row" key={invitation.id}>
                  <div className="invitation-details">
                    <strong>{invitation.email}</strong>
                    <small>{invitation.role.replaceAll('_',' ')} · Created {new Date(invitation.created_at).toLocaleDateString()}</small>
                    {status === 'pending' ? <small>Expires {new Date(invitation.expires_at).toLocaleString()}</small> : null}
                  </div>
                  <span className={status === 'accepted' ? 'status-pill status-active' : 'status-pill status-draft'}>{status}</span>
                  {status === 'pending' ? (
                    <form action={revokeStaffInvitationAction}>
                      <input type="hidden" name="invitation_id" value={invitation.id} />
                      <button className="table-action" type="submit">Revoke</button>
                    </form>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-state"><strong>No invitations yet</strong><p>Invitations you create will appear here.</p></div>
        )}
      </section>
    </>
  );
}
