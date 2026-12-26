// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';
import StoreBuilderAssistant from './store-builder-assistant';

describe('StoreBuilderAssistant', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => cleanup());

  it('sends a conversation turn and allows the merchant to apply the private theme draft', async () => {
    const onApply = vi.fn();
    const draftTheme = { ...DEFAULT_STOREFRONT_THEME, preset: 'studio' as const, heroTitle: 'A considered collection for everyday life' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        conversationId: 'conversation-1',
        messages: [],
        conversationId: 'conversation-1',
        messages: [],
        conversationId: 'conversation-1',
        messages: [],
        message: 'I prepared a private store design.',
        businessProfile: { industry: 'Retail', targetCustomers: 'Local shoppers', brandVoice: 'Warm and clear' },
        draftTheme,
        catalogueSuggestions: [],
        setupChecklist: ['Verify payment and delivery settings.'],
        actionsExecuted: 0,
        publicationChanged: false
      })
    }));

    render(<StoreBuilderAssistant
      storeId="store-1"
      storeName="Vee Styles"
      workspaceName="Vee Styles Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME}
      onApply={onApply}
    />);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Send instruction' })).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Build a modern fashion storefront for young professionals.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send instruction' }));

    await screen.findByText('I prepared a private store design.');
    expect(await screen.findByText('A considered collection for everyday life')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply design to editor' }));
    expect(onApply).toHaveBeenCalledWith(draftTheme);
    expect(screen.getByRole('status').textContent).toContain('private draft');
  });

  it('uses the latest editor theme for follow-up instructions after the merchant applies a proposal', async () => {
    const onApply = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        conversationId: 'conversation-1',
        messages: [],
        conversationId: 'conversation-1',
        messages: [],
        message: 'Draft prepared.',
        businessProfile: { industry: 'Retail', targetCustomers: 'Local shoppers', brandVoice: 'Helpful' },
        draftTheme: { ...DEFAULT_STOREFRONT_THEME, preset: 'studio' as const },
        catalogueSuggestions: [],
        setupChecklist: ['Verify the catalogue.'],
        actionsExecuted: 0,
        publicationChanged: false
      })
    });
    vi.stubGlobal('fetch', fetchMock);
    const view = render(<StoreBuilderAssistant storeId="store-1" storeName="Store" workspaceName="Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME} onApply={onApply} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send instruction' })).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Build a minimal modern storefront.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send instruction' }));
    await screen.findByText('Draft prepared.');
    fireEvent.click(screen.getByRole('button', { name: 'Apply design to editor' }));

    const manuallyEditedTheme = {
      ...DEFAULT_STOREFRONT_THEME,
      heroTitle: 'Merchant edited homepage title'
    };
    view.rerender(<StoreBuilderAssistant storeId="store-1" storeName="Store" workspaceName="Workspace"
      currentTheme={manuallyEditedTheme} onApply={onApply} />);
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Rewrite the homepage subtitle in a warmer voice.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send instruction' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    const secondRequest = JSON.parse(String(calls[2][1].body)) as {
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

  it('shows provider errors and does not apply a missing draft', async () => {
    const onApply = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'AI assistance is not configured.' })
    }));
    render(<StoreBuilderAssistant storeId="store-1" storeName="Store" workspaceName="Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME} onApply={onApply} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send instruction' })).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Make the homepage more minimal.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send instruction' }));
    expect((await screen.findByRole('alert')).textContent).toContain('AI assistance is not configured.');
    expect(onApply).not.toHaveBeenCalled();
  });
});
