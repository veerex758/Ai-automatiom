import 'server-only';

import { hasPaystackWebhookSigningSecrets } from '@/lib/payments/signatures';

export type CommercePaymentProvider = 'paystack' | 'flutterwave';

/**
 * Payment initiation must remain disabled until the durable webhook worker
 * and its schedule have been deployed and verified for this environment.
 * This flag is an explicit operator-controlled activation gate.
 */
export function isCommercePaymentWorkerEnabled(): boolean {
  return process.env.COMMERCE_PAYMENT_WORKER_ENABLED === 'true';
}

/**
 * Returns the API secret only when both outbound API credentials and inbound
 * webhook verification material are configured for the same provider.
 * Call before creating orders or payment attempts to avoid orphan pending rows.
 */
export function getConfiguredPaymentProviderSecret(
  provider: CommercePaymentProvider
): string | null {
  if (provider === 'paystack') {
    const secret = process.env.PAYSTACK_SECRET_KEY;
    const webhookReady = hasPaystackWebhookSigningSecrets(process.env.PAYSTACK_WEBHOOK_SECRETS);
    return secret && webhookReady ? secret : null;
  }

  const secret = process.env.FLUTTERWAVE_SECRET_KEY;
  const webhookReady = Boolean(process.env.FLUTTERWAVE_WEBHOOK_SECRET_HASH);
  return secret && webhookReady ? secret : null;
}
