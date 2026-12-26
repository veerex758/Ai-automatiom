export type AnalyticsOrder = {
  id: string;
  customer_id: string | null;
  channel_id: string | null;
  status: string;
  payment_status: string;
  currency: string;
  total_minor: number;
  created_at: string;
  commerce_sales_channels?: { display_name?: string | null } | Array<{ display_name?: string | null }> | null;
};

export type AnalyticsOrderItem = {
  order_id: string;
  title_snapshot: string;
  quantity: number;
  unit_price_minor: number;
};

export type MerchantAnalytics = {
  currency: string;
  current: { revenueMinor: number; paidOrders: number; averageOrderMinor: number; cancelledOrders: number; cancellationRate: number; repeatCustomers: number };
  previous: { revenueMinor: number; paidOrders: number; averageOrderMinor: number };
  revenueChangePercent: number | null;
  dailyRevenue: Array<{ date: string; revenueMinor: number; orderCount: number }>;
  channels: Array<{ name: string; revenueMinor: number; paidOrders: number }>;
  topProducts: Array<{ title: string; revenueMinor: number; units: number }>;
};

function safeMinor(value: number): number {
  return Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
}

function channelName(order: AnalyticsOrder): string {
  const relation = order.commerce_sales_channels;
  const name = Array.isArray(relation) ? relation[0]?.display_name : relation?.display_name;
  return name?.trim() || 'Other channels';
}

function dateKey(value: string): string | null {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

export function buildMerchantAnalytics(
  orders: AnalyticsOrder[],
  items: AnalyticsOrderItem[],
  currency: string,
  now = new Date()
): MerchantAnalytics {
  const end = now.getTime();
  const currentStart = end - 30 * 24 * 60 * 60 * 1000;
  const previousStart = end - 60 * 24 * 60 * 60 * 1000;
  const inWindow = (order: AnalyticsOrder, start: number) => {
    const timestamp = new Date(order.created_at).getTime();
    return Number.isFinite(timestamp) && timestamp >= start && timestamp < end;
  };
  const currentOrders = orders.filter((order) => inWindow(order, currentStart));
  const previousOrders = orders.filter((order) => inWindow(order, previousStart) && !inWindow(order, currentStart));
  const sameCurrency = (order: AnalyticsOrder) => order.currency.toUpperCase() === currency.toUpperCase();
  const currentPaid = currentOrders.filter((order) => order.payment_status === 'paid' && sameCurrency(order));
  const previousPaid = previousOrders.filter((order) => order.payment_status === 'paid' && sameCurrency(order));
  const revenue = (rows: AnalyticsOrder[]) => rows.reduce((total, order) => total + safeMinor(order.total_minor), 0);
  const currentRevenue = revenue(currentPaid);
  const previousRevenue = revenue(previousPaid);
  const cancelledOrders = currentOrders.filter((order) => order.status === 'cancelled').length;
  const customerOrderCounts = new Map<string, number>();
  for (const order of currentPaid) {
    if (order.customer_id) customerOrderCounts.set(order.customer_id, (customerOrderCounts.get(order.customer_id) ?? 0) + 1);
  }

  const daily = new Map<string, { revenueMinor: number; orderCount: number }>();
  const channelMap = new Map<string, { revenueMinor: number; paidOrders: number }>();
  for (const order of currentPaid) {
    const key = dateKey(order.created_at);
    if (key) {
      const row = daily.get(key) ?? { revenueMinor: 0, orderCount: 0 };
      row.revenueMinor += safeMinor(order.total_minor);
      row.orderCount += 1;
      daily.set(key, row);
    }
    const name = channelName(order);
    const channel = channelMap.get(name) ?? { revenueMinor: 0, paidOrders: 0 };
    channel.revenueMinor += safeMinor(order.total_minor);
    channel.paidOrders += 1;
    channelMap.set(name, channel);
  }

  const paidOrderIds = new Set(currentPaid.map((order) => order.id));
  const productMap = new Map<string, { revenueMinor: number; units: number }>();
  for (const item of items) {
    if (!paidOrderIds.has(item.order_id)) continue;
    const name = item.title_snapshot.trim() || 'Unnamed product';
    const row = productMap.get(name) ?? { revenueMinor: 0, units: 0 };
    row.revenueMinor += safeMinor(item.unit_price_minor) * Math.max(0, Math.floor(Number(item.quantity) || 0));
    row.units += Math.max(0, Math.floor(Number(item.quantity) || 0));
    productMap.set(name, row);
  }

  const average = (amount: number, count: number) => count > 0 ? Math.round(amount / count) : 0;
  const days: MerchantAnalytics['dailyRevenue'] = [];
  for (let offset = 29; offset >= 0; offset -= 1) {
    const date = new Date(end - offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const value = daily.get(date) ?? { revenueMinor: 0, orderCount: 0 };
    days.push({ date, ...value });
  }

  return {
    currency: currency.toUpperCase(),
    current: {
      revenueMinor: currentRevenue,
      paidOrders: currentPaid.length,
      averageOrderMinor: average(currentRevenue, currentPaid.length),
      cancelledOrders,
      cancellationRate: currentOrders.length ? cancelledOrders / currentOrders.length : 0,
      repeatCustomers: Array.from(customerOrderCounts.values()).filter((count) => count > 1).length
    },
    previous: {
      revenueMinor: previousRevenue,
      paidOrders: previousPaid.length,
      averageOrderMinor: average(previousRevenue, previousPaid.length)
    },
    revenueChangePercent: previousRevenue > 0 ? ((currentRevenue - previousRevenue) / previousRevenue) * 100 : null,
    dailyRevenue: days,
    channels: Array.from(channelMap, ([name, values]) => ({ name, ...values })).sort((a, b) => b.revenueMinor - a.revenueMinor),
    topProducts: Array.from(productMap, ([title, values]) => ({ title, ...values })).sort((a, b) => b.revenueMinor - a.revenueMinor).slice(0, 5)
  };
}
