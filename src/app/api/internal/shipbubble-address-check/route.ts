import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createShipbubbleClient } from '@/lib/logistics/shipbubble';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, private', 'Pragma': 'no-cache' }
  });
}

function authorized(request: Request): boolean {
  const expected = process.env.COMMERCE_SHIPBUBBLE_ADDRESS_CHECK_TOKEN ?? '';
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  // This is a one-off Preview diagnostic, never a production endpoint.
  if (process.env.VERCEL_ENV !== 'preview') return json({ error: 'Not found.' }, 404);
  if (!authorized(request)) return json({ error: 'Unauthorized.' }, 401);

  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > 4096) return json({ error: 'Request too large.' }, 413);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON.' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Invalid address details.' }, 400);
  }

  const input = body as Record<string, unknown>;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  const phone = typeof input.phone === 'string' ? input.phone.trim() : '';
  const address = typeof input.address === 'string' ? input.address.trim() : '';

  if (name.length < 2 || name.length > 120
    || email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || phone.length < 7 || phone.length > 40
    || address.length < 5 || address.length > 300) {
    return json({ error: 'Check the sender name, email, phone and address.' }, 400);
  }

  try {
    const result = await createShipbubbleClient().validateAddress({ name, email, phone, address });
    return json({
      validated: true,
      address_code: result.address_code,
      formatted_address: result.formatted_address,
      city: result.city,
      state: result.state,
      country: result.country,
      country_code: result.country_code,
      postal_code: result.postal_code ?? null
    });
  } catch (error) {
    // Never return provider request headers, credentials or raw response payloads.
    const status = error instanceof Error && 'statusCode' in error
      ? Number((error as Error & { statusCode: number }).statusCode)
      : 502;
    return json({
      validated: false,
      error: error instanceof Error ? error.message : 'Address validation failed.'
    }, Number.isInteger(status) && status >= 400 && status <= 599 ? status : 502);
  }
}
