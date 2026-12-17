'use client';

import { useState, type FormEvent } from 'react';

export type DeveloperKeySummary = {
  id: string;
  label: string;
  key_prefix: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
  revoked_at: string | null;
};

type Props = { initialKeys: DeveloperKeySummary[]; setupError: string };

export default function DeveloperKeysManager({ initialKeys, setupError }: Props) {
  const [keys, setKeys] = useState(initialKeys);
  const [label, setLabel] = useState('');
  const [scopes, setScopes] = useState<string[]>(['catalog:read']);
  const [expiry, setExpiry] = useState('90');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(setupError);
  const [notice, setNotice] = useState('');

  async function createKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    setSecret('');
    try {
      const response = await fetch('/api/merchant/developer-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ label, scopes, expires_in_days: Number(expiry) })
      });
      const result = await response.json().catch(() => ({})) as { data?: DeveloperKeySummary; secret?: string; error?: string };
      if (!response.ok || !result.data || !result.secret) {
        setError(result.error ?? 'The API key could not be created.');
        return;
      }
      setKeys((current) => [result.data!, ...current]);
      setSecret(result.secret);
      setLabel('');
      setNotice('Copy this secret now. It will not be shown again.');
    } catch {
      setError('The Developer API could not be reached.');
    } finally {
      setBusy(false);
    }
  }

  async function revokeKey(id: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/developer-keys', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ id })
      });
      const result = await response.json().catch(() => ({})) as { data?: { id: string }; error?: string };
      if (!response.ok || !result.data) {
        setError(result.error ?? 'The API key could not be revoked.');
        return;
      }
      setKeys((current) => current.map((key) => key.id === id ? { ...key, revoked_at: new Date().toISOString() } : key));
      setSecret('');
      setNotice('API key revoked. Requests using it will now be rejected.');
    } catch {
      setError('The Developer API could not be reached.');
    } finally {
      setBusy(false);
    }
  }

  function toggleScope(value: string, checked: boolean) {
    setScopes((current) => checked ? [...current, value] : current.filter((scope) => scope !== value));
  }

  return (
    <div className="developer-tools-layout">
      <section className="surface-card">
        <h2>Create API key</h2>
        <p className="muted">Use a separate key for each integration. Keys are restricted to read-only scopes and expire automatically.</p>
        <form className="stack-form" onSubmit={createKey}>
          <label>Key name<input value={label} onChange={(event) => setLabel(event.target.value)} minLength={2} maxLength={80} required placeholder="e.g. Warehouse dashboard" /></label>
          <fieldset className="store-builder-fieldset">
            <legend>Permissions</legend>
            <label className="store-builder-toggle"><input type="checkbox" checked={scopes.includes('catalog:read')} onChange={(event) => toggleScope('catalog:read', event.target.checked)} /><span><strong>Read catalogue</strong><small>Products, variants and prices. No private media or stock adjustments.</small></span></label>
            <label className="store-builder-toggle"><input type="checkbox" checked={scopes.includes('orders:read')} onChange={(event) => toggleScope('orders:read', event.target.checked)} /><span><strong>Read orders</strong><small>Order totals, status and line-item snapshots. No customer contact or delivery address data.</small></span></label>
          </fieldset>
          <label>Expires after<select value={expiry} onChange={(event) => setExpiry(event.target.value)}><option value="30">30 days</option><option value="90">90 days</option><option value="180">180 days</option><option value="365">365 days</option></select></label>
          <button className="primary-button" type="submit" disabled={busy || !label.trim() || !scopes.length}>{busy ? 'Creating key…' : 'Create API key'}</button>
        </form>
        {secret ? <div className="surface-card" aria-live="polite"><strong>Copy your new API key now</strong><p className="muted">This is the only time the full secret is displayed. Store it in your integration&apos;s secret manager.</p><code className="developer-key-secret">{secret}</code><button className="secondary-button" type="button" onClick={() => { void navigator.clipboard?.writeText(secret); setNotice('API key copied.'); }}>Copy key</button></div> : null}
        {error ? <p className="notice-error" role="alert">{error}</p> : null}
        {notice ? <p className="notice-success" role="status">{notice}</p> : null}
      </section>

      <section className="surface-card">
        <div className="section-heading"><div><h2>API credentials</h2><p className="muted">{keys.length} of the latest 50 credentials</p></div></div>
        {keys.length ? <div className="table-wrap"><table>
          <thead><tr><th>Name / prefix</th><th>Scopes</th><th>Expires</th><th>Last used</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>{keys.map((key) => {
            const expired = new Date(key.expires_at).getTime() <= Date.now();
            const status = key.revoked_at ? 'Revoked' : expired ? 'Expired' : 'Active';
            return <tr key={key.id}>
              <td><strong>{key.label}</strong><small><code>{key.key_prefix}…</code></small></td>
              <td>{key.scopes.join(', ')}</td>
              <td>{new Date(key.expires_at).toLocaleDateString()}</td>
              <td>{key.last_used_at ? new Date(key.last_used_at).toLocaleString() : 'Not used yet'}</td>
              <td><span className={'status-pill status-' + status.toLowerCase()}>{status}</span></td>
              <td>{status === 'Active' ? <button className="table-action" type="button" disabled={busy} onClick={() => void revokeKey(key.id)}>Revoke</button> : '—'}</td>
            </tr>;
          })}</tbody>
        </table></div> : <div className="empty-state"><strong>No API keys yet</strong><p>Create a dedicated, least-privilege credential for each system you trust.</p></div>}
      </section>

      <section className="surface-card">
        <h2>Available endpoints</h2>
        <p><code>GET /api/v1/products</code> requires <code>catalog:read</code>.</p>
        <p><code>GET /api/v1/orders</code> requires <code>orders:read</code>.</p>
        <p className="muted">Both endpoints use cursor pagination, return at most 100 records per request and are limited to 60 requests per minute per key. Outbound webhooks and write scopes are not enabled yet.</p>
      </section>
    </div>
  );
}
