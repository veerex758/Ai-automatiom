// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import StoreBuilderEditor from './store-builder-editor';
import { autosaveStorefrontThemeDraftAction, saveNamedStorefrontThemeRevisionAction } from '@/app/actions/merchant';
import { applyStorefrontStarterTemplate, DEFAULT_STOREFRONT_THEME, STOREFRONT_STARTER_TEMPLATES, STOREFRONT_STARTER_TEMPLATE_VISUALS } from '@/lib/storefront-theme';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() })
}));

vi.mock('next/image', () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement> & { unoptimized?: boolean }) => {
    const imageProps = { ...props };
    delete imageProps.unoptimized;
    return createElement('img', imageProps);
  }
}));

vi.mock('@/app/actions/merchant', () => ({
  autosaveStorefrontThemeDraftAction: vi.fn(),
  saveNamedStorefrontThemeRevisionAction: vi.fn(),
  saveStorefrontThemeAction: vi.fn(),
  publishStorefrontThemeAction: vi.fn(),
  restoreStorefrontThemeRevisionAction: vi.fn(),
  rollbackStorefrontPublicationAction: vi.fn()
}));

const baseProps = {
  storeId: '12345678-1234-4234-8234-123456789abc',
  storeName: 'Northstar Retail',
  storeSlug: 'main',
  workspaceSlug: 'northstar',
  workspaceName: 'Northstar Retail',
  storeStatus: 'active',
  initialTheme: DEFAULT_STOREFRONT_THEME,
  initialStorefrontState: { published: null, draft: null, history: [] },
  products: [{ title: 'Everyday Trainers', price: '₦25,000' }]
};

