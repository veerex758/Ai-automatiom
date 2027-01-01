import { expect, test } from '@playwright/test';

test('landing page presents a path into the merchant app', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /open your store/i })).toBeVisible();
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

test('guest checkout fails closed before order creation when Paystack sandbox credentials are missing', async ({ request }) => {
  test.skip(Boolean(
    process.env.COMMERCE_SUPABASE_SECRET_KEY
    && process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL
    && process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY
    && process.env.PAYSTACK_SECRET_KEY
    && process.env.PAYSTACK_WEBHOOK_SECRETS
  ), 'This test covers the no-Paystack-sandbox-credentials environment used by CI.');

  const response = await request.post('/api/storefront/checkout', {
    data: {
      workspace_slug: 'playwright-synthetic-shop',
      store_slug: 'main',
      customer: { name: 'Synthetic Browser Customer', email: 'customer@example.test', phone: '+2348012345678' },
      delivery_address: {
        address_line1: '12 Test Street',
        address_line2: null,
        city: 'Abuja',
        region: 'FCT',
        postal_code: null,
        country_code: 'NG'
      },
      items: [{ variant_id: '00000000-0000-4000-8000-000000000001', quantity: 1 }],
      provider: 'paystack',
      idempotency_key: 'playwright-checkout-guard-001'
    }
  });
  expect(response.status()).toBe(503);
  await expect(response.json()).resolves.toMatchObject({
    error: expect.stringMatching(/Online payments are not enabled until the payment worker is verified|Paystack checkout is not configured|Online checkout is not configured|Online payment mode is not configured/)
  });
});

test('public order-status capability rejects malformed tokens', async ({ request }) => {
  const response = await request.get('/order-status/not-a-valid-token');
  expect(response.status()).toBe(404);
});


test('guest payment retry fails closed when server payment credentials are missing', async ({ request }) => {
  test.skip(Boolean(
    process.env.COMMERCE_SUPABASE_SECRET_KEY
    && process.env.PAYSTACK_SECRET_KEY
    && process.env.PAYSTACK_WEBHOOK_SECRETS
  ), 'This test covers the no-payment-credentials environment used by CI.');

  const response = await request.post('/api/storefront/checkout/retry', {
    data: { public_token: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', provider: 'paystack' }
  });
  expect(response.status()).toBe(503);
});


test('developer API and operational agent reject unauthenticated requests', async ({ request }) => {
  const products = await request.get('/api/v1/products');
  expect(products.status()).toBe(401);

  const orders = await request.get('/api/v1/orders');
  expect(orders.status()).toBe(401);

  const invalidBearer = await request.get('/api/v1/products', {
    headers: { Authorization: 'Bearer commerce_invalid_api_key' }
  });
  expect(invalidBearer.status()).toBe(401);

  const origin = new URL(process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000').origin;
  const agent = await request.post('/api/merchant/agent', {
    headers: { Origin: origin },
    data: { prompt: 'Review current catalogue stock levels.' }
  });
  const commerceAuthConfigured = Boolean(
    process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL
    && process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY
  );
  expect(commerceAuthConfigured ? [401, 403].includes(agent.status()) : agent.status() === 503).toBe(true);

  const approvals = await request.get('/api/merchant/agent-approvals');
  expect(approvals.status()).toBe(commerceAuthConfigured ? 401 : 503);
});


test('public marketing, sign-in and sign-up surfaces meet the Commerce visual standard', async ({ page, isMobile }, testInfo) => {
  const routes = ['/', '/login', '/signup'];
  const audit: Array<Record<string, unknown>> = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message.slice(0, 300)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 300));
  });

  for (const route of routes) {
    const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
    expect(response?.status(), route + ' should load successfully').toBeLessThan(400);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toBeVisible();

    const result = await page.evaluate(() => {
      const heading = document.querySelector<HTMLElement>('h1');
      const controls = Array.from(document.querySelectorAll(
        'a[href], button, input:not([type="hidden"]), select, textarea'
      )).filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0
          && style.display !== 'none' && style.visibility !== 'hidden';
      }).filter((element) => {
        const ariaLabel = element.getAttribute('aria-label');
        const labelledBy = element.getAttribute('aria-labelledby');
        const title = element.getAttribute('title');
        const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
        const value = element instanceof HTMLInputElement ? element.value : '';
        const labels = 'labels' in element ? (element as HTMLInputElement).labels?.length ?? 0 : 0;
        return !ariaLabel?.trim() && !labelledBy?.trim() && !title?.trim()
          && !text && !value.trim() && !labels;
      }).map((element) => element.tagName.toLowerCase() + ':' + element.outerHTML.slice(0, 100));
      const text = (document.body.innerText ?? '').replace(/\s+/g, ' ').trim();
      const unresolved = text.match(/\b(?:undefined|null|NaN|TODO|lorem ipsum|click here)\b/gi) ?? [];
      const duplicateIds = Array.from(document.querySelectorAll('[id]'))
        .map((element) => element.id)
        .filter((id, index, ids) => ids.indexOf(id) !== index);
      const box = heading?.getBoundingClientRect();
      return {
        heading: heading?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        font: heading ? getComputedStyle(heading).fontFamily : '',
        fontSize: heading ? parseFloat(getComputedStyle(heading).fontSize) : 0,
        scrollWidth: document.documentElement.scrollWidth,
        viewportWidth: document.documentElement.clientWidth,
        headingLeft: box?.left ?? -1,
        headingRight: box?.right ?? -1,
        unnamedControls: controls,
        unresolved,
        duplicateIds
      };
    });

    expect(result.heading, route + ' should have meaningful copy').not.toBe('');
    expect(result.font.toLowerCase(), route + ' should use Inter for headings').toContain('inter');
    expect(result.fontSize, route + ' heading size should be comfortably readable').toBeGreaterThanOrEqual(24);
    expect(result.scrollWidth, route + ' should not overflow horizontally').toBeLessThanOrEqual(result.viewportWidth + 1);
    expect(result.headingLeft, route + ' heading should remain inside the viewport').toBeGreaterThanOrEqual(0);
    expect(result.headingRight, route + ' heading should remain inside the viewport').toBeLessThanOrEqual(result.viewportWidth + 1);
    expect(result.unnamedControls, route + ' controls and links need accessible names').toEqual([]);
    expect(result.unresolved, route + ' should not show placeholder or unresolved copy').toEqual([]);
    expect(result.duplicateIds, route + ' should not repeat element ids').toEqual([]);

    audit.push({ route, ...result });
    await testInfo.attach('public-' + route.replace(/^\//, '') + (isMobile ? '-mobile' : '-desktop') + '.png', {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png'
    });
  }

  expect(errors, 'public and authentication pages should not throw browser runtime errors').toEqual([]);
  await testInfo.attach('commerce-public-ui-audit.json', {
    body: JSON.stringify({ viewport: page.viewportSize(), isMobile, routes: audit }, null, 2),
    contentType: 'application/json'
  });
});


