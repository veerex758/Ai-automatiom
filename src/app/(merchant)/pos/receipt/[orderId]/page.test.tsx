import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getMerchantContext: vi.fn(),
  notFound: vi.fn()
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  )
}));

vi.mock('next/navigation', () => ({
  notFound: mocks.notFound
}));

vi.mock('@/lib/merchant', () => ({
  getMerchantContext: mocks.getMerchantContext
}));

vi.mock('./print-button', () => ({
  default: () => <button type="button">Print receipt</button>
}));

import PosReceiptPage from './page';
import { formatMinorAmount } from '@/lib/money';

type OrderRecord = {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  currency: string;
  subtotal_minor: number;
  delivery_fee_minor: number;
  total_minor: number;
  created_at: string;
  commerce_order_items: Array<{
    id: string;
    title_snapshot: string;
    sku_snapshot: string | null;
    quantity: number;
    unit_price_minor: number;
  }>;
  commerce_payment_attempts: Array<{
    provider: string;
    status: string;
    cash_tendered_minor: number | null;
    cash_change_minor: number | null;
    created_at: string;
  }>;
};

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'order-1',
    order_number: 'POS-0001',
    status: 'completed',
    payment_status: 'paid',
    currency: 'NGN',
    subtotal_minor: 500000,
    delivery_fee_minor: 0,
    total_minor: 500000,
    created_at: '2026-12-13T10:00:00.000Z',
    commerce_order_items: [{
      id: 'line-1',
      title_snapshot: 'Everyday Trainers',
      sku_snapshot: 'TRAINERS-01',
      quantity: 2,
      unit_price_minor: 250000
    }],
    commerce_payment_attempts: [{
      provider: 'cash',
      status: 'succeeded',
      cash_tendered_minor: 600000,
      cash_change_minor: 100000,
      created_at: '2026-12-13T10:00:00.000Z'
    }],
    ...overrides
  };
}

function configureMerchantContext(options: {
  role?: 'owner' | 'admin' | 'manager' | 'staff';
  order?: OrderRecord | null;
} = {}) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn()
  };

  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue({
    data: options.order === undefined ? makeOrder() : options.order,
    error: null
  });

  const supabase = { from: vi.fn(() => query) };
  mocks.getMerchantContext.mockResolvedValue({
    supabase,
    workspace: { id: 'workspace-a', name: 'Northstar Retail' },
    role: options.role ?? 'owner'
  });

  return { query, supabase };
}

describe('POS receipt access and rendering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.notFound.mockImplementation(() => {
      throw new Error('NEXT_NOT_FOUND');
    });
  });

  it('renders persisted paid-sale snapshots and cash tender details', async () => {
    const { query, supabase } = configureMerchantContext();
    const element = await PosReceiptPage({
      params: Promise.resolve({ orderId: 'order-1' })
    });
    const html = renderToStaticMarkup(element);

    expect(supabase.from).toHaveBeenCalledWith('commerce_orders');
    expect(query.eq).toHaveBeenNthCalledWith(1, 'id', 'order-1');
    expect(query.eq).toHaveBeenNthCalledWith(2, 'workspace_id', 'workspace-a');
    expect(html).toContain('Northstar Retail');
    expect(html).toContain('Everyday Trainers');
    expect(html).toContain('PAID');
    expect(html).toContain('Cash received');
    expect(html).toContain('Change');
    expect(html).toContain(formatMinorAmount(600000, 'NGN'));
    expect(html).toContain(formatMinorAmount(100000, 'NGN'));

    const selectedColumns = query.select.mock.calls[0]?.[0] as string;
    expect(selectedColumns).not.toMatch(/address_line|recipient_name|phone|delivery_address/i);
  });

  it('shows a Nigerian delivery charge separately from the subtotal', async () => {
    configureMerchantContext({ order: makeOrder({
      subtotal_minor: 500000,
      delivery_fee_minor: 125000,
      total_minor: 625000
    }) });

    const element = await PosReceiptPage({
      params: Promise.resolve({ orderId: 'order-1' })
    });
    const html = renderToStaticMarkup(element);

    expect(html).toContain('Delivery');
    expect(html).toContain(formatMinorAmount(125000, 'NGN'));
    expect(html).toContain(formatMinorAmount(625000, 'NGN'));
  });

  it('shows pending bank transfers as pending rather than paid', async () => {
    const order = makeOrder({
      status: 'pending',
      payment_status: 'pending',
      commerce_payment_attempts: [{
        provider: 'bank_transfer',
        status: 'pending',
        cash_tendered_minor: null,
        cash_change_minor: null,
        created_at: '2026-12-13T10:00:00.000Z'
      }]
    });
    configureMerchantContext({ order });

    const element = await PosReceiptPage({
      params: Promise.resolve({ orderId: 'order-1' })
    });
    const html = renderToStaticMarkup(element);

    expect(html).toContain('PAYMENT PENDING');
    expect(html).toContain('bank transfer');
  });

  it('does not render a receipt for ordinary staff', async () => {
    configureMerchantContext({ role: 'staff' });

    await expect(PosReceiptPage({
      params: Promise.resolve({ orderId: 'order-1' })
    })).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mocks.notFound).toHaveBeenCalledOnce();
  });

  it('returns not found when the order is not visible in the current workspace', async () => {
    const { query } = configureMerchantContext({ order: null });

    await expect(PosReceiptPage({
      params: Promise.resolve({ orderId: 'order-from-another-workspace' })
    })).rejects.toThrow('NEXT_NOT_FOUND');

    expect(query.eq).toHaveBeenNthCalledWith(1, 'id', 'order-from-another-workspace');
    expect(query.eq).toHaveBeenNthCalledWith(2, 'workspace_id', 'workspace-a');
    expect(mocks.notFound).toHaveBeenCalledOnce();
  });
});
