import { redirect } from 'next/navigation';
import { revokeStaffInvitationAction } from '@/app/actions/invitations';
import { getMerchantContext } from '@/lib/merchant';
import { canManageTeam } from '@/lib/merchant-permissions';
import TeamInviteForm from './invite-form';

type Props = { searchParams: Promise<{ error?: string; revoked?: string }> };
type InvitationRow = {
  id: string;
  email: string;
  role: 'manager' | 'cashier' | 'staff';
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
};

export default async function TeamPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageTeam(role)) redirect('/dashboard');

  const { data, error } = await supabase
    .from('commerce_workspace_invitations')
    .select('id,email,role,status,created_at,expires_at,accepted_at,revoked_at')
    .eq('workspace_id', workspace.id)
    .order('created_at', { ascending: false })
    .limit(50);

  const invitations = (data ?? []) as InvitationRow[];
  const now = Date.now();

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">PEOPLE & ACCESS</p>
          <h1>Team</h1>
          <p className="muted">Invite trusted people into {workspace.name} and manage outstanding invitations.</p>
        </div>
      </div>

      {params.revoked ? <p className="notice-success">Invitation revoked. Its link can no longer be used.</p> : null}
      {params.error === 'permission' ? <p className="notice-error">Only workspace owners and admins can manage invitations.</p> : null}
      {params.error === 'revoke' ? <p className="notice-error">That invitation could not be revoked. It may already have been used, revoked or expired.</p> : null}
      {error ? <p className="notice-error">Invitations could not be loaded. Refresh the page to retry.</p> : null}

      <div className="content-columns">
        <section className="surface-card form-card">
          <div className="section-heading">
            <div><h2>Invite a team member</h2><p className="muted">Create a secure, single-use invitation link.</p></div>
          </div>
          <TeamInviteForm />
          <p className="fine-print">Owners and admins can issue and revoke invitations. Invited users can receive manager, cashier or staff access. Cashier access is limited to cash-only POS sales; invitations cannot grant owner or admin access. Each account can join one Commerce workspace in this MVP.</p>
        </section>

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
                      <small>{invitation.role} · Created {new Date(invitation.created_at).toLocaleDateString()}</small>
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
      </div>
    </>
  );
}
