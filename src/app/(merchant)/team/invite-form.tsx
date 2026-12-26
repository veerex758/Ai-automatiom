'use client';

import { useActionState, useState } from 'react';
import { createStaffInvitationAction, type InvitationFormState } from '@/app/actions/invitations';

const initialState: InvitationFormState = {};

export default function TeamInviteForm() {
  const [state, formAction, pending] = useActionState(createStaffInvitationAction, initialState);
  const [copiedUrl, setCopiedUrl] = useState('');
  const copied = Boolean(state.invitationUrl) && copiedUrl === state.invitationUrl;

  async function copyInvitation() {
    if (!state.invitationUrl || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(state.invitationUrl);
      setCopiedUrl(state.invitationUrl);
    } catch {
      setCopiedUrl('');
    }
  }

  return (
    <div>
      <form action={formAction} className="stack-form">
        <label>
          Team member email
          <input name="email" type="email" autoComplete="email" required maxLength={254} placeholder="colleague@business.com" />
        </label>
        <label>
          Workspace role
          <select name="role" defaultValue="staff">
            <option value="staff">Staff — day-to-day access</option>
            <option value="manager">Manager — general operations</option>
            <option value="cashier">Cashier — cash-only POS access</option>
            <option value="warehouse_operator">Warehouse operator — transfers and goods receiving</option>
            <option value="inventory_clerk">Inventory clerk — cycle counts</option>
            <option value="purchasing_agent">Purchasing agent — supplier and PO preparation</option>
            <option value="purchasing_manager">Purchasing manager — PO approvals and supplier settlement</option>
            <option value="finance_manager">Finance manager — ledger, expenses and reconciliation</option>
            <option value="accountant">Accountant — accounting and reporting</option>
            <option value="sales_agent">Sales agent — CRM and order history</option>
            <option value="customer_support">Customer support — CRM service history</option>
            <option value="analyst">Analyst — aggregate reporting only</option>
          </select>
        </label>
        <button className="primary-button" type="submit" disabled={pending}>
          {pending ? 'Creating invitation…' : 'Create invitation'}
        </button>
      </form>

      {state.error ? <p className="notice-error" role="alert">{state.error}</p> : null}
      {state.invitationUrl ? (
        <section className="invite-link-result" aria-live="polite">
          <strong>Invitation link ready</strong>
          <p className="muted">Share this link directly with the invited person. It can be used once, only by the verified email above, and expires in seven days. Email delivery is not connected yet.</p>
          <label>
            Invitation link
            <input type="url" readOnly value={state.invitationUrl} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <button className="secondary-button" type="button" onClick={copyInvitation}>
            {copied ? 'Copied' : 'Copy invitation link'}
          </button>
          {state.expiresAt ? <small className="fine-print">Expires {new Date(state.expiresAt).toLocaleString()}</small> : null}
        </section>
      ) : null}
    </div>
  );
}
