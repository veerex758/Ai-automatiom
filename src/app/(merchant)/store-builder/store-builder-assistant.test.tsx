// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';
import StoreBuilderAssistant from './store-builder-assistant';

function jsonResponse(payload: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => payload };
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

const assistantProps = {
  storeId: 'store-1',
  storeName: 'Vee Styles',
  workspaceName: 'Vee Styles Workspace',
  currentTheme: DEFAULT_STOREFRONT_THEME,
  currency: 'NGN',
  inventoryLocations: [{ id: 'location-1', name: 'Main location' }]
};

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

    render(<StoreBuilderAssistant {...assistantProps} onApply={onApply} onProductConfirmed={vi.fn()} />);

    expect(await screen.findByText('Saved assistant reply from the previous session.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Make the homepage warmer and more welcoming.' }
    });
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

  it('keeps generation disabled when saved conversation history cannot be restored', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      error: 'Saved AI conversation storage is not installed in this Commerce database yet. Apply the Commerce AI conversation-history migration after Database CI passes.'
    }, false, 503));
    vi.stubGlobal('fetch', fetchMock);

    render(<StoreBuilderAssistant {...assistantProps} onApply={vi.fn()} onProductConfirmed={vi.fn()} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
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

    const view = render(<StoreBuilderAssistant {...assistantProps} onApply={onApply} onProductConfirmed={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Build a minimal modern storefront.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Build my store' }));
    await screen.findByText('I prepared a private store design.');
    fireEvent.click(screen.getByRole('button', { name: 'Apply design to editor' }));

    const manuallyEditedTheme = {
      ...DEFAULT_STOREFRONT_THEME,
      heroTitle: 'Merchant edited homepage title'
    };
    view.rerender(<StoreBuilderAssistant {...assistantProps} currentTheme={manuallyEditedTheme} onApply={onApply} onProductConfirmed={vi.fn()} />);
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

  it('requires merchant-confirmed commercial details before creating a private product draft', async () => {
    const onProductConfirmed = vi.fn();
    const product = {
      id: 'product-1',
      status: 'draft' as const,
      title: 'Everyday cotton shirt',
      description: 'A cotton shirt for everyday wear and casual workwear.',
      category: 'Clothing',
      tags: ['cotton', 'shirt'],
      imageUrl: null,
      variants: [{ id: 'variant-1', title: 'Default', price: '₦12,500.00', optionValues: {} }]
    };
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('?store_id=')) {
        return Promise.resolve(jsonResponse({ conversationId: null, messages: [] }));
      }
      if (String(input).includes('/product-drafts')) return Promise.resolve(jsonResponse({ product, message: 'Private draft saved.' }, true, 201));
      return Promise.resolve(jsonResponse({
        ...successfulDraft(),
        catalogueSuggestions: [{
          title: 'Everyday cotton shirt',
          description: 'A cotton shirt for everyday wear and casual workwear.',
          category: 'Clothing',
          tags: ['cotton', 'shirt'],
          merchantChecks: ['Verify the fabric type with your supplier.']
        }]
      }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<StoreBuilderAssistant {...assistantProps} onApply={vi.fn()} onProductConfirmed={onProductConfirmed} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Prepare a product draft for this shirt.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Build my store' }));

    expect(await screen.findByText('Product drafts for review')).toBeTruthy();
    expect(screen.getByText(/Nothing is created until you confirm the details below/)).toBeTruthy();
    expect(onProductConfirmed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and save private draft' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes('/product-drafts'))).toHaveLength(0);
    fireEvent.click(screen.getByLabelText('Verify the fabric type with your supplier.'));

    fireEvent.change(screen.getByLabelText('Selling price (NGN)'), { target: { value: '12500' } });
    fireEvent.change(screen.getByLabelText('Unit cost (NGN)'), { target: { value: '4000' } });
    fireEvent.change(screen.getByLabelText('Opening stock'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Opening stock location'), { target: { value: 'location-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and save private draft' }));

    await waitFor(() => expect(onProductConfirmed).toHaveBeenCalledWith(product));
    const creationCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('/product-drafts'));
    expect(creationCall?.[1]?.method).toBe('POST');
    expect(creationCall?.[1]?.body).toBeInstanceOf(FormData);
    expect(await screen.findByText('Product draft saved')).toBeTruthy();
  });

  it('shows provider errors and does not apply a missing draft', async () => {
    const onApply = vi.fn();
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('?store_id=')) {
        return Promise.resolve(jsonResponse({ conversationId: null, messages: [] }));
      }
      return Promise.resolve(jsonResponse({ error: 'AI assistance is not configured.' }, false, 503));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<StoreBuilderAssistant {...assistantProps} onApply={onApply} onProductConfirmed={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Make the homepage more minimal.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Build my store' }));
    expect((await screen.findByRole('alert')).textContent).toContain('AI assistance is not configured.');
    expect(onApply).not.toHaveBeenCalled();
  });
});
