'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export default function SocialMessageComposer({ contactId }: { contactId: string }) {
  const router = useRouter();
  const [text,setText] = useState('');
  const [status,setStatus] = useState('');
  const [pending,setPending] = useState(false);
  const [idempotencyKey,setIdempotencyKey] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = text.trim();
    if (!message || pending) return;

    const key = idempotencyKey || crypto.randomUUID();
    setIdempotencyKey(key);
    setPending(true);
    setStatus('');
    try {
      const response = await fetch('/api/merchant/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          contact_id: contactId,
          purpose: 'service',
          text: message,
          idempotency_key: key
        })
      });
      const result: unknown = await response.json().catch(() => null);
      const errorMessage = result && typeof result === 'object' && 'error' in result
        && typeof (result as {error?: unknown}).error === 'string'
        ? (result as {error: string}).error
        : 'The message could not be confirmed. Check the conversation before trying again.';
      if (!response.ok) {
        setStatus(errorMessage);
        return;
      }
      setText('');
      setIdempotencyKey('');
      setStatus('Meta accepted the WhatsApp message. Delivery status will update from the signed webhook.');
      router.refresh();
    } catch {
      setStatus('The send outcome is unknown. Do not create a new message until you check the conversation.');
    } finally {
      setPending(false);
    }
  }

  return <section className="panel">
    <h2>Reply</h2>
    <form onSubmit={submit} className="social-message-form">
      <label htmlFor="social-reply">Message</label>
      <textarea id="social-reply" name="text" value={text} onChange={(event) => setText(event.target.value)}
        maxLength={4096} rows={3} required placeholder="Reply to this customer within the WhatsApp service window." />
      <p className="muted">Free-text replies are available within the 24-hour WhatsApp customer service window. Outside that window, an approved WhatsApp template and the required consent are needed.</p>
      <button type="submit" className="button button-primary" disabled={pending || text.trim().length === 0}>
        {pending ? 'Sending…' : 'Send WhatsApp reply'}
      </button>
      {status ? <p role="status">{status}</p> : null}
    </form>
  </section>;
}
