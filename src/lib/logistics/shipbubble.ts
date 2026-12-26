import 'server-only';

const SHIPBUBBLE_API_BASE = 'https://api.shipbubble.com/v1';
const REQUEST_TIMEOUT_MS = 15_000;

type Fetcher = typeof fetch;

type ApiEnvelope<T> = {
  status?: string;
  message?: string;
  data?: T;
  errors?: unknown;
};

export type ShipbubbleAddressInput = {
  name: string;
  email: string;
  phone: string;
  address: string;
  latitude?: number;
  longitude?: number;
};

export type ShipbubbleValidatedAddress = {
  address_code: number;
  formatted_address: string;
  country: string;
  country_code: string;
  city: string;
  state: string;
  postal_code?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

export type ShipbubblePackageItem = {
  name: string;
  description: string;
  /** Weight in kilograms, as required by Shipbubble. */
  unit_weight_kg: number;
  /** Declared unit value in NGN major units (naira), not kobo. */
  unit_amount_naira: number;
  quantity: number;
};

export type ShipbubbleRateRequest = {
  sender_address_code: number;
  receiver_address_code: number;
  pickup_date: string;
  category_id: number;
  package_items: ShipbubblePackageItem[];
  package_dimension_cm: {
    length: number;
    width: number;
    height: number;
  };
  service_type?: 'pickup' | 'dropoff';
  delivery_instructions?: string;
};

export type ShipbubbleCourierRate = {
  courier_id: string | number;
  courier_name: string;
  service_code: string;
  service_type: 'pickup' | 'dropoff' | string;
  rate_card_amount: number;
  rate_card_currency: string;
  total: number;
  currency: string;
  pickup_eta?: string | null;
  delivery_eta?: string | null;
  tracking_level?: number | null;
  is_cod_available?: boolean;
};

export type ShipbubbleRates = {
  request_token: string;
  couriers: ShipbubbleCourierRate[];
  fastest_courier?: ShipbubbleCourierRate | null;
  cheapest_courier?: ShipbubbleCourierRate | null;
};

export type ShipbubbleRateAmounts = {
  /** Amount to quote to the customer, converted from NGN to kobo. */
  customerPriceMinor: number;
  /** Amount charged to the provider's shipping wallet, converted from NGN to kobo. */
  providerChargeMinor: number;
};

/**
 * Shipbubble distinguishes the customer-facing rate_card_amount from total,
 * which is the amount charged to its shipping wallet. Keep both amounts so
 * Commerce can calculate the customer quote and delivery margin correctly.
 */
export function mapShipbubbleRateAmounts(
  rate: Pick<ShipbubbleCourierRate, 'rate_card_amount' | 'rate_card_currency' | 'total' | 'currency'>
): ShipbubbleRateAmounts {
  if (rate.rate_card_currency !== 'NGN' || rate.currency !== 'NGN') {
    throw new TypeError('Only NGN Shipbubble rates are supported by Nigerian Commerce.');
  }

  const toKobo = (amount: number, field: string) => {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new TypeError(`${field} must be a non-negative NGN amount.`);
    }
    const minor = Math.round(amount * 100);
    if (!Number.isSafeInteger(minor)) {
      throw new TypeError(`${field} is outside the supported NGN amount range.`);
    }
    return minor;
  };

  return {
    customerPriceMinor: toKobo(rate.rate_card_amount, 'rate_card_amount'),
    providerChargeMinor: toKobo(rate.total, 'total')
  };
}

export type ShipbubbleCreateShipmentInput = {
  request_token: string;
  service_code: string;
  courier_id: string | number;
  insurance_code?: string;
  is_cod_label?: boolean;
};

export type ShipbubbleCreatedShipment = {
  order_id: string;
  status: string;
  tracking_url?: string | null;
  courier?: {
    name?: string;
    tracking_code?: string | null;
  } | null;
  payment?: {
    shipping_fee?: number;
    currency?: string;
    status?: string;
  } | null;
};

export type ShipbubbleShipmentSummary = {
  order_id: string;
  status: string;
  tracking_url?: string | null;
  courier?: {
    name?: string;
    tracking_code?: string | null;
    tracking_message?: string | null;
  } | null;
  package_status?: Array<{ status: string; datetime: string }>;
  events?: Array<{ location?: string | null; message?: string | null; captured?: string | null }>;
};

export type ShipbubbleShipmentPage = {
  results: ShipbubbleShipmentSummary[];
  pagination: {
    current: number;
    perPage: number;
    previous?: number;
    next?: number;
    total?: number;
  };
};

export type ShipbubblePackageCategory = {
  category_id: number;
  category: string;
};

export type ShipbubblePackageBox = {
  box_size_id: number;
  name: string;
  description_image_url?: string;
  height: number;
  width: number;
  length: number;
  max_weight: number;
};

export type CommerceShipmentStatus =
  | 'booked'
  | 'picked_up'
  | 'in_transit'
  | 'delivered'
  | 'cancelled';

