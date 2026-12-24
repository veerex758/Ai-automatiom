import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';
import StoreBuilderAssistant from './store-builder-assistant';

describe('StoreBuilderAssistant', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('sends a conversation turn and allows the merchant to apply the private theme draft', async () => {
    const onApply = vi.fn();
    const draftTheme = { ...DEFAULT_STOREFRONT_THEME, preset: 'studio' as const, heroTitle: 'A considered collection for everyday life' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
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

  it('shows provider errors and does not apply a missing draft', async () => {
    const onApply = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'AI assistance is not configured.' })
    }));
    render(<StoreBuilderAssistant storeId="store-1" storeName="Store" workspaceName="Workspace"
      currentTheme={DEFAULT_STOREFRONT_THEME} onApply={onApply} />);
    fireEvent.change(screen.getByLabelText('What should I build or change?'), {
      target: { value: 'Make the homepage more minimal.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send instruction' }));
    expect((await screen.findByRole('alert')).textContent).toContain('AI assistance is not configured.');
    expect(onApply).not.toHaveBeenCalled();
  });
});
