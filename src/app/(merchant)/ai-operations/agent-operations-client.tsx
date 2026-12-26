'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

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
  display?: { product_title?: string; variant_title?: string; location_name?: string; category_name?: string; expected_category_name?: string; parent_category_name?: string; store_name?: string };
};

type ConversationSummary = { id: string; title: string; last_message_at: string; created_at: string };
type ConversationMessage = { id: string; role: 'user' | 'assistant'; content: string; request_id: string | null; created_at: string };

type Props = {
  initialApprovals: AgentApprovalView[];
  workspaceName: string;
  userId: string;
  canDecide: boolean;
  defaultCurrency: string;
  initialPrompt: string;
};

function toolLabel(tool: string) {
  switch (tool) {
    case 'variant_price_update': return 'Change variant price';
    case 'inventory_adjustment': return 'Adjust on-hand inventory';
    case 'product_status_update': return 'Change product listing status';
    case 'product_create': return 'Create product listing';
    case 'product_update': return 'Update product and variant';
    case 'inventory_reorder_rule_upsert': return 'Set inventory replenishment rule';
    case 'product_category_assign': return 'Assign product category';
    case 'category_create': return 'Create product category';
    case 'category_update': return 'Update product category';
    case 'delivery_rate_upsert': return 'Configure state delivery rate';
    default: return tool;
  }
}

type ChangeRow = { label: string; before?: string; after: string };

function formatMoney(value: unknown, currency: string) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return String(value ?? 'Not set');
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value / 100);
  } catch {
    return (value / 100).toFixed(2) + ' ' + currency;
  }
}

