// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';
import StoreBuilderAssistant from './store-builder-assistant';

function jsonResponse(payload: unknown, ok = true) {
  return { ok, json: async () => payload };
}

function successfulDraft(conversationId = 'conversation-1') {
  return {
    conversationId,
    message: 'I prepared a private store design.',
    businessProfile: { industry: 'Retail', targetCustomers: 'Local shoppers', brandVoice: 'Warm and clear' },
    draftTheme: { ...DEFAULT_STOREFRONT_THEME, preset: 'studio' as const, heroTitle: 'A considered collection for everyday life' },
    catalogueSuggestions: [],
    setupChecklist: ['Verify payment and delivery settings.'],
    actionsExecuted: 0,
    publicationChanged: false
  };
}

describe('StoreBuilderAssistant', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => cleanup());

  it('restores saved conversation history and continues the same private conversation', async () => {
    const onApply = vi.fn();
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('?store_id=')) {
        return Promise.resolve(jsonResponse({
          conversationId: 'conversation-1',
          messages: [
            { role: 'merchant', content: 'Build a boutique for local shoppers.' },
            { role: 'assistant', content: 'Saved assistant reply from the previous session.' }
          ]
        }));
      }
      return Promise.resolve(jsonResponse(successfulDraft()));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<StoreBuilderAssistant
      storeId="store-1"
      storeName="Vee Styles"
      workspaceName="Vee Styles Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME}
      onApply={onApply}
    />);

    expect(await screen.findByText('Saved assistant reply from the previous session.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Make the homepage warmer and more welcoming.' }
    });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Build my store' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Build my store' }));

    await screen.findByText('I prepared a private store design.');
    const postCall = fetchMock.mock.calls.find((call) => call[1]?.method === 'POST');
    expect(postCall).toBeDefined();
    const requestBody = JSON.parse(String(postCall?.[1]?.body)) as {
      conversation_id: string;
      history?: unknown;
    };
    expect(requestBody.conversation_id).toBe('conversation-1');
    expect(requestBody.history).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Apply design to editor' }));
    expect(onApply).toHaveBeenCalled();
  });

  it('explains that saved conversation storage is missing and keeps sending disabled', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      error: 'Saved AI conversation storage is not installed in this Commerce database yet. Apply the Commerce AI conversation-history migration after Database CI passes. The send button stays disabled until the existing conversation can be restored safely.'
    }, false));
    vi.stubGlobal('fetch', fetchMock);

    render(<StoreBuilderAssistant
      storeId="store-1"
      storeName="Store"
      workspaceName="Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME}
      onApply={vi.fn()}
    />);

    const historyAlert = await screen.findByRole('alert');
    expect(historyAlert.textContent ?? '').toContain('conversation storage is not installed');
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Build a modern storefront for my business.' }
    });
    expect((screen.getByRole('button', { name: 'Build my store' }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses the latest editor theme and persisted conversation id for follow-up instructions', async () => {
    const onApply = vi.fn();
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('?store_id=')) {
        return Promise.resolve(jsonResponse({ conversationId: 'conversation-1', messages: [] }));
      }
      return Promise.resolve(jsonResponse(successfulDraft()));
    });
    vi.stubGlobal('fetch', fetchMock);

    const view = render(<StoreBuilderAssistant
      storeId="store-1"
      storeName="Store"
      workspaceName="Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME}
      onApply={onApply}
    />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Build a minimal modern storefront.' }
    });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Build my store' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Build my store' }));
    await screen.findByText('I prepared a private store design.');
    fireEvent.click(screen.getByRole('button', { name: 'Apply design to editor' }));

    const manuallyEditedTheme = {
      ...DEFAULT_STOREFRONT_THEME,
      heroTitle: 'Merchant edited homepage title'
    };
    view.rerender(<StoreBuilderAssistant
      storeId="store-1"
      storeName="Store"
      workspaceName="Workspace"
      currentTheme={manuallyEditedTheme}
      onApply={onApply}
    />);
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Rewrite the homepage subtitle in a warmer voice.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Build my store' }));

    await waitFor(() => expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(2));
    const postCalls = fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST');
    const secondRequest = JSON.parse(String(postCalls[1][1]?.body)) as {
      base_theme: typeof manuallyEditedTheme;
      conversation_id: string;
      business_profile: { industry: string };
      history?: unknown;
    };
    expect(secondRequest.base_theme.heroTitle).toBe('Merchant edited homepage title');
    expect(secondRequest.conversation_id).toBe('conversation-1');
    expect(secondRequest.history).toBeUndefined();
    expect(secondRequest.business_profile.industry).toBe('Retail');
  });

  it('hands evidence-grounded product drafts to a merchant review form without creating records', async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('?store_id=')) {
        return Promise.resolve(jsonResponse({ conversationId: null, messages: [] }));
      }
      return Promise.resolve(jsonResponse({
        ...successfulDraft(),
        catalogueSuggestions: [{
          title: 'Blue patterned shirt',
          description: 'A blue patterned shirt with a collar and button front, as shown in the supplied product photograph.',
          category: 'Clothing',
          tags: ['Shirt', 'Blue'],
          sourceImageAssetIds: [],
          sourceTextEvidence: 'Blue patterned shirt',
          merchantChecks: ['Confirm material and size options.', 'Enter verified price, cost, SKU and opening stock.'],
          confirmationRequired: true
        }]
      }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<StoreBuilderAssistant
      storeId="store-1"
      storeName="Vee Styles"
      workspaceName="Vee Styles Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME}
      onApply={vi.fn()}
    />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Suggest a product for my clothing store: Blue patterned shirt' }
    });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Build my store' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Build my store' }));

    expect(await screen.findByText('Everyday cotton shirt')).toBeTruthy();
    const handoff = screen.getByRole('link', { name: 'Review product details' });
    expect(handoff.getAttribute('href')).toContain('/products/new?');
    expect(handoff.getAttribute('href')).toContain('ai_product_draft=1');
    expect(handoff.getAttribute('href')).toContain('title=Blue+patterned+shirt');
    expect(screen.getByText(/AI-assisted products are saved as drafts/i)).toBeTruthy();
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(1);
  });

  it('uploads private product photos and sends only their returned asset IDs to the AI request', async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('?store_id=')) {
        return Promise.resolve(jsonResponse({ conversationId: null, messages: [] }));
      }
      if (url.endsWith('/assistant/images') && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({
          asset_id: '123e4567-e89b-12d3-a456-426614174000',
          content_type: 'image/jpeg',
          extension: 'jpg',
          size_bytes: 256
        }));
      }
      if (url.endsWith('/assistant') && init?.method === 'POST') {
        return Promise.resolve(jsonResponse(successfulDraft()));
      }
      return Promise.resolve(jsonResponse({ error: 'Unexpected request.' }, false));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<StoreBuilderAssistant
      storeId="store-1"
      storeName="Store"
      workspaceName="Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME}
      onApply={vi.fn()}
    />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const file = new File(['safe image bytes with more than twenty four bytes'], 'shirt.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Product photos'), { target: { files: [file] } });

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith('/assistant/images'))).toBe(true);
    });
    expect(await screen.findByText('shirt.jpg')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Build my store around the product photos I uploaded.' }
    });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Build my store' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Build my store' }));
    await screen.findByText('I prepared a private store design.');

    const assistantCall = fetchMock.mock.calls.find(call =>
      String(call[0]).endsWith('/assistant') && call[1]?.method === 'POST'
    );
    const body = JSON.parse(String(assistantCall?.[1]?.body)) as { image_asset_ids?: string[] };
    expect(body.image_asset_ids).toEqual(['123e4567-e89b-12d3-a456-426614174000']);
  });

  it('shows provider errors and does not apply a missing draft', async () => {
    const onApply = vi.fn();
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('?store_id=')) {
        return Promise.resolve(jsonResponse({ conversationId: null, messages: [] }));
      }
      return Promise.resolve(jsonResponse({ error: 'AI assistance is not configured.' }, false));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<StoreBuilderAssistant
      storeId="store-1"
      storeName="Store"
      workspaceName="Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME}
      onApply={onApply}
    />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Make the homepage more minimal.' }
    });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Build my store' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Build my store' }));
    expect((await screen.findByRole('alert')).textContent).toContain('AI assistance is not configured.');
    expect((screen.getByLabelText('What should I build or change?') as HTMLTextAreaElement).value).toBe('Make the homepage more minimal.');
    expect(screen.queryByText('Make the homepage more minimal.', { selector: '.store-builder-assistant-message' })).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
  });
});
