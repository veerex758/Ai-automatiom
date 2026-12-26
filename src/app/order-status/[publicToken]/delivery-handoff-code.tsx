'use client';

import { useState } from 'react';

type Props = { publicToken: string; shipmentId: string };
type HandoffResponse = { sent?: boolean; destination?: string; error?: string };

export default function DeliveryHandoffCode({ publicToken, shipmentId }: Props) {
  const [loading, setLoading] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [message, setMessage] = useState('');

  async function requestCode() {
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch('/api/storefront/delivery-handoff-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ public_token: publicToken, shipment_id: shipmentId })
      });
      const payload = await response.json() as HandoffResponse;
      if (!response.ok || payload.sent !== true || !payload.destination) {
        setMessage(payload.error ?? 'An SMS handoff code could not be sent.');
        return;
      }
      setSentTo(payload.destination);
    } catch {
      setMessage('The SMS handoff service could not be reached. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="surface-card delivery-handoff-code" aria-live="polite">
      <p className="eyebrow">SECURE DELIVERY HANDOFF</p>
      <h3>Verify your parcel at the door</h3>
      <p className="muted">Request a one-time code by SMS to the phone number saved for this delivery. Share the code with the courier or seller only after you have physically received the parcel.</p>
      {sentTo ? (
        <p className="notice-info">A handoff code was accepted by the SMS provider for delivery to {sentTo}. Check that phone for the six-digit code.</p>
      ) : (
        <button className="primary-button full-width" type="button" onClick={requestCode} disabled={loading}>
          {loading ? 'Sending SMS…' : 'Send handoff code by SMS'}
        </button>
      )}
      {message ? <p className="notice-error" role="alert">{message}</p> : null}
      <p className="fine-print">The code expires after 15 minutes. Five incorrect attempts lock it. The order page never displays the code itself.</p>
    </section>
  );
}
