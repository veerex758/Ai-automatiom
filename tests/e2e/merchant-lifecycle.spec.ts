import { createHash, createHmac, randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_STOREFRONT_THEME } from '../../src/lib/storefront-theme';

const baseUrl = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000';
const supabaseUrl = process.env.PLAYWRIGHT_SUPABASE_URL ?? '';
const serviceRoleKey = process.env.PLAYWRIGHT_SUPABASE_SERVICE_ROLE_KEY ?? '';
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

function isLoopback(value: string): boolean {
  try {
    return localHosts.has(new URL(value).hostname.toLowerCase());
  } catch {
    return false;
  }
}

// Synthetic account/workspace fixtures are allowed only on loopback services.
const isolatedEnvironment = isLoopback(baseUrl) && isLoopback(supabaseUrl) && Boolean(serviceRoleKey);
const password = 'Commerce-E2E-Only-Password-2026!';
const workspaceSlug = 'e2e-' + randomUUID().replaceAll('-', '').slice(0, 12);
const workspaceName = 'Commerce E2E Test Shop';
const productTitle = 'E2E Test Trainers ' + randomUUID().slice(0, 6);
const baseSku = 'E2E-' + randomUUID().slice(0, 8).toUpperCase();
const variantTitle = 'Blue / Large';
const variantSku = 'E2E-' + randomUUID().slice(0, 8).toUpperCase();
const e2eCustomerEmail = 'commerce-e2e-buyer-' + randomUUID() + '@example.test';
const e2eCustomerPhone = '+2348012345678';
const invitedManagerEmail = 'commerce-e2e-manager-' + randomUUID() + '@example.test';
const ownerEmail = 'commerce-e2e-' + randomUUID() + '@example.test';
const socialMetaAppSecret = 'commerce-e2e-meta-webhook-secret-2026';
const socialNumericId = BigInt('0x' + randomUUID().replaceAll('-', '').slice(0, 12)).toString().padStart(12, '0');
const socialPhoneNumberId = '1' + socialNumericId;
const socialWabaId = '2' + socialNumericId;
const socialBuyerPhone = '+23480' + BigInt('0x' + randomUUID().replaceAll('-', '').slice(0, 8)).toString().padStart(8, '0').slice(-8);
const socialProviderMessageId = 'wamid.' + randomUUID().replaceAll('-', '').toUpperCase();

