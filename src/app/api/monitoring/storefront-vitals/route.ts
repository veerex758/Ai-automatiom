import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const METRIC_NAMES = new Set(['CLS', 'FCP', 'INP', 'LCP', 'TTFB']);
const RATINGS = new Set(['good', 'needs-improvement', 'poor']);
const NAVIGATION_TYPES = new Set([
  'navigate',
  'reload',
  'back-forward',
  'back-forward-cache',
  'prerender',
  'restore'
]);
const METRIC_ID = /^[a-zA-Z0-9._-]{1,100}$/;
function isStorefrontPath(path: string): boolean {
  if (path === '/') return true;
  if (!path.startsWith('/') || path.includes('?') || path.includes('#')) return false;
  const segments = path.slice(1).split('/');
  if (segments.some((segment) => !/^[a-z0-9-]{1,80}$/.test(segment))) return false;
  if (segments[0] === 's') return segments.length === 3 || segments.length === 4;
  const reserved = new Set(['dashboard', 'api', 'auth', 'login', 'signup', 'admin']);
  return !reserved.has(segments[0]) && (segments.length === 1 || segments.length === 2);
}

type VitalPayload = {
  id?: unknown;
  name?: unknown;
  value?: unknown;
  delta?: unknown;
  rating?: unknown;
  navigationType?: unknown;
  path?: unknown;
};

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > 4096) {
    return NextResponse.json({ accepted: false }, { status: 413, headers: { 'Cache-Control': 'no-store' } });
  }

  let payload: VitalPayload;
  try {
    const raw = await request.text();
    if (raw.length > 4096) {
      return NextResponse.json({ accepted: false }, { status: 413, headers: { 'Cache-Control': 'no-store' } });
    }
    payload = JSON.parse(raw) as VitalPayload;
  } catch {
    return NextResponse.json({ accepted: false }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const path = typeof payload.path === 'string' ? payload.path : '';
  const value = payload.value;
  const delta = payload.delta;
  if (typeof payload.id !== 'string' || !METRIC_ID.test(payload.id)
    || typeof payload.name !== 'string' || !METRIC_NAMES.has(payload.name)
    || typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 600000
    || typeof delta !== 'number' || !Number.isFinite(delta) || delta < 0 || delta > 600000
    || typeof payload.rating !== 'string' || !RATINGS.has(payload.rating)
    || typeof payload.navigationType !== 'string' || !NAVIGATION_TYPES.has(payload.navigationType)
    || !isStorefrontPath(path)) {
    return NextResponse.json({ accepted: false }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  // Structured server logs are queryable in the hosting platform's log explorer.
  // Do not include cookies, customer identifiers, query strings or raw IP addresses.
  console.info(JSON.stringify({
    event: 'storefront_web_vital',
    metric_id: payload.id,
    metric_name: payload.name,
    value,
    delta,
    rating: payload.rating,
    navigation_type: payload.navigationType,
    path,
    recorded_at: new Date().toISOString()
  }));

  return NextResponse.json({ accepted: true }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
}
