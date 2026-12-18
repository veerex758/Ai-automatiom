import { describe, expect, it } from 'vitest';
import { getCommerceAgentSystemPrompt, makeCommerceAgentIdempotencyKey, validateCommerceAgentResponse } from './commerce-agent';

const variantId = 'fa180000-0000-4000-8000-000000000601';
const locationId = 'fa180000-0000-4000-8000-000000000401';
const productId = 'fa180000-0000-4000-8000-000000000501';

describe('Commerce agent tool proposals', () => {
  it('accepts bounded price, stock and product-status proposals', () => {
    const result = validateCommerceAgentResponse({
      message: 'I found the relevant variant and prepared two changes for human review.',
      actions: [
        { tool_key: 'variant_price_update', arguments: { variant_id: variantId, price_minor: 12500, reason: 'Supplier cost changed this week' }, rationale: 'Update the price to reflect the new documented supplier cost.' },
        { tool_key: 'inventory_adjustment', arguments: { variant_id: variantId, location_id: locationId, delta: 5, reason: 'Verified cycle count correction' }, rationale: 'Add the five units confirmed by the latest physical count.' },
        { tool_key: 'product_status_update', arguments: { product_id: productId, status: 'archived' }, rationale: 'Archive the item because the merchant explicitly requested its removal.' }
      ]
    });

    expect(result?.actions).toHaveLength(3);
    expect(result?.actions[0].tool_key).toBe('variant_price_update');
  });

  it('rejects payment, customer, shipment and permission actions', () => {
    for (const tool_key of ['capture_payment', 'refund_payment', 'send_whatsapp', 'book_shipment', 'change_role']) {
      expect(validateCommerceAgentResponse({
        message: 'Proposed an action.',
        actions: [{ tool_key, arguments: {}, rationale: 'A rationale long enough for a proposal.' }]
      })).toBeNull();
    }
  });

  it('rejects invalid IDs, negative prices, zero stock adjustments and unsafe product states', () => {
    const invalid = [
      { tool_key: 'variant_price_update', arguments: { variant_id: 'not-a-uuid', price_minor: 10, reason: 'Update price after supplier review' }, rationale: 'Update this price based on the supplier note.' },
      { tool_key: 'variant_price_update', arguments: { variant_id: variantId, price_minor: -1, reason: 'Update price after supplier review' }, rationale: 'Update this price based on the supplier note.' },
      { tool_key: 'inventory_adjustment', arguments: { variant_id: variantId, location_id: locationId, delta: 0, reason: 'Cycle count found a stock difference' }, rationale: 'Correct stock after a verified cycle count.' },
      { tool_key: 'product_status_update', arguments: { product_id: productId, status: 'deleted' }, rationale: 'Remove the product from the live catalogue.' }
    ];
    for (const action of invalid) expect(validateCommerceAgentResponse({ message: 'Review required.', actions: [action] })).toBeNull();
  });

  it('rejects duplicate or excessive proposals and refuses empty model output', () => {
    const action = { tool_key: 'variant_price_update', arguments: { variant_id: variantId, price_minor: 12500, reason: 'Supplier cost changed this week' }, rationale: 'Update the price to reflect the new documented supplier cost.' };
    expect(validateCommerceAgentResponse({ message: 'Review this.', actions: [action, action] })).toBeNull();
    expect(validateCommerceAgentResponse({ message: 'Review this.', actions: Array.from({ length: 6 }, (_, index) => ({ ...action, arguments: { ...action.arguments, price_minor: 12000 + index } })) })).toBeNull();
    expect(validateCommerceAgentResponse({ message: ' ', actions: [] })).toBeNull();
  });

  it('creates stable idempotency keys for a retried request and isolates new requests', () => {
    const proposal = {
      tool_key: 'variant_price_update' as const,
      arguments: { variant_id: variantId, price_minor: 12500, reason: 'Supplier cost changed this week' },
      rationale: 'Update the price to reflect the new documented supplier cost.'
    };
    const first = makeCommerceAgentIdempotencyKey('actor-1', 'workspace-1', 'request-1', proposal);
    expect(first).toHaveLength(64);
    expect(makeCommerceAgentIdempotencyKey('actor-1', 'workspace-1', 'request-1', proposal)).toBe(first);
    expect(makeCommerceAgentIdempotencyKey('actor-1', 'workspace-1', 'request-2', proposal)).not.toBe(first);
    expect(makeCommerceAgentIdempotencyKey('actor-2', 'workspace-1', 'request-1', proposal)).not.toBe(first);
  });

  it('clearly instructs the model that actions are proposals and cannot bypass approval', () => {
    const prompt = getCommerceAgentSystemPrompt();
    expect(prompt).toContain('cannot execute actions');
    expect(prompt).toContain('human approval');
    expect(prompt).toContain('Never propose payment capture');
  });
});