type TestTable<Row> = { Row: Row; Insert: Partial<Row>; Update: Partial<Row>; Relationships: [] };
type TestDatabase = {
  public: {
    Tables: {
      commerce_workspaces: TestTable<{ id: string; name: string; slug: string; default_currency: string; created_by: string }>;
      commerce_workspace_members: TestTable<{ workspace_id: string; user_id: string; role: string }>;
      commerce_customers: TestTable<{ id: string; workspace_id: string; full_name: string | null; email: string | null; phone: string | null }>;
      commerce_products: TestTable<{ id: string; workspace_id: string; title: string; description: string | null; status: string; store_builder_store_id: string | null; media_object_path: string | null }>;
      commerce_order_items: TestTable<{ id: string; workspace_id: string; order_id: string; variant_id: string; location_id: string; title_snapshot: string; sku_snapshot: string | null; quantity: number; unit_price_minor: number }>;
      commerce_workspace_invitations: TestTable<{ id: string; workspace_id: string; email: string; role: string; token_hash: string; status: string; expires_at: string; accepted_at: string | null; accepted_by: string | null }>;
      commerce_inventory_locations: TestTable<{ id: string; workspace_id: string; name: string }>;
      commerce_product_variants: TestTable<{ id: string; workspace_id: string; product_id: string; sku: string | null; title: string; price_minor: number; cost_minor: number; currency: string; option_values: Record<string, string> }>;
      commerce_inventory_levels: TestTable<{ workspace_id: string; variant_id: string; location_id: string; quantity_on_hand: number; quantity_reserved: number }>;
      commerce_orders: TestTable<{ id: string; workspace_id: string; order_number: string; payment_status: string; total_minor: number; currency: string; status: string; created_at: string }>;
      commerce_payment_attempts: TestTable<{ id: string; workspace_id: string; order_id: string; provider: string; amount_minor: number; currency: string; status: string; verified_at: string | null; cash_tendered_minor: number | null; cash_change_minor: number | null }>;
      commerce_stores: TestTable<{ id: string; workspace_id: string; name: string; slug: string; status: string }>;
      commerce_storefront_publications: TestTable<{ id: string; workspace_id: string; store_id: string; revision_id: string; publication_status: string; environment: string }>;
      commerce_sales_channels: TestTable<{ id: string; workspace_id: string; kind: string; settings: Record<string, unknown> }>;
      commerce_ai_conversations: TestTable<{ id: string; workspace_id: string; user_id: string; assistant_type: 'operations' | 'store_builder'; store_id: string | null; title: string; last_message_at: string; created_at: string; updated_at: string }>;
    };
    Views: Record<never, never>;
    Functions: Record<never, never>;
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};

let admin: SupabaseClient<TestDatabase> | undefined;
let ownerUserId = '';
let secondUserId = '';
let invitedUserId = '';
let secondWorkspaceId = '';
let additionalWorkspaceId = '';
let workspaceId = '';
let baseVariantId = '';
let locationId = '';
let receiptId = '';
let posOrderNumber = '';
let whatsappOrderNumber = '';

async function signIn(page: Page, email: string, userPassword = password) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(userPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/(?:dashboard|onboarding)(?:$|[?#])/, { timeout: 20_000 });
}

async function goToStoreBuilderStep(page: Page, step: 'Brand' | 'Homepage' | 'Pages & SEO' | 'Review & publish') {
  const stepButton = page.getByRole('button', { name: 'Go to step: ' + step });
  if (await stepButton.getAttribute('aria-current') !== 'step') await stepButton.click();
  await expect(stepButton).toHaveAttribute('aria-current', 'step');
}

async function loadWorkspaceRecords() {
  if (!admin || !ownerUserId) throw new Error('Isolated Supabase admin client is not ready.');

  const { data: workspace, error: workspaceError } = await admin
    .from('commerce_workspaces')
    .select('id')
    .eq('slug', workspaceSlug)
    .single();
  if (workspaceError || !workspace) throw new Error('Synthetic workspace was not persisted.');
  workspaceId = workspace.id;

  const { data: location, error: locationError } = await admin
    .from('commerce_inventory_locations')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('name', 'Main location')
    .single();
  if (locationError || !location) throw new Error('Synthetic main inventory location was not created.');
  locationId = location.id;

}

async function loadBaseVariantRecord() {
  if (!admin || !workspaceId) throw new Error('Synthetic workspace must exist before looking up its product variant.');
  const { data: variant, error: variantError } = await admin
    .from('commerce_product_variants')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('sku', baseSku)
    .single();
  if (variantError || !variant) throw new Error('Synthetic base product variant was not created.');
  baseVariantId = variant.id;
}

async function auditPublishedStorefrontQuality(page: Page) {
  const quality = await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const controls = Array.from(document.querySelectorAll('button,a[href],input:not([type="hidden"]),select,textarea'));
    const unnamedControls = controls.filter((element) => {
      const label = element.getAttribute('aria-label');
      const labelledBy = element.getAttribute('aria-labelledby');
      const formLabels = 'labels' in element ? (element as HTMLInputElement).labels?.length : 0;
      const wrappedLabel = Boolean(element.closest('label'));
      const descendantImageText = Array.from(element.querySelectorAll('img[alt]')).map((image) => image.getAttribute('alt') ?? '').join(' ').trim();
      const text = (element.textContent ?? '').trim();
      return !label?.trim() && !labelledBy?.trim() && !formLabels && !wrappedLabel && !text && !descendantImageText;
    }).map((element) => element.tagName.toLowerCase() + (element.getAttribute('type') ? '[type=' + element.getAttribute('type') + ']' : ''));
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const windowWithLcp = window as Window & { __commerceLcp?: number };
    return {
      language: document.documentElement.lang,
      mainLandmarks: document.querySelectorAll('main').length,
      headingCount: document.querySelectorAll('h1').length,
      imagesMissingAlt: Array.from(document.images).filter((image) => !image.hasAttribute('alt')).map((image) => image.currentSrc || image.src),
      unnamedControls,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
      domContentLoadedMs: navigation?.domContentLoadedEventEnd ?? 0,
      loadEventEndMs: navigation?.loadEventEnd ?? 0,
      largestContentfulPaintMs: windowWithLcp.__commerceLcp ?? 0
    };
  });
  expect(quality.language, 'published storefront must declare its document language').toBeTruthy();
  expect(quality.mainLandmarks, 'published storefront must expose one main landmark').toBe(1);
  expect(quality.headingCount, 'published storefront must expose a primary heading').toBeGreaterThan(0);
  expect(quality.imagesMissingAlt, 'every storefront image must declare alt text (empty alt is allowed for decorative images)').toEqual([]);
  expect(quality.unnamedControls, 'interactive controls must have accessible names').toEqual([]);
  expect(quality.horizontalOverflow, 'storefront must not overflow its viewport horizontally').toBe(false);
  expect(quality.domContentLoadedMs, 'DOM content should load within the storefront smoke budget').toBeGreaterThan(0);
  expect(quality.domContentLoadedMs).toBeLessThan(15000);
  expect(quality.loadEventEndMs, 'full storefront load should complete within the smoke budget').toBeLessThan(20000);
  expect(quality.largestContentfulPaintMs, 'LCP should be recorded for the published storefront').toBeGreaterThan(0);
  expect(quality.largestContentfulPaintMs).toBeLessThan(15000);
}

test.describe.serial('Commerce end-to-end merchant and customer acceptance', () => {
  test.skip(!isolatedEnvironment, 'Requires a loopback app and a disposable local Supabase service-role key.');
  test.setTimeout(120_000);

  test.beforeAll(async () => {
    if (!isolatedEnvironment) return;

    admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    const { data, error } = await admin.auth.admin.createUser({
      email: ownerEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: 'Commerce E2E Owner' }
    });
    expect(error).toBeNull();
    expect(data.user).not.toBeNull();
    ownerUserId = data.user!.id;
  });

  test.afterAll(async () => {
    if (!admin) return;

    // CI recreates this disposable database before each run. Clean up the
    // synthetic workspaces/users as a convenience for local developers.
    if (workspaceId) await admin.from('commerce_workspaces').delete().eq('id', workspaceId);
    if (secondWorkspaceId) await admin.from('commerce_workspaces').delete().eq('id', secondWorkspaceId);
    if (additionalWorkspaceId) await admin.from('commerce_workspaces').delete().eq('id', additionalWorkspaceId);
    if (secondUserId) await admin.auth.admin.deleteUser(secondUserId);
    if (invitedUserId) await admin.auth.admin.deleteUser(invitedUserId);
    if (ownerUserId) await admin.auth.admin.deleteUser(ownerUserId);
  });

  const diagnosticsByPage = new WeakMap<Page, string[]>();

  test.beforeEach(async ({ page }) => {
    const diagnostics: string[] = [];
    diagnosticsByPage.set(page, diagnostics);
    page.on('requestfailed', (request) => {
      const url = new URL(request.url());
      diagnostics.push(`requestfailed ${request.method()} ${url.pathname}: ${request.failure()?.errorText ?? 'unknown'}`);
    });
    page.on('response', (response) => {
      if (response.status() >= 400) {
        const request = response.request();
        const url = new URL(response.url());
        diagnostics.push(`http ${response.status()} ${request.method()} ${url.pathname}`);
      }
    });
    page.on('console', (message) => {
      if (message.type() === 'error') diagnostics.push(`console.error ${message.text().slice(0, 500)}`);
    });
    page.on('pageerror', (error) => diagnostics.push(`pageerror ${error.message.slice(0, 500)}`));
    await signIn(page, ownerEmail);
  });

  test.afterEach(async ({ page }, testInfo) => {
    const diagnostics = diagnosticsByPage.get(page) ?? [];
    const url = new URL(page.url());
    diagnostics.push(`final-url ${url.pathname} search-keys=${[...url.searchParams.keys()].join(',')}`);
    if (diagnostics.length) {
      await testInfo.attach('browser-diagnostics', {
        body: diagnostics.join('\\n'),
        contentType: 'text/plain'
      });
    }
  });

  test('merchant completes first-time onboarding and receives an owner workspace', async ({ page }) => {
    await page.goto('/onboarding');
    await expect(page.getByRole('heading', { name: 'Let\'s set up your business, Commerce.', exact: true })).toBeVisible();

    await page.getByLabel('Business name').fill(workspaceName);
    await page.getByLabel('Workspace address').fill(workspaceSlug);
    await page.getByLabel('Default currency').selectOption('NGN');
    await page.getByRole('button', { name: 'Create my workspace' }).click();

    await expect(page.getByRole('heading', { name: 'Welcome back, Commerce.', exact: true })).toBeVisible();
    await expect(page.getByText('Your first order will appear here')).toBeVisible();
    await loadWorkspaceRecords();

    const { data: membership, error } = await admin!
      .from('commerce_workspace_members')
      .select('role')
      .eq('workspace_id', workspaceId)
      .eq('user_id', ownerUserId)
      .single();
    expect(error).toBeNull();
    expect(membership?.role).toBe('owner');
  });

    
  test('merchant can start and cancel a 14-day paid-plan trial without a charge', async ({ page }) => {
    expect(workspaceId).toBeTruthy();
    await page.goto('/billing');
    await expect(page.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible();
    await expect(page.getByText(/7,500/).first()).toBeVisible();

    await page.getByRole('button', { name: 'Start 14-day trial' }).first().click();
    await expect(page).toHaveURL(/\/billing\?trial_started=1$/);
    await expect(page.getByText('Your 14-day trial has started. No payment will be taken when the trial ends.')).toBeVisible();
    await expect(page.getByText('trialing', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel trial' })).toBeVisible();

    await page.getByRole('button', { name: 'Cancel trial' }).click();
    await expect(page).toHaveURL(/\/billing\?trial_cancelled=1$/);
    await expect(page.getByText('Your trial was cancelled. Your workspace is now on the Free plan.')).toBeVisible();
    const currentSubscription = page.locator('.surface-card').filter({ has: page.getByRole('heading', { name: 'Current subscription', exact: true }) });
    await expect(currentSubscription.locator('.metric-grid').getByText('FREE', { exact: true })).toBeVisible();
  });


  test('merchant workspace visual polish audit covers every core module on desktop and mobile', async ({ page, isMobile }, testInfo) => {
    test.setTimeout(180_000);
    const routes = [
      '/dashboard',
      '/billing',
      '/stores',
      '/store-builder',
      '/products',
      '/catalogue/taxonomy',
      '/inventory',
      '/orders',
      '/payments/recovery',
      '/pos',
      '/social',
      '/shipping',
      '/customers',
      '/crm',
      '/purchasing',
      '/suppliers',
      '/finance',
      '/business-intelligence',
      '/analytics',
      '/whatsapp',
      '/integrations',
      '/team',
      '/automation',
      '/reports',
      '/domains',
      '/developer',
      '/ai-operations'
    ];
    const screenshotRoutes = new Set([
      '/dashboard', '/billing', '/store-builder', '/products', '/inventory',
      '/orders', '/payments/recovery', '/pos', '/social', '/shipping'
    ]);
    const auditResults: Array<Record<string, unknown>> = [];
    const browserErrors: string[] = [];

    page.on('pageerror', (error) => browserErrors.push(error.message.slice(0, 400)));
    page.on('console', (message) => {
      if (message.type() === 'error') browserErrors.push(message.text().slice(0, 400));
    });

    for (const route of routes) {
      const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
      expect(response?.status(), route + ' should return a successful page response').toBeLessThan(400);
      await expect(page.locator('#merchant-main')).toBeVisible();
      await expect(page.locator('#merchant-main .page-heading h1, #merchant-main .page-header h1')).toHaveCount(1);
      await expect(page.locator('#merchant-main .page-heading h1, #merchant-main .page-header h1')).toBeVisible();

      if (route === '/billing') {
        const planGrid = page.locator('#merchant-main .billing-plan-grid');
        await expect(planGrid).toBeVisible();
        const columns = await planGrid.evaluate((element) =>
          getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length
        );
        const viewportWidth = page.viewportSize()?.width ?? 0;
        expect(columns, 'billing-plan-grid must stack on narrow viewports and stay two-column on tablet/desktop')
          .toBe(viewportWidth <= 700 ? 1 : 2);
        const planCards = planGrid.locator(':scope > article');
        await expect(planCards).toHaveCount(5);
        for (const card of await planCards.all()) {
          const geometry = await card.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const viewport = document.documentElement.clientWidth;
            const controls = Array.from(element.querySelectorAll('button, select')).filter((control) => {
              const controlRect = control.getBoundingClientRect();
              return controlRect.left < rect.left - 1 || controlRect.right > rect.right + 1;
            });
            return { left: rect.left, right: rect.right, viewport, controlsOutsideCard: controls.length };
          });
          expect(geometry.left, 'billing plan card must remain inside viewport').toBeGreaterThanOrEqual(0);
          expect(geometry.right, 'billing plan card must not overflow viewport').toBeLessThanOrEqual(geometry.viewport + 1);
          expect(geometry.controlsOutsideCard, 'billing checkout controls must remain inside their plan card').toBe(0);
        }
      }


if (route === '/dashboard') {
        await expect(page.getByRole('heading', { name: 'Sales overview' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Recent orders' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Quick actions' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Storefront status' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Top products' })).toBeVisible();
        await expect(page.getByRole('img', { name: 'Daily verified paid sales over the last 30 days' })).toBeVisible();
        await expect(page.getByText('Last 30 days', { exact: true })).toBeVisible();
      }

            const audit = await page.evaluate(() => {
        const visible = (element: Element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none'
            && style.visibility !== 'hidden'
            && Number(style.opacity) !== 0
            && rect.width > 0
            && rect.height > 0;
        };
        const main = document.querySelector<HTMLElement>('#merchant-main');
        const content = main?.getBoundingClientRect();
        const sidebar = document.querySelector('.sidebar');
        // A Store Builder preview intentionally renders the customer's storefront
        // heading. It is not the merchant workspace page title.
        const pageHeadings = Array.from(main?.querySelectorAll('h1') ?? [])
          .filter((candidate) => !candidate.closest('[data-storefront-renderer="true"]'));
        const heading = pageHeadings[0];
        const storefrontPreview = main?.querySelector('[data-renderer-mode="preview"]');
        const storefrontPreviewHeadingCount = storefrontPreview?.querySelectorAll('h1').length ?? 0;
        const namedControls = Array.from(document.querySelectorAll(
          'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"]'
        )).filter(visible).filter((element) => {
          const labelledBy = element.getAttribute('aria-labelledby');
          const ariaLabel = element.getAttribute('aria-label');
          const title = element.getAttribute('title');
          const value = element instanceof HTMLInputElement ? element.value : '';
          const labels = 'labels' in element ? (element as HTMLInputElement).labels?.length ?? 0 : 0;
          const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
          const imageAlt = Array.from(element.querySelectorAll('img[alt]'))
            .map((image) => image.getAttribute('alt') ?? '').join(' ').trim();
          return !ariaLabel?.trim() && !labelledBy?.trim() && !title?.trim()
            && !labels && !value.trim() && !text && !imageAlt;
        }).map((element) => ({
          tag: element.tagName.toLowerCase(),
          type: element.getAttribute('type'),
          html: element.outerHTML.slice(0, 180)
        }));
        const duplicateIds = Array.from(document.querySelectorAll('[id]'))
          .map((element) => element.id)
          .filter((id, index, ids) => ids.indexOf(id) !== index);
        const pageText = (main?.innerText ?? '').replace(/\s+/g, ' ').trim();
        const headingFont = heading ? getComputedStyle(heading).fontFamily : '';
        const brandMark = sidebar?.querySelector('.brandMark');
        const sidebarBackground = sidebar ? getComputedStyle(sidebar).backgroundColor : '';
        const pageContent = document.querySelector('.page-content');
        const pagePadding = pageContent ? getComputedStyle(pageContent).paddingLeft : '0px';
        const surface = main?.querySelector('.surface-card, .metric-card');
        const surfaceRadius = surface ? getComputedStyle(surface).borderRadius : '';
        const visibleTextProblems = pageText.match(/\b(?:undefined|null|NaN|TODO|lorem ipsum|click here)\b/gi) ?? [];
        return {
          heading: heading?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          pageHeadingCount: pageHeadings.length,
          storefrontPreviewHeadingCount,
          storefrontPreviewLandmark: storefrontPreview?.getAttribute('role') ?? null,
          headingFont,
          sidebarBackground,
          brandVisible: Boolean(brandMark && visible(brandMark)),
          pageWidth: document.documentElement.scrollWidth,
          viewportWidth: document.documentElement.clientWidth,
          mainLeft: content?.left ?? -1,
          mainRight: content?.right ?? -1,
          pagePadding,
          surfaceRadius,
          visibleTextProblems,
          unnamedControls: namedControls,
          duplicateIds
        };
      });

      expect(audit.pageHeadingCount, route + ' must have exactly one merchant page heading outside embedded storefront previews').toBe(1);
      expect(audit.heading.trim(), route + ' must have a meaningful page heading').not.toBe('');
      if (route === '/store-builder') {
        expect(audit.storefrontPreviewHeadingCount, 'Store Builder should retain the customer-facing hero heading inside its preview').toBe(1);
        expect(audit.storefrontPreviewLandmark, 'embedded storefront preview should be announced as a separate region').toBe('region');
      }
      expect(audit.headingFont.toLowerCase(), route + ' should use the Commerce Inter typography').toContain('inter');
      expect(audit.sidebarBackground, route + ' should share the forest sidebar identity').toBe('rgb(18, 63, 53)');
      expect(audit.brandVisible, route + ' should show the Commerce brand mark').toBe(true);
      expect(audit.pageWidth, route + ' must not cause horizontal page overflow').toBeLessThanOrEqual(audit.viewportWidth + 1);
      expect(audit.mainLeft, route + ' main content must not escape the viewport').toBeGreaterThanOrEqual(0);
      expect(audit.mainRight, route + ' main content must not escape the viewport').toBeLessThanOrEqual(audit.viewportWidth + 1);
      expect(parseFloat(audit.pagePadding), route + ' needs comfortable horizontal content padding').toBeGreaterThanOrEqual(isMobile ? 12 : 16);
      expect(audit.visibleTextProblems, route + ' must not expose unresolved or placeholder copy').toEqual([]);
      expect(audit.unnamedControls, route + ' interactive controls must have accessible names').toEqual([]);
      expect(audit.duplicateIds, route + ' must not repeat DOM ids').toEqual([]);

      auditResults.push({ route, ...audit });

      if (screenshotRoutes.has(route)) {
        await testInfo.attach('ui-' + route.replace(/^\//, '').replaceAll('/', '-') + (isMobile ? '-mobile' : '-desktop') + '.png', {
          body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
          contentType: 'image/png'
        });
      }
    }

    if (isMobile) {
      await page.goto('/dashboard');
      const toggle = page.locator('.mobile-nav-toggle');
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const catalogueGroup = page.getByRole('button', { name: /catalogue/i });
      await expect(catalogueGroup).toBeVisible();
      await catalogueGroup.click();
      await expect(page.getByRole('link', { name: 'Products', exact: true })).toBeVisible();
    } else {
      await page.goto('/dashboard');
      await page.keyboard.press('Tab');
      await expect(page.locator('.skip-link')).toBeFocused();
    }

    expect(browserErrors, 'all audited module routes should render without browser runtime errors').toEqual([]);
    await testInfo.attach('commerce-ui-polish-audit.json', {
      body: JSON.stringify({ viewport: page.viewportSize(), isMobile, routes: auditResults }, null, 2),
      contentType: 'application/json'
    });
  });

    test('merchant can switch businesses without mixing data or AI conversations', async ({ page }) => {
    expect(admin).toBeDefined();
    expect(workspaceId).toBeTruthy();

    additionalWorkspaceId = randomUUID();
    const secondBusinessName = 'Second E2E Business';
    const secondBusinessSlug = 'e2e-second-' + randomUUID().replaceAll('-', '').slice(0, 10);
    const publishableKey = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY;
    expect(publishableKey).toBeTruthy();
    const authenticatedClient = createClient(supabaseUrl, publishableKey!, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const { error: signInError } = await authenticatedClient.auth.signInWithPassword({
      email: ownerEmail,
      password
    });
    expect(signInError).toBeNull();

    // Create the second business through the merchant UI and authenticated
    // action rather than abusing the idempotent first-time onboarding RPC.
    await page.getByRole('link', { name: 'Add business' }).click();
    await expect(page).toHaveURL(/\/businesses\/new$/);
    await page.getByLabel('Business name').fill(secondBusinessName);
    await page.getByLabel('Workspace address').fill(secondBusinessSlug);
    await page.getByLabel('Default currency').selectOption('NGN');
    await page.getByRole('button', { name: 'Create business' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    const { data: secondWorkspace, error: secondWorkspaceError } = await admin!
      .from('commerce_workspaces')
      .select('id')
      .eq('slug', secondBusinessSlug)
      .single();
    if (secondWorkspaceError || !secondWorkspace) throw new Error('Additional business was not persisted.');
    additionalWorkspaceId = secondWorkspace.id;
    expect(additionalWorkspaceId).not.toBe(workspaceId);

    const { error: productInsertError } = await admin!.from('commerce_products').insert({
      workspace_id: additionalWorkspaceId,
      title: 'Second Business Only Product',
      description: 'A private workspace-isolation fixture.',
      status: 'draft'
    });
    expect(productInsertError).toBeNull();

    // The dashboard loaded before the isolated product fixture was inserted.
    // Reload so the metrics are rendered from the persisted second-workspace data.
    await page.reload();

    const { data: visibleMemberships, error: membershipReadError } = await authenticatedClient
      .from('commerce_workspace_members')
      .select('workspace_id,role')
      .eq('user_id', ownerUserId);
    expect(membershipReadError).toBeNull();
    expect(visibleMemberships?.map((item) => item.workspace_id)).toContain(workspaceId);
    expect(visibleMemberships?.map((item) => item.workspace_id)).toContain(additionalWorkspaceId);

    const { data: visibleWorkspaces, error: workspaceReadError } = await authenticatedClient
      .from('commerce_workspaces')
      .select('id')
      .in('id', [workspaceId, additionalWorkspaceId]);
    expect(workspaceReadError).toBeNull();
    expect(visibleWorkspaces?.map((item) => item.id)).toEqual(expect.arrayContaining([workspaceId, additionalWorkspaceId]));

    const { data: privateConversation, error: conversationInsertError } = await authenticatedClient
      .from('commerce_ai_conversations')
      .insert({
        workspace_id: workspaceId,
        user_id: ownerUserId,
        assistant_type: 'operations',
        store_id: null,
        title: 'First business private conversation'
      })
      .select('id')
      .single();
    expect(conversationInsertError).toBeNull();
    expect(privateConversation).toBeTruthy();

    // The add-business flow activates the newly created workspace after the
    // authenticated RPC confirms the new owner membership.
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator('.topbar')).toHaveAttribute('data-workspace-count', '2');
    await expect(page.getByLabel('Switch business')).toHaveValue(additionalWorkspaceId);
    await expect(page.locator('.topbar-context')).toContainText(secondBusinessName);
    await expect(page.locator('.metric-card').filter({ hasText: 'Products' }).locator('strong')).toHaveText('1');

    const secondBusinessAgentResponse = await page.request.get('/api/merchant/agent');
    expect(secondBusinessAgentResponse.status()).toBe(200);
    const secondBusinessAgentData = await secondBusinessAgentResponse.json() as {
      conversations: Array<{ id: string; title: string }>;
      active_conversation_id: string | null;
    };
    expect(secondBusinessAgentData.conversations.some((item) => item.id === privateConversation!.id)).toBe(false);

    await page.getByLabel('Switch business').selectOption(workspaceId);
    await page.getByRole('button', { name: 'Switch' }).click();
    await expect(page.getByLabel('Switch business')).toHaveValue(workspaceId);
    await expect(page.locator('.topbar-context')).toContainText(workspaceName);
    await expect(page.locator('.metric-card').filter({ hasText: 'Products' }).locator('strong')).toHaveText('0');

    const firstBusinessAgentResponse = await page.request.get('/api/merchant/agent');
    expect(firstBusinessAgentResponse.status()).toBe(200);
    const firstBusinessAgentData = await firstBusinessAgentResponse.json() as {
      conversations: Array<{ id: string; title: string }>;
    };
    expect(firstBusinessAgentData.conversations.some((item) => item.id === privateConversation!.id)).toBe(true);
 
    // A forged workspace preference must never override the authenticated
    // membership set. The earliest still-valid membership is selected instead.
    const forgedWorkspaceId = randomUUID();
    await page.context().addCookies([{
      name: 'commerce-active-workspace',
      value: forgedWorkspaceId,
      url: baseUrl,
      httpOnly: true,
      sameSite: 'Lax'
    }]);
    await page.reload();
    await expect(page.locator('.topbar')).toHaveAttribute('data-workspace-count', '2');
    await expect(page.locator('.topbar-context')).toContainText(workspaceName);

    // Membership revocation takes effect on the next server request. A stale
    // cookie for the revoked workspace is ignored and data access is denied.
    const { data: revokedMembership, error: revokeError } = await admin!
      .from('commerce_workspace_members')
      .delete()
      .eq('workspace_id', additionalWorkspaceId)
      .eq('user_id', ownerUserId)
      .select('workspace_id');
    expect(revokeError).toBeNull();
    expect(revokedMembership).toHaveLength(1);

    await page.context().addCookies([{
      name: 'commerce-active-workspace',
      value: additionalWorkspaceId,
      url: baseUrl,
      httpOnly: true,
      sameSite: 'Lax'
    }]);
    await page.reload();
    await expect(page.locator('.topbar')).toHaveAttribute('data-workspace-count', '1');
    await expect(page.locator('.topbar-context')).toContainText(workspaceName);
    await expect(page.getByLabel('Switch business')).toHaveCount(0);

    const { data: revokedMembershipRows, error: revokedMembershipReadError } = await authenticatedClient
      .from('commerce_workspace_members')
      .select('workspace_id')
      .eq('workspace_id', additionalWorkspaceId)
      .eq('user_id', ownerUserId);
    expect(revokedMembershipReadError).toBeNull();
    expect(revokedMembershipRows).toEqual([]);

    const { data: revokedWorkspaceProducts, error: revokedProductsError } = await authenticatedClient
      .from('commerce_products')
      .select('id')
      .eq('workspace_id', additionalWorkspaceId);
    expect(revokedProductsError).toBeNull();
    expect(revokedWorkspaceProducts).toEqual([]);

    const { error: revokedWorkspaceWriteError } = await authenticatedClient
      .from('commerce_products')
      .insert({
        workspace_id: additionalWorkspaceId,
        title: 'Revoked workspace write must fail',
        status: 'draft'
      });
    expect(revokedWorkspaceWriteError).not.toBeNull();

    const afterRevocationAgentResponse = await page.request.get('/api/merchant/agent');
    expect(afterRevocationAgentResponse.status()).toBe(200);
    const afterRevocationAgentData = await afterRevocationAgentResponse.json() as {
      conversations: Array<{ id: string; title: string }>;
    };
    expect(afterRevocationAgentData.conversations.some((item) => item.id === privateConversation!.id)).toBe(true);
  });

  test('merchant reviews and applies an AI storefront proposal without publishing it', async ({ page }) => {
    expect(workspaceId).toBeTruthy();
    const testAdmin = admin as unknown as SupabaseClient;
    const { count: beforePublications, error: beforeError } = await testAdmin
      .from('commerce_storefront_publications')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId);
    expect(beforeError).toBeNull();

    const proposedTheme = {
      ...DEFAULT_STOREFRONT_THEME,
      preset: 'studio' as const,
      heroTitle: 'A thoughtful collection for everyday life',
      heroSubtitle: 'Discover useful products from a local independent business.'
    };
    await page.route('**/api/merchant/store-builder/assistant', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversationId: 'e2e-store-builder-conversation',
          message: 'I prepared a private storefront proposal for your review.',
          businessProfile: {
            industry: 'Retail',
            targetCustomers: 'Customers shopping with independent local businesses',
            brandVoice: 'Clear, helpful and welcoming'
          },
          draftTheme: proposedTheme,
          catalogueSuggestions: [],
          setupChecklist: ['Verify product prices, payment settings and delivery options.'],
          actionsExecuted: 0,
          publicationChanged: false
        })
      });
    });

    await page.goto('/store-builder');
    await page.getByRole('button', { name: /Build with Commerce AI/ }).click();
    await expect(page.getByRole('heading', { name: 'Build your store with AI' })).toBeVisible();
    await page.getByLabel('What should I build or change?').fill(
      'Build a modern retail storefront and prepare the homepage and standard information pages.'
    );
    await page.getByRole('button', { name: 'Build my store' }).click();
    await expect(page.getByText('I prepared a private storefront proposal for your review.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'A thoughtful collection for everyday life' })).toBeVisible();
    await page.getByRole('button', { name: 'Apply design to editor' }).click();
    const applyNotice = page.getByRole('status').filter({ hasText: 'AI storefront design applied' });
    await expect(applyNotice).toContainText('Brand step');
    await expect(applyNotice).toContainText('Review the editor save status to confirm the private draft autosaved.');
    await expect(applyNotice).toContainText('The live storefront remains unchanged until you publish it separately.');
    await expect(page.getByRole('button', { name: 'Go to step: Brand' })).toHaveAttribute('aria-current', 'step');

    const { count: afterPublications, error: afterError } = await testAdmin
      .from('commerce_storefront_publications')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId);
    expect(afterError).toBeNull();
    expect(afterPublications).toBe(beforePublications);
  });

  test('AI product confirmation creates a store-scoped private draft and previews it without publishing', async ({ page }, testInfo) => {
    expect(workspaceId).toBeTruthy();
    const testAdmin = admin as unknown as SupabaseClient;
    const { data: builderStore, error: builderStoreError } = await testAdmin
      .from('commerce_stores')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('slug', 'main')
      .single();
    expect(builderStoreError).toBeNull();
    expect(builderStore).toBeTruthy();
    const builderStoreId = builderStore!.id;
    let assistantPostHadPhoto = false;

    const draftTitle = 'AI Draft Product ' + randomUUID().slice(0, 8);
    const draftSku = 'AIDRAFT-' + randomUUID().slice(0, 8).toUpperCase();
    const proposedTheme = {
      ...DEFAULT_STOREFRONT_THEME,
      preset: 'luxe' as const,
      heroTitle: 'A considered collection for everyday life',
      heroSubtitle: 'Explore products prepared for your independent business.',
      pages: [
        { ...DEFAULT_STOREFRONT_THEME.pages.find((item) => item.slug === 'about')!, title: 'About our store', body: 'We are an independent Nigerian business preparing a thoughtful collection for customers who value clear information and carefully selected products. This draft explains our store and should be reviewed against the real business story before publication.', enabled: true },
        { ...DEFAULT_STOREFRONT_THEME.pages.find((item) => item.slug === 'contact')!, title: 'Contact our team', body: 'For questions about products or an order, use the verified contact details that the store owner adds here. Confirm the business email address, phone number and customer support hours before publishing this page.', enabled: true },
        { ...DEFAULT_STOREFRONT_THEME.pages.find((item) => item.slug === 'shipping')!, title: 'Shipping information', body: 'The store owner must confirm the delivery areas, dispatch timelines, shipping rates and tracking arrangements before publishing. Customers should review the final delivery terms at checkout and contact the store if a detail is unclear.', enabled: true },
        { ...DEFAULT_STOREFRONT_THEME.pages.find((item) => item.slug === 'returns')!, title: 'Returns and refunds', body: 'This policy draft requires the store owner to confirm return eligibility, time limits, item conditions, refund methods and any applicable costs. Review the final terms and applicable consumer obligations before making this policy available to customers.', enabled: true },
        { ...DEFAULT_STOREFRONT_THEME.pages.find((item) => item.slug === 'faq')!, title: 'Frequently asked questions', body: 'Answers to common questions about shopping with this store. Confirm each answer against the final catalogue and business policies before publication.', enabled: true, blocks: [
          { id: 'e2e-faq-1', type: 'text' as const, content: 'How do I place an order? Browse available products, review the product details and complete checkout using the payment methods displayed by the store.' },
          { id: 'e2e-faq-2', type: 'text' as const, content: 'How do I contact the store? Use the verified email address or phone number that the store owner publishes on the Contact page.' },
          { id: 'e2e-faq-3', type: 'text' as const, content: 'Where can I find delivery and return terms? Read the Shipping and Returns pages and check the final terms shown during checkout.' }
        ] }
      ]
    };
    const { count: publicationsBefore } = await testAdmin
      .from('commerce_storefront_publications')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId);
    const { data: productsBefore } = await testAdmin
      .from('commerce_products')
      .select('id')
      .eq('workspace_id', workspaceId);
    const { data: inventoryBefore } = await testAdmin
      .from('commerce_inventory_levels')
      .select('variant_id,location_id,quantity_on_hand,quantity_reserved')
      .eq('workspace_id', workspaceId)
      .order('variant_id');

    await page.route('**/api/merchant/store-builder/assistant', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      assistantPostHadPhoto = route.request().headers()['content-type']?.includes('multipart/form-data') ?? false;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversationId: 'e2e-private-product-draft',
          message: 'I prepared a product proposal from the uploaded product photo.',
          businessProfile: { industry: 'Retail', targetCustomers: 'Local shoppers', brandVoice: 'Clear and helpful' },
          draftTheme: proposedTheme,
          catalogueSuggestions: [{
            title: draftTitle,
            description: 'A product draft prepared for review. Confirm the product details and commercial values before saving.',
            category: 'Accessories',
            tags: ['e2e', 'private draft'],
            imageIndex: 0,
            merchantChecks: ['Confirm the product identity and every visible attribute with your supplier before listing.']
          }],
          setupChecklist: ['Verify prices, stock, payment settings and delivery before launch.'],
          actionsExecuted: 0,
          publicationChanged: false
        })
      });
    });

    await page.goto('/store-builder');
    await page.getByRole('button', { name: /Build with Commerce AI/ }).click();
    await expect(page.getByRole('heading', { name: 'Build your store with AI' })).toBeVisible();

    const accessibilityIssues = await page.locator('.store-builder-ai').evaluate((root) => {
      const issues: string[] = [];
      for (const control of Array.from(root.querySelectorAll('input, textarea, select'))) {
        const input = control as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        const hasAccessibleName = Boolean(
          input.labels?.length || input.getAttribute('aria-label') || input.getAttribute('aria-labelledby')
        );
        if (!hasAccessibleName) issues.push('Unlabelled form control: ' + input.tagName);
      }
      for (const button of Array.from(root.querySelectorAll('button'))) {
        if (!(button.textContent ?? '').trim() && !button.getAttribute('aria-label') && !button.getAttribute('aria-labelledby')) {
          issues.push('Button has no accessible name');
        }
      }
      for (const image of Array.from(root.querySelectorAll('img'))) {
        if (!image.hasAttribute('alt')) issues.push('Image is missing alternative text');
      }
      return issues;
    });
    expect(accessibilityIssues).toEqual([]);

    await page.locator('#store-builder-product-photos').setInputFiles({
      name: 'e2e-skincare-product.png',
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGN4vW8VEDFAKABCJglNj9R6VwAAAABJRU5ErkJggg==', 'base64')
    });
    await expect(page.getByText('Photo 1', { exact: true })).toBeVisible();
    await page.getByLabel('What should I build or change?').fill('Prepare product drafts from my product photo and build the complete store.');
    await page.getByRole('button', { name: 'Build my store' }).click();
    await expect(page.getByText('Product drafts for review')).toBeVisible();
    expect(assistantPostHadPhoto).toBe(true);
    await expect(page.getByLabel('Product name')).toHaveValue(draftTitle);

    await page.getByLabel('Primary variant name').fill('Standard pack');
    await page.getByLabel('Selling price (NGN)').fill('12500');
    await page.getByLabel('Unit cost (NGN)').fill('4500');
    await page.getByLabel('Opening stock', { exact: true }).fill('7');
    await page.getByLabel('SKU (optional)').fill(draftSku);
    await page.getByLabel('Opening stock location').selectOption(locationId);
    await page.getByRole('checkbox', {
      name: 'Confirm the product identity and every visible attribute with your supplier before listing.'
    }).check();
    await page.getByRole('button', { name: 'Confirm and save private draft' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'Product draft saved privately' })).toBeVisible();
    await page.getByRole('button', { name: 'Apply design to editor' }).click();
    const applyNotice = page.getByRole('status').filter({ hasText: 'AI storefront design applied' });
    await expect(applyNotice).toContainText('Brand step');
    await expect(applyNotice).toContainText('The live storefront remains unchanged until you publish it separately.');

    const pageSelector = page.getByLabel('Preview page');
    for (const pageCase of [
      { slug: 'about', title: 'About our store' },
      { slug: 'contact', title: 'Contact our team' },
      { slug: 'shipping', title: 'Shipping information' },
      { slug: 'returns', title: 'Returns and refunds' },
      { slug: 'faq', title: 'Frequently asked questions' }
    ]) {
      await pageSelector.selectOption(pageCase.slug);
      const contentPage = page.locator('.store-builder-preview-frame .storefront-content-article');
      await expect(contentPage.getByRole('heading', { name: pageCase.title })).toBeVisible();
      for (const viewport of ['Desktop', 'Tablet', 'Mobile']) {
        await page.getByRole('button', { name: viewport, exact: true }).click();
        await expect(contentPage).toBeVisible();
        const overflow = await page.locator('.store-builder-preview-frame').evaluate((frame) =>
          frame.scrollWidth > frame.clientWidth + 1
        );
        expect(overflow, pageCase.slug + ' should not overflow in ' + viewport + ' preview').toBe(false);
        const pageScreenshot = await contentPage.screenshot({ animations: 'disabled' });
        await testInfo.attach('store-builder-' + pageCase.slug + '-' + viewport.toLowerCase(), {
          body: pageScreenshot,
          contentType: 'image/png'
        });
      }
    }
    await page.getByLabel('Preview page').selectOption('home');
    await page.getByRole('button', { name: 'Desktop', exact: true }).click();
    await expect(page.locator('.storefront-product-grid').getByRole('heading', { name: draftTitle })).toBeVisible();
    await expect(page.locator('.storefront-product-grid img[alt="' + draftTitle + ' product image"]')).toBeVisible();

    const { data: createdProduct, error: createdProductError } = await testAdmin
      .from('commerce_products')
      .select('id,status,store_builder_store_id,media_object_path')
      .eq('workspace_id', workspaceId)
      .eq('title', draftTitle)
      .single();
    expect(createdProductError).toBeNull();
    expect(createdProduct?.status).toBe('draft');
    expect(createdProduct?.store_builder_store_id).toBe(builderStoreId);
    expect(createdProduct?.media_object_path).toContain(workspaceId + '/' + createdProduct?.id + '/');
    const { data: privatePhotoObjects, error: privatePhotoError } = await testAdmin.storage
      .from('commerce-product-media')
      .list(workspaceId + '/' + createdProduct!.id);
    expect(privatePhotoError).toBeNull();
    expect(privatePhotoObjects?.length).toBe(1);

    const { data: variant, error: variantError } = await testAdmin
      .from('commerce_product_variants')
      .select('id,title,sku,price_minor,cost_minor')
      .eq('workspace_id', workspaceId)
      .eq('product_id', createdProduct!.id)
      .single();
    expect(variantError).toBeNull();
    expect(variant?.title).toBe('Standard pack');
    expect(variant?.sku).toBe(draftSku);
    expect(variant?.price_minor).toBe(1_250_000);
    expect(variant?.cost_minor).toBe(450_000);

    const { data: inventoryAfter } = await testAdmin
      .from('commerce_inventory_levels')
      .select('variant_id,location_id,quantity_on_hand,quantity_reserved')
      .eq('workspace_id', workspaceId)
      .eq('variant_id', variant!.id)
      .single();
    expect(inventoryAfter).toMatchObject({
      location_id: locationId,
      quantity_on_hand: 7,
      quantity_reserved: 0
    });

    const { data: productsAfter } = await testAdmin
      .from('commerce_products')
      .select('id')
      .eq('workspace_id', workspaceId);
    const { data: inventorySnapshotAfter } = await testAdmin
      .from('commerce_inventory_levels')
      .select('variant_id,location_id,quantity_on_hand,quantity_reserved')
      .eq('workspace_id', workspaceId)
      .order('variant_id');
    const { count: publicationsAfter } = await testAdmin
      .from('commerce_storefront_publications')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId);

    expect(productsAfter).toHaveLength((productsBefore ?? []).length + 1);
    expect(inventorySnapshotAfter?.filter((row) => row.variant_id !== variant!.id)).toEqual(inventoryBefore);
    expect(publicationsAfter).toBe(publicationsBefore);

    await page.reload();
    await expect(page.locator('.storefront-product-grid').getByRole('heading', { name: draftTitle })).toBeVisible();
    await expect(page.locator('.storefront-product-state').filter({ hasText: 'Private draft · not live' })).toBeVisible();
  });

  test('signed WhatsApp webhooks synchronize a deduplicated Social inbox conversation', async ({ page, request }) => {
    expect(admin).toBeDefined();
    expect(workspaceId).toBeTruthy();
    const testAdmin = admin as unknown as SupabaseClient;

    const { error: integrationError } = await testAdmin.from('commerce_whatsapp_integrations').insert({
      workspace_id: workspaceId,
      waba_id: socialWabaId,
      phone_number_id: socialPhoneNumberId,
      display_phone_number: '+1 555 0100',
      verified_name: 'Commerce E2E WhatsApp',
      access_token_ciphertext: 'synthetic-encrypted-token',
      access_token_iv: 'synthetic-iv',
      access_token_tag: 'synthetic-tag',
      status: 'active',
      connected_by: ownerUserId,
      last_verified_at: new Date().toISOString()
    });
    expect(integrationError).toBeNull();

    const payload = {
      object: 'whatsapp_business_account',
      entry: [{
        id: socialWabaId,
        changes: [{
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: {
              display_phone_number: '+1 555 0100',
              phone_number_id: socialPhoneNumberId
            },
            contacts: [{
              profile: { name: 'Social E2E Buyer' },
              wa_id: socialBuyerPhone.slice(1)
            }],
            messages: [{
              from: socialBuyerPhone.slice(1),
              id: socialProviderMessageId,
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'text',
              text: { body: 'I would like to place an order from WhatsApp.' }
            }]
          }
        }]
      }]
    };
    const rawBody = JSON.stringify(payload);
    const invalidSignature = 'sha256=' + '0'.repeat(64);
    const invalidResponse = await request.post('/api/webhooks/whatsapp', {
      data: rawBody,
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': invalidSignature }
    });
    expect(invalidResponse.status()).toBe(401);

    const signature = 'sha256=' + createHmac('sha256', socialMetaAppSecret).update(rawBody).digest('hex');
    const acceptedResponse = await request.post('/api/webhooks/whatsapp', {
      data: rawBody,
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }
    });
    expect(acceptedResponse.status()).toBe(200);
    const accepted = await acceptedResponse.json() as { received: boolean; processed: number };
    expect(accepted.received).toBe(true);
    expect(accepted.processed).toBe(1);

    const replayResponse = await request.post('/api/webhooks/whatsapp', {
      data: rawBody,
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }
    });
    expect(replayResponse.status()).toBe(200);
    const replay = await replayResponse.json() as { received: boolean; processed: number };
    expect(replay.processed).toBe(0);

    const { data: channel, error: channelError } = await testAdmin.from('commerce_social_channels')
      .select('id,provider,connection_status')
      .eq('workspace_id', workspaceId)
      .eq('provider', 'whatsapp_business')
      .eq('provider_account_id', socialPhoneNumberId)
      .single();
    if (channelError || !channel) throw new Error('Verified Social Commerce WhatsApp channel was not persisted.');
    expect(channel.connection_status).toBe('connected');

    const { data: contact, error: contactError } = await testAdmin.from('commerce_social_contacts')
      .select('id,customer_id,legacy_whatsapp_contact_id,display_name,phone_e164')
      .eq('workspace_id', workspaceId)
      .eq('provider', 'whatsapp_business')
      .eq('provider_contact_id', socialBuyerPhone)
      .single();
    if (contactError || !contact) throw new Error('Social Commerce contact was not persisted.');
    expect(contact.display_name).toBe('Social E2E Buyer');
    expect(contact.phone_e164).toBe(socialBuyerPhone);
    expect(contact.customer_id).toBeTruthy();
    expect(contact.legacy_whatsapp_contact_id).toBeTruthy();

    const { data: customer, error: customerError } = await testAdmin.from('commerce_customers')
      .select('id,phone')
      .eq('workspace_id', workspaceId)
      .eq('id', contact.customer_id)
      .single();
    if (customerError || !customer) throw new Error('CRM customer was not synchronized.');
    expect(customer.phone).toBe(socialBuyerPhone);

    const { data: conversation, error: conversationError } = await testAdmin.from('commerce_social_conversations')
      .select('id,unread_count,last_message_preview')
      .eq('workspace_id', workspaceId)
      .eq('channel_id', channel.id)
      .eq('contact_id', contact.id)
      .single();
    if (conversationError || !conversation) throw new Error('Unified inbox conversation was not persisted.');
    expect(conversation.unread_count).toBe(1);
    expect(conversation.last_message_preview).toBe('I would like to place an order from WhatsApp.');

    const { data: messages, error: messagesError } = await testAdmin.from('commerce_social_messages')
      .select('id,provider_message_id,direction,body,delivery_status')
      .eq('workspace_id', workspaceId)
      .eq('conversation_id', conversation.id)
      .eq('provider_message_id', socialProviderMessageId);
    if (messagesError || !messages) throw new Error('Unified inbox message history could not be read.');
    expect(messages).toHaveLength(1);
    expect(messages[0].direction).toBe('inbound');
    expect(messages[0].delivery_status).toBe('received');

    await page.goto('/social');
    await expect(page.getByRole('heading', { name: 'Social commerce', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'WhatsApp Business' }).first()).toBeVisible();
    await page.getByRole('link', { name: 'Social E2E Buyer' }).click();
    await expect(page.getByRole('heading', { name: 'Social E2E Buyer', exact: true })).toBeVisible();
    await expect(page.getByText('I would like to place an order from WhatsApp.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send WhatsApp reply' })).toBeVisible();
  });

  test('merchant creates a product and variant, activates the item, and rejects a corrupt image', async ({ page }) => {
    await page.goto('/products');
    await page.getByRole('link', { name: /Add product/ }).click();
    await expect(page).toHaveURL(/\/products\/new$/);
    await page.getByLabel('Product name').fill(productTitle);
    await page.getByLabel('Description').fill('Synthetic product used to verify the full Commerce journey.');
    await page.locator('input[name="sku"]').fill(baseSku);
    await page.locator('input[name="price"]').fill('125.00');
    await page.locator('input[name="cost"]').fill('40.00');
    await page.locator('input[name="initial_stock"]').fill('10');
    await page.locator('select[name="location_id"]').selectOption({ label: 'Main location' });
    await page.getByRole('button', { name: 'Save product' }).click();

    await expect(page.getByText('Product added successfully.')).toBeVisible();
    let productRow = page.locator('.product-management-row').filter({ hasText: productTitle });
    await expect(productRow).toBeVisible();

    const editDetails = productRow.locator('details').filter({ hasText: 'Edit product' });
    await editDetails.locator('summary').click();
    await editDetails.locator('select[name="status"]').selectOption('active');
    await editDetails.getByRole('button', { name: 'Save product' }).click();
    await expect(page.getByText('Product changes saved.')).toBeVisible();

    productRow = page.locator('.product-management-row').filter({ hasText: productTitle });
    const addVariantDetails = productRow.locator('details').filter({ hasText: 'Add variant' });
    await addVariantDetails.locator('summary').click();
    await addVariantDetails.locator('input[name="variant_title"]').fill(variantTitle);
    await addVariantDetails.locator('input[name="variant_sku"]').fill(variantSku);
    await addVariantDetails.locator('input[name="variant_price"]').fill('175.00');
    await addVariantDetails.locator('input[name="variant_cost"]').fill('60.00');
    await addVariantDetails.locator('textarea[name="option_values"]').fill('{"Colour":"Blue","Size":"Large"}');
    await addVariantDetails.locator('input[name="initial_stock"]').fill('5');
    await addVariantDetails.locator('select[name="location_id"]').selectOption({ label: 'Main location' });
    await addVariantDetails.getByRole('button', { name: 'Add variant' }).click();
    await expect(page.getByText('Product variant added with its opening stock.')).toBeVisible();
    const variantDetails = page.locator('.product-management-row').filter({ hasText: productTitle }).locator('details').filter({ hasText: variantTitle });
    await expect(variantDetails.locator('summary')).toContainText(variantTitle);
    await expect(variantDetails.locator('summary')).toContainText('Colour: Blue');
    const { data: optionVariant, error: optionVariantError } = await admin!
      .from('commerce_product_variants')
.select('id,option_values,cost_minor')
      .eq('workspace_id', workspaceId)
      .eq('sku', variantSku)
      .single();
    expect(optionVariantError).toBeNull();
    expect(optionVariant?.option_values).toEqual({ Colour: 'Blue', Size: 'Large' });
    expect(optionVariant?.cost_minor).toBe(6_000);

    // Invalid bytes declared as PNG must not reach the private storage bucket.
    productRow = page.locator('.product-management-row').filter({ hasText: productTitle });
    const mediaForm = productRow.locator('form.product-media-form');
    await mediaForm.locator('input[name="image"]').setInputFiles({
      name: 'not-an-image.png',
      mimeType: 'image/png',
      buffer: Buffer.from('this is not a valid PNG image payload')
    });
    await mediaForm.getByRole('button', { name: 'Upload image' }).click();
    await expect(page.getByText(/Choose a PNG, JPEG or WebP image up to 4 MB/)).toBeVisible();

    await loadWorkspaceRecords();
    await loadBaseVariantRecord();
    const { data: variantRow, error: variantError } = await admin!
      .from('commerce_product_variants')
.select('id,price_minor,cost_minor,currency')
      .eq('workspace_id', workspaceId)
      .eq('sku', variantSku)
      .single();
    expect(variantError).toBeNull();
    expect(variantRow?.price_minor).toBe(17_500);
    expect(variantRow?.cost_minor).toBe(6_000);
    expect(variantRow?.currency).toBe('NGN');

    const { data: baseCostRow, error: baseCostError } = await admin!
      .from('commerce_product_variants')
      .select('cost_minor')
      .eq('workspace_id', workspaceId)
      .eq('sku', baseSku)
      .single();
    expect(baseCostError).toBeNull();
    expect(baseCostRow?.cost_minor).toBe(4_000);
  });

  test('merchant creates a customer profile and sees the persisted contact details', async ({ page }) => {
    expect(admin).toBeDefined();
    expect(workspaceId).toBeTruthy();
    await page.goto('/customers');
    await expect(page.getByRole('heading', { name: 'Customers', exact: true })).toBeVisible();

    await page.getByLabel('Full name').fill('Browser Test Buyer');
    await page.getByLabel('Email').fill(e2eCustomerEmail);
    await page.getByLabel('Phone').fill(e2eCustomerPhone);
    await page.getByRole('button', { name: 'Save customer' }).click();

    await expect(page.getByText('Customer added.')).toBeVisible();
    await expect(page.locator('.customer-row').filter({ hasText: e2eCustomerEmail })).toContainText('Browser Test Buyer');
    await expect(page.locator('.customer-row').filter({ hasText: e2eCustomerEmail })).toContainText(e2eCustomerPhone);

    const { data: customer, error } = await admin!
      .from('commerce_customers')
      .select('id,full_name,email,phone')
      .eq('workspace_id', workspaceId)
      .eq('email', e2eCustomerEmail)
      .single();
    if (error || !customer) throw new Error('Customer profile was not persisted.');
    expect(customer.full_name).toBe('Browser Test Buyer');
    expect(customer.phone).toBe(e2eCustomerPhone);
  });

  test('owner invites a manager, the verified member accepts once, and replay is rejected', async ({ page, browser }) => {
    expect(admin).toBeDefined();
    expect(workspaceId).toBeTruthy();

    await page.goto('/team');
    await expect(page.getByRole('heading', { name: 'Team & permissions', exact: true })).toBeVisible();
    const invitePanel = page.locator('details.workflow-disclosure').filter({ hasText: 'Invite a team member' });
    await invitePanel.locator('summary').click();
    await expect(page.getByLabel('Team member email')).toBeVisible();
    await page.getByLabel('Team member email').fill(invitedManagerEmail);
    await page.getByLabel('Workspace role').selectOption('manager');
    await page.getByRole('button', { name: 'Create invitation' }).click();
    await expect(page.getByText('Invitation link ready')).toBeVisible();
    await expect(page.getByText(/Email delivery is not connected yet/)).toBeVisible();

    const invitationUrl = await page.getByLabel('Invitation link').inputValue();
    const invitationToken = new URL(invitationUrl).searchParams.get('token') ?? '';
    expect(invitationToken).toMatch(/^[a-f0-9]{64}$/);
    const tokenHash = createHash('sha256').update(invitationToken, 'utf8').digest('hex');

    const { data: invitation, error: invitationError } = await admin!
      .from('commerce_workspace_invitations')
      .select('id,email,role,token_hash,status,expires_at,accepted_at,accepted_by')
      .eq('workspace_id', workspaceId)
      .eq('email', invitedManagerEmail)
      .single();
    if (invitationError || !invitation) throw new Error('Manager invitation was not persisted.');
    expect(invitation.role).toBe('manager');
    expect(invitation.status).toBe('pending');
    expect(invitation.token_hash).toBe(tokenHash);

    const { data: invitedUser, error: invitedUserError } = await admin!.auth.admin.createUser({
      email: invitedManagerEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: 'Commerce E2E Manager' }
    });
    if (invitedUserError || !invitedUser.user) throw new Error('Verified invited user could not be created.');
    invitedUserId = invitedUser.user.id;

    const invitedContext = await browser.newContext();
    try {
      const invitedPage = await invitedContext.newPage();
      await signIn(invitedPage, invitedManagerEmail);
      await invitedPage.goto(invitationUrl);
      await expect(invitedPage.getByText(invitedManagerEmail)).toBeVisible();
      await invitedPage.getByRole('button', { name: 'Accept invitation' }).click();
      await expect(invitedPage).toHaveURL(/\/dashboard\?joined=1$/);

      const { data: membership, error: membershipError } = await admin!
        .from('commerce_workspace_members')
        .select('role')
        .eq('workspace_id', workspaceId)
        .eq('user_id', invitedUserId)
        .single();
      if (membershipError || !membership) throw new Error('Accepted manager membership was not persisted.');
      expect(membership.role).toBe('manager');

      const { data: acceptedInvitation, error: acceptedError } = await admin!
        .from('commerce_workspace_invitations')
        .select('status,accepted_by,accepted_at')
        .eq('id', invitation.id)
        .single();
      if (acceptedError || !acceptedInvitation) throw new Error('Invitation acceptance was not recorded.');
      expect(acceptedInvitation.status).toBe('accepted');
      expect(acceptedInvitation.accepted_by).toBe(invitedUserId);
      expect(acceptedInvitation.accepted_at).toBeTruthy();

      await invitedPage.goto('/team');
      await expect(invitedPage).toHaveURL(/\/dashboard(?:\?|$)/);

      await invitedPage.goto(invitationUrl);
      await invitedPage.getByRole('button', { name: 'Accept invitation' }).click();
      await expect(invitedPage).toHaveURL(/\/invite\/accept\?token=.*&error=accept$/);

      await page.reload();
      const invitationHistory = page.locator('section.surface-card')
        .filter({ has: page.getByRole('heading', { name: 'Invitations', exact: true }) });
      const acceptedInvitationRow = invitationHistory.locator('.invitation-row')
        .filter({ hasText: invitedManagerEmail });
      await expect(acceptedInvitationRow).toContainText('accepted');
    } finally {
      await invitedContext.close();
    }
  });

  test('inventory records opening stock, rejects overselling adjustments, and persists valid adjustments', async ({ page }) => {
    expect(admin).toBeDefined();
    expect(workspaceId).toBeTruthy();
    expect(baseVariantId).toBeTruthy();
    await page.goto('/inventory');

    const stockRow = page.locator('.inventory-stock-table tbody tr.inventory-stock-row').first();
    await expect(stockRow).toBeVisible();
    for (const label of ['Product / SKU', 'Location', 'On hand', 'Reserved', 'Available']) {
      await expect(stockRow.locator('td[data-label="' + label + '"]')).toBeVisible();
    }
    const isNarrowViewport = await page.evaluate(() => window.innerWidth <= 650);
    if (isNarrowViewport) await expect(stockRow).toHaveCSS('display', 'grid');

    const { data: initialLevel, error: initialError } = await admin!
      .from('commerce_inventory_levels')
      .select('quantity_on_hand,quantity_reserved')
      .eq('workspace_id', workspaceId)
      .eq('variant_id', baseVariantId)
      .eq('location_id', locationId)
      .single();
    expect(initialError).toBeNull();
    expect(initialLevel?.quantity_on_hand).toBe(10);
    expect(initialLevel?.quantity_reserved).toBe(0);

    const adjustmentPanel = page.locator('details.inventory-tool-disclosure')
      .filter({ hasText: 'Adjust stock' });
    await adjustmentPanel.locator('summary').click();
    const adjustmentForm = adjustmentPanel.locator('form');
    await adjustmentForm.getByLabel('Product variant').selectOption(baseVariantId!);
    await adjustmentForm.getByLabel('Location').selectOption(locationId!);
    await adjustmentForm.getByLabel('Quantity change').fill('-99');
    await adjustmentForm.getByLabel('Reason').fill('E2E oversell prevention check');
    await adjustmentForm.getByRole('button', { name: 'Save adjustment' }).click();
    // The isolated DB-backed server action can take slightly over five seconds
    // under mobile Chromium load; keep the exact rejection redirect assertion.
    await expect(page).toHaveURL(/\/inventory\?error=adjust$/, { timeout: 15_000 });
    await expect(page.getByText('The stock change could not be saved.')).toBeVisible({ timeout: 15_000 });

    await adjustmentPanel.locator('summary').click();
    await adjustmentForm.getByLabel('Product variant').selectOption(baseVariantId!);
    await adjustmentForm.getByLabel('Location').selectOption(locationId!);
    await adjustmentForm.getByLabel('Quantity change').fill('2');
    await adjustmentForm.getByLabel('Reason').fill('E2E synthetic goods receipt');
    await adjustmentForm.getByRole('button', { name: 'Save adjustment' }).click();
    await expect(page).toHaveURL(/\/inventory\?adjusted=1$/, { timeout: 15_000 });
    await expect(page.getByText('Stock adjustment saved.')).toBeVisible();

    const { data: adjustedLevel, error: adjustedError } = await admin!
      .from('commerce_inventory_levels')
      .select('quantity_on_hand,quantity_reserved')
      .eq('workspace_id', workspaceId)
      .eq('variant_id', baseVariantId)
      .eq('location_id', locationId)
      .single();
    expect(adjustedError).toBeNull();
    expect(adjustedLevel?.quantity_on_hand).toBe(12);
    expect(adjustedLevel?.quantity_reserved).toBe(0);
  });

  test('merchant can create, customise and rename a draft store', async ({ page }) => {
    await page.goto('/stores');
    const storeSlug = 'workflow-qa-' + Date.now().toString(36);
    const storeName = 'Workflow QA ' + storeSlug;
    const createForm = page.locator('section.surface-card.form-card').filter({ hasText: 'Create a store' }).locator('form');
    await createForm.getByLabel('Store name').fill(storeName);
    await createForm.getByLabel('Store URL slug').fill(storeSlug);
    await createForm.getByRole('button', { name: 'Create store' }).click();

    // Database-backed server actions and their RSC redirects can exceed the
    // five-second default on the isolated CI stack.
    await expect(page).toHaveURL(/\/store-builder\?store=.*&created=1$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Store Builder', exact: true })).toBeVisible();
    await expect(page.getByText('Store created. Your Store Builder is ready: customise the design and save it as a private draft.')).toBeVisible();
    const { data: persistedStore, error: persistedStoreError } = await admin!
      .from('commerce_stores')
      .select('id,name,slug,status')
      .eq('workspace_id', workspaceId)
      .eq('slug', storeSlug)
      .single();
    expect(persistedStoreError, 'Create Store must persist the selected workspace, name, slug and draft status').toBeNull();
    expect(persistedStore).toMatchObject({ name: storeName, slug: storeSlug, status: 'draft' });
    await page.getByRole('button', { name: /Choose a starter template/ }).click();
    await expect(page.getByRole('heading', { name: 'Choose a storefront designed for your business' })).toBeVisible();
    const templateCards = page.locator('article.store-starter-template');
    await expect(templateCards).toHaveCount(8);
    const templateControls = await templateCards.locator('button').evaluateAll((buttons) => buttons.map((button) => ({
      accessibleName: button.textContent?.trim() || button.getAttribute('aria-label') || '',
      pressedState: button.getAttribute('aria-pressed')
    })));
    expect(templateControls).toHaveLength(8);
    expect(templateControls.every((control) => control.accessibleName.length > 0 && control.pressedState === 'false')).toBe(true);

    const originalViewport = page.viewportSize() ?? { width: 1280, height: 800 };
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileGridColumns = await page.locator('.store-starter-template-grid').evaluate((element) =>
      window.getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length
    );
    expect(mobileGridColumns).toBe(1);
    await page.setViewportSize(originalViewport);

    const foodTemplate = page.locator('article.store-starter-template').filter({ hasText: 'Food & Grocery' });
    await foodTemplate.getByRole('button', { name: 'Use this template' }).click();
    await expect(page.locator('.store-builder-preview-frame > [data-storefront-renderer="true"]').getByRole('heading', { name: 'Stock up on what you need.' })).toBeVisible();
    await page.getByRole('button', { name: 'Go to step: Review & publish' }).click();
    const saveStatus = page.getByRole('status').filter({ hasText: 'All changes saved privately' });
    await expect(saveStatus).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await page.getByRole('button', { name: /Choose a starter template/ }).click();
    const restoredFoodTemplate = page.locator('article.store-starter-template').filter({ hasText: 'Food & Grocery' });
    await expect(restoredFoodTemplate.getByRole('button', { name: 'Apply again' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Go to step: Review & publish' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'All changes saved privately' })).toBeVisible();

    await page.goto('/stores');
    const duplicateForm = page.locator('section.surface-card.form-card').filter({ hasText: 'Create a store' }).locator('form');
    await duplicateForm.getByLabel('Store name').fill(storeName + ' Duplicate');
    await duplicateForm.getByLabel('Store URL slug').fill(storeSlug);
    await duplicateForm.getByRole('button', { name: 'Create store' }).click();
    await expect(page).toHaveURL(/\/stores\?error=duplicate$/, { timeout: 15_000 });
    await expect(page.getByText('That store URL is already in use in this workspace. Choose another slug.')).toBeVisible();
    const { data: duplicateRows, error: duplicateRowsError } = await admin!
      .from('commerce_stores')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('slug', storeSlug);
    expect(duplicateRowsError).toBeNull();
    expect(duplicateRows).toHaveLength(1);

    const storeRow = page.locator('.store-row').filter({ hasText: storeName });
    await expect(storeRow.getByRole('link', { name: 'Customise store' })).toBeVisible();
    await storeRow.locator('details.store-row-edit summary').click();
    const renamedStore = storeName + ' Updated';
    const renamedSlug = storeSlug + '-updated';
    await storeRow.getByLabel('Store name').fill(renamedStore);
    await storeRow.getByLabel('Store URL slug').fill(renamedSlug);
    await storeRow.getByRole('button', { name: 'Save store details' }).click();

    await expect(page).toHaveURL(/\/stores\?updated=1$/, { timeout: 15_000 });
    await expect(page.getByText('Store details updated. Your catalogue and saved designs are unchanged.')).toBeVisible({ timeout: 15_000 });
    const updatedRow = page.locator('.store-row').filter({ hasText: renamedStore });
    await expect(updatedRow).toContainText('/' + renamedSlug);
    await expect(updatedRow.getByRole('link', { name: 'Customise store' })).toBeVisible();
  });

  test('store builder edits branding, uploads a logo, manages pages, restores versions and publishes', async ({ page, browser }, testInfo) => {
    await page.goto('/stores');
    const mainStoreRow = page.locator('.store-row').filter({ hasText: '/main' });
    if (await mainStoreRow.getByRole('button', { name: 'Activate storefront', exact: true }).count()) {
      await mainStoreRow.getByRole('button', { name: 'Activate storefront', exact: true }).click();
      await expect(page.getByText('Your storefront is live.')).toBeVisible();
    } else {
      await expect(mainStoreRow.getByRole('button', { name: 'Pause storefront', exact: true })).toBeVisible();
    }

    await page.goto('/store-builder');
    await expect(page.getByRole('heading', { name: 'Store Builder', exact: true })).toBeVisible();

    // A theme is presentation-only. Snapshot the commerce records before editing
    // and publishing so visual changes cannot silently rewrite business data.
    const readCommerceState = async () => {
      const queries = await Promise.all([
        admin!.from('commerce_products').select('id,title,description,status').eq('workspace_id', workspaceId).order('id'),
        admin!.from('commerce_product_variants').select('id,product_id,sku,title,price_minor,currency,option_values').eq('workspace_id', workspaceId).order('id'),
        admin!.from('commerce_inventory_levels').select('id,variant_id,location_id,quantity_on_hand,quantity_reserved').eq('workspace_id', workspaceId).order('id'),
        admin!.from('commerce_customers').select('id,full_name,email,phone').eq('workspace_id', workspaceId).order('id'),
        admin!.from('commerce_orders').select('id,order_number,status,payment_status,currency,subtotal_minor,total_minor,created_at').eq('workspace_id', workspaceId).order('id'),
        admin!.from('commerce_order_items').select('id,order_id,variant_id,location_id,title_snapshot,sku_snapshot,quantity,unit_price_minor').eq('workspace_id', workspaceId).order('id'),
        admin!.from('commerce_payment_attempts').select('id,order_id,provider,amount_minor,currency,status,verified_at').eq('workspace_id', workspaceId).order('id')
      ]);
      for (const result of queries) expect(result.error, 'commerce state snapshot query should succeed').toBeNull();
      return queries.map((result) => result.data);
    };
    const commerceStateBeforeThemeChanges = await readCommerceState();
    await page.getByRole('button', { name: 'Mobile', exact: true }).click();
    await expect(page.locator('.store-builder-preview-frame')).toHaveClass(/is-mobile/);
    await page.getByRole('button', { name: 'Desktop', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.store-builder-preview-frame')).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await goToStoreBuilderStep(page, 'Brand');

    // Capture the canonical renderer at both supported viewport sizes for every preset.
    // Attach the actual PNGs to the E2E report and assert that each preset produces
    // a distinct render. This avoids inventing golden baselines before the isolated
    // Supabase-backed browser suite can be run to establish them.
    const visualPresets = [
      { id: 'atelier', name: 'Atelier' },
      { id: 'studio', name: 'Studio' },
      { id: 'market', name: 'Market' },
      { id: 'luxe', name: 'Luxe' },
      { id: 'bold', name: 'Bold' },
      { id: 'nature', name: 'Nature' }
    ];
    const desktopRenderHashes = new Set<string>();
    const mobileRenderHashes = new Set<string>();
    const previewRenderer = page.locator('.store-builder-preview-frame > [data-storefront-renderer="true"]');
    for (const preset of visualPresets) {
      // Select by the stable preset ID used by the Store Builder's radio input.
      // Matching visible label text is brittle because the card contains nested
      // artwork and descriptive text before the preset name.
      const presetRadio = page.locator('input[name="design-preview"][value="' + preset.id + '"]');
      const presetCard = page.locator('label.store-builder-preset').filter({ has: presetRadio });
      await expect(presetCard).toHaveCount(1);
      await presetCard.click();
      await expect(presetRadio).toBeChecked();
      await expect(previewRenderer).toBeVisible();
      await page.getByRole('button', { name: 'Desktop', exact: true }).click();
      const desktopRender = await previewRenderer.screenshot({ animations: 'disabled' });
      desktopRenderHashes.add(createHash('sha256').update(desktopRender).digest('hex'));
      await testInfo.attach(`storefront-${preset.id}-desktop`, {
        body: desktopRender, contentType: 'image/png'
      });
      await page.getByRole('button', { name: 'Mobile', exact: true }).click();
      const mobileRender = await previewRenderer.screenshot({ animations: 'disabled' });
      mobileRenderHashes.add(createHash('sha256').update(mobileRender).digest('hex'));
      await testInfo.attach(`storefront-${preset.id}-mobile`, {
        body: mobileRender, contentType: 'image/png'
      });
    }
    expect(desktopRenderHashes.size, 'all six desktop presets should render distinctly').toBe(visualPresets.length);
    expect(mobileRenderHashes.size, 'all six mobile presets should render distinctly').toBe(visualPresets.length);
    await page.getByRole('button', { name: 'Desktop', exact: true }).click();

    const headingFont = page.getByLabel('Heading font');
    await headingFont.selectOption('serif');
    await page.getByRole('button', { name: '↶ Undo' }).click();
    await expect(headingFont).toHaveValue('sans');
    await page.getByRole('button', { name: '↷ Redo' }).click();
    await expect(headingFont).toHaveValue('serif');

    const storefrontTestPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAIAAABMXPacAAAACXBIWXMAAAPoAAAD6AG1e1JrAAABwUlEQVR4nO3VSREDQRADwUUxiAqG+eMwDD06I4SgdH3vF70dhA/9N40gA2JAl1uoATGgeQw1oDkIE9RN+YAY0DyGGtAchAnqpnxADGgeQw1oDsIEdVM+IAY0j6EGNAdhgropHxADmsdQA5qDMEHdlA+IAc1jqAHNQZigbsoHxIDmMdSA5iBMUDflA2JA8xhqQHMQJqib8gExoHkMNaA5CBPUTfmAGNA8hhrQHIQJ6qZ8QAxoHkMNaA7CBHVTPiAGNI+hBjQHYYK6KR8QA5rHUAOagzBB3ZQPiAHNY6gBzUGYoG7KB8SA5jHUgOYgTFA35QNiQPMYakBzECaom/IBMaB5DDWgOQgT1E35gBjQPIYa0ByECeqmfEAMaB5DDWgOwgR1Uz4gBjSPoQY0B2GCuikfEAOax1ADmoMwQd2UD4gBzWOoAc1BmKBuygfEgOYx1IDmIExQN+UDYkDzGGpAcxAmqJvyATGgeQw1oDkIE9RN+YAY0DyGGtAchAnqpnxADGgeQw1oDsIEdVM+IAY0j6EGNAdhgropHxADmsdQA5qDMEHdlA+IAc1jqAHNQZigbsoHxIDmMdSA5iBMUHMWE/0B6XuCpNtELxIAAAAASUVORK5CYII=', 'base64');
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'commerce-store-logo.png', mimeType: 'image/png', buffer: storefrontTestPng
    });
    const draftLogo = page.getByRole('img', { name: 'Current store logo' });
    await expect(draftLogo).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Uploading and checking image…')).toBeHidden();
    const draftLogoUrl = await draftLogo.getAttribute('src');
    expect(draftLogoUrl).toBeTruthy();
    const anonymousContext = await browser.newContext();
    try {
      const anonymousImage = await anonymousContext.request.get(new URL(draftLogoUrl!, baseUrl).toString());
      expect(anonymousImage.status()).toBe(404);
    } finally {
      await anonymousContext.close();
    }

    await goToStoreBuilderStep(page, 'Review & publish');
    await expect(page.locator('.store-builder-save-status'))
      .toContainText('All changes saved privately', { timeout: 20_000 });
    await page.getByLabel('Publication name').fill('Image-less release must be blocked');
    await page.getByRole('button', { name: 'Publish design' }).click();
    await expect(page).toHaveURL(/\/store-builder\?.*error=hero_image_required/);
    await expect(page.getByText(/Upload your own hero image in Homepage settings before publishing/)).toBeVisible();

    await goToStoreBuilderStep(page, 'Homepage');
    const heroSection = page.locator('.store-builder-section').first();
    await heroSection.locator('input[type="file"]').setInputFiles({
      name: 'commerce-hero.png', mimeType: 'image/png', buffer: storefrontTestPng
    });
    await expect(heroSection.locator('.store-builder-section-image-preview')).toBeVisible({ timeout: 15_000 });

    await goToStoreBuilderStep(page, 'Pages & SEO');
    await page.getByLabel('New page title').fill('Our story');
    await page.getByLabel('Page URL slug').fill('our-story');
    await page.getByRole('button', { name: '＋ Add page' }).click();
    const pageEditor = page.locator('.store-builder-page-editor').filter({ has: page.locator('input[value="our-story"]') });
    await expect(pageEditor).toBeVisible();
    await pageEditor.getByLabel('Visible').check();
    await expect(pageEditor.getByLabel('Visible')).toBeChecked();
    const expectStoryPageInDraft = async () => {
      const draft = JSON.parse(await page.locator('input[name="theme_json"]').inputValue()) as {
        pages: Array<{ slug: string; enabled: boolean; seoTitle?: string; indexingEnabled?: boolean }>;
        seo?: { title: string; description: string; canonicalUrl: string; openGraphImageUrl: string; indexingEnabled: boolean };
        redirects?: Array<{ from: string; to: string; permanent: boolean }>;
      };
      expect(draft.pages.find((item) => item.slug === 'our-story')?.enabled).toBe(true);
      expect(draft.pages.find((item) => item.slug === 'our-story')).toMatchObject({
        seoTitle: 'Our story | Northstar',
        indexingEnabled: false
      });
      expect(draft.seo).toMatchObject({
        title: 'Northstar official store',
        description: 'Thoughtful products from Northstar, made for everyday life.',
        canonicalUrl: 'https://northstar.example.test/',
        openGraphImageUrl: 'https://cdn.example.test/northstar-store.jpg',
        indexingEnabled: true
      });
      expect(draft.redirects).toContainEqual(expect.objectContaining({
        from: '/old-story', to: '/our-story', permanent: true
      }));
    };
    await pageEditor.getByLabel('Page content').fill('We are a local business serving customers with thoughtful products.');
    await pageEditor.getByLabel('SEO title').fill('Our story | Northstar');
    await pageEditor.getByLabel('SEO description').fill('Read the story behind Northstar and our thoughtful products.');
    await pageEditor.getByLabel('Canonical URL override').fill('https://northstar.example.test/our-story');
    await pageEditor.getByLabel('Social sharing image URL').fill('https://cdn.example.test/northstar-story.jpg');
    await pageEditor.getByLabel('Allow search engines to index this page').uncheck();

    const seoSettings = page.locator('fieldset').filter({ has: page.getByText('SEO and discoverability') });
    await seoSettings.getByLabel(/Store title/).fill('Northstar official store');
    await seoSettings.getByLabel(/Search description/).fill('Thoughtful products from Northstar, made for everyday life.');
    await seoSettings.getByLabel(/Canonical URL/).fill('https://northstar.example.test/');
    await seoSettings.getByLabel(/Social sharing image URL/).fill('https://cdn.example.test/northstar-store.jpg');
    await page.getByLabel(/Old path/).fill('/old-story');
    await page.getByLabel(/New path/).fill('/our-story');
    await page.getByRole('button', { name: '＋ Add redirect' }).click();
    await expectStoryPageInDraft();
    await page.getByLabel('Preview page').selectOption('our-story');
    const editorContentPage = page.locator('.store-builder-preview-frame .storefront-content-article');
    await expect(editorContentPage.getByRole('heading', { name: 'Our story', exact: true })).toBeVisible();
    await expect(editorContentPage).toContainText('We are a local business serving customers with thoughtful products.');
    await expect(page.locator('.store-builder-preview-frame .storefront-page-nav').getByRole('link', { name: 'Home' })).toBeVisible();
    await expect(page.locator('.store-builder-preview-frame .storefront-cart-link')).toHaveCount(0);
    const editorShellClass = await page.locator('.store-builder-preview-frame > .storefront-shell').getAttribute('class');
    const editorShellStyle = await page.locator('.store-builder-preview-frame > .storefront-shell').evaluate((node) => ({
      accent: (node as HTMLElement).style.getPropertyValue('--storefront-accent'),
      headingFont: (node as HTMLElement).style.getPropertyValue('--storefront-heading-font'),
      bodyFont: (node as HTMLElement).style.getPropertyValue('--storefront-body-font')
    }));
    const editorContentPageClass = await editorContentPage.getAttribute('class');
    await goToStoreBuilderStep(page, 'Review & publish');
    await expect(page.locator('.store-builder-save-status'))
      .toContainText('All changes saved privately', { timeout: 20_000 });
    await expect(page.locator('.store-builder-page-editor').last().getByLabel('Visible')).toBeChecked();
    await expectStoryPageInDraft();

    await page.getByLabel('Name this revision').fill('Northstar launch baseline');
    await page.getByRole('button', { name: 'Save named revision' }).click();
    const namedBaseline = page.locator('.store-builder-version-history article').filter({ hasText: 'Northstar launch baseline' });
    await expect(namedBaseline).toBeVisible();

    await goToStoreBuilderStep(page, 'Brand');
    await page.getByLabel('Store background').selectOption('warm');
    await goToStoreBuilderStep(page, 'Review & publish');
    await expect(page.getByRole('button', { name: 'Publish design' })).toBeDisabled();
    await expect(page.locator('.store-builder-save-status'))
      .toContainText('All changes saved privately', { timeout: 20_000 });
    await page.reload();
    await goToStoreBuilderStep(page, 'Brand');
    await expect(page.getByLabel('Store background')).toHaveValue('warm');
    await goToStoreBuilderStep(page, 'Pages & SEO');
    await expect(page.locator('.store-builder-page-editor').last().getByLabel('Visible')).toBeChecked();
    await expectStoryPageInDraft();
    await goToStoreBuilderStep(page, 'Review & publish');
    await expect(page.locator('.store-builder-version-history')).toContainText('Northstar launch baseline');
    const savedBaseline = page.locator('.store-builder-version-history article').filter({ hasText: 'Northstar launch baseline' });
    await savedBaseline.getByRole('button', { name: 'Compare' }).click();
    await expect(savedBaseline.locator('.store-builder-change-summary'))
      .toContainText('Brand identity, typography or layout changed');
    // Restore the exact persisted snapshot that contains the enabled custom page.
    // Do not rely on presentation order when multiple snapshots share the same label.
    const { data: storeRecord, error: storeLookupError } = await admin!
      .from('commerce_stores')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('slug', 'main')
      .single();
    expect(storeLookupError).toBeNull();
    expect(storeRecord).toBeTruthy();
    const { data: channelRecord, error: channelLookupError } = await admin!
      .from('commerce_sales_channels')
      .select('settings')
      .eq('workspace_id', workspaceId)
      .eq('kind', 'online_store')
      .single();
    expect(channelLookupError).toBeNull();
    const settings = channelRecord?.settings as {
      storefrontThemeHistory?: Record<string, Array<{
        id: string;
        theme?: {
          pages?: Array<{ slug: string; enabled: boolean }>;
          seo?: { title?: string };
          redirects?: Array<{ from: string; to: string; permanent: boolean }>;
        };
      }>>;
      storefrontDrafts?: Record<string, {
        pages?: Array<{ slug: string; enabled: boolean }>;
        seo?: { title?: string };
        redirects?: Array<{ from: string; to: string; permanent: boolean }>;
      }>;
    } | undefined;
    const storeHistory = settings?.storefrontThemeHistory?.[storeRecord!.id] ?? [];
    const restorableRevision = storeHistory
      .find((revision) => revision.theme?.pages?.some((item) => item.slug === 'our-story' && item.enabled)
        && revision.theme?.seo?.title === 'Northstar official store'
        && revision.theme?.redirects?.some((item) => item.from === '/old-story' && item.to === '/our-story'));
    const draftPages = (settings?.storefrontDrafts?.[storeRecord!.id] as { pages?: Array<{ slug: string; enabled: boolean }> } | undefined)?.pages ?? [];
    expect(
      restorableRevision,
      'A saved version containing the enabled custom page should exist. ' + JSON.stringify({
        storeId: storeRecord!.id,
        settingsKeys: Object.keys(settings ?? {}),
        historyStoreIds: Object.keys(settings?.storefrontThemeHistory ?? {}),
        historyCount: storeHistory.length,
        historyPageSlugs: storeHistory.map((revision) => revision.theme?.pages?.filter((item) => item.enabled).map((item) => item.slug) ?? []),
        draftPageSlugs: draftPages.filter((item) => item.enabled).map((item) => item.slug)
      })
    ).toBeTruthy();
    const restoreForm = page.locator('.store-builder-version-history form').filter({
      has: page.locator(`input[name="revision_id"][value="${restorableRevision!.id}"]`)
    });
    await expect(restoreForm).toHaveCount(1);
    await expect(restoreForm.locator('input[name="revision_id"]')).toHaveValue(restorableRevision!.id);
    await expect(restoreForm.getByRole('button', { name: 'Restore as draft' })).toBeVisible();
    const restoreRequestPromise = page.waitForRequest((request) =>
      request.method() === 'POST' && request.headers()['next-action'] !== undefined
    );
    await restoreForm.getByRole('button', { name: 'Restore as draft' }).click();
    const restoreRequest = await restoreRequestPromise;
    const restoreResponse = await restoreRequest.response();
    expect(restoreResponse?.status()).toBeLessThan(400);
    await expect(page).toHaveURL(/\/store-builder\?.*restored=1/);
    await goToStoreBuilderStep(page, 'Pages & SEO');
    await expect(page.locator('.store-builder-page-editor').last().getByLabel('Visible')).toBeChecked();
    await expect(page.getByLabel(/Store title/)).toHaveValue('Northstar official store');
    await expect(page.locator('.store-builder-page-editor').last().getByLabel('SEO title')).toHaveValue('Our story | Northstar');
    await expect(page.locator('.store-builder-page-editor').last().getByLabel('Allow search engines to index this page')).not.toBeChecked();

    await goToStoreBuilderStep(page, 'Review & publish');
    await page.getByLabel('Publication name').fill('Northstar launch baseline');
    await page.getByRole('button', { name: 'Publish design' }).click();
    await expect(page).toHaveURL(/\/store-builder\?.*published=1/);
    await goToStoreBuilderStep(page, 'Review & publish');
    await expect(page.locator('.store-builder-publication-history')).toContainText('Northstar launch baseline');
    expect(await readCommerceState(), 'theme edits and publication must not mutate catalogue, inventory, customers, orders, or payments').toEqual(commerceStateBeforeThemeChanges);
    await page.addInitScript(() => {
      const target = window as Window & { __commerceLcp?: number };
      target.__commerceLcp = 0;
      if ('PerformanceObserver' in window) {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) target.__commerceLcp = entry.startTime;
        });
        try { observer.observe({ type: 'largest-contentful-paint', buffered: true }); } catch { /* unsupported observer options */ }
      }
    });
    const publishedLogoResponse = page.waitForResponse((response) => {
      const responseUrl = new URL(response.url());
      const sourceUrl = responseUrl.searchParams.get('url');
      return response.request().method() === 'GET'
        && responseUrl.pathname === '/_next/image'
        && sourceUrl?.includes('/api/storefront/brand-media/') === true;
    });
    await page.goto('/s/' + workspaceSlug + '/main');
    expect(await readCommerceState(), 'loading the published storefront must leave commerce records unchanged').toEqual(commerceStateBeforeThemeChanges);
    const optimizedLogo = await publishedLogoResponse;
    expect(optimizedLogo.status()).toBe(200);
    expect(optimizedLogo.headers()['content-type']).toMatch(/^image\/(?:avif|webp)$/);
    await expect(page.getByRole('img', { name: /logo$/ })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await auditPublishedStorefrontQuality(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await auditPublishedStorefrontQuality(page);
    await expect(page).toHaveTitle('Northstar official store');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', 'Thoughtful products from Northstar, made for everyday life.');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://northstar.example.test/');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://cdn.example.test/northstar-store.jpg');
    const structuredData = JSON.parse(await page.locator('script[type="application/ld+json"]').first().evaluate((node) => node.textContent ?? '')) as {
      '@type': string;
      itemListElement: Array<{ item: { '@type': string } }>;
    };
    expect(structuredData['@type']).toBe('ItemList');
    expect(structuredData.itemListElement.some((entry) => entry.item['@type'] === 'Product')).toBe(true);
    const sitemapResponse = await page.request.get(new URL('/sitemap.xml', baseUrl).toString());
    expect(sitemapResponse.status()).toBe(200);
    const sitemapXml = await sitemapResponse.text();
    expect(sitemapXml).toContain('https://northstar.example.test/');
    expect(sitemapXml).not.toContain('https://northstar.example.test/our-story');
    const robotsResponse = await page.request.get(new URL('/robots.txt', baseUrl).toString());
    expect(robotsResponse.status()).toBe(200);
    expect(await robotsResponse.text()).toContain('/sitemap.xml');
    const heroImageSrc = await page.locator('.storefront-hero-image').getAttribute('src');
    expect(heroImageSrc).toBeTruthy();
    expect((await page.request.get(new URL(heroImageSrc!, baseUrl).toString())).status()).toBe(200);
    await page.getByRole('link', { name: 'Our story' }).click();
    await expect(page).toHaveURL(/\/s\/[^/]+\/main\/our-story$/);
    await expect(page.getByRole('heading', { name: 'Our story', exact: true })).toBeVisible();
    await expect(page.getByText('We are a local business serving customers with thoughtful products.')).toBeVisible();
    await expect(page).toHaveTitle('Our story | Northstar');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', 'Read the story behind Northstar and our thoughtful products.');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://northstar.example.test/our-story');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://cdn.example.test/northstar-story.jpg');
    await page.goto('/s/' + workspaceSlug + '/main/old-story');
    await expect(page).toHaveURL(/\/s\/[^/]+\/main\/our-story$/);
    const liveContentPage = page.locator('main.storefront-shell .storefront-content-article');
    await expect(liveContentPage).toHaveClass(editorContentPageClass!);
    const liveShellClass = await page.locator('main.storefront-shell').getAttribute('class');
    const sharedShellClasses = (value: string | null) => (value ?? '').split(/\s+/).filter((item) => item && item !== 'store-builder-preview-shell' && item !== 'storefront-content-page').sort();
    expect(sharedShellClasses(liveShellClass)).toEqual(sharedShellClasses(editorShellClass));
    const liveShellStyle = await page.locator('main.storefront-shell').evaluate((node) => ({
      accent: (node as HTMLElement).style.getPropertyValue('--storefront-accent'),
      headingFont: (node as HTMLElement).style.getPropertyValue('--storefront-heading-font'),
      bodyFont: (node as HTMLElement).style.getPropertyValue('--storefront-body-font')
    }));
    expect(liveShellStyle).toEqual(editorShellStyle);
    await expect(page.locator('main.storefront-shell .storefront-page-nav').getByRole('link', { name: 'Home' })).toBeVisible();
    await expect(page.locator('main.storefront-shell .storefront-cart-link')).toHaveCount(0);

    // Publish a second version, then roll the live storefront back to the first.
    await page.goto('/store-builder');
    await goToStoreBuilderStep(page, 'Pages & SEO');
    await page.getByLabel(/Store title/).fill('Northstar temporary release');
    await goToStoreBuilderStep(page, 'Review & publish');
    await expect(page.locator('.store-builder-save-status'))
      .toContainText('All changes saved privately', { timeout: 20_000 });
    await page.getByLabel('Publication name').fill('Temporary storefront release');
    await page.getByRole('button', { name: 'Publish design' }).click();
    await expect(page).toHaveURL(/\/store-builder\?.*published=1/);
    await goToStoreBuilderStep(page, 'Review & publish');
    const olderRelease = page.locator('.store-builder-publication-history article')
      .filter({ hasText: 'Northstar launch baseline' });
    await expect(olderRelease).toBeVisible();
    await expect(olderRelease.getByRole('button', { name: 'Rollback live to this version' })).toBeEnabled();
    await olderRelease.getByRole('button', { name: 'Rollback live to this version' }).click();
    await expect(page).toHaveURL(/\/store-builder\?.*rolled_back=1/);
    await goToStoreBuilderStep(page, 'Review & publish');
    await expect(page.locator('.store-builder-publication-history')).toContainText('Rollback');
    await page.goto('/s/' + workspaceSlug + '/main');
    await expect(page).toHaveTitle('Northstar official store');
    await expect(page.getByRole('heading', { name: 'Thoughtful finds. Easy ordering.' })).toBeVisible();
  });

  test('concurrent Store Builder sessions reject stale edits without overwriting the latest draft', async ({ page, browser }) => {
    expect(admin).toBeDefined();
    expect(workspaceId).toBeTruthy();

    await page.goto('/store-builder');
    await expect(page.getByRole('heading', { name: 'Store Builder', exact: true })).toBeVisible();
    await goToStoreBuilderStep(page, 'Pages & SEO');
    const primaryEditorTitle = page.getByLabel('Store title');
    const originalTitle = await primaryEditorTitle.inputValue();
    const primaryRevisionToken = await page.locator('form.store-builder-form input[name="expected_state_json"]').inputValue();

    const secondContext = await browser.newContext();
    try {
      const secondPage = await secondContext.newPage();
      await signIn(secondPage, ownerEmail);
      await secondPage.goto('/store-builder');
      await expect(secondPage.getByRole('heading', { name: 'Store Builder', exact: true })).toBeVisible();
      await goToStoreBuilderStep(secondPage, 'Pages & SEO');
      const staleEditorTitle = secondPage.getByLabel('Store title');
      const staleRevisionToken = await secondPage.locator('form.store-builder-form input[name="expected_state_json"]').inputValue();
      expect(staleRevisionToken).toBe(primaryRevisionToken);

      await primaryEditorTitle.fill('Concurrent edit accepted from primary session');
      await goToStoreBuilderStep(page, 'Review & publish');
      await expect(page.locator('.store-builder-save-status'))
        .toContainText('All changes saved privately', { timeout: 20_000 });

      await staleEditorTitle.fill('Stale concurrent edit must not persist');
      await goToStoreBuilderStep(secondPage, 'Review & publish');
      await expect(secondPage.locator('.store-builder-save-status'))
        .toContainText('Editing conflict', { timeout: 20_000 });
      await expect(secondPage.locator('.store-builder-save-status'))
        .toContainText('This storefront changed in another editor');

      const { data: store, error: storeError } = await admin!
        .from('commerce_stores')
        .select('id')
        .eq('workspace_id', workspaceId)
        .eq('slug', 'main')
        .single();
      expect(storeError).toBeNull();
      expect(store).toBeTruthy();
      const { data: channel, error: channelError } = await admin!
        .from('commerce_sales_channels')
        .select('settings')
        .eq('workspace_id', workspaceId)
        .eq('kind', 'online_store')
        .single();
      expect(channelError).toBeNull();
      const settings = channel?.settings as {
        storefrontDrafts?: Record<string, { seo?: { title?: string } }>;
      } | undefined;
      expect(settings?.storefrontDrafts?.[store!.id]?.seo?.title)
        .toBe('Concurrent edit accepted from primary session');
      expect(settings?.storefrontDrafts?.[store!.id]?.seo?.title)
        .not.toBe('Stale concurrent edit must not persist');

      // Restore the editor's previous value so this isolated regression does
      // not leave synthetic draft content for the following browser scenario.
      await goToStoreBuilderStep(page, 'Pages & SEO');
      await primaryEditorTitle.fill(originalTitle);
      await goToStoreBuilderStep(page, 'Review & publish');
      await expect(page.locator('.store-builder-save-status'))
        .toContainText('All changes saved privately', { timeout: 20_000 });
    } finally {
      await secondContext.close();
    }
  });

  test('store publication, storefront search, cart persistence, and delivery-gated checkout fail safely', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition(success: (position: { coords: { latitude: number; longitude: number; accuracy: number } }) => void) {
            success({ coords: { latitude: 9.0765, longitude: 7.3986, accuracy: 45 } });
          }
        }
      });
    });
    await page.goto('/stores');
    const mainStoreRow = page.locator('.store-row').filter({ hasText: '/main' });
    if (await mainStoreRow.getByRole('button', { name: 'Activate storefront', exact: true }).count()) {
      await mainStoreRow.getByRole('button', { name: 'Activate storefront', exact: true }).click();
      await expect(page.getByText('Your storefront is live.')).toBeVisible();
    } else {
      await expect(mainStoreRow.getByRole('button', { name: 'Pause storefront', exact: true })).toBeVisible();
    }

    // Exercise the public customer path with the real persisted merchant fixture.
    // Discovery visibility is opt-in and is enabled through the owner-authorised RPC.
    const { data: publicStore, error: publicStoreError } = await admin!
      .from('commerce_stores')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('slug', 'main')
      .single();
    expect(publicStoreError).toBeNull();
    expect(publicStore).toBeTruthy();

    const publishableKey = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY;
    expect(publishableKey).toBeTruthy();
    const ownerClient = createClient(supabaseUrl, publishableKey!, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const { error: ownerSignInError } = await ownerClient.auth.signInWithPassword({
      email: ownerEmail,
      password
    });
    expect(ownerSignInError).toBeNull();
    const { error: discoveryOptInError } = await (ownerClient as unknown as SupabaseClient).rpc(
      'set_commerce_store_discovery_opt_in',
      { p_workspace_id: workspaceId, p_store_id: publicStore!.id, p_enabled: true }
    );
    expect(discoveryOptInError).toBeNull();

    await page.goto('/discover');
    await expect(page.getByRole('heading', { name: 'Find something worth buying.', exact: true })).toBeVisible();
    await page.getByRole('link', { name: productTitle, exact: true }).click();
    await expect(page).toHaveURL(new RegExp('/p/' + workspaceSlug + '/main/'));
    await expect(page.getByRole('heading', { name: productTitle, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Add to cart', exact: true }).click();
    await expect(page).toHaveURL('/s/' + workspaceSlug + '/main#checkout');
    await expect(page.getByText('Your cart · 1')).toBeVisible({ timeout: 15_000 });
    const cartKey = 'commerce-cart:' + workspaceSlug + ':main';
    const publicJourneyCart = await page.evaluate((key) => window.localStorage.getItem(key), cartKey);
    expect(publicJourneyCart).toBeTruthy();
    expect(Object.values(JSON.parse(publicJourneyCart!))).toContain(1);

    // Isolate the existing storefront-search and multi-add assertions below.
    await page.evaluate((key) => window.localStorage.removeItem(key), cartKey);
    await page.reload();
    await expect(page.getByText('Your cart · 1')).toHaveCount(0);

    await page.goto('/s/' + workspaceSlug + '/main');
    await expect(page.getByRole('heading', { name: 'Available products', exact: true })).toBeVisible();
    let productCard = page.locator('.storefront-product-card').filter({ hasText: productTitle });
    await expect(productCard).toBeVisible();

    const search = page.getByRole('searchbox', { name: 'Search products' });
    await search.fill(variantTitle);
    await expect(productCard.getByRole('heading', { name: productTitle, exact: true })).toBeVisible();
    await search.fill('no-such-commerce-product');
    await expect(page.getByText('No matching products')).toBeVisible();
    await search.fill(productTitle);

    productCard = page.locator('.storefront-product-card').filter({ hasText: productTitle });
    await expect(productCard.locator('.storefront-variant-options')).toContainText('Colour: Blue');
    await expect(productCard.locator('.storefront-variant-options')).toContainText('Size: Large');
    await productCard.locator('.storefront-variant').filter({ hasText: variantTitle }).getByRole('button', { name: 'Add +' }).click();
    await expect(page.getByText('Your cart · 1')).toBeVisible();
    await page.getByRole('button', { name: 'Add one ' + productTitle }).click();
    await expect(page.getByText('Your cart · 2')).toBeVisible();

    await page.reload();
    await expect(page.getByText('Your cart · 2')).toBeVisible();
    const storedCart = await page.evaluate((key) => window.localStorage.getItem(key), 'commerce-cart:' + workspaceSlug + ':main');
    expect(storedCart).toBeTruthy();
    expect(Object.keys(JSON.parse(storedCart!))).toHaveLength(1);

    await page.getByLabel('Your name').fill('Synthetic E2E Customer');
    await page.getByLabel('Email address').fill('customer@example.test');
    await page.getByLabel('Phone number').fill('+2348012345678');
    await page.getByLabel('Street address').fill('12 Test Street');
    await page.getByLabel('City / LGA').fill('Abuja');
    await page.getByLabel('Delivery state').selectOption('FCT');
    await page.getByRole('button', { name: 'Use my current location (optional)' }).click();
    await expect(page.locator('.storefront-form [role="status"]')).toContainText('Location ready');
    // Checkout must not proceed until the store has a valid dispatch origin and a live courier quote.
    // This isolated workspace intentionally has no shipping origin configured.
    const quoteResponsePromise = page.waitForResponse((response) =>
      response.url().includes('/api/storefront/shipping/quotes') && response.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Get live delivery rates' }).click();
    const quoteResponse = await quoteResponsePromise;
    expect(quoteResponse.request().postDataJSON().delivery_location).toEqual({
      latitude: 9.0765,
      longitude: 7.3986,
      accuracy_meters: 45
    });
    await expect(page.locator('.storefront-checkout [role="alert"]')).toContainText(/This store has not configured a pickup address yet/i);
    await expect(page.getByRole('button', { name: 'Select a live courier quote first' })).toBeDisabled();

    // Missing provider credentials must fail before order creation or stock reservation.
    const { data: orders, error } = await admin!
      .from('commerce_orders')
      .select('id')
      .eq('workspace_id', workspaceId);
    expect(error).toBeNull();
    expect(orders).toHaveLength(0);
  });


  test('merchant configures a store-specific dispatch origin and Nigerian delivery price', async ({ page }) => {
    await page.goto('/stores');
    const storeSlug = 'fulfilment-e2e-' + randomUUID().replaceAll('-', '').slice(0, 10);
    const storeName = 'Fulfilment E2E ' + storeSlug;
    const createForm = page.locator('section.surface-card.form-card').filter({ hasText: 'Create a store' }).locator('form');
    await createForm.getByLabel('Store name').fill(storeName);
    await createForm.getByLabel('Store URL slug').fill(storeSlug);
    await createForm.getByRole('button', { name: 'Create store' }).click();
    await expect(page).toHaveURL(/store-builder.*created=1$/);

    await page.goto('/stores');
    await page.locator('.store-settings-disclosure').filter({ hasText: 'Pickup addresses & package settings' }).locator('summary').click();
    const originCard = page.locator('.store-delivery-settings').nth(0)
      .locator('.store-delivery-card').filter({ hasText: storeName + ' pickup address' });
    const originForm = originCard.locator('form');
    await originForm.getByLabel('Pickup contact name').fill('Fulfilment Test Dispatcher');
    await originForm.getByLabel('Pickup phone').fill('+2348012345678');
    await originForm.getByLabel('Contact email').fill('dispatch@example.test');
    await originForm.getByLabel('Street / warehouse address').fill('12 Test Warehouse Road');
    await originForm.getByLabel('Landmark or unit (optional)').fill('Near Test Market');
    await originForm.getByLabel('City / LGA').fill('Abuja');
    await originForm.getByLabel('State').selectOption('FCT');
    await originForm.getByLabel('Postal code (optional)').fill('900001');
    await originForm.getByLabel('Shipbubble package category ID').fill('3');
    await originForm.getByLabel('Length (cm)').fill('25');
    await originForm.getByLabel('Width (cm)').fill('20');
    await originForm.getByLabel('Height (cm)').fill('10');
    await originForm.getByRole('button', { name: 'Save dispatch settings' }).click();
    await expect(page).toHaveURL(/\/stores\?shipping=saved$/, { timeout: 15_000 });
    await expect(page.getByText('Dispatch address and package defaults saved. Courier address validation happens when the first live quote is requested.')).toBeVisible({ timeout: 15_000 });

    await page.goto('/stores');
    await page.locator('.store-settings-disclosure').filter({ hasText: 'Pickup addresses & package settings' }).locator('summary').click();
    const savedOriginForm = page.locator('.store-delivery-settings').nth(0)
      .locator('.store-delivery-card').filter({ hasText: storeName + ' pickup address' }).locator('form');
    await expect(savedOriginForm.getByLabel('Pickup contact name')).toHaveValue('Fulfilment Test Dispatcher');
    await expect(savedOriginForm.getByLabel('State')).toHaveValue('FCT');

    await page.locator('.store-settings-disclosure').filter({ hasText: 'Nigerian delivery zones' }).locator('summary').click();
    const deliveryCard = page.locator('.store-delivery-settings').nth(1)
      .locator('.store-delivery-card').filter({ hasText: storeName });
    const deliveryForm = deliveryCard.locator('form');
    await deliveryForm.locator('select[name="state"]').selectOption('FCT');
    await deliveryForm.locator('input[name="delivery_fee"]').fill('2500.00');
    await deliveryForm.getByLabel('Availability').selectOption('true');
    await deliveryForm.getByLabel('Minimum days').fill('1');
    await deliveryForm.getByLabel('Maximum days').fill('3');
    await deliveryForm.getByRole('button', { name: 'Save delivery zone' }).click();
    await expect(page.getByText('Delivery zone saved. Customer checkout will now calculate this fee automatically.')).toBeVisible();

    await page.goto('/stores');
    await page.locator('.store-settings-disclosure').filter({ hasText: 'Nigerian delivery zones' }).locator('summary').click();
    const savedDeliveryCard = page.locator('.store-delivery-settings').nth(1)
      .locator('.store-delivery-card').filter({ hasText: storeName });
    await expect(savedDeliveryCard).toContainText('2,500.00');
    await expect(savedDeliveryCard).toContainText('1–3 days');
  });

  test('online POS rejects a walk-in buyer before creating an unpaid order', async ({ page }) => {
    expect(admin).toBeDefined();
    const { count: beforeCount, error: beforeError } = await admin!
      .from('commerce_orders')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId);
    expect(beforeError).toBeNull();

    await page.goto('/pos');
    await page.getByLabel('Customer (optional for cash; required for online checkout)').selectOption('');
    await page.getByLabel('Payment method').selectOption('paystack');
    await page.getByRole('button', { name: 'Create order' }).click();

    await expect(page).toHaveURL(/\/pos\?error=customer_email$/);
    await expect(page.getByText('Online checkout needs a customer selected with a valid email address. No payment order was created.')).toBeVisible();

    const { count: afterCount, error: afterError } = await admin!
      .from('commerce_orders')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId);
    expect(afterError).toBeNull();
    expect(afterCount).toBe(beforeCount);
  });

  test('POS creates a paid cash order, stores tender and change, and renders a private-data-safe receipt', async ({ page }) => {
    expect(baseVariantId).toBeTruthy();
    await page.goto('/pos');
    await expect(page.getByRole('heading', { name: 'Point of sale', exact: true, level: 1 })).toBeVisible();

    await page.getByLabel(/^Item 1/).selectOption(baseVariantId!);
    await page.getByLabel('Cash received (NGN)').fill('140.00');
    await expect(page.getByText(/Change due/)).toBeVisible();
    await expect(page.getByText(/₦15\.00/)).toBeVisible();
    await page.getByRole('button', { name: 'Create order' }).click();

    await expect(page).toHaveURL(/\/pos\/receipt\/[0-9a-f-]+$/);
    const savedReceiptId = page.url().split('/').pop();
    if (!savedReceiptId) throw new Error('POS receipt URL did not contain an order id.');
    receiptId = savedReceiptId;
    await expect(page.getByText('PAID', { exact: true })).toBeVisible();
    await expect(page.getByText(productTitle)).toBeVisible();
    await expect(page.getByText('Cash received')).toBeVisible();
    await expect(page.getByText('Change', { exact: true })).toBeVisible();
    const receiptText = await page.locator('body').innerText();
    expect(receiptText).not.toMatch(/delivery address|street address|customer phone/i);

    const { data: order, error: orderError } = await admin!
      .from('commerce_orders')
      .select('id,order_number,payment_status,total_minor,currency')
      .eq('id', receiptId)
      .eq('workspace_id', workspaceId)
      .single();
    if (orderError || !order) throw new Error('POS order was not persisted.');
    expect(order.payment_status).toBe('paid');
    expect(order.total_minor).toBe(12_500);
    posOrderNumber = order.order_number;

    const { data: payment, error: paymentError } = await admin!
      .from('commerce_payment_attempts')
      .select('provider,status,cash_tendered_minor,cash_change_minor')
      .eq('order_id', receiptId)
      .single();
    expect(paymentError).toBeNull();
    expect(payment?.provider).toBe('cash');
    expect(payment?.status).toBe('succeeded');
    expect(payment?.cash_tendered_minor).toBe(14_000);
    expect(payment?.cash_change_minor).toBe(1_500);
  });


  test('merchant processes a customer return and restocks received goods once', async ({ page }) => {
    expect(admin).toBeDefined();
    expect(receiptId).toBeTruthy();

    const readOrderStatus = async () => {
      const { data, error } = await admin!
        .from('commerce_orders')
        .select('status,payment_status')
        .eq('id', receiptId!)
        .eq('workspace_id', workspaceId)
        .single();
      if (error || !data) throw new Error('The synthetic POS order could not be reloaded.');
      expect(data.payment_status).toBe('paid');
      return data.status;
    };

    for (let attempt = 0; attempt < 3; attempt++) {
      const status = await readOrderStatus();
      if (status === 'fulfilled') break;
      const next = status === 'pending' ? 'confirmed'
        : status === 'confirmed' ? 'processing'
          : status === 'processing' ? 'fulfilled' : null;
      if (!next) throw new Error('The POS order cannot enter the fulfilled state from ' + status + '.');
      await page.goto('/orders');
      const row = page.locator('tbody tr').filter({ hasText: posOrderNumber! });
      await row.locator('details.order-row-disclosure > summary').click();
      await row.getByRole('button', { name: 'Mark ' + next, exact: true }).click();
      await expect(page.getByText('Order status updated.')).toBeVisible();
    }
    expect(await readOrderStatus()).toBe('fulfilled');

    const { data: stockBefore, error: stockBeforeError } = await admin!
      .from('commerce_inventory_levels')
      .select('quantity_on_hand')
      .eq('workspace_id', workspaceId)
      .eq('variant_id', baseVariantId)
      .eq('location_id', locationId)
      .single();
    if (stockBeforeError || !stockBefore) throw new Error('Inventory before the return could not be read.');

    await page.goto('/orders');
    let orderRow = page.locator('tbody tr').filter({ hasText: posOrderNumber! });
    let returnDetails = orderRow.locator('details.order-returns-refunds');
    await returnDetails.locator('summary').click();
    const requestForm = returnDetails.locator('form').filter({ hasText: 'Record return request' });
    await requestForm.getByLabel('Quantity to return').fill('1');
    await requestForm.getByLabel('Reason').fill('Customer return browser acceptance test');
    await requestForm.getByRole('button', { name: 'Record return request' }).click();
    await expect(page).toHaveURL(/return=requested$/);
    await expect(page.getByText('Return record updated.')).toBeVisible();

    await page.goto('/orders');
    orderRow = page.locator('tbody tr').filter({ hasText: posOrderNumber! });
    returnDetails = orderRow.locator('details.order-returns-refunds');
    await returnDetails.locator('summary').click();
    await returnDetails.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page).toHaveURL(/return=updated$/);

    await page.goto('/orders');
    orderRow = page.locator('tbody tr').filter({ hasText: posOrderNumber! });
    returnDetails = orderRow.locator('details.order-returns-refunds');
    await returnDetails.locator('summary').click();
    await returnDetails.getByLabel('Restock received goods').check();
    await returnDetails.getByRole('button', { name: 'Confirm goods received' }).click();
    await expect(page).toHaveURL(/return=updated$/);

    await page.goto('/orders');
    orderRow = page.locator('tbody tr').filter({ hasText: posOrderNumber! });
    returnDetails = orderRow.locator('details.order-returns-refunds');
    await returnDetails.locator('summary').click();
    await expect(returnDetails.getByText('received', { exact: true })).toBeVisible();
    await expect(returnDetails.getByRole('button', { name: 'Confirm goods received' })).toHaveCount(0);

    const { data: stockAfter, error: stockAfterError } = await admin!
      .from('commerce_inventory_levels')
      .select('quantity_on_hand')
      .eq('workspace_id', workspaceId)
      .eq('variant_id', baseVariantId)
      .eq('location_id', locationId)
      .single();
    if (stockAfterError || !stockAfter) throw new Error('Inventory after the return could not be read.');
    expect(stockAfter.quantity_on_hand).toBe(stockBefore.quantity_on_hand + 1);
  });

  test('WhatsApp-assisted capture creates a pending bank-transfer order and a manual handoff link', async ({ page }) => {
    await page.goto('/whatsapp');
    await expect(page.getByRole('heading', { name: 'WhatsApp orders', exact: true })).toBeVisible();
    await page.getByLabel('Customer name').fill('Synthetic WhatsApp Buyer');
    await page.getByLabel('WhatsApp number').fill('+2348012345678');
    await page.locator('input[name="customer_email"]').fill('whatsapp-buyer@example.test');
    await page.getByLabel('Product').selectOption(baseVariantId!);
    await page.getByLabel('Stock location').selectOption(locationId!);
    await page.getByLabel('Quantity').fill('1');
    await page.getByLabel('Payment method').selectOption('bank_transfer');
    await page.getByRole('button', { name: 'Save WhatsApp order' }).click();

    await expect(page.getByRole('heading', { name: 'Order captured', exact: true })).toBeVisible();
    await expect(page.getByText(/The message is not sent automatically/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open WhatsApp chat' })).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\/2348012345678\?text=/
    );

    const { data: order, error } = await admin!
      .from('commerce_orders')
      .select('id,order_number,payment_status,status')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    if (error || !order) throw new Error('WhatsApp order was not persisted.');
    expect(order.payment_status).toBe('pending');
    expect(order.status).toBe('pending');
    whatsappOrderNumber = order.order_number;
  });

  test('merchant order list shows persisted POS and WhatsApp orders without fabricating payment status', async ({ page }) => {
    await page.goto('/orders');
    await expect(page.getByRole('heading', { name: 'Orders', exact: true })).toBeVisible();
    await expect(page.getByText(posOrderNumber!)).toBeVisible();
    await expect(page.getByText(whatsappOrderNumber!)).toBeVisible();

    const posRow = page.locator('.orders-table tbody tr.order-table-row').filter({ hasText: posOrderNumber! });
    for (const label of ['Order', 'Channel', 'Order status', 'Payment', 'Total', 'Next action', 'Courier / tracking']) {
      await expect(posRow.locator('td[data-label="' + label + '"]')).toBeVisible();
    }
    const isNarrowViewport = await page.evaluate(() => window.innerWidth <= 650);
    if (isNarrowViewport) await expect(posRow).toHaveCSS('display', 'grid');

    const { data: orders, error } = await admin!
      .from('commerce_orders')
      .select('order_number,payment_status')
      .eq('workspace_id', workspaceId);
    expect(error).toBeNull();
    expect(orders?.find((order) => order.order_number === posOrderNumber)?.payment_status).toBe('paid');
    expect(orders?.find((order) => order.order_number === whatsappOrderNumber)?.payment_status).toBe('pending');
  });

  test('a second merchant cannot see the first merchant catalogue or read its POS receipt', async ({ browser }) => {
    expect(admin).toBeDefined();
    expect(receiptId).toBeTruthy();

    const secondEmail = 'commerce-e2e-secondary-' + randomUUID() + '@example.test';
    const { data: userData, error: createError } = await admin!.auth.admin.createUser({
      email: secondEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: 'Commerce E2E Other Merchant' }
    });
    expect(createError).toBeNull();
    secondUserId = userData.user!.id;

    const isolatedContext = await browser.newContext();
    try {
      const secondPage = await isolatedContext.newPage();
      await signIn(secondPage, secondEmail);
      await secondPage.goto('/onboarding');
      const otherSlug = 'other-' + randomUUID().replaceAll('-', '').slice(0, 10);
      await secondPage.getByLabel('Business name').fill('Other Synthetic Merchant');
      await secondPage.getByLabel('Workspace address').fill(otherSlug);
      await secondPage.getByLabel('Default currency').selectOption('NGN');
      await secondPage.getByRole('button', { name: 'Create my workspace' }).click();
      await expect(secondPage.getByRole('heading', { name: 'Welcome back, Commerce.', exact: true })).toBeVisible();
      const { data: secondWorkspace, error: secondWorkspaceError } = await admin!
        .from('commerce_workspaces')
        .select('id')
        .eq('slug', otherSlug)
        .single();
      if (secondWorkspaceError || !secondWorkspace) throw new Error('Second synthetic workspace was not created.');
      secondWorkspaceId = secondWorkspace.id;

      await secondPage.goto('/products');
      await expect(secondPage.getByText('Your catalogue is waiting')).toBeVisible();
      await expect(secondPage.getByText(productTitle)).toHaveCount(0);

      await secondPage.goto('/customers');
      await expect(secondPage.getByText('No customers added')).toBeVisible();
      await expect(secondPage.getByText('Browser Test Buyer')).toHaveCount(0);

      await secondPage.goto('/team');
      await expect(secondPage.getByText('No invitations yet')).toBeVisible();
      await expect(secondPage.getByText(invitedManagerEmail)).toHaveCount(0);

      const foreignReceipt = await secondPage.goto(new URL('/pos/receipt/' + receiptId, baseUrl).toString());
      expect(foreignReceipt?.status()).toBe(404);
      await expect(secondPage.getByRole('heading', { name: '404', exact: true })).toBeVisible();
    } finally {
      await isolatedContext.close();
    }
  });

  test('business intelligence displays workspace analytics and a read-only assistant answer', async ({ page }) => {
    await page.route('**/api/merchant/business-assistant', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ answer: 'Paid revenue for this workspace is based on confirmed paid orders. Review products with low stock cover before placing replenishment orders.' })
      });
    });

    await page.goto('/business-intelligence');
    await expect(page.getByRole('heading', { name: 'Understand what is happening in your business', exact: true })).toBeVisible();
    await expect(page.getByText('Paid revenue', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Demand forecast', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Business recommendations', exact: true })).toBeVisible();

    await page.getByLabel('What would you like to understand?').fill('How are sales performing and which inventory should I review?');
    await page.getByRole('button', { name: 'Ask Business Assistant' }).click();
    await expect(page.getByText(/Paid revenue for this workspace is based on confirmed paid orders/)).toBeVisible();
  });

  test('unauthenticated visitors cannot open merchant-only routes', async ({ browser }) => {
    const anonymousContext = await browser.newContext();
    try {
      const anonymousPage = await anonymousContext.newPage();
      for (const path of ['/dashboard', '/products', '/catalogue/taxonomy', '/inventory', '/customers', '/orders', '/payments/recovery', '/shipping', '/analytics', '/business-intelligence', '/ai-operations', '/pos', '/whatsapp', '/stores', '/store-builder', '/team']) {
        await anonymousPage.goto(new URL(path, baseUrl).toString());
        await expect(anonymousPage).toHaveURL(/\/login(?:\?|$)/);
      }
    } finally {
      await anonymousContext.close();
    }
  });
});