/** Normalize only documented Shipbubble states; unknown states fail closed. */
export function mapShipbubbleShipmentStatus(status: string): CommerceShipmentStatus | null {
  switch (status.trim().toLowerCase()) {
    case 'pending':
    case 'confirmed':
      return 'booked';
    case 'picked_up':
      return 'picked_up';
    case 'in_transit':
      return 'in_transit';
    case 'completed':
      return 'delivered';
    case 'cancelled':
      return 'cancelled';
    default:
      return null;
  }
}

export class ShipbubbleApiError extends Error {
  readonly statusCode: number;
  readonly providerCode: 'http_error' | 'invalid_response' | 'provider_failed';

  constructor(
    message: string,
    statusCode: number,
    providerCode: ShipbubbleApiError['providerCode']
  ) {
    super(message);
    this.name = 'ShipbubbleApiError';
    this.statusCode = statusCode;
    this.providerCode = providerCode;
  }
}

function requireText(value: string, field: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${field} is required.`);
  }
}

function requirePositiveNumber(value: number, field: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${field} must be a positive number.`);
  }
}

function validateRateRequest(input: ShipbubbleRateRequest): void {
  if (!input || typeof input !== 'object') {
    throw new TypeError('A shipping rate request is required.');
  }
  if (!Number.isSafeInteger(input.sender_address_code) || input.sender_address_code <= 0) {
    throw new TypeError('sender_address_code must be a positive integer.');
  }
  if (!Number.isSafeInteger(input.receiver_address_code) || input.receiver_address_code <= 0) {
    throw new TypeError('receiver_address_code must be a positive integer.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.pickup_date)) {
    throw new TypeError('pickup_date must use YYYY-MM-DD format.');
  }
  const pickupDate = new Date(`${input.pickup_date}T00:00:00.000Z`);
  if (Number.isNaN(pickupDate.getTime()) || pickupDate.toISOString().slice(0, 10) !== input.pickup_date) {
    throw new TypeError('pickup_date must be a real calendar date.');
  }
  if (!Number.isSafeInteger(input.category_id) || input.category_id <= 0) {
    throw new TypeError('category_id must be a positive integer.');
  }
  if (!Array.isArray(input.package_items) || input.package_items.length === 0 || input.package_items.length > 50) {
    throw new TypeError('package_items must contain between 1 and 50 items.');
  }
  if (!input.package_dimension_cm || typeof input.package_dimension_cm !== 'object') {
    throw new TypeError('package_dimension_cm is required.');
  }
  for (const [index, item] of input.package_items.entries()) {
    requireText(item.name, `package_items[${index}].name`);
    requireText(item.description, `package_items[${index}].description`);
    requirePositiveNumber(item.unit_weight_kg, `package_items[${index}].unit_weight_kg`);
    requirePositiveNumber(item.unit_amount_naira, `package_items[${index}].unit_amount_naira`);
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new TypeError(`package_items[${index}].quantity must be a positive integer.`);
    }
  }
  requirePositiveNumber(input.package_dimension_cm.length, 'package_dimension_cm.length');
  requirePositiveNumber(input.package_dimension_cm.width, 'package_dimension_cm.width');
  requirePositiveNumber(input.package_dimension_cm.height, 'package_dimension_cm.height');
}

