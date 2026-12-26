import { beforeEach, describe, expect, it, vi } from 'vitest';

// The adapter is server-only in production; mock the Next.js marker in Node unit tests.
vi.mock('server-only', () => ({}));
import {
  createShipbubbleClient,
  mapShipbubbleRateAmounts,
  mapShipbubbleShipmentStatus,
  ShipbubbleApiError,
  type ShipbubbleRateRequest
} from './shipbubble';

const apiKey = 'sb_sandbox_test_key';

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

describe('Shipbubble API client', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('requires a server-side sandbox or live API key', () => {
    expect(() => createShipbubbleClient({ apiKey: '' })).toThrow(/API key is not configured/);
    expect(() => createShipbubbleClient({ apiKey: 'not-a-shipbubble-key' })).toThrow(/API key is not configured/);
  });

  it('validates an address using the provider address API and returns its opaque address code', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      status: 'success',
      data: {
        address_code: 98794022,
        formatted_address: '15 Babatunde Jose St, Victoria Island, Lagos',
        country: 'Nigeria',
        country_code: 'NG',
        city: 'Lagos',
        state: 'Lagos'
      }
    })) as unknown as typeof fetch;
    const client = createShipbubbleClient({ apiKey, fetcher });

    const result = await client.validateAddress({
      name: '  Test Buyer ',
      email: 'buyer@example.com',
      phone: '+2348012345678',
      address: '15 Babatunde Jose Street, Lagos',
      latitude: 6.4281,
      longitude: 3.4219
    });

    expect(result.address_code).toBe(98794022);
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.shipbubble.com/v1/shipping/address/validate',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        headers: expect.objectContaining({ Authorization: `Bearer ${apiKey}` }),
        body: JSON.stringify({
          name: 'Test Buyer',
          email: 'buyer@example.com',
          phone: '+2348012345678',
          address: '15 Babatunde Jose Street, Lagos',
          latitude: 6.4281,
          longitude: 3.4219
        })
      })
    );
  });

  it('maps a Nigerian delivery quote to the documented request fields', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      status: 'success',
      data: {
        request_token: 'quote-token',
        couriers: [{
          courier_id: 1,
          courier_name: 'Courier One',
          service_code: 'courier-one',
          service_type: 'pickup',
          rate_card_amount: 3500,
          rate_card_currency: 'NGN',
          total: 3500,
          currency: 'NGN'
        }]
      }
    })) as unknown as typeof fetch;
    const client = createShipbubbleClient({ apiKey, fetcher });
    const input: ShipbubbleRateRequest = {
      sender_address_code: 1001,
      receiver_address_code: 2002,
      pickup_date: '2026-12-18',
      category_id: 3,
      package_items: [{
        name: 'Sneakers',
        description: 'Pair of shoes',
        unit_weight_kg: 1.2,
        unit_amount_naira: 25000,
        quantity: 1
      }],
      package_dimension_cm: { length: 30, width: 20, height: 12 },
      service_type: 'pickup',
      delivery_instructions: 'Call on arrival'
    };

    const rates = await client.fetchRates(input);
    expect(rates.request_token).toBe('quote-token');
    expect(rates.couriers).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.shipbubble.com/v1/shipping/fetch_rates',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          sender_address_code: 1001,
          reciever_address_code: 2002,
          pickup_date: '2026-12-18',
          category_id: 3,
          package_items: [{
            name: 'Sneakers',
            description: 'Pair of shoes',
            unit_weight: '1.2',
            unit_amount: '25000',
            quantity: '1'
          }],
          package_dimension: { length: 30, width: 20, height: 12 },
          service_type: 'pickup',
          delivery_instructions: 'Call on arrival'
        })
      })
    );
  });

  it('keeps the customer rate and provider wallet charge separate in NGN kobo', () => {
    expect(mapShipbubbleRateAmounts({
      rate_card_amount: 1830,
      rate_card_currency: 'NGN',
      total: 400,
      currency: 'NGN'
    })).toEqual({
      customerPriceMinor: 183000,
      providerChargeMinor: 40000
    });
    expect(() => mapShipbubbleRateAmounts({
      rate_card_amount: 100,
      rate_card_currency: 'USD',
      total: 100,
      currency: 'USD'
    })).toThrow(/Only NGN/);
  });

  it('creates a shipment only after receiving the selected rate data from its caller', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      status: 'success',
      data: {
        order_id: 'SB-ORDER-123',
        status: 'pending',
        tracking_url: 'https://tracking.example.test/SB-ORDER-123',
        courier: { name: 'Courier One', tracking_code: 'TRACK-123' }
      }
    })) as unknown as typeof fetch;
    const client = createShipbubbleClient({ apiKey, fetcher });

    const result = await client.createShipment({
      request_token: 'quote-token',
      service_code: 'courier-one',
      courier_id: 1
    });

    expect(result.order_id).toBe('SB-ORDER-123');
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.shipbubble.com/v1/shipping/labels',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          request_token: 'quote-token',
          service_code: 'courier-one',
          courier_id: 1
        })
      })
    );
  });

  it('loads provider package categories and package dimensions for merchant product setup', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        status: 'success',
        data: [
          { category_id: 90097994, category: 'Accessories' },
          { category_id: 3035980, category: 'Electronics' }
        ]
      }))
      .mockResolvedValueOnce(jsonResponse({
        status: 'success',
        data: [{
          box_size_id: 27459899,
          name: 'tiny box',
          height: 2,
          width: 5,
          length: 5,
          max_weight: 5
        }]
      })) as unknown as typeof fetch;
    const client = createShipbubbleClient({ apiKey, fetcher });

    await expect(client.listPackageCategories()).resolves.toHaveLength(2);
    await expect(client.listPackageDimensions()).resolves.toMatchObject([
      { box_size_id: 27459899, max_weight: 5 }
    ]);
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      'https://api.shipbubble.com/v1/shipping/labels/categories',
      expect.objectContaining({ method: 'GET' })
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      'https://api.shipbubble.com/v1/shipping/labels/boxes',
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('retrieves paginated shipment statuses for server-side reconciliation', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      status: 'success',
      data: {
        results: [{
          order_id: 'SB-ORDER-123',
          status: 'in_transit',
          tracking_url: 'https://tracking.example.test/SB-ORDER-123',
          courier: { name: 'Courier One', tracking_code: 'TRACK-123' },
          package_status: [{ status: 'In transit', datetime: '2026-12-16 08:00:00' }]
        }],
        pagination: { current: 2, perPage: 25, previous: 1, next: 3, total: 60 }
      }
    })) as unknown as typeof fetch;
    const client = createShipbubbleClient({ apiKey, fetcher });

    const page = await client.listShipments({ page: 2, perPage: 25 });

    expect(page.results[0]?.status).toBe('in_transit');
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.shipbubble.com/v1/shipping/labels?Page=2&PerPage=25',
      expect.objectContaining({ method: 'GET', cache: 'no-store' })
    );
  });

  it('normalizes documented Shipbubble shipment states and ignores unknown values', () => {
    expect(mapShipbubbleShipmentStatus('pending')).toBe('booked');
    expect(mapShipbubbleShipmentStatus('confirmed')).toBe('booked');
    expect(mapShipbubbleShipmentStatus('picked_up')).toBe('picked_up');
    expect(mapShipbubbleShipmentStatus('in_transit')).toBe('in_transit');
    expect(mapShipbubbleShipmentStatus('completed')).toBe('delivered');
    expect(mapShipbubbleShipmentStatus('cancelled')).toBe('cancelled');
    expect(mapShipbubbleShipmentStatus('unrecognized-provider-state')).toBeNull();
  });

  it('rejects invalid shipment list pagination before making a provider request', async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    const client = createShipbubbleClient({ apiKey, fetcher });

    await expect(client.listShipments({ page: 0 })).rejects.toThrow(/page must be/);
    await expect(client.listShipments({ perPage: 101 })).rejects.toThrow(/perPage must be/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects invalid package data before making a provider request', async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    const client = createShipbubbleClient({ apiKey, fetcher });
    const invalid: ShipbubbleRateRequest = {
      sender_address_code: 1001,
      receiver_address_code: 2002,
      pickup_date: 'tomorrow',
      category_id: 3,
      package_items: [{
        name: 'Item',
        description: 'Description',
        unit_weight_kg: 0,
        unit_amount_naira: 1000,
        quantity: 1
      }],
      package_dimension_cm: { length: 10, width: 10, height: 10 }
    };

    await expect(client.fetchRates(invalid)).rejects.toThrow(/pickup_date/);
    await expect(client.fetchRates({
      ...invalid,
      pickup_date: '2026-02-31',
      package_items: [{
        name: 'Item',
        description: 'Description',
        unit_weight_kg: 0.5,
        unit_amount_naira: 1000,
        quantity: 1
      }]
    })).rejects.toThrow(/real calendar date/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('fails closed on provider errors without returning provider payloads or credentials', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      status: 'failed',
      message: 'Account blocked with private diagnostic details',
      errors: ['private provider detail']
    }, 401)) as unknown as typeof fetch;
    const client = createShipbubbleClient({ apiKey, fetcher });

    await expect(client.validateAddress({
      name: 'Test Buyer',
      email: 'buyer@example.com',
      phone: '+2348012345678',
      address: 'Lagos, Nigeria'
    })).rejects.toMatchObject({
      name: 'ShipbubbleApiError',
      statusCode: 401,
      providerCode: 'http_error'
    });

    try {
      await client.validateAddress({
        name: 'Test Buyer',
        email: 'buyer@example.com',
        phone: '+2348012345678',
        address: 'Lagos, Nigeria'
      });
    } catch (error) {
      expect(error).toBeInstanceOf(ShipbubbleApiError);
      expect((error as Error).message).not.toContain('private');
      expect((error as Error).message).not.toContain(apiKey);
    }
  });

  it('rejects an incomplete successful provider response', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      status: 'success',
      data: { request_token: 'missing-couriers' }
    })) as unknown as typeof fetch;
    const client = createShipbubbleClient({ apiKey, fetcher });

    await expect(client.fetchRates({
      sender_address_code: 1001,
      receiver_address_code: 2002,
      pickup_date: '2026-12-18',
      category_id: 3,
      package_items: [{
        name: 'Item',
        description: 'Description',
        unit_weight_kg: 0.5,
        unit_amount_naira: 1000,
        quantity: 1
      }],
      package_dimension_cm: { length: 10, width: 10, height: 10 }
    })).rejects.toThrow(/incomplete rate response/);
  });
});
