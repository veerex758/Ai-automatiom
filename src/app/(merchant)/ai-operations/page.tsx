import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { canManageCatalogue } from '@/lib/merchant-permissions';
import AgentOperationsClient, { type AgentApprovalView } from './agent-operations-client';

export const dynamic = 'force-dynamic';

export default async function AiOperationsPage() {
  const { supabase, workspace, user, role } = await getMerchantContext();
  if (!canManageCatalogue(role)) redirect('/dashboard');

  const { data, error } = await supabase.from('commerce_ai_action_approvals')
    .select('id,requested_by,decided_by,tool_key,arguments,rationale,status,created_at,expires_at,decided_at,executed_at,result')
    .eq('workspace_id', workspace.id)
    .order('created_at', { ascending: false })
    .limit(50);

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">ASSISTED COMMERCE OPERATIONS</p><h1>AI operations</h1><p className="muted">Ask the agent to investigate catalogue and inventory tasks. Every write is proposed first and requires a separate owner/admin approval.</p></div>
      </div>
      {error ? <p className="notice-info">The approval workflow migration has not been applied to this database yet. The agent remains unavailable until the migration passes database CI.</p> : null}
      <AgentOperationsClient
        initialApprovals={(data ?? []) as AgentApprovalView[]}
        workspaceName={workspace.name}
        userId={user.id}
        canDecide={role === 'owner' || role === 'admin'}
      />
    </>
  );
}
