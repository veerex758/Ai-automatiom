import { describe, expect, it } from 'vitest';
import { buildMerchantAnalytics, type AnalyticsOrder } from './merchant-analytics';

const now = new Date('2026-12-18T00:00:00.000Z');
const order = (overrides: Partial<AnalyticsOrder>): AnalyticsOrder => ({
  id: 'order-1', customer_id: 'customer-1', channel_id: 'channel-1', status: 'confirmed',
  payment_status: 'paid', currency: 'NGN', total_minor: 10000,
  created_at: '2026-12-17T12:00:00.000Z',
  commerce_sales_channels: { display_name: 'Online store' },
  ...overrides
});

describe('merchant analytics aggregation', () => {
  it('compares paid revenue, orders and average order value across two 30-day periods', () => {
    const rows = [
      order({ id: 'current-1', customer_id: 'customer-1', total_minor: 12000 }),
      order({ id: 'current-2', customer_id: 'customer-1', total_minor: 8000, created_at: '2026-12-16T12:00:00.000Z', channel_id: 'channel-2', commerce_sales_channels: { display_name: 'POS' } }),
      order({ id: 'previous-1', customer_id: 'customer-2', total_minor: 10000, created_at: '2026-10-20T12:00:00.000Z' }),
      order({ id: 'unpaid', payment_status: 'pending', total_minor: 50000 }),
      order({ id: 'other-currency', currency: 'USD', total_minor: 99000 })
    ];
    const analytics = buildMerchantAnalytics(rows, [], 'NGN', now);

    expect(analytics.current.revenueMinor).toBe(20000);
    expect(analytics.current.paidOrders).toBe(2);
    expect(analytics.current.averageOrderMinor).toBe(10000);
    expect(analytics.current.repeatCustomers).toBe(1);
    expect(analytics.previous.revenueMinor).toBe(10000);
    expect(analytics.revenueChangePercent).toBe(100);
    expect(analytics.channels.map((channel) => channel.name)).toEqual(['Online store', 'POS']);
    expect(analytics.dailyRevenue).toHaveLength(30);
  });

  it('counts cancelled orders but never includes them in paid revenue', () => {
    const analytics = buildMerchantAnalytics([
      order({ id: 'paid', total_minor: 10000 }),
      order({ id: 'cancelled', status: 'cancelled', payment_status: 'failed', created_at: '2026-12-16T00:00:00.000Z' }),
      order({ id: 'not-current', created_at: '2026-11-10T00:00:00.000Z' })
    ], [], 'NGN', now);

    expect(analytics.current.revenueMinor).toBe(10000);
    expect(analytics.current.cancelledOrders).toBe(1);
    expect(analytics.current.cancellationRate).toBe(0.5);
  });

  it('ranks top products only from paid orders in the current period', () => {
    const rows = [order({ id: 'paid' }), order({ id: 'unpaid', payment_status: 'pending' })];
    const analytics = buildMerchantAnalytics(rows, [
      { order_id: 'paid', title_snapshot: 'Trainers', quantity: 2, unit_price_minor: 5000 },
      { order_id: 'unpaid', title_snapshot: 'Laptop', quantity: 1, unit_price_minor: 150000 }
    ], 'NGN', now);

    expect(analytics.topProducts).toEqual([{ title: 'Trainers', revenueMinor: 10000, units: 2 }]);
  });

  it('does not invent a percentage change when the previous period had no sales', () => {
    const analytics = buildMerchantAnalytics([order({ total_minor: 10000 })], [], 'NGN', now);
    expect(analytics.revenueChangePercent).toBeNull();
  });
});
