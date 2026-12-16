'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import {
  createShipbubbleClient,
  mapShipbubbleRateAmounts,
  type ShipbubbleCourierRate
} from '@/lib/logistics/shipbubble';

function field(formData: FormData, name: string): string {
  return String(formData.get(name) ?? '').trim();
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function positiveNumber(value: string, max: number): number | null {
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= max ? parsed : null;
}

function validPickupDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(parsed.getTime())
    && parsed.toISOString().slice(0, 10) === value
    && value >= new Date().toISOString().slice(0, 10);
}

function safeQuoteOptions(rates: ShipbubbleCourierRate[]) {
  return rates
    .filter((rate) =>
      rate.rate_card_currency === 'NGN'
      && rate.currency === 'NGN'
      && String(rate.courier_id).trim().length > 0
      && rate.courier_name.trim().length >= 2
      && rate.service_code.trim().length > 0
    )
    .slice(0, 20)
    .map((rate) => {
      const amounts = mapShipbubbleRateAmounts(rate);
      return {
        courier_id: String(rate.courier_id).trim(),
        courier_name: rate.courier_name.trim().slice(0, 120),
        service_code: rate.service_code.trim().slice(0, 120),
        service_type: rate.service_type,
        customer_price_minor: amounts.customerPriceMinor,
        provider_charge_minor: amounts.providerChargeMinor,
        currency: 'NGN',
        pickup_eta: rate.pickup_eta ?? null,
        delivery_eta: rate.delivery_eta ?? null
      };
    });
}