test('Commerce Discover is public and renders eligible products or an honest empty state', async ({ page }) => {
  await page.goto('/discover');
  await expect(page.getByRole('heading', { name: /find something worth buying/i })).toBeVisible();

  // Test data may contain eligible merchant products. Assert their real public
  // product links when present; never require a populated catalogue in a clean DB.
  const products = page.locator('.discover-product-card');
  if (await products.count()) {
    await expect(products.first()).toBeVisible();
    await expect(products.first().getByRole('heading')).toBeVisible();
    await expect(products.first().getByRole('link').first()).toHaveAttribute('href', /\/p\//);
  } else {
    await expect(page.getByRole('heading', { name: /no matching products yet/i })).toBeVisible();
  }

  // Also exercise the deterministic zero-result path regardless of seeded data.
  await page.goto('/discover?q=qzxvpt-kp91mz-no-catalogue-item');
  await expect(page.getByRole('heading', { name: /no matching products yet/i })).toBeVisible();
});

test('new public growth endpoints reject malformed input without creating records', async ({ request }) => {
  const share = await request.get('/go/not-a-valid-share-token');
  expect(share.status()).toBe(404);

  const coupon = await request.post('/api/storefront/coupons/preview', {
    data: { workspace_slug: 'bad', store_slug: 'bad', code: '!', items: [] }
  });
  expect(coupon.status()).toBe(400);

  const event = await request.post('/api/growth/events', {
    data: { workspace_slug: 'bad', store_slug: 'bad', event_type: 'paid_order', visitor_id: 'not-a-uuid' }
  });
  expect(event.status()).toBe(400);

  const review = await request.post('/api/storefront/reviews', {
    data: { public_token: 'invalid', order_item_id: 'invalid', rating: 10, body: 'not a verified purchase' }
  });
  expect(review.status()).toBe(400);
});


test('campaign assistant rejects invalid input before any provider call', async ({ request }) => {
  const response = await request.post('/api/growth/campaign-assist', {
    data: { store_id: 'not-a-uuid', channel: 'whatsapp', goal: 'Write a message' }
  });
  expect(response.status()).toBe(400);
});


test('Phase 3 recovery and referral endpoints reject malformed capability tokens', async ({ request }) => {
  const recovery = await request.get('/recover/not-a-recovery-token');
  expect(recovery.status()).toBe(404);

  const restore = await request.get('/api/growth/cart-sessions/restore?token=bad');
  expect(restore.status()).toBe(400);

  const unsubscribe = await request.post('/api/growth/cart-sessions/preferences', {
    data: { token: 'bad', channel: 'email' }
  });
  expect(unsubscribe.status()).toBe(400);

  const referral = await request.post('/api/growth/referral-codes', {
    data: { public_token: 'bad' }
  });
  expect(referral.status()).toBe(400);

  const referralRedirect = await request.get('/r/not-a-referral-code');
  expect(referralRedirect.status()).toBe(404);
});

test('saved-cart reminder requires explicit channel consent', async ({ request }) => {
  const response = await request.post('/api/growth/cart-sessions', {
    data: {
      workspace_slug: 'phase3-test',
      store_slug: 'main',
      session_id: 'fa270000-0000-4000-8000-000000000601',
      customer: { name: 'Test Customer', email: 'test@example.invalid', phone: '+2348000000000' },
      email_opt_in: false,
      sms_opt_in: false,
      items: [{ variant_id: 'fa270000-0000-4000-8000-000000000602', quantity: 1 }]
    }
  });
  expect(response.status()).toBe(400);
});

test('Phase 4 public feed validates its store path and does not expose private API routes', async ({ request }) => {
  const feed = await request.get('/feeds/google-merchant/bad%2Fslug/main');
  expect([400, 404]).toContain(feed.status());

  const adminFeedApi = await request.get('/api/growth/campaign-assist');
  expect([405, 404]).toContain(adminFeedApi.status());
});


test('Commerce Discover location filters use explicit merchant dispatch and delivery settings', async ({ page }) => {
  await page.goto('/discover?city=Kano&region=KANO');
  await expect(page.getByLabel('Merchant dispatch city')).toHaveValue('Kano');
  await expect(page.getByLabel('Delivery state')).toHaveValue('KANO');

  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/city=Kano/);
  await expect(page).toHaveURL(/region=KANO/);
});