export function createShipbubbleClient(options: {
  apiKey?: string;
  fetcher?: Fetcher;
} = {}) {
  const apiKey = options.apiKey ?? process.env.SHIPBUBBLE_API_KEY;
  if (!apiKey || !/^sb_(sandbox|prod)_\S+$/.test(apiKey)) {
    throw new Error('A valid server-side Shipbubble API key is not configured.');
  }

  const fetcher = options.fetcher ?? fetch;

  async function request<T>(
    path: string,
    init: RequestInit
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(`${SHIPBUBBLE_API_BASE}${path}`, {
        ...init,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...init.headers
        }
      });
    } catch {
      throw new ShipbubbleApiError(
        'Shipbubble could not be reached. Retry the request safely.',
        503,
        'http_error'
      );
    }

    let envelope: ApiEnvelope<T> | null = null;
    try {
      envelope = await response.json() as ApiEnvelope<T>;
    } catch {
      throw new ShipbubbleApiError(
        'Shipbubble returned an unreadable response.',
        response.status,
        'invalid_response'
      );
    }

    if (!response.ok) {
      throw new ShipbubbleApiError(
        `Shipbubble rejected the request (HTTP ${response.status}).`,
        response.status,
        'http_error'
      );
    }

    if (envelope?.status !== 'success' || envelope.data === undefined) {
      throw new ShipbubbleApiError(
        'Shipbubble did not confirm the requested operation.',
        response.status,
        'provider_failed'
      );
    }

    return envelope.data;
  }

  return {
    async validateAddress(input: ShipbubbleAddressInput): Promise<ShipbubbleValidatedAddress> {
      requireText(input.name, 'name');
      requireText(input.email, 'email');
      requireText(input.phone, 'phone');
      requireText(input.address, 'address');

      const data = await request<ShipbubbleValidatedAddress>(
        '/shipping/address/validate',
        {
          method: 'POST',
          body: JSON.stringify({
            name: input.name.trim(),
            email: input.email.trim(),
            phone: input.phone.trim(),
            address: input.address.trim(),
            ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
            ...(input.longitude !== undefined ? { longitude: input.longitude } : {})
          })
        }
      );

      if (!Number.isSafeInteger(data.address_code) || data.address_code <= 0) {
        throw new ShipbubbleApiError('Shipbubble returned no valid address code.', 502, 'invalid_response');
      }
      return data;
    },

    async fetchRates(input: ShipbubbleRateRequest): Promise<ShipbubbleRates> {
      validateRateRequest(input);
      const data = await request<ShipbubbleRates>('/shipping/fetch_rates', {
        method: 'POST',
        body: JSON.stringify({
          sender_address_code: input.sender_address_code,
          // Shipbubble's published API spells this field "reciever".
          reciever_address_code: input.receiver_address_code,
          pickup_date: input.pickup_date,
          category_id: input.category_id,
          package_items: input.package_items.map((item) => ({
            name: item.name.trim(),
            description: item.description.trim(),
            unit_weight: String(item.unit_weight_kg),
            unit_amount: String(item.unit_amount_naira),
            quantity: String(item.quantity)
          })),
          package_dimension: input.package_dimension_cm,
          ...(input.service_type ? { service_type: input.service_type } : {}),
          ...(input.delivery_instructions?.trim()
            ? { delivery_instructions: input.delivery_instructions.trim() }
            : {})
        })
      });

      if (!data.request_token || !Array.isArray(data.couriers)) {
        throw new ShipbubbleApiError('Shipbubble returned an incomplete rate response.', 502, 'invalid_response');
      }
      return data;
    },

    async listPackageCategories(): Promise<ShipbubblePackageCategory[]> {
      const categories = await request<ShipbubblePackageCategory[]>('/shipping/labels/categories', {
        method: 'GET'
      });
      if (!Array.isArray(categories) || categories.some((item) =>
        !Number.isSafeInteger(item.category_id) || item.category_id <= 0 || !item.category
      )) {
        throw new ShipbubbleApiError('Shipbubble returned invalid package categories.', 502, 'invalid_response');
      }
      return categories;
    },

    async listPackageDimensions(): Promise<ShipbubblePackageBox[]> {
      const boxes = await request<ShipbubblePackageBox[]>('/shipping/labels/boxes', {
        method: 'GET'
      });
      if (!Array.isArray(boxes) || boxes.some((box) =>
        !Number.isSafeInteger(box.box_size_id) || box.box_size_id <= 0
        || !box.name
        || !Number.isFinite(box.height) || box.height <= 0
        || !Number.isFinite(box.width) || box.width <= 0
        || !Number.isFinite(box.length) || box.length <= 0
        || !Number.isFinite(box.max_weight) || box.max_weight <= 0
      )) {
        throw new ShipbubbleApiError('Shipbubble returned invalid package dimensions.', 502, 'invalid_response');
      }
      return boxes;
    },

    async listShipments(options: { page?: number; perPage?: number } = {}): Promise<ShipbubbleShipmentPage> {
      const page = options.page ?? 1;
      const perPage = options.perPage ?? 50;
      if (!Number.isSafeInteger(page) || page < 1) {
        throw new TypeError('page must be a positive integer.');
      }
      if (!Number.isSafeInteger(perPage) || perPage < 1 || perPage > 100) {
        throw new TypeError('perPage must be an integer between 1 and 100.');
      }

      const query = new URLSearchParams({
        Page: String(page),
        PerPage: String(perPage)
      });
      const data = await request<ShipbubbleShipmentPage>(`/shipping/labels?${query.toString()}`, {
        method: 'GET'
      });
      if (!Array.isArray(data.results) || !data.pagination) {
        throw new ShipbubbleApiError('Shipbubble returned an incomplete shipment list.', 502, 'invalid_response');
      }
      return data;
    },

    async createShipment(input: ShipbubbleCreateShipmentInput): Promise<ShipbubbleCreatedShipment> {
      requireText(input.request_token, 'request_token');
      requireText(input.service_code, 'service_code');
      if (
        (typeof input.courier_id !== 'string' && typeof input.courier_id !== 'number')
        || String(input.courier_id).trim().length === 0
      ) {
        throw new TypeError('courier_id is required.');
      }

      const data = await request<ShipbubbleCreatedShipment>('/shipping/labels', {
        method: 'POST',
        body: JSON.stringify({
          request_token: input.request_token,
          service_code: input.service_code,
          courier_id: input.courier_id,
          ...(input.insurance_code ? { insurance_code: input.insurance_code } : {}),
          ...(input.is_cod_label !== undefined ? { is_cod_label: input.is_cod_label } : {})
        })
      });

      if (!data.order_id || !data.status) {
        throw new ShipbubbleApiError('Shipbubble did not return a confirmed shipment ID.', 502, 'invalid_response');
      }
      return data;
    }
  };
}