export async function requestOrderShipmentQuoteAction(formData: FormData) {
  const { supabase, workspace, user, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/orders?shipping=permission');

  const orderId = field(formData, 'order_id');
  const receiverEmail = field(formData, 'receiver_email').toLowerCase();
  const senderName = field(formData, 'sender_name');
  const senderEmail = field(formData, 'sender_email').toLowerCase() || (user.email ?? '').toLowerCase();
  const senderPhone = field(formData, 'sender_phone').replace(/[\s().-]/g, '');
  const senderAddress = field(formData, 'sender_address');
  const senderCity = field(formData, 'sender_city');
  const senderState = field(formData, 'sender_state');
  const pickupDate = field(formData, 'pickup_date');
  const categoryId = Number.parseInt(field(formData, 'category_id'), 10);
  const weightKg = positiveNumber(field(formData, 'weight_kg'), 1000);
  const length = positiveNumber(field(formData, 'length_cm'), 300);
  const width = positiveNumber(field(formData, 'width_cm'), 300);
  const height = positiveNumber(field(formData, 'height_cm'), 300);

  if (!uuidPattern.test(orderId)
    || (receiverEmail && (!emailPattern.test(receiverEmail) || receiverEmail.length > 254))
    || senderName.length < 2 || senderName.length > 120
    || !emailPattern.test(senderEmail) || senderEmail.length > 254
    || !/^\+[1-9]\d{7,14}$/.test(senderPhone)
    || senderAddress.length < 5 || senderAddress.length > 180
    || senderCity.length < 2 || senderCity.length > 80
    || senderState.length < 2 || senderState.length > 40
    || !validPickupDate(pickupDate)
    || !Number.isSafeInteger(categoryId) || categoryId <= 0
    || weightKg === null || length === null || width === null || height === null) {
    redirect('/orders?shipping=invalid');
  }

  const { data: order, error: orderError } = await supabase
    .from('commerce_orders')
    .select('id,order_number,status,payment_status,currency,subtotal_minor,commerce_order_addresses(recipient_name,phone,address_line1,address_line2,city,region,postal_code),commerce_customers(email)')
    .eq('id', orderId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  const address = Array.isArray(order?.commerce_order_addresses)
    ? order.commerce_order_addresses[0]
    : order?.commerce_order_addresses;
  const customer = Array.isArray(order?.commerce_customers)
    ? order.commerce_customers[0]
    : order?.commerce_customers;

  if (orderError || !order || order.payment_status !== 'paid'
    || order.status === 'cancelled' || order.status === 'fulfilled'
    || order.currency !== 'NGN' || !address) {
    redirect('/orders?shipping=order_not_ready');
  }

  const recipientEmail = (receiverEmail || customer?.email || '').toLowerCase();
  if (!emailPattern.test(recipientEmail) || recipientEmail.length > 254) {
    redirect('/orders?shipping=receiver_email');
  }

  const { data: items, error: itemsError } = await supabase
    .from('commerce_order_items')
    .select('variant_id,title_snapshot,quantity')
    .eq('workspace_id', workspace.id)
    .eq('order_id', orderId);

  if (itemsError || !items?.length) redirect('/orders?shipping=items');

  const variantIds = [...new Set(items.map((item) => item.variant_id))];
  const { data: dropshipImports, error: dropshipError } = await supabase
    .from('commerce_dropship_imports')
    .select('reseller_variant_id')
    .eq('reseller_workspace_id', workspace.id)
    .in('reseller_variant_id', variantIds);

  if (dropshipError) redirect('/orders?shipping=source_check');
  if (dropshipImports?.length) redirect('/orders?shipping=dropship_supplier_pickup');

  let shipmentId: string | null = null;
  try {
    const client = createShipbubbleClient();
    const categories = await client.listPackageCategories();
    if (!categories.some((category) => category.category_id === categoryId)) {
      throw new Error('Selected parcel category is no longer available.');
    }

    const senderAddressText = [senderAddress, senderCity, senderState, 'Nigeria'].join(', ');
    const receiverAddressText = [
      address.address_line1,
      address.address_line2,
      address.city,
      address.region,
      address.postal_code,
      'Nigeria'
    ].filter(Boolean).join(', ');

    const [sender, receiver] = await Promise.all([
      client.validateAddress({
        name: senderName,
        email: senderEmail,
        phone: senderPhone,
        address: senderAddressText
      }),
      client.validateAddress({
        name: address.recipient_name,
        email: recipientEmail,
        phone: address.phone,
        address: receiverAddressText
      })
    ]);

    if (sender.country_code !== 'NG' || receiver.country_code !== 'NG') {
      throw new Error('Only Nigeria-based courier addresses are supported.');
    }

    const itemSummary = items
      .map((item) => item.title_snapshot + ' × ' + item.quantity)
      .join(', ')
      .slice(0, 240);
    const declaredValueNaira = Number(order.subtotal_minor) / 100;
    if (!Number.isSafeInteger(Math.round(Number(order.subtotal_minor)))
      || !Number.isFinite(declaredValueNaira) || declaredValueNaira <= 0) {
      throw new Error('Order declared value is invalid.');
    }

    const rates = await client.fetchRates({
      sender_address_code: sender.address_code,
      receiver_address_code: receiver.address_code,
      pickup_date: pickupDate,
      category_id: categoryId,
      package_items: [{
        name: ('Commerce order ' + order.order_number).slice(0, 120),
        description: itemSummary || 'Customer order items',
        unit_weight_kg: weightKg,
        unit_amount_naira: declaredValueNaira,
        quantity: 1
      }],
      package_dimension_cm: { length, width, height },
      service_type: 'pickup'
    });

    const options = safeQuoteOptions(rates.couriers);
    if (!options.length) throw new Error('No NGN courier quotes were returned.');

    const { data, error } = await supabase.rpc('save_commerce_shipment_quote', {
      p_workspace_id: workspace.id,
      p_order_id: orderId,
      p_request_token: rates.request_token,
      p_quote_options: options,
      p_sender_address_code: sender.address_code,
      p_receiver_address_code: receiver.address_code,
      p_pickup_date: pickupDate,
      p_package_category_id: categoryId,
      p_package_weight_kg: weightKg,
      p_package_dimension_cm: { length, width, height }
    });

    if (error || typeof data !== 'string') {
      throw new Error('Could not save courier quotes.');
    }
    shipmentId = data;
  } catch {
    redirect('/orders?shipping=quote_failed');
  }

  if (!shipmentId) redirect('/orders?shipping=quote_failed');
  revalidatePath('/orders');
  redirect('/orders?shipping=quoted');
}

export async function bookOrderShipmentAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/orders?shipping=permission');

  const shipmentId = field(formData, 'shipment_id');
  const serviceCode = field(formData, 'service_code');
  const courierId = field(formData, 'courier_id');
  if (!uuidPattern.test(shipmentId) || !serviceCode || serviceCode.length > 120
    || !courierId || courierId.length > 80) {
    redirect('/orders?shipping=invalid');
  }

  let client: ReturnType<typeof createShipbubbleClient>;
  try {
    client = createShipbubbleClient();
  } catch {
    redirect('/orders?shipping=not_configured');
  }

  const { data: claim, error: claimError } = await supabase.rpc('begin_commerce_shipment_booking', {
    p_workspace_id: workspace.id,
    p_shipment_id: shipmentId,
    p_service_code: serviceCode,
    p_courier_id: courierId
  });

  if (claimError || !claim || typeof claim !== 'object') {
    redirect('/orders?shipping=booking_conflict');
  }

  const claimData = claim as {
    request_token?: string;
    selected_quote?: {
      courier_id?: string;
      courier_name?: string;
      service_code?: string;
    };
  };

  if (!claimData.request_token
    || claimData.selected_quote?.courier_id !== courierId
    || claimData.selected_quote?.service_code !== serviceCode) {
    await supabase.rpc('mark_commerce_shipment_booking_unknown', {
      p_workspace_id: workspace.id,
      p_shipment_id: shipmentId
    });
    redirect('/orders?shipping=booking_review');
  }

  let bookingFailed = false;
  try {
    const providerCourierId: string | number = /^\d+$/.test(courierId)
      ? Number(courierId)
      : courierId;
    const shipment = await client.createShipment({
      request_token: claimData.request_token,
      service_code: serviceCode,
      courier_id: providerCourierId
    });

    const { error: completeError } = await supabase.rpc('complete_commerce_shipment_booking', {
      p_workspace_id: workspace.id,
      p_shipment_id: shipmentId,
      p_external_shipment_id: shipment.order_id,
      p_tracking_reference: shipment.courier?.tracking_code ?? null,
      p_tracking_url: shipment.tracking_url?.startsWith('https://') ? shipment.tracking_url : null
    });

    if (completeError) bookingFailed = true;
  } catch {
    bookingFailed = true;
  }

  if (bookingFailed) {
    await supabase.rpc('mark_commerce_shipment_booking_unknown', {
      p_workspace_id: workspace.id,
      p_shipment_id: shipmentId
    });
    revalidatePath('/orders');
    redirect('/orders?shipping=booking_review');
  }

  revalidatePath('/orders');
  revalidatePath('/order-status');
  redirect('/orders?shipping=booked');
}