function changeRows(approval: AgentApprovalView, currency: string): ChangeRow[] {
  const args = approval.arguments;
  switch (approval.tool_key) {
    case 'variant_price_update':
      return [
        { label: 'Product / variant', after: [approval.display?.product_title, approval.display?.variant_title].filter(Boolean).join(' / ') || String(args.variant_id) },
        { label: 'Variant price', before: args.expected_price_minor === undefined ? 'Current value not recorded' : formatMoney(args.expected_price_minor, currency), after: formatMoney(args.price_minor, currency) }
      ];
    case 'inventory_adjustment': {
      const before = typeof args.expected_quantity_on_hand === 'number' ? args.expected_quantity_on_hand : null;
      const delta = typeof args.delta === 'number' ? args.delta : 0;
      return [
        { label: 'Product / variant', after: [approval.display?.product_title, approval.display?.variant_title].filter(Boolean).join(' / ') || String(args.variant_id) },
        { label: 'Warehouse', after: approval.display?.location_name || String(args.location_id) },
        { label: 'On-hand stock', before: before === null ? 'Current value not recorded' : String(before) + ' units', after: before === null ? (delta > 0 ? '+' : '') + delta + ' units' : String(before + delta) + ' units' },
        { label: 'Adjustment reason', after: String(args.reason ?? 'Not supplied') }
      ];
    }
    case 'product_status_update':
      return [
        { label: 'Product', after: approval.display?.product_title || String(args.product_id) },
        { label: 'Listing status', before: String(args.expected_status ?? 'Current value not recorded'), after: String(args.status ?? 'Not supplied') }
      ];
    case 'product_create':
      return [
        { label: 'Product listing', after: String(args.title ?? 'Untitled') + ' · ' + String(args.status ?? 'draft').toUpperCase() + ' listing' },
        { label: 'Description', after: String(args.description ?? 'No description') },
        { label: 'SKU', after: String(args.sku ?? 'Not set') },
        { label: 'Selling price', after: formatMoney(args.price_minor, currency) },
        { label: 'Opening stock', after: String(args.initial_stock ?? 0) + ' units at ' + (approval.display?.location_name || String(args.location_id ?? 'unknown')) },
        { label: 'Listing status', after: String(args.status ?? 'draft') },
        { label: 'Category', after: args.category_id ? approval.display?.category_name || String(args.category_id) : 'Uncategorised' }
      ];
    case 'product_update':
      return [
        { label: 'Product', after: approval.display?.product_title || String(args.product_id) },
        { label: 'Product title', before: String(args.expected_title ?? ''), after: String(args.title ?? '') },
        { label: 'Description', before: String(args.expected_description ?? 'Not set'), after: String(args.description ?? 'Not set') },
        { label: 'Listing status', before: String(args.expected_status ?? ''), after: String(args.status ?? '') },
        { label: 'SKU', before: String(args.expected_sku ?? 'Not set'), after: String(args.sku ?? 'Not set') },
        { label: 'Variant price', before: formatMoney(args.expected_price_minor, currency), after: formatMoney(args.price_minor, currency) },
        { label: 'Category', before: approval.display?.expected_category_name || (args.expected_category_id ? String(args.expected_category_id) : 'Uncategorised'), after: args.category_id ? approval.display?.category_name || String(args.category_id) : 'Uncategorised' }
      ].filter((row) => row.before !== row.after);
    case 'product_category_assign':
      return [
        { label: 'Product', after: approval.display?.product_title || String(args.product_id) },
        { label: 'Category', before: approval.display?.expected_category_name || (args.expected_category_id ? String(args.expected_category_id) : 'Uncategorised'), after: args.category_id ? approval.display?.category_name || String(args.category_id) : 'Uncategorised' }
      ];
    case 'category_create':
      return [
        { label: 'New category', after: String(args.name ?? '') },
        { label: 'Slug', after: String(args.slug ?? '') },
        { label: 'Parent category', after: approval.display?.parent_category_name || 'Top-level' },
        { label: 'Description', after: String(args.description ?? 'Not set') },
        { label: 'Sort order', after: String(args.sort_order ?? 0) }
      ];
    case 'category_update':
      return [
        { label: 'Category', before: approval.display?.expected_category_name || String((args.expected_category as Record<string, unknown> | undefined)?.name ?? args.category_id), after: String(args.name ?? '') },
        { label: 'Slug', before: String((args.expected_category as Record<string, unknown> | undefined)?.slug ?? ''), after: String(args.slug ?? '') },
        { label: 'Parent category', before: String((args.expected_category as Record<string, unknown> | undefined)?.parent_id ?? 'Top-level'), after: approval.display?.parent_category_name || 'Top-level' },
        { label: 'Description', before: String((args.expected_category as Record<string, unknown> | undefined)?.description ?? 'Not set'), after: String(args.description ?? 'Not set') },
        { label: 'Sort order', before: String((args.expected_category as Record<string, unknown> | undefined)?.sort_order ?? 0), after: String(args.sort_order ?? 0) },
        { label: 'Active', before: String((args.expected_category as Record<string, unknown> | undefined)?.is_active ?? true), after: String(args.is_active) }
      ].filter((row) => row.before !== row.after);
    case 'delivery_rate_upsert': {
      const expected = args.expected_rate && typeof args.expected_rate === 'object'
        ? args.expected_rate as Record<string, unknown> : null;
      return [
        { label: 'Store', after: approval.display?.store_name || String(args.store_id) },
        { label: 'Delivery state', after: String(args.state ?? '') },
        { label: 'Customer delivery fee', before: expected ? formatMoney(expected.delivery_fee_minor, currency) : 'No existing rate', after: formatMoney(args.delivery_fee_minor, currency) },
        { label: 'Estimated delivery window', before: expected ? String(expected.estimated_days_min) + '–' + String(expected.estimated_days_max) + ' days' : 'No existing rate', after: String(args.estimated_days_min) + '–' + String(args.estimated_days_max) + ' days' },
        { label: 'Rate active', before: expected ? String(expected.is_active) : 'No existing rate', after: String(args.is_active) }
      ];
    }
    case 'inventory_reorder_rule_upsert': {
      const expected = args.expected_rule && typeof args.expected_rule === 'object'
        ? args.expected_rule as Record<string, unknown> : null;
      return [
        { label: 'Product / variant', after: [approval.display?.product_title, approval.display?.variant_title].filter(Boolean).join(' / ') || String(args.variant_id) },
        { label: 'Warehouse', after: approval.display?.location_name || String(args.location_id) },
        { label: 'Reorder point', before: expected ? String(expected.reorder_point) + ' units' : 'No existing rule', after: String(args.reorder_point) + ' units' },
        { label: 'Target stock', before: expected ? String(expected.target_quantity) + ' units' : 'No existing rule', after: String(args.target_quantity) + ' units' },
        { label: 'Lead time', before: expected ? String(expected.lead_time_days) + ' days' : 'No existing rule', after: String(args.lead_time_days) + ' days' },
        { label: 'Preferred supplier', before: expected ? String(expected.preferred_supplier_name ?? 'Not set') : 'No existing rule', after: String(args.preferred_supplier_name ?? 'Not set') },
        { label: 'Rule active', before: expected ? String(expected.is_active) : 'No existing rule', after: String(args.is_active) }
      ];
    }
    default:
      return Object.entries(args).map(([key, item]) => ({ label: key.replaceAll('_', ' '), after: String(item) }));
  }
}

