export type DeliveryLocation = {
  latitude: number;
  longitude: number;
  accuracy_meters: number;
};

export const MAX_DELIVERY_LOCATION_ACCURACY_METERS = 250;

/**
 * Normalize an optional, one-time browser location for courier address matching.
 * This is user-supplied data, not proof of identity or an anti-fraud signal.
 */
export function normalizeDeliveryLocation(value: unknown): DeliveryLocation | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Delivery location must be an object.');
  }

  const location = value as Record<string, unknown>;
  const latitude = location.latitude;
  const longitude = location.longitude;
  const accuracy = location.accuracy_meters;

  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
    || typeof accuracy !== 'number' || !Number.isFinite(accuracy)
    || accuracy < 1 || accuracy > MAX_DELIVERY_LOCATION_ACCURACY_METERS) {
    throw new TypeError('Delivery location must have valid coordinates and accuracy of 250 metres or better.');
  }

  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
    accuracy_meters: Math.ceil(accuracy)
  };
}
