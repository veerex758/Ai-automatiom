import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const validMetric = {
  id: 'v4-abc123',
  name: 'LCP',
  value: 1850,
  delta: 1850,
  rating: 'good',
  navigationType: 'navigate',
  path: '/s/northstar/main'
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('storefront real-user performance telemetry', () => {
  it('accepts valid Core Web Vitals and writes a structured privacy-minimal log', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const response = await POST(new Request('https://shop.example.test/api/monitoring/storefront-vitals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validMetric)
    }));

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: true });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const event = JSON.parse(String(log.mock.calls[0][0]));
    expect(event).toMatchObject({
      event: 'storefront_web_vital',
      metric_name: 'LCP',
      value: 1850,
      rating: 'good',
      path: '/s/northstar/main'
    });
    expect(event).not.toHaveProperty('email');
    expect(event).not.toHaveProperty('ip');
    expect(event).not.toHaveProperty('user_agent');
  });

  it('accepts page paths served on a verified custom domain', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const response = await POST(new Request('https://shop.example.test/api/monitoring/storefront-vitals', {
      method: 'POST',
      body: JSON.stringify({ ...validMetric, path: '/about' })
    }));

    expect(response.status).toBe(202);
  });

  it('rejects malformed, non-finite, unsupported and private paths', async () => {
    const invalid = [
      { ...validMetric, name: 'FID' },
      { ...validMetric, value: -1 },
      { ...validMetric, value: 1e9 },
      { ...validMetric, rating: 'excellent' },
      { ...validMetric, path: '/dashboard' },
      { ...validMetric, path: '/s/northstar/main?email=customer@example.test' }
    ];

    for (const payload of invalid) {
      const response = await POST(new Request('https://shop.example.test/api/monitoring/storefront-vitals', {
        method: 'POST',
        body: JSON.stringify(payload)
      }));
      expect(response.status).toBe(400);
    }
  });

  it('rejects oversized and invalid JSON bodies', async () => {
    const oversized = await POST(new Request('https://shop.example.test/api/monitoring/storefront-vitals', {
      method: 'POST',
      body: 'x'.repeat(5000)
    }));
    expect(oversized.status).toBe(413);

    const invalidJson = await POST(new Request('https://shop.example.test/api/monitoring/storefront-vitals', {
      method: 'POST',
      body: '{invalid'
    }));
    expect(invalidJson.status).toBe(400);
  });
});