function statusLabel(status: AgentApprovalView['status']) {
  return status === 'approved' ? 'Approved and executed' : status[0].toUpperCase() + status.slice(1);
}

export default function AgentOperationsClient({ initialApprovals, workspaceName, userId, canDecide, defaultCurrency, initialPrompt }: Props) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversationMessages, setConversationMessages] = useState<ConversationMessage[]>([]);
  const [historyBusy, setHistoryBusy] = useState(true);
  const [approvals, setApprovals] = useState(initialApprovals);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actingOn, setActingOn] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const requestRef = useRef<{ prompt: string; id: string } | null>(null);

  const refreshConversationHistory = useCallback(async (selectedId?: string) => {
    setHistoryBusy(true);
    try {
      const query = selectedId ? '?conversation_id=' + encodeURIComponent(selectedId) : '';
      const response = await fetch('/api/merchant/agent' + query, { cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Conversation history could not be loaded.');
      setConversations(Array.isArray(payload.conversations) ? payload.conversations as ConversationSummary[] : []);
      setConversationId(typeof payload.active_conversation_id === 'string' ? payload.active_conversation_id : null);
      setConversationMessages(Array.isArray(payload.messages) ? payload.messages as ConversationMessage[] : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Conversation history could not be loaded.');
    } finally {
      setHistoryBusy(false);
    }
  }, []);

  useEffect(() => { void refreshConversationHistory(); }, [refreshConversationHistory]);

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
        body: JSON.stringify({ prompt: normalizedPrompt, request_id: requestId, ...(conversationId ? { conversation_id: conversationId } : {}) })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'The Commerce agent could not complete the task.');
      setMessage(typeof payload.message === 'string' ? payload.message : 'The agent completed its review.');
      setPrompt('');
      requestRef.current = null;
      if (typeof payload.conversation_id === 'string') await refreshConversationHistory(payload.conversation_id);
      await refreshApprovals();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The Commerce agent could not complete the task.');
    } finally {
      setBusy(false);
    }
  }

  async function decide(id: string, decision: 'approve' | 'reject') {
    setActingOn(id);
    setConfirming(null);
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
        <div className="section-heading"><div><h2>Operational assistant</h2><p className="muted">Workspace: {workspaceName}. The agent can inspect the catalogue, variants, warehouse stock and replenishment settings, then prepare specific change proposals.</p></div><span className="agent-mode-chip">Approval required</span></div>
        <form className="agent-prompt-form" onSubmit={submitTask}>
          <label htmlFor="commerce-agent-prompt">What should the agent investigate or prepare?</label>
          <textarea id="commerce-agent-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={2000} rows={4} placeholder="Example: Create a product, organise categories, change a verified price or stock level, set Lagos delivery rates, or review checkout readiness. Do not execute anything without approval." />
          <div className="agent-prompt-footer"><small>Up to 2,000 characters. Catalogue, category tree, delivery rates and payment-provider readiness are available; payment secrets, customer data and dispatch addresses are excluded.</small><button className="primary-button" type="submit" disabled={busy || prompt.trim().length < 5}>{busy ? 'Reviewing workspace…' : 'Ask Commerce agent'}</button></div>
        </form>
        {error ? <p className="notice-error" role="alert">{error}</p> : null}
        {message ? <div className="agent-response" role="status"><strong>Agent response</strong><p>{message}</p></div> : null}
        <div className="agent-conversation-history">
          <div className="agent-conversation-heading"><div><strong>Conversation history</strong><small>Saved to your account and available when you return.</small></div><button type="button" className="secondary-button" onClick={() => { setConversationId(null); setConversationMessages([]); setMessage(''); setError(''); }}>New conversation</button></div>
          {historyBusy ? <p className="fine-print">Loading saved conversations…</p> : conversations.length ? <div className="agent-conversation-list" aria-label="Saved conversations">
            {conversations.map(item => <button type="button" key={item.id} className={conversationId === item.id ? 'agent-conversation-item is-active' : 'agent-conversation-item'} onClick={() => void refreshConversationHistory(item.id)}>
              <strong>{item.title}</strong><small>{new Date(item.last_message_at).toLocaleString()}</small>
            </button>)}
          </div> : <p className="fine-print">No saved conversations yet. Your first message will start one.</p>}
          {conversationMessages.length ? <div className="agent-conversation-messages" aria-label="Conversation messages">
            {conversationMessages.map(item => <article className={'agent-chat-message agent-chat-message-' + item.role} key={item.id}>
              <strong>{item.role === 'user' ? 'You' : 'Commerce assistant'}</strong><p>{item.content}</p><small>{new Date(item.created_at).toLocaleString()}</small>
            </article>)}
          </div> : null}
        </div>
        <div className="agent-safety-note"><strong>Human approval is mandatory.</strong><span>The agent cannot write directly. Product and category changes, price/status edits, stock corrections, replenishment rules and state delivery rates require a different workspace owner/admin to approve. Commerce rechecks the expected values and records executions in the audit log. Payment/checkout settings are read-only readiness checks; product images still use the existing sanitised private upload flow. Refunds, order changes, customer messages, dispatch-origin details and courier bookings remain outside this agent.</span></div>
      </section>

      <section className="surface-card agent-approval-panel">
        <div className="section-heading"><div><h2>Awaiting approval</h2><p className="muted">{pending.length} pending proposal{pending.length === 1 ? '' : 's'}</p></div></div>
        {pending.length ? <div className="agent-approval-list">{pending.map((approval) => {
          const canApproveThis = canDecide && approval.requested_by !== userId;
          return <article className="agent-approval-card" key={approval.id}>
            <div className="agent-approval-top"><strong>{toolLabel(approval.tool_key)}</strong><span className="agent-status agent-status-pending">Pending</span></div>
            <p>{approval.rationale}</p>
            {approval.tool_key === 'product_create' && approval.arguments.status === 'active' ? <p className="agent-action-warning"><strong>Customer-facing impact:</strong> approval activates this listing. It may appear on a published storefront immediately.</p> : approval.tool_key === 'product_create' ? <p className="fine-print">This proposal creates a private draft listing. It will not appear to customers until a separate activation is approved.</p> : null}
            <dl className="agent-proposal-details">{changeRows(approval, defaultCurrency).map((row, index) => <div key={row.label + '-' + index}><dt>{row.label}</dt><dd>{row.before !== undefined ? <><span>{row.before}</span><b aria-hidden="true">→</b></> : null}<strong>{row.after}</strong></dd></div>)}</dl>
            <small>Requested {new Date(approval.created_at).toLocaleString()} · Expires {new Date(approval.expires_at).toLocaleString()}</small>
            {canApproveThis ? <div className="agent-decision-actions">{confirming === approval.id ? <div className="agent-decision-confirm" role="group" aria-label="Confirm this exact operation"><strong>Execute these exact changes?</strong><button type="button" className="primary-button" disabled={actingOn === approval.id} onClick={() => void decide(approval.id, 'approve')}>{actingOn === approval.id ? 'Executing…' : 'Confirm and execute'}</button><button type="button" className="secondary-button" disabled={actingOn === approval.id} onClick={() => setConfirming(null)}>Go back</button></div> : <button type="button" className="primary-button" disabled={actingOn === approval.id} onClick={() => setConfirming(approval.id)}>Review and approve</button>}<button type="button" className="secondary-button" disabled={actingOn === approval.id} onClick={() => void decide(approval.id, 'reject')}>Reject</button></div>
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
