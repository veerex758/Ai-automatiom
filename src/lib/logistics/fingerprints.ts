import { createHash } from 'node:crypto';
import type { DeliveryLocation } from './location';

export type DeliveryAddressFingerprintInput = {
  recipient_name: string;
  phone: string;
  address_line1: string;
  address_line2?: string | null;
  city: string;
  region: string;
  postal_code?: string | null;
  country_code: 'NG';
};

export function createCartFingerprint(items: Array<{ variant_id: string; quantity: number; expected_price_minor: number }>): string {
  const canonical = [...items]
    .map((item) => ({
      variant_id: item.variant_id.toLowerCase(),
      quantity: item.quantity,
      expected_price_minor: item.expected_price_minor
    }))
    .sort((a, b) => a.variant_id.localeCompare(b.variant_id));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function createDeliveryDestinationFingerprint(
  address: DeliveryAddressFingerprintInput,
  location?: DeliveryLocation | null
): string {
  const canonical = {
    recipient_name: address.recipient_name.trim().toLowerCase(),
    phone: address.phone.trim(),
    address_line1: address.address_line1.trim().toLowerCase(),
    address_line2: (address.address_line2 ?? '').trim().toLowerCase(),
    city: address.city.trim().toLowerCase(),
    region: address.region.trim().toUpperCase(),
    postal_code: (address.postal_code ?? '').trim().toUpperCase(),
    country_code: address.country_code,
    delivery_location: location ? {
      latitude: Number(location.latitude.toFixed(6)),
      longitude: Number(location.longitude.toFixed(6)),
      accuracy_meters: Math.ceil(location.accuracy_meters)
    } : null
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
