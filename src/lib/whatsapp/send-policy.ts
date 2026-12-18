export type WhatsAppPurpose = 'service' | 'order_update' | 'marketing';

export type WhatsAppSendPolicyInput = {
  purpose: WhatsAppPurpose;
  orderUpdatesOptedIn: boolean;
  marketingOptedIn: boolean;
  optedOutAt: string | null;
  serviceWindowExpiresAt: string | null;
  templateName: string | null;
  now?: Date;
};

export type WhatsAppSendPolicyDecision = {
  allowed: boolean;
  requiresApprovedTemplate: boolean;
  reason: string;
};

export function evaluateWhatsAppSendPolicy(input: WhatsAppSendPolicyInput): WhatsAppSendPolicyDecision {
  const now = input.now ?? new Date();
  const expires = input.serviceWindowExpiresAt ? new Date(input.serviceWindowExpiresAt).getTime() : 0;
  const serviceWindowOpen = Number.isFinite(expires) && expires > now.getTime();
  const hasTemplate = Boolean(input.templateName?.trim());

  if (input.optedOutAt) {
    return { allowed: false, requiresApprovedTemplate: false, reason: 'This contact has opted out of WhatsApp messages.' };
  }

  if (input.purpose === 'service') {
    return serviceWindowOpen
      ? { allowed: true, requiresApprovedTemplate: false, reason: 'The customer service window is open.' }
      : { allowed: false, requiresApprovedTemplate: false, reason: 'Free-form service replies are only allowed within the active 24-hour customer service window.' };
  }

  if (input.purpose === 'order_update' && !input.orderUpdatesOptedIn) {
    return { allowed: false, requiresApprovedTemplate: false, reason: 'The customer has not opted in to order updates.' };
  }
  if (input.purpose === 'marketing' && !input.marketingOptedIn) {
    return { allowed: false, requiresApprovedTemplate: false, reason: 'The customer has not opted in to marketing messages.' };
  }

  if (!serviceWindowOpen && !hasTemplate) {
    return { allowed: false, requiresApprovedTemplate: true, reason: 'Outside the customer service window, an approved message template is required.' };
  }

  return {
    allowed: true,
    requiresApprovedTemplate: !serviceWindowOpen,
    reason: serviceWindowOpen
      ? 'The contact has opted in and the customer service window is open.'
      : 'The contact has opted in; use an approved WhatsApp template outside the service window.'
  };
}
