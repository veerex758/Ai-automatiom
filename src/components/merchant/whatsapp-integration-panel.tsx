'use client';

import { useState, type FormEvent } from 'react';

type Integration = {
  waba_id: string;
  phone_number_id: string;
  display_phone_number: string;
  verified_name: string | null;
  status: 'active' | 'paused' | 'needs_reauth';
  last_verified_at: string;
} | null;

type WhatsAppContact = {
  id: string;
  phone_e164: string;
  display_name: string | null;
  order_updates_opted_in: boolean;
  marketing_opted_in: boolean;
  opted_out_at: string | null;
  last_inbound_at: string | null;
  service_window_expires_at: string | null;
};

type Props = {
  initialIntegration: Integration;
  initialContacts: WhatsAppContact[];
  canConnect: boolean;
};

function serviceWindowOpen(expiresAt: string | null) {
  return Boolean(expiresAt && new Date(expiresAt).getTime() > Date.now());
}

export default function WhatsAppIntegrationPanel({ initialIntegration, initialContacts, canConnect }: Props) {
  const [integration, setIntegration] = useState<Integration>(initialIntegration);
  const [contacts, setContacts] = useState(initialContacts);
  const [wabaId, setWabaId] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [connectBusy, setConnectBusy] = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  const [sendBusy, setSendBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [contactPhone, setContactPhone] = useState('');
  const [contactName, setContactName] = useState('');
  const [orderOptIn, setOrderOptIn] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [globalOptOut, setGlobalOptOut] = useState(false);
  const [consentSource, setConsentSource] = useState('written');
  const [consentEvidence, setConsentEvidence] = useState('');

  const [selectedContact, setSelectedContact] = useState('');
  const [purpose, setPurpose] = useState<'service' | 'order_update' | 'marketing'>('service');
  const [messageText, setMessageText] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateLanguage, setTemplateLanguage] = useState('en');
  const [templateParameters, setTemplateParameters] = useState('');

  async function refreshContacts() {
    const response = await fetch('/api/merchant/whatsapp/contacts', { cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(payload.data)) throw new Error(payload.error || 'WhatsApp contacts could not be refreshed.');
    setContacts(payload.data as WhatsAppContact[]);
  }

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setConnectBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/whatsapp/integration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waba_id: wabaId.trim(), phone_number_id: phoneNumberId.trim(), access_token: accessToken })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.integration) throw new Error(payload.error || 'The Meta WhatsApp connection could not be verified.');
      setIntegration({ ...payload.integration, last_verified_at: new Date().toISOString() } as Integration);
      setAccessToken('');
      setWabaId('');
      setPhoneNumberId('');
      setNotice('Meta verified and connected this WhatsApp Business number. The access token was encrypted before it was stored.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The WhatsApp connection could not be saved.');
    } finally {
      setConnectBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm('Disconnect this WhatsApp Business number from this Commerce workspace?')) return;
    setConnectBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/whatsapp/integration', { method: 'DELETE' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'The WhatsApp connection could not be disconnected.');
      setIntegration(null);
      setNotice('The WhatsApp number has been disconnected from this workspace.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The WhatsApp connection could not be disconnected.');
    } finally {
      setConnectBusy(false);
    }
  }

  async function saveConsent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setConsentBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/whatsapp/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: contactPhone,
          display_name: contactName,
          order_updates_opted_in: globalOptOut ? false : orderOptIn,
          marketing_opted_in: globalOptOut ? false : marketingOptIn,
          global_opt_out: globalOptOut,
          consent_source: consentSource,
          consent_evidence: consentEvidence
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'The contact consent record could not be saved.');
      await refreshContacts();
      setContactPhone('');
      setContactName('');
      setOrderOptIn(false);
      setMarketingOptIn(false);
      setGlobalOptOut(false);
      setConsentEvidence('');
      setNotice(globalOptOut ? 'The contact has been opted out of WhatsApp messages.' : 'The contact and consent record have been saved.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The contact consent record could not be saved.');
    } finally {
      setConsentBusy(false);
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSendBusy(true);
    setError('');
    setNotice('');
    try {
      const parameters = templateParameters.split('\n').map(value => value.trim()).filter(Boolean);
      const response = await fetch('/api/merchant/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: selectedContact,
          purpose,
          text: templateName.trim() ? undefined : messageText.trim(),
          template_name: templateName.trim() || undefined,
          language: templateLanguage.trim(),
          template_parameters: templateName.trim() ? parameters.map(text => ({ text })) : undefined,
          idempotency_key: window.crypto.randomUUID()
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Meta did not accept the WhatsApp message.');
      setMessageText('');
      setTemplateName('');
      setTemplateParameters('');
      setNotice('Meta accepted the message. Delivery status will update when its webhook arrives. Message ID: ' + payload.provider_message_id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The WhatsApp message could not be sent.');
    } finally {
      setSendBusy(false);
    }
  }

  return (
    <div className="whatsapp-cloud-layout">
      <section className="surface-card whatsapp-integration-card">
        <div className="section-heading">
          <div><h2>Official WhatsApp Business connection</h2><p className="muted">Connect a Meta WhatsApp Business Account. Commerce verifies the phone number and encrypts the access token server-side.</p></div>
          <span className={integration?.status === 'active' ? 'agent-status agent-status-approved' : 'agent-status'}>{integration?.status === 'active' ? 'Connected' : 'Not connected'}</span>
        </div>
        {integration ? <>
          <div className="whatsapp-connected-details">
            <strong>{integration.verified_name || 'WhatsApp Business'}</strong>
            <span>{integration.display_phone_number}</span>
            <small>WABA {integration.waba_id} · Phone ID {integration.phone_number_id}</small>
            <small>Last verified {new Date(integration.last_verified_at).toLocaleString()}</small>
          </div>
          {canConnect ? <button type="button" className="secondary-button" disabled={connectBusy} onClick={() => void disconnect()}>Disconnect number</button> : <p className="fine-print">Only workspace owners and admins can change this connection.</p>}
        </> : canConnect ? <form className="stack-form whatsapp-connect-form" onSubmit={connect}>
          <label>WhatsApp Business Account ID<input value={wabaId} onChange={event => setWabaId(event.target.value)} required maxLength={40} inputMode="numeric" /></label>
          <label>Phone number ID<input value={phoneNumberId} onChange={event => setPhoneNumberId(event.target.value)} required maxLength={40} inputMode="numeric" /></label>
          <label>Meta access token<input value={accessToken} onChange={event => setAccessToken(event.target.value)} required minLength={20} maxLength={4096} type="password" autoComplete="new-password" /></label>
          <button className="primary-button" type="submit" disabled={connectBusy}>{connectBusy ? 'Verifying with Meta…' : 'Verify and connect'}</button>
          <p className="fine-print">The Meta app, permissions, webhook URL and environment encryption key must be configured before connecting. The token is sent only to this server route and is never displayed again after saving.</p>
        </form> : <p className="muted">Ask a workspace owner or admin to connect the official WhatsApp Business number.</p>}
      </section>

      <section className="surface-card whatsapp-consent-card">
        <div className="section-heading"><div><h2>Contact and consent</h2><p className="muted">Record how a customer explicitly agreed to receive order updates or marketing. An inbound message alone is not marketing consent.</p></div></div>
        <form className="stack-form" onSubmit={saveConsent}>
          <label>International phone number<input value={contactPhone} onChange={event => setContactPhone(event.target.value)} required placeholder="+2348012345678" type="tel" /></label>
          <label>Contact name (optional)<input value={contactName} onChange={event => setContactName(event.target.value)} maxLength={120} /></label>
          <label className="whatsapp-consent-checkbox"><input type="checkbox" checked={orderOptIn} onChange={event => setOrderOptIn(event.target.checked)} disabled={globalOptOut} /> Customer agreed to receive order updates</label>
          <label className="whatsapp-consent-checkbox"><input type="checkbox" checked={marketingOptIn} onChange={event => setMarketingOptIn(event.target.checked)} disabled={globalOptOut} /> Customer agreed to receive marketing messages</label>
          <label>Consent source<select value={consentSource} onChange={event => setConsentSource(event.target.value)}><option value="written">Written consent</option><option value="web_checkout">Website checkout</option><option value="physical_store">Physical store</option><option value="whatsapp_keyword">Customer WhatsApp keyword</option><option value="imported">Imported consent record</option></select></label>
          <label>Consent evidence<textarea value={consentEvidence} onChange={event => setConsentEvidence(event.target.value)} maxLength={500} rows={3} placeholder="Record where and how the customer explicitly consented. Do not enter payment or identity secrets." /></label>
          <label className="whatsapp-consent-checkbox whatsapp-optout"><input type="checkbox" checked={globalOptOut} onChange={event => setGlobalOptOut(event.target.checked)} /> Customer asked to stop all WhatsApp messages</label>
          <button className="secondary-button" type="submit" disabled={consentBusy || !contactPhone.trim()}>{consentBusy ? 'Saving consent…' : globalOptOut ? 'Record opt-out' : 'Save contact and consent'}</button>
        </form>
      </section>

      <section className="surface-card whatsapp-send-card">
        <div className="section-heading"><div><h2>Send a WhatsApp message</h2><p className="muted">Free-form text is limited to the active customer service window. Business-initiated messages require purpose-specific consent and approved templates when the window is closed.</p></div></div>
        <form className="stack-form" onSubmit={sendMessage}>
          <label>Recipient<select value={selectedContact} onChange={event => setSelectedContact(event.target.value)} required>
            <option value="">Choose a contact</option>
            {contacts.map(contact => <option value={contact.id} key={contact.id}>{contact.display_name || contact.phone_e164} · {contact.phone_e164}{contact.opted_out_at ? ' · Opted out' : ''}</option>)}
          </select></label>
          <label>Message purpose<select value={purpose} onChange={event => setPurpose(event.target.value as typeof purpose)}><option value="service">Customer service reply</option><option value="order_update">Order update</option><option value="marketing">Marketing</option></select></label>
          <label>Approved template name (leave blank for free-form text inside the service window)<input value={templateName} onChange={event => setTemplateName(event.target.value)} maxLength={512} placeholder="order_update_v1" /></label>
          {templateName.trim() ? <>
            <label>Template language<input value={templateLanguage} onChange={event => setTemplateLanguage(event.target.value)} maxLength={8} placeholder="en" /></label>
            <label>Template body parameters (one value per line)<textarea value={templateParameters} onChange={event => setTemplateParameters(event.target.value)} rows={3} maxLength={2550} placeholder="Victor&#10;Order #1234" /></label>
          </> : <label>Message<input value={messageText} onChange={event => setMessageText(event.target.value)} maxLength={4096} required placeholder="Type a message for the customer…" /></label>}
          <button className="primary-button" type="submit" disabled={sendBusy || !integration || !selectedContact}>{sendBusy ? 'Sending through Meta…' : 'Send WhatsApp message'}</button>
        </form>
      </section>

      <section className="surface-card whatsapp-contacts-card">
        <div className="section-heading"><div><h2>Recent contacts</h2><p className="muted">{contacts.length} contacts visible in this workspace.</p></div></div>
        {contacts.length ? <div className="whatsapp-contact-list">{contacts.slice(0, 30).map(contact => <article key={contact.id}>
          <div><strong>{contact.display_name || contact.phone_e164}</strong><small>{contact.phone_e164}</small><small>Service window {serviceWindowOpen(contact.service_window_expires_at) ? 'open until ' + new Date(contact.service_window_expires_at!).toLocaleString() : 'closed'}</small></div>
          <div className="whatsapp-consent-status"><span>{contact.order_updates_opted_in ? 'Order updates: yes' : 'Order updates: no'}</span><span>{contact.marketing_opted_in ? 'Marketing: yes' : 'Marketing: no'}</span>{contact.opted_out_at ? <span className="agent-status agent-status-rejected">Global opt-out</span> : null}</div>
        </article>)}</div> : <div className="empty-state"><strong>No WhatsApp contacts</strong><p>Contacts will appear when customers message the connected number or your team records explicit consent.</p></div>}
      </section>

      {error ? <p className="notice-error" role="alert">{error}</p> : null}
      {notice ? <p className="notice-success" role="status">{notice}</p> : null}
    </div>
  );
}
