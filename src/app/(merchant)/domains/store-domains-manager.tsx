'use client';

import { useState, type FormEvent } from 'react';

export type StoreDomainView = {
  id: string;
  domain: string;
  store_id: string;
  status: string;
  vercel_verified: boolean;
  dns_verified: boolean;
  required_dns_records: Array<{ type: string; name: string; value: string; ttl?: number }>;
  last_checked_at: string | null;
  last_error_code: string | null;
  ssl_status: string;
  ssl_valid_from: string | null;
  ssl_expires_at: string | null;
  ssl_fingerprint: string | null;
  ssl_last_checked_at: string | null;
  ssl_error_code: string | null;
  removed_at: string | null;
  created_at: string;
};
type StoreOption = { id: string; name: string; slug: string; status: string };
type Props = { stores: StoreOption[]; initialDomains: StoreDomainView[]; setupError: string };

export default function StoreDomainsManager({ stores, initialDomains, setupError }: Props) {
  const [domains, setDomains] = useState(initialDomains);
  const [domain, setDomain] = useState('');
  const [storeId, setStoreId] = useState(stores.find(store => store.status === 'active')?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState(setupError);
  const [notice, setNotice] = useState('');
  const activeStores = stores.filter(store => store.status === 'active');

  async function perform(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/store-domains', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify(body)
      });
      const result = await response.json().catch(() => ({})) as { data?: StoreDomainView; error?: string; message?: string };
      if (!response.ok || !result.data) {
        setError(result.error ?? 'The domain operation could not be completed.');
        return;
      }
      if (body.action === 'remove') {
        setDomains(current => current.map(item => item.id === String(body.id)
          ? { ...item, status: 'removed', removed_at: new Date().toISOString() }
          : item));
      } else {
        setDomains(current => [result.data!, ...current.filter(item => item.id !== result.data!.id)]);
      }
      setNotice(result.message ?? (body.action === 'remove' ? 'Domain removed.' : 'Domain status updated.'));
      if (body.action === 'add') setDomain('');
    } catch {
      setError('Commerce could not reach the custom-domain service.');
    } finally {
      setBusy(false);
      setBusyId('');
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await perform({ action: 'add', domain, store_id: storeId });
  }

  return (
    <div className="domain-manager-layout">
      <section className="surface-card">
        <h2>Connect a domain</h2>
        <p className="muted">Use a domain or subdomain you own. Commerce will attach it to the configured Vercel project and show the DNS records returned by Vercel.</p>
        {!activeStores.length ? <p className="notice-error">Publish a store before connecting a domain.</p> : null}
        <form className="stack-form" onSubmit={add}>
          <label>Store
            <select value={storeId} onChange={event => setStoreId(event.target.value)} required>
              {activeStores.map(store => <option value={store.id} key={store.id}>{store.name}</option>)}
            </select>
          </label>
          <label>Domain
            <input value={domain} onChange={event => setDomain(event.target.value)} placeholder="shop.example.com" autoComplete="url" maxLength={253} required />
          </label>
          <button className="primary-button" type="submit" disabled={busy || !domain.trim() || !storeId || !activeStores.length}>
            {busy ? 'Connecting…' : 'Connect domain'}
          </button>
        </form>
        <p className="fine-print">Commerce does not purchase the domain or change your registrar DNS. You remain in control of DNS and ownership verification.</p>
        {setupError ? <p className="notice-error">{setupError}</p> : null}
        {error ? <p className="notice-error" role="alert">{error}</p> : null}
        {notice ? <p className="notice-success" role="status">{notice}</p> : null}
      </section>

      <section className="surface-card">
        <div className="section-heading"><div><h2>Connected domains</h2><p className="muted">{domains.length} domains in this workspace</p></div></div>
        {domains.length ? domains.map(item => (
          <article key={item.id} className="store-domain-card">
            <div className="section-heading">
              <div><strong>{item.domain}</strong><small>{stores.find(store => store.id === item.store_id)?.name ?? 'Store'}</small></div>
              <span className={'status-pill status-' + item.status}>{item.status.replaceAll('_', ' ')}</span>
            </div>
            <div className="domain-checks">
              <span>{item.vercel_verified ? 'Vercel ownership verified' : 'Vercel ownership pending'}</span>
              <span>{item.dns_verified ? 'DNS configured' : 'DNS needs attention'}</span>
              {item.status === 'active' ? <span>SSL {item.ssl_status.replaceAll('_', ' ')}</span> : null}
            </div>
            {item.status === 'active' ? (
              <div className="domain-ssl-state">
                <strong>HTTPS certificate</strong>
                <span>{item.ssl_expires_at ? 'Expires ' + new Date(item.ssl_expires_at).toLocaleString() : 'Certificate expiry not checked yet'}</span>
                {item.ssl_error_code ? <small role="status">{item.ssl_error_code.replaceAll('_', ' ')}</small> : null}
                {item.ssl_last_checked_at ? <small>Last checked {new Date(item.ssl_last_checked_at).toLocaleString()}</small> : null}
              </div>
            ) : null}
            {item.required_dns_records?.length ? (
              <div className="table-wrap"><table><thead><tr><th>Type</th><th>Name / Host</th><th>Value</th></tr></thead>
                <tbody>{item.required_dns_records.map((record, index) => <tr key={index}><td>{record.type}</td><td><code>{record.name}</code></td><td><code>{record.value}</code></td></tr>)}</tbody>
              </table></div>
            ) : <p className="muted">Vercel has not returned DNS records yet. Check the project Domains page for the current recommendations.</p>}
            {item.last_error_code ? <small className="muted">Status: {item.last_error_code.replaceAll('_', ' ')}</small> : null}
            {item.status !== 'removed' ? (
              <div className="inline-action">
                <button className="secondary-button" type="button" disabled={busy} onClick={() => { setBusyId(item.id); void perform({ action: 'verify', id: item.id }); }}>
                  {busy && busyId === item.id ? 'Checking…' : 'Check DNS again'}
                </button>
                <button className="secondary-button" type="button" disabled={busy || item.status !== 'active'} onClick={() => { setBusyId(item.id); void perform({ action: 'ssl', id: item.id }); }}>
                  {busy && busyId === item.id ? 'Checking…' : 'Check SSL'}
                </button>
                <button className="table-action" type="button" disabled={busy} onClick={() => {
                  if (window.confirm('Remove ' + item.domain + ' from this Commerce storefront? Customers will no longer reach this store on that hostname.')) {
                    setBusyId(item.id); void perform({ action: 'remove', id: item.id });
                  }
                }}>Remove</button>
              </div>
            ) : (
              <div className="inline-action">
                <button className="secondary-button" type="button" disabled={busy} onClick={() => { setBusyId(item.id); void perform({ action: 'reconnect', id: item.id }); }}>
                  {busy && busyId === item.id ? 'Reconnecting…' : 'Reconnect domain'}
                </button>
                <small className="muted">Removed {item.removed_at ? new Date(item.removed_at).toLocaleString() : ''}</small>
              </div>
            )}
            {item.last_checked_at ? <small className="muted">Last DNS check {new Date(item.last_checked_at).toLocaleString()}</small> : null}
          </article>
        )) : <div className="empty-state"><strong>No custom domains</strong><p>Connect a domain after your storefront is active.</p></div>}
      </section>
    </div>
  );
}
