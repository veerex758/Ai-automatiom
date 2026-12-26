import { describe, expect, it } from 'vitest';
import { evaluateWhatsAppSendPolicy } from './send-policy';

const now = new Date('2026-12-18T12:00:00.000Z');
const base = {
  orderUpdatesOptedIn: true,
  marketingOptedIn: true,
  optedOutAt: null,
  serviceWindowExpiresAt: '2026-12-18T18:00:00.000Z',
  templateName: null,
  now
};

describe('WhatsApp send eligibility policy', () => {
  it('allows a customer-service reply only during the open 24-hour service window', () => {
    expect(evaluateWhatsAppSendPolicy({ ...base, purpose: 'service' }).allowed).toBe(true);
    expect(evaluateWhatsAppSendPolicy({ ...base, purpose: 'service', serviceWindowExpiresAt: '2026-12-18T11:59:59.000Z' }).allowed).toBe(false);
  });

  it('requires the correct purpose-specific opt-in', () => {
    expect(evaluateWhatsAppSendPolicy({ ...base, purpose: 'order_update', orderUpdatesOptedIn: false }).allowed).toBe(false);
    expect(evaluateWhatsAppSendPolicy({ ...base, purpose: 'marketing', marketingOptedIn: false }).allowed).toBe(false);
    expect(evaluateWhatsAppSendPolicy({ ...base, purpose: 'order_update' }).allowed).toBe(true);
  });

  it('requires an approved template outside the service window after opt-in', () => {
    const outside = { ...base, serviceWindowExpiresAt: '2026-12-17T10:00:00.000Z' };
    expect(evaluateWhatsAppSendPolicy({ ...outside, purpose: 'order_update' })).toMatchObject({ allowed: false, requiresApprovedTemplate: true });
    expect(evaluateWhatsAppSendPolicy({ ...outside, purpose: 'order_update', templateName: 'order_update_v1' })).toMatchObject({ allowed: true, requiresApprovedTemplate: true });
  });

  it('honours global opt-out even when a service window is open', () => {
    expect(evaluateWhatsAppSendPolicy({ ...base, purpose: 'service', optedOutAt: '2026-12-18T11:00:00.000Z' }).allowed).toBe(false);
    expect(evaluateWhatsAppSendPolicy({ ...base, purpose: 'marketing', optedOutAt: '2026-12-18T11:00:00.000Z' }).allowed).toBe(false);
  });
});
