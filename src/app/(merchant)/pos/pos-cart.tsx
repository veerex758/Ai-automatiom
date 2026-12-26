'use client';

import { useState } from 'react';
import { placeMultiLineOrderAction } from '@/app/actions/merchant';
import { formatMinorAmount } from '@/lib/money';

export type PosProductOption = {
  id: string;
  sku: string | null;
  title: string;
  price_minor: number;
  currency: string;
  product_name: string;
};

export type PosSelectOption = { id: string; name: string };
export type PosChannelOption = { id: string; display_name: string };
export type PosCustomerOption = { id: string; label: string };

type CartLine = { variant_id: string; quantity: number };

function parseTenderMinor(value: string): number | null {
  const match = /^(?:0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const major = Number(match[0].split('.')[0]);
  const fraction = Number((match[1] ?? '').padEnd(2, '0'));
  const minor = major * 100 + fraction;
  return Number.isSafeInteger(minor) ? minor : null;
}

type Props = {
  products: PosProductOption[];
  locations: PosSelectOption[];
  channels: PosChannelOption[];
  customers: PosCustomerOption[];
  idempotencyKey: string;
  defaultCurrency: string;
  allowNonCashPayments?: boolean;
  showCustomerSelection?: boolean;
};

export default function PosCart({
  products,
  locations,
  channels,
  customers,
  idempotencyKey,
  defaultCurrency,
  allowNonCashPayments = true,
  showCustomerSelection = true
}: Props) {
  const [lines, setLines] = useState<CartLine[]>([
    { variant_id: products[0]?.id ?? '', quantity: 1 }
  ]);
  const [paymentProvider, setPaymentProvider] = useState('cash');
  const [cashTendered, setCashTendered] = useState('');

  const updateLine = (index: number, patch: Partial<CartLine>) => {
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line));
  };

  const selectedProducts = lines.map((line) => products.find((product) => product.id === line.variant_id));
  const onlinePaymentSupported = defaultCurrency === 'NGN'
    && selectedProducts.length > 0
    && selectedProducts.every((product) => product?.currency === 'NGN');
  const totalMinor = lines.reduce((sum, line, index) => {
    const product = selectedProducts[index];
    return sum + (product ? product.price_minor * line.quantity : 0);
  }, 0);
  const cashTenderedMinor = parseTenderMinor(cashTendered);
  const cashChangeMinor = cashTenderedMinor !== null ? cashTenderedMinor - totalMinor : null;
  const cashTenderIsValid = paymentProvider !== 'cash'
    || (cashTenderedMinor !== null && cashTenderedMinor >= totalMinor);
  const canSubmit = products.length > 0
    && locations.length > 0
    && channels.length > 0
    && lines.length > 0
    && lines.every((line) => Boolean(line.variant_id)
      && Number.isInteger(line.quantity)
      && line.quantity >= 1
      && line.quantity <= 10000)
    && cashTenderIsValid;

  return (
    <form action={placeMultiLineOrderAction} className="stack-form">
      <input type="hidden" name="idempotency_key" value={idempotencyKey} />
      <input type="hidden" name="items_json" value={JSON.stringify(lines)} />
      <div className="pos-cart-lines">
        {lines.map((line, index) => {
          const product = products.find((option) => option.id === line.variant_id);
          return (
            <div className="pos-cart-line" key={index}>
              <label>Item {index + 1}
                <select
                  value={line.variant_id}
                  onChange={(event) => updateLine(index, { variant_id: event.target.value })}
                  required
                >
                  {products.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.product_name} · {option.sku || option.title} · {formatMinorAmount(option.price_minor, option.currency)}
                    </option>
                  ))}
                </select>
              </label>
              <label>Qty
                <input
                  type="number"
                  min="1"
                  max="10000"
                  step="1"
                  value={line.quantity}
                  onChange={(event) => updateLine(index, { quantity: Number(event.target.value) })}
                  required
                />
              </label>
              <div className="pos-line-total">
                <span>Line total</span>
                <strong>{product ? formatMinorAmount(product.price_minor * line.quantity, product.currency) : '—'}</strong>
              </div>
              <button
                type="button"
                className="text-button"
                onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}
                disabled={lines.length === 1}
                aria-label={`Remove item ${index + 1}`}
              >
                Remove
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        className="secondary-button"
        onClick={() => setLines((current) => [...current, { variant_id: products[0]?.id ?? '', quantity: 1 }])}
        disabled={products.length === 0 || lines.length >= 50}
      >
        ＋ Add another item
      </button>
      <label>Stock location
        <select name="location_id" required>{locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select>
      </label>
      <label>Sales channel
        <select name="channel_id" required>{channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.display_name}</option>)}</select>
      </label>
      {showCustomerSelection ? (
        <label>Customer (optional for cash; required for online checkout)
          <select name="customer_id" defaultValue="">
            <option value="">Walk-in / not recorded</option>
            {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.label}</option>)}
          </select>
        </label>
      ) : null}
      <label>Payment method
        <select name="payment_provider" value={paymentProvider} onChange={(event) => setPaymentProvider(event.target.value)}>
          <option value="cash">Cash collected now</option>
          {allowNonCashPayments ? <option value="bank_transfer">Bank transfer (pending confirmation)</option> : null}
          {allowNonCashPayments && onlinePaymentSupported ? <>
            <option value="paystack">Paystack checkout</option>
            <option value="flutterwave">Flutterwave checkout</option>
          </> : null}
        </select>
      </label>
      {paymentProvider === 'cash' ? <>
        <label>Cash received ({defaultCurrency})
          <input
            name="cash_tendered"
            type="number"
            inputMode="decimal"
            min={(totalMinor / 100).toFixed(2)}
            step="0.01"
            value={cashTendered}
            onChange={(event) => setCashTendered(event.target.value)}
            required
            aria-describedby="cash-tender-help"
          />
        </label>
        {cashTenderedMinor !== null && cashChangeMinor !== null && cashChangeMinor >= 0
          ? <div className="pos-checkout-total"><span>Change due</span><strong>{formatMinorAmount(cashChangeMinor, defaultCurrency)}</strong></div>
          : <p className="notice-error" id="cash-tender-help">Enter the amount actually received. It must cover the final order total.</p>}
      </> : null}
      <div className="pos-checkout-total">
        <span>Cart total · {defaultCurrency}</span>
        <strong>{formatMinorAmount(totalMinor, defaultCurrency)}</strong>
      </div>
      <button className="primary-button" type="submit" disabled={!canSubmit}>Create order</button>
      {allowNonCashPayments && !onlinePaymentSupported ? <p className="fine-print">Online Paystack and Flutterwave checkout is currently available for NGN orders only. Use cash or bank transfer for this currency.</p> : null}
      <p className="fine-print">Prices are recalculated by the database. Stock is reserved atomically for every item, or the whole order fails.</p>
    </form>
  );
}
