'use client';

import { useState, type FormEvent } from 'react';

type Props = { publicToken: string };

export default function GuestPaymentRetry({ publicToken }: Props) {
  const [provider, setProvider] = useState<'paystack' | 'flutterwave'>('paystack');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function retry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError('');

    try {
      const response = await fetch('/api/storefront/checkout/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ public_token: publicToken, provider })
      });
      const result = await response.json().catch(() => ({})) as {
        checkout_url?: string;
        status_url?: string;
        pending?: boolean;
        error?: string;
      };

      if (result.checkout_url) {
        window.location.assign(result.checkout_url);
        return;
      }

      if (result.pending && result.status_url) {
        window.location.assign(result.status_url);
        return;
      }

      setError(result.error ?? 'The payment could not be retried. Please contact the store.');
    } catch {
      setError('We could not reach the payment service. Refresh this page before trying again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="guest-retry-form" onSubmit={retry}>
      <label>Try another payment provider
        <select value={provider} onChange={(event) => setProvider(event.target.value as 'paystack' | 'flutterwave')}>
          <option value="paystack">Paystack</option>
          <option value="flutterwave">Flutterwave</option>
        </select>
      </label>
      {error ? <p className="notice-error" role="alert">{error}</p> : null}
      <button className="primary-button full-width" type="submit" disabled={busy}>
        {busy ? 'Preparing payment…' : 'Retry payment'}
      </button>
    </form>
  );
}
