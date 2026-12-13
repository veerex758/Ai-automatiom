import { expect, test } from '@playwright/test';

test('landing page presents a path into the merchant app', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /run your business/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /start with your business/i })).toHaveAttribute('href', '/signup');
  await expect(page.locator('.marketing-nav').getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
});

test('signup and login forms are usable without exposing secrets', async ({ page }) => {
  await page.goto('/signup');
  await expect(page.getByRole('heading', { name: /create your merchant account/i })).toBeVisible();
  await expect(page.getByLabel('Business owner name')).toBeVisible();
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveAttribute('minLength', '10');

  await page.goto('/login');
  await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('payment endpoints reject unsigned public webhook requests', async ({ request }) => {
  const paystack = await request.post('/api/webhooks/paystack', { data: { event: 'charge.success' } });
  const flutterwave = await request.post('/api/webhooks/flutterwave', { data: { event: 'charge.completed' } });

  expect(paystack.status()).toBe(401);
  expect(flutterwave.status()).toBe(401);
});

test('mobile layout has no horizontal page overflow', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Mobile viewport assertion runs on the mobile Chromium project.');
  await page.goto('/');
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth
  }));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
});

test('mobile authentication form stays within viewport', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Mobile viewport assertion runs on the mobile Chromium project.');
  await page.goto('/signup');
  const card = await page.locator('.auth-card').boundingBox();
  expect(card).not.toBeNull();
  expect(card!.x).toBeGreaterThanOrEqual(0);
  expect(card!.x + card!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
});

test('public store shows a safe setup state when its Supabase project is not configured', async ({ page }) => {
  test.skip(Boolean(process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL && process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY),
    'This test covers the no-credentials environment used by CI.');
  await page.goto('/s/demo-store/main');
  await expect(page.getByRole('heading', { name: /this storefront is being configured/i })).toBeVisible();
});

test('guest checkout fails closed before order creation when server credentials are missing', async ({ request }) => {
  test.skip(Boolean(process.env.COMMERCE_SUPABASE_SECRET_KEY && process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_WEBHOOK_SECRETS),
    'This test covers the no-payment-credentials environment used by CI.');
  const response = await request.post('/api/storefront/checkout', { data: {} });
  expect(response.status()).toBe(503);
});

test('public order-status capability rejects malformed tokens', async ({ request }) => {
  const response = await request.get('/order-status/not-a-valid-token');
  expect(response.status()).toBe(404);
});


test('guest payment retry fails closed when server payment credentials are missing', async ({ request }) => {
  test.skip(Boolean(
    process.env.COMMERCE_SUPABASE_SECRET_KEY
    && process.env.PAYSTACK_SECRET_KEY
    && process.env.PAYSTACK_WEBHOOK_SECRET
  ), 'This test covers the no-payment-credentials environment used by CI.');

  const response = await request.post('/api/storefront/checkout/retry', {
    data: { public_token: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', provider: 'paystack' }
  });
  expect(response.status()).toBe(503);
});
