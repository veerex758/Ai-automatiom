import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { canManageCatalogue } from '@/lib/merchant-permissions';
import AgentOperationsClient, { type AgentApprovalView } from './agent-operations-client';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ prompt?: string }> };

export default async function AiOperationsPage({ searchParams }: Props) {
  const params = await searchParams;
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
        <div><p className="eyebrow">ASSISTED COMMERCE OPERATIONS</p><h1>AI operations</h1><p className="muted">Ask the agent to prepare product creation or edits, price/status changes, stock corrections and replenishment rules. Every write is reviewed first and requires approval from a different owner/admin.</p></div>
      </div>
      {error ? <p className="notice-info" role="status">AI proposal approvals are not available in this database yet. Sending a task also requires the AI conversation-history, catalogue-operations and related Commerce migrations. The send button will report the exact missing prerequisite; no changes can be made until the required migrations are applied.</p> : null}
      <AgentOperationsClient
        initialApprovals={(data ?? []) as AgentApprovalView[]}
        workspaceName={workspace.name}
        userId={user.id}
        canDecide={role === 'owner' || role === 'admin'}
        defaultCurrency={workspace.default_currency}
        initialPrompt={typeof params.prompt === 'string' ? params.prompt.slice(0, 1800) : ''}
      />
    </>
  );
}