function openStep(label: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Go to step: ' + label }));
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    if (String(input).includes('/api/merchant/store-builder/assistant?store_id=')) {
      return Promise.resolve(new Response(JSON.stringify({ conversationId: null, messages: [] }), { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ error: 'Unexpected fetch request.' }), { status: 500 }));
  }));
  vi.mocked(autosaveStorefrontThemeDraftAction).mockResolvedValue({
    ok: true, expectedState: { published: null, draft: DEFAULT_STOREFRONT_THEME, history: [] }, savedAt: '2026-12-21T12:00:00.000Z'
  });
  vi.mocked(saveNamedStorefrontThemeRevisionAction).mockResolvedValue({
    ok: true, expectedState: { published: null, draft: DEFAULT_STOREFRONT_THEME, history: [] }, savedAt: '2026-12-21T12:00:00.000Z'
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Store Builder editor', () => {
  it('keeps demonstration photography in template previews only, never in applied merchant themes', () => {
    expect(Object.keys(STOREFRONT_STARTER_TEMPLATE_VISUALS)).toHaveLength(8);
    for (const template of STOREFRONT_STARTER_TEMPLATES) {
      const visual = STOREFRONT_STARTER_TEMPLATE_VISUALS[template.id];
      expect(visual.imageUrl).toMatch(/^https:\/\/images\.unsplash\.com\//);
      const applied = applyStorefrontStarterTemplate(DEFAULT_STOREFRONT_THEME, template.id);
      expect(JSON.stringify(applied)).not.toContain(visual.imageUrl);
      expect(applied.sections.every((section) => !section.imageAssetId && !(section.galleryAssetIds?.length))).toBe(true);
    }
  });

  it('renders a clear start step and opens brand controls from the guided navigation', () => {
    render(<StoreBuilderEditor {...baseProps} />);
    expect(screen.getByRole('heading', { name: 'How would you like to build your store?' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Build with Commerce AI/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Choose a starter template/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Choose a starter template/ }));
    expect(screen.getByRole('heading', { name: 'Choose a storefront designed for your business' })).toBeTruthy();
    openStep('Brand');
    expect(screen.getByRole('heading', { name: 'Store Builder' })).toBeTruthy();
    expect(screen.getByText('Brand identity and typography')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Desktop' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mobile' })).toBeTruthy();
    expect(screen.getByText('Everyday Trainers')).toBeTruthy();
  });

  it('shows demonstration photography in template previews only and keeps it out of the storefront', () => {
    const { container } = render(<StoreBuilderEditor {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: /Choose a starter template/ }));

    expect(container.querySelectorAll('.starter-storefront-preview')).toHaveLength(8);
    const previewImages = Array.from(container.querySelectorAll<HTMLImageElement>(
      '.starter-storefront-preview-hero img.starter-storefront-preview-image'
    ));
    expect(previewImages).toHaveLength(8);
    expect(previewImages.map((image) => image.getAttribute('src'))).toEqual(
      STOREFRONT_STARTER_TEMPLATES.map((template) => STOREFRONT_STARTER_TEMPLATE_VISUALS[template.id].imageUrl)
    );
    expect(container.textContent).toContain('DEMONSTRATION IMAGE');
    expect(container.textContent).toContain('upload your own image to publish');

    const useTemplateButtons = screen.getAllByRole('button', { name: 'Use this template' });
    fireEvent.click(useTemplateButtons[1]);
    expect(container.querySelector('.storefront-template-hero-image')).toBeNull();
    expect(container.querySelector('.store-builder-preview-frame .storefront-hero-image')).toBeNull();
    expect(container.querySelectorAll('.store-builder-preview-frame img[src*="images.unsplash.com"]')).toHaveLength(0);
    expect(container.querySelectorAll('.starter-storefront-preview-hero img.starter-storefront-preview-image')).toHaveLength(0);
  });

  it('switches among desktop, tablet and mobile live preview sizes', () => {
    const { container } = render(<StoreBuilderEditor {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tablet' }));
    expect(container.querySelector('.store-builder-preview-frame.is-tablet')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mobile' }));
    expect(container.querySelector('.store-builder-preview-frame.is-mobile')).not.toBeNull();
  });

  it('saves and duplicates reusable themes without dropping page content', () => {
    render(<StoreBuilderEditor {...baseProps} />);
    openStep('Brand');
    fireEvent.change(screen.getByLabelText('Name current styling'), { target: { value: 'Campaign' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save current theme' }));
    expect(screen.getByRole('option', { name: 'Campaign' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate selected' }));
    expect(screen.getByRole('option', { name: 'Copy of Campaign' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Thoughtful finds. Easy ordering.' })).toBeTruthy();
  });

  it('exposes section layout and spacing controls and page-specific style controls', () => {
    render(<StoreBuilderEditor {...baseProps} />);
    openStep('Homepage');
    expect(screen.getByLabelText('Layout for Thoughtful finds. Easy ordering.')).toBeTruthy();
    expect(screen.getByLabelText('Spacing for Thoughtful finds. Easy ordering.')).toBeTruthy();
    const margin = screen.getByLabelText('Top margin for Thoughtful finds. Easy ordering.') as HTMLInputElement;
    fireEvent.change(margin, { target: { value: '24' } });
    expect(margin.value).toBe('24');
    expect(screen.getByLabelText('Bottom padding for Thoughtful finds. Easy ordering.')).toBeTruthy();
    openStep('Pages & SEO');
    fireEvent.change(screen.getByLabelText('Background for About us'), { target: { value: 'warm' } });
    expect((screen.getByLabelText('Background for About us') as HTMLSelectElement).value).toBe('warm');
  });

  it('changes the preview viewport without changing the design', () => {
    const { container } = render(<StoreBuilderEditor {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mobile' }));
    expect(container.querySelector('.store-builder-preview-frame.is-mobile')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Mobile' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Desktop' }));
    expect(container.querySelector('.store-builder-preview-frame.is-mobile')).toBeNull();
  });

  it('creates a custom page, edits its template and content, and previews it when enabled', () => {
    render(<StoreBuilderEditor {...baseProps} />);
    openStep('Pages & SEO');
    fireEvent.change(screen.getByLabelText('New page title'), { target: { value: 'Our story' } });
    fireEvent.change(screen.getByLabelText('Template'), { target: { value: 'story' } });
    fireEvent.click(screen.getByRole('button', { name: '＋ Add page' }));
    expect((screen.getAllByLabelText('Visible').at(-1) as HTMLInputElement).checked).toBe(false);

    const pageTitle = screen.getAllByLabelText('Page title').at(-1)!;
    fireEvent.change(pageTitle, { target: { value: 'About Northstar' } });
    fireEvent.change(screen.getAllByLabelText('Page content').at(-1)!, { target: { value: 'Made for everyday movement.' } });
    fireEvent.change(screen.getAllByLabelText('Page template').at(-1)!, { target: { value: 'faq' } });
    fireEvent.click(screen.getAllByLabelText('Visible').at(-1)!);

    fireEvent.click(screen.getByRole('link', { name: 'About Northstar' }));
    expect((screen.getByLabelText('Preview page') as HTMLSelectElement).value).toBe('our-story');
    expect(screen.getAllByText('About Northstar').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Made for everyday movement.').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getAllByLabelText('Visible').at(-1)!);
    expect((screen.getByLabelText('Preview page') as HTMLSelectElement).value).toBe('home');
  });

  it('supports undo and redo for brand edits', () => {
    render(<StoreBuilderEditor {...baseProps} />);
    openStep('Brand');
    fireEvent.change(screen.getByLabelText('Heading font'), { target: { value: 'serif' } });
    expect((screen.getByLabelText('Heading font') as HTMLSelectElement).value).toBe('serif');
    fireEvent.click(screen.getByRole('button', { name: '↶ Undo' }));
    expect((screen.getByLabelText('Heading font') as HTMLSelectElement).value).toBe('sans');
    fireEvent.click(screen.getByRole('button', { name: '↷ Redo' }));
    expect((screen.getByLabelText('Heading font') as HTMLSelectElement).value).toBe('serif');
  });

  it('uploads a logo and applies the returned asset ID to the brand', async () => {
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('/api/merchant/store-builder/assistant?store_id=')) {
        return Promise.resolve(new Response(JSON.stringify({ conversationId: null, messages: [] }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ asset_id: '12345678-1234-4234-8234-123456789abc' }), { status: 201 }));
    });
    const { container } = render(<StoreBuilderEditor {...baseProps} />);
    openStep('Brand');
    const file = new File(['logo'], 'logo.png', { type: 'image/png' });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(screen.getByAltText('Current store logo')).toBeTruthy());
    const uploadCall = vi.mocked(fetch).mock.calls.find(([input]) => String(input).includes('/api/merchant/storefront-media'));
    expect(uploadCall).toBeDefined();
    const request = uploadCall?.[1];
    expect(request?.method).toBe('POST');
    expect(request?.body).toBeInstanceOf(FormData);
  });

  it('uploads section imagery independently from the store logo', async () => {
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('/api/merchant/store-builder/assistant?store_id=')) {
        return Promise.resolve(new Response(JSON.stringify({ conversationId: null, messages: [] }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ asset_id: '12345678-1234-4234-8234-123456789abd' }), { status: 201 }));
    });
    const { container } = render(<StoreBuilderEditor {...baseProps} />);
    openStep('Homepage');
    const fileInputs = container.querySelectorAll('input[type="file"]');
    expect(fileInputs.length).toBeGreaterThan(1);
    fireEvent.change(fileInputs[1], { target: { files: [new File(['hero'], 'hero.webp', { type: 'image/webp' })] } });
    await waitFor(() => expect(container.querySelector('.store-builder-section-image-preview img')).toBeTruthy());
    expect((container.querySelector('.store-builder-section-image-preview img') as HTMLImageElement).alt).toBe('Thoughtful finds. Easy ordering.');
  });

  it('shows upload errors without changing the design', async () => {
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('/api/merchant/store-builder/assistant?store_id=')) {
        return Promise.resolve(new Response(JSON.stringify({ conversationId: null, messages: [] }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ error: 'Unsupported image type.' }), { status: 415 }));
    });
    const { container } = render(<StoreBuilderEditor {...baseProps} />);
    openStep('Brand');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['bad'], 'logo.gif', { type: 'image/gif' })] } });
    expect((await screen.findByRole('alert')).textContent).toContain('Unsupported image type.');
    expect(screen.queryByAltText('Current store logo')).toBeNull();
  });

  it('does not expose publishing for an inactive store', () => {
    render(<StoreBuilderEditor {...baseProps} storeStatus="draft" hasDraft={true} />);
    openStep('Review & publish');
    expect(screen.queryByRole('button', { name: 'Publish design' })).toBeNull();
    expect(screen.getByText(/Activate it under Stores & channels before publishing/)).toBeTruthy();
  });

  it('prevents publishing while edits are unsaved and exposes restore actions as draft-only', () => {
    const revisionList = [{
      id: '12345678-1234-4234-8234-123456789abc',
      createdAt: '2026-12-17T10:00:00.000Z',
      label: 'Before save',
      theme: DEFAULT_STOREFRONT_THEME
    }];
    render(<StoreBuilderEditor {...baseProps} hasDraft={true} revisions={revisionList} />);
    openStep('Brand');
    fireEvent.change(screen.getByLabelText('Heading font'), { target: { value: 'serif' } });
    openStep('Review & publish');
    const publish = screen.getByRole('button', { name: 'Publish design' }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    expect(publish.disabled).toBe(true);
    expect(screen.getByText(/Restoring creates a new draft/)).toBeTruthy();
    expect(screen.getByText('Before save')).toBeTruthy();
    expect(document.querySelector('.store-builder-version-history')?.textContent).toContain('Restore as draft');
  });
  it('automatically saves editor changes and reports the persisted draft state', async () => {
    render(<StoreBuilderEditor {...baseProps} />);
    openStep('Brand');
    fireEvent.change(screen.getByLabelText('Heading font'), { target: { value: 'serif' } });
    await waitFor(() => {
      expect(autosaveStorefrontThemeDraftAction).toHaveBeenCalled();
      expect(screen.getByText('All changes saved privately')).toBeTruthy();
    }, { timeout: 3_000 });
    const payload = vi.mocked(autosaveStorefrontThemeDraftAction).mock.calls.at(-1)?.[0];
    expect(payload?.storeId).toBe(baseProps.storeId);
    expect(payload?.expectedState).toEqual({ published: null, draft: null, history: [] });
    expect(JSON.stringify(payload?.theme)).toContain('"headingFont":"serif"');
  });

  it('shows named revision comparison against the current editor draft', () => {
    const oldTheme = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Earlier live heading' };
    const revisionList = [{
      id: '12345678-1234-4234-8234-123456789abc',
      createdAt: '2026-12-17T10:00:00.000Z',
      label: 'Northstar launch baseline',
      theme: oldTheme
    }];
    render(<StoreBuilderEditor
      {...baseProps}
      initialTheme={{ ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Current draft heading' }}
      hasDraft={true}
      revisions={revisionList}
    />);
    openStep('Review & publish');
    const revision = document.querySelector('.store-builder-version-history article');
    expect(revision?.textContent).toContain('Northstar launch baseline');
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(revision?.textContent).toContain('Homepage headline or description changed');
  });

  it('labels the latest publication as live and only offers rollback for older publications', () => {
    const publications = [
      {
        id: 'publication-live',
        revisionId: '12345678-1234-4234-8234-123456789001',
        revisionName: 'Current live',
        changeSummary: ['Homepage headline changed'],
        isRollback: false,
        rollbackFromPublicationId: null,
        publishedBy: 'owner',
        environment: 'live',
        publicationStatus: 'published',
        deploymentStatus: 'not_required',
        publishedAt: '2026-12-21T11:00:00.000Z'
      },
      {
        id: 'publication-old',
        revisionId: '12345678-1234-4234-8234-123456789002',
        revisionName: 'Previous live',
        changeSummary: ['Initial storefront'],
        isRollback: false,
        rollbackFromPublicationId: null,
        publishedBy: 'owner',
        environment: 'live',
        publicationStatus: 'published',
        deploymentStatus: 'not_required',
        publishedAt: '2026-12-20T11:00:00.000Z'
      }
    ];
    render(<StoreBuilderEditor {...baseProps} publications={publications} />);
    openStep('Review & publish');
    const articles = document.querySelectorAll('.store-builder-publication-history article');
    expect(articles).toHaveLength(2);
    expect(articles[0].textContent).toContain('Currently live');
    const rollbackButtons = screen.getAllByRole('button', { name: /Currently live|Rollback live to this version/ });
    expect((rollbackButtons[0] as HTMLButtonElement).disabled).toBe(true);
    expect((rollbackButtons[1] as HTMLButtonElement).disabled).toBe(false);
  });

  it('edits storefront SEO, page indexing and redirects in the saved draft payload', () => {
    render(<StoreBuilderEditor {...baseProps} />);
    openStep('Pages & SEO');
    fireEvent.change(screen.getByLabelText(/Store title/), { target: { value: 'Northstar official store' } });
    fireEvent.change(screen.getByLabelText(/Search description/), { target: { value: 'Everyday products from Northstar.' } });
    fireEvent.click(screen.getByLabelText('Allow search engines to index this storefront'));
    fireEvent.change(screen.getByLabelText('Old path'), { target: { value: '/old-about' } });
    fireEvent.change(screen.getByLabelText('New path'), { target: { value: '/about' } });
    fireEvent.click(screen.getByRole('button', { name: '＋ Add redirect' }));

    const payload = JSON.parse((document.querySelector('input[name="theme_json"]') as HTMLInputElement).value);
    expect(payload.seo).toMatchObject({
      title: 'Northstar official store',
      description: 'Everyday products from Northstar.',
      indexingEnabled: false
    });
    expect(payload.redirects).toContainEqual(expect.objectContaining({
      from: '/old-about', to: '/about', permanent: true
    }));
  });

});

