import { describe, expect, it } from 'vitest';
import { getCommerceAgentSystemPrompt, makeCommerceAgentIdempotencyKey, redactCommerceAgentSensitiveText, validateCommerceAgentResponse } from './commerce-agent';

const variantId = 'fa180000-0000-4000-8000-000000000601';
const locationId = 'fa180000-0000-4000-8000-000000000401';
const productId = 'fa180000-0000-4000-8000-000000000501';

describe('Commerce agent sensitive prompt redaction', () => {
  it('redacts provider secrets and bearer tokens before prompt persistence', () => {
    const result = redactCommerceAgentSensitiveText(
      'Paystack key sk_test_1234567890abcdef and webhook whsec_1234567890abcdef. Authorization: Bearer abcdefghijklmnopqrstuvwxyz1234567890'
    );
    expect(result.redacted).toBe(true);
    expect(result.text).not.toContain('sk_test_1234567890abcdef');
    expect(result.text).not.toContain('whsec_1234567890abcdef');
    expect(result.text).not.toContain('abcdefghijklmnopqrstuvwxyz1234567890');
    expect(result.text.match(/\[REDACTED/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('leaves ordinary operational prompts unchanged', () => {
    const prompt = 'Review inventory levels and prepare a Lagos delivery-rate proposal.';
    expect(redactCommerceAgentSensitiveText(prompt)).toEqual({ text: prompt, redacted: false });
  });
});

describe('Commerce agent tool proposals', () => {
  it('accepts bounded price, stock and product-status proposals with expected current values', () => {
    const result = validateCommerceAgentResponse({
      message: 'I prepared three changes for approval.',
      actions: [
        { tool_key: 'variant_price_update', arguments: { variant_id: variantId, expected_price_minor: 10000, price_minor: 12500, reason: 'Supplier cost changed this week' }, rationale: 'Change the variant price from 100.00 to 125.00 NGN.' },
        { tool_key: 'inventory_adjustment', arguments: { variant_id: variantId, location_id: locationId, expected_quantity_on_hand: 10, delta: 5, reason: 'Verified cycle count correction' }, rationale: 'Increase on-hand stock from 10 to 15 units after the confirmed count.' },
        { tool_key: 'product_status_update', arguments: { product_id: productId, expected_status: 'active', status: 'archived' }, rationale: 'Archive the item because the merchant explicitly requested its removal.' }
      ]
    });

    expect(result?.actions).toHaveLength(3);
    expect(result?.actions[0].tool_key).toBe('variant_price_update');
  });

  it('accepts a product creation proposal only with complete, bounded commercial details', () => {
    const result = validateCommerceAgentResponse({
      message: 'I prepared a private draft listing with the specified opening stock.',
      actions: [{
        tool_key: 'product_create',
        arguments: {
          title: 'Everyday cotton shirt',
          description: 'A versatile cotton shirt for everyday outfits.',
          sku: 'SHIRT-001',
          price_minor: 1250000,
          initial_stock: 12,
          location_id: locationId,
          status: 'draft',
          category_id: null
        },
        rationale: 'Create the requested draft listing at 12,500 NGN with 12 verified units in Main location.'
      }]
    });
    expect(result?.actions[0].tool_key).toBe('product_create');
    expect(result?.actions[0].arguments.status).toBe('draft');
  });

  it('accepts a full product update with the exact existing snapshot and proposed values', () => {
    const result = validateCommerceAgentResponse({
      message: 'I prepared the product update for approval.',
      actions: [{
        tool_key: 'product_update',
        arguments: {
          product_id: productId, variant_id: variantId,
          expected_title: 'Agent Test Product', expected_description: null, expected_status: 'active',
          expected_sku: 'AI-001', expected_price_minor: 10000, expected_category_id: null,
          title: 'Agent Test Product Plus', description: 'An updated product description.',
          status: 'active', sku: 'AI-001', price_minor: 10000, category_id: null
        },
        rationale: 'Change the product title and description while preserving its active status, SKU and price.'
      }]
    });
    expect(result?.actions).toHaveLength(1);
  });

  it('accepts product category assignment against an expected category snapshot', () => {
    const result = validateCommerceAgentResponse({
      message: 'I prepared a category assignment for approval.',
      actions: [{
        tool_key: 'product_category_assign',
        arguments: { product_id: productId, expected_category_id: null, category_id: 'fa180000-0000-4000-8000-000000000701' },
        rationale: 'Assign the product to the active Clothing category requested by the merchant.'
      }]
    });
    expect(result?.actions[0].tool_key).toBe('product_category_assign');
  });

  it('accepts category creation and category edits with an exact prior snapshot', () => {
    const created = validateCommerceAgentResponse({
      message: 'I prepared a new category for approval.',
      actions: [{
        tool_key: 'category_create',
        arguments: { name: 'Clothing', slug: 'clothing', parent_id: null, description: 'Clothing and apparel.', sort_order: 10 },
        rationale: 'Create the requested Clothing category as a top-level catalogue category.'
      }]
    });
    const updated = validateCommerceAgentResponse({
      message: 'I prepared the category rename for approval.',
      actions: [{
        tool_key: 'category_update',
        arguments: {
          category_id: 'fa180000-0000-4000-8000-000000000701',
          expected_category: { name: 'Clothing', slug: 'clothing', parent_id: null, description: null, sort_order: 10, is_active: true },
          name: 'Apparel', slug: 'apparel', parent_id: null, description: 'Clothing and accessories.', sort_order: 10, is_active: true
        },
        rationale: 'Rename Clothing to Apparel while retaining its position and active state.'
      }]
    });
    expect(created?.actions[0].tool_key).toBe('category_create');
    expect(updated?.actions[0].tool_key).toBe('category_update');
  });

  it('accepts delivery-rate changes only with a full existing-rate snapshot', () => {
    const result = validateCommerceAgentResponse({
      message: 'I prepared the Lagos delivery rate for approval.',
      actions: [{
        tool_key: 'delivery_rate_upsert',
        arguments: {
          store_id: 'fa180000-0000-4000-8000-000000000801',
          state: 'lagos',
          delivery_fee_minor: 185000,
          estimated_days_min: 2,
          estimated_days_max: 4,
          is_active: true,
          expected_rate: null
        },
        rationale: 'Set the Lagos delivery price and delivery window requested by the merchant.'
      }]
    });
    expect(result?.actions[0].tool_key).toBe('delivery_rate_upsert');
    expect(result?.actions[0].arguments.state).toBe('LAGOS');
  });

  it('accepts reorder-rule changes and requires a current-rule snapshot', () => {
    const result = validateCommerceAgentResponse({
      message: 'The reorder rule can be updated.',
      actions: [{
        tool_key: 'inventory_reorder_rule_upsert',
        arguments: {
          variant_id: variantId, location_id: locationId,
          reorder_point: 5, target_quantity: 20, lead_time_days: 7,
          preferred_supplier_name: 'Northstar Supplies', is_active: true,
          expected_rule: null
        },
        rationale: 'Create a reorder rule for this variant at Main location with a target stock of 20 units.'
      }]
    });
    expect(result?.actions[0].tool_key).toBe('inventory_reorder_rule_upsert');
  });

  it('rejects payment, customer, shipment, permission and credential actions', () => {
    for (const tool_key of [
      'capture_payment', 'refund_payment', 'send_whatsapp', 'book_shipment',
      'change_role', 'change_webhook_secret', 'change_payment_credentials', 'cancel_order'
    ]) {
      expect(validateCommerceAgentResponse({
        message: 'Proposed an action.',
        actions: [{ tool_key, arguments: {}, rationale: 'A rationale long enough for a proposal.' }]
      })).toBeNull();
    }
  });

  it('rejects stale or unsafe values and incomplete commerce actions', () => {
    const invalid = [
      { tool_key: 'variant_price_update', arguments: { variant_id: variantId, expected_price_minor: 10000, price_minor: -1, reason: 'Update price after supplier review' }, rationale: 'Update this price based on the supplier note.' },
      { tool_key: 'variant_price_update', arguments: { variant_id: variantId, expected_price_minor: 10000, price_minor: 10000, reason: 'Update price after supplier review' }, rationale: 'The proposed price does not change the current price.' },
      { tool_key: 'inventory_adjustment', arguments: { variant_id: variantId, location_id: locationId, expected_quantity_on_hand: 10, delta: -11, reason: 'Cycle count found a stock difference' }, rationale: 'Correct stock after a verified cycle count.' },
      { tool_key: 'product_status_update', arguments: { product_id: productId, expected_status: 'active', status: 'deleted' }, rationale: 'Remove the product from the live catalogue.' },
      { tool_key: 'product_create', arguments: { title: 'New item', description: null, sku: null, price_minor: -100, initial_stock: 0, location_id: locationId, status: 'draft', category_id: null }, rationale: 'Create a new product with a price from the merchant.' },
      { tool_key: 'delivery_rate_upsert', arguments: { store_id: 'fa180000-0000-4000-8000-000000000801', state: 'Atlantis', delivery_fee_minor: 10000, estimated_days_min: 4, estimated_days_max: 2, is_active: true, expected_rate: null }, rationale: 'Set a delivery fee and estimated delivery window for the selected state.' },
      { tool_key: 'product_update', arguments: { product_id: productId, variant_id: variantId, expected_title: 'x'.repeat(201), expected_description: null, expected_status: 'active', expected_sku: 'AI-001', expected_price_minor: 10000, title: 'New title', description: null, status: 'active', sku: 'AI-001', price_minor: 10000 }, rationale: 'Update the product using a bounded state snapshot.' },
      { tool_key: 'inventory_reorder_rule_upsert', arguments: { variant_id: variantId, location_id: locationId, reorder_point: 15, target_quantity: 10, lead_time_days: 7, preferred_supplier_name: null, is_active: true, expected_rule: null }, rationale: 'Set a stock rule with the target above the reorder point.' }
    ];
    for (const action of invalid) expect(validateCommerceAgentResponse({ message: 'Review required.', actions: [action] })).toBeNull();
  });

  it('rejects duplicate or excessive proposals and refuses empty model output', () => {
    const action = { tool_key: 'variant_price_update', arguments: { variant_id: variantId, expected_price_minor: 10000, price_minor: 12500, reason: 'Supplier cost changed this week' }, rationale: 'Update the price to reflect the new documented supplier cost.' };
    expect(validateCommerceAgentResponse({ message: 'Review this.', actions: [action, action] })).toBeNull();
    expect(validateCommerceAgentResponse({ message: 'Review this.', actions: Array.from({ length: 6 }, (_, index) => ({ ...action, arguments: { ...action.arguments, price_minor: 12000 + index } })) })).toBeNull();
    expect(validateCommerceAgentResponse({ message: ' ', actions: [] })).toBeNull();
  });

  it('creates stable idempotency keys for a retried request and isolates new requests', () => {
    const proposal = {
      tool_key: 'variant_price_update' as const,
      arguments: { variant_id: variantId, expected_price_minor: 10000, price_minor: 12500, reason: 'Supplier cost changed this week' },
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
    expect(prompt).toContain('product_create');
    expect(prompt).toContain('inventory_reorder_rule_upsert');
    expect(prompt).toContain('expected_rule');
    expect(prompt).toContain('product_category_assign');
    expect(prompt).toContain('category_create');
    expect(prompt).toContain('category_update');
    expect(prompt).toContain('delivery_rate_upsert');
    expect(prompt.toLowerCase()).toContain('payment readiness is boolean-only');
  });
});
