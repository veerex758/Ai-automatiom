'use client';

import { useRef, useState, type FormEvent } from 'react';

export type AgentApprovalView = {
  id: string;
  requested_by: string;
  decided_by: string | null;
  tool_key: string;
  arguments: Record<string, unknown>;
  rationale: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  executed_at: string | null;
  result: Record<string, unknown> | null;
};

type Props = {
  initialApprovals: AgentApprovalView[];
  workspaceName: string;
  userId: string;
  canDecide: boolean;
};

function toolLabel(tool: string) {
  switch (tool) {
    case 'variant_price_update': return 'Change variant price';
    case 'inventory_adjustment': return 'Adjust inventory';
    case 'product_status_update': return 'Change product status';
    default: return tool;
  }
}

function readableArguments(value: Record<string, unknown>) {
  return Object.entries(value).map(([key, item]) => `${key.replaceAll('_', ' ')}: ${String(item)}`).join(' · ');
}

function statusLabel(status: AgentApprovalView['status']) {
  return status === 'approved' ? 'Approved and executed' : status[0].toUpperCase() + status.slice(1);
}

export default function AgentOperationsClient({ initialApprovals, workspaceName, userId, canDecide }: Props) {
  const [prompt, setPrompt] = useState('');
  const [approvals, setApprovals] = useState(initialApprovals);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actingOn, setActingOn] = useState<string | null>(null);
  const requestRef = useRef<{ prompt: string; id: string } | null>(null);

  async function refreshApprovals() {
    const response = await fetch('/api/merchant/agent-approvals', { cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(payload.data)) throw new Error(payload.error || 'Approvals could not be refreshed.');
    setApprovals(payload.data as AgentApprovalView[]);
  }

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedPrompt = prompt.trim();
    const requestId = requestRef.current?.prompt === normalizedPrompt
      ? requestRef.current.id
      : crypto.randomUUID();
    requestRef.current = { prompt: normalizedPrompt, id: requestId };
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: normalizedPrompt, request_id: requestId })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'The Commerce agent could not complete the task.');
      setMessage(typeof payload.message === 'string' ? payload.message : 'The agent completed its review.');
      setPrompt('');
      requestRef.current = null;
      await refreshApprovals();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The Commerce agent could not complete the task.');
    } finally {
      setBusy(false);
    }
  }

  async function decide(id: string, decision: 'approve' | 'reject') {
    setActingOn(id);
    setError('');
    try {
      const response = await fetch('/api/merchant/agent-approvals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, decision })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'The approval decision could not be completed.');
      await refreshApprovals();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The approval decision could not be completed.');
    } finally {
      setActingOn(null);
    }
  }

  const pending = approvals.filter((approval) => approval.status === 'pending');
  const decided = approvals.filter((approval) => approval.status !== 'pending');

  return (
    <div className="agent-operations-layout">
      <section className="surface-card agent-console">
        <div className="section-heading"><div><h2>Operational assistant</h2><p className="muted">Workspace: {workspaceName}. The agent can inspect catalogue and stock, then prepare bounded proposals.</p></div><span className="agent-mode-chip">Approval required</span></div>
        <form className="agent-prompt-form" onSubmit={submitTask}>
          <label htmlFor="commerce-agent-prompt">What should the agent investigate or prepare?</label>
          <textarea id="commerce-agent-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={2000} rows={4} placeholder="Example: Review the current stock for variant ABC and propose an adjustment of +5 units at the Main location. Do not make the change without approval." />
          <div className="agent-prompt-footer"><small>Up to 2,000 characters. Catalogue and inventory context only; no customer data is sent.</small><button className="primary-button" type="submit" disabled={busy || prompt.trim().length < 5}>{busy ? 'Reviewing workspace…' : 'Ask Commerce agent'}</button></div>
        </form>
        {error ? <p className="notice-error" role="alert">{error}</p> : null}
        {message ? <div className="agent-response" role="status"><strong>Agent response</strong><p>{message}</p></div> : null}
        <div className="agent-safety-note"><strong>Human approval is mandatory.</strong><span>The agent cannot directly update prices, adjust stock or change product status. Approved changes are revalidated and recorded in the database audit log. The person who requests an action cannot approve it.</span></div>
      </section>

      <section className="surface-card agent-approval-panel">
        <div className="section-heading"><div><h2>Awaiting approval</h2><p className="muted">{pending.length} pending proposal{pending.length === 1 ? '' : 's'}</p></div></div>
        {pending.length ? <div className="agent-approval-list">{pending.map((approval) => {
          const canApproveThis = canDecide && approval.requested_by !== userId;
          return <article className="agent-approval-card" key={approval.id}>
            <div className="agent-approval-top"><strong>{toolLabel(approval.tool_key)}</strong><span className="agent-status agent-status-pending">Pending</span></div>
            <p>{approval.rationale}</p>
            <div className="agent-proposal-values">{readableArguments(approval.arguments)}</div>
            <small>Requested {new Date(approval.created_at).toLocaleString()} · Expires {new Date(approval.expires_at).toLocaleString()}</small>
            {canApproveThis ? <div className="agent-decision-actions"><button type="button" className="primary-button" disabled={actingOn === approval.id} onClick={() => void decide(approval.id, 'approve')}>{actingOn === approval.id ? 'Saving…' : 'Approve and execute'}</button><button type="button" className="secondary-button" disabled={actingOn === approval.id} onClick={() => void decide(approval.id, 'reject')}>Reject</button></div>
              : <p className="fine-print">{canDecide ? 'You cannot approve your own proposal. Another owner or admin must decide it.' : 'Only a different workspace owner or admin can approve this action.'}</p>}
          </article>;
        })}</div> : <div className="empty-state"><strong>No actions waiting</strong><p>Ask the agent to review a catalogue or inventory task. Any proposed write will appear here before it can run.</p></div>}
      </section>

      <section className="surface-card agent-history-panel">
        <div className="section-heading"><div><h2>Recent decisions</h2><p className="muted">Previously approved, rejected or expired proposals.</p></div></div>
        {decided.length ? <div className="agent-history-list">{decided.slice(0, 12).map((approval) => <article key={approval.id}>
          <div><strong>{toolLabel(approval.tool_key)}</strong><small>{approval.rationale}</small></div>
          <span className={`agent-status agent-status-${approval.status}`}>{statusLabel(approval.status)}</span>
        </article>)}</div> : <p className="empty-state">No decisions recorded yet.</p>}
      </section>
    </div>
  );
}
