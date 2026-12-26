// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import BusinessAssistant from './business-assistant';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Business Assistant UI', () => {
  it('asks a question and renders the validated answer returned by the server', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ answer: 'Paid sales increased 12%. Review the products with the lowest days of cover.' })
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<BusinessAssistant currency="NGN" />);

    fireEvent.change(screen.getByLabelText('What would you like to understand?'), {
      target: { value: 'What changed in sales and what should I review?' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask Business Assistant' }));

    await waitFor(() => expect(screen.getByText(/Paid sales increased 12%/)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/api/merchant/business-assistant', expect.objectContaining({
      method: 'POST',
      cache: 'no-store',
      body: JSON.stringify({ question: 'What changed in sales and what should I review?' })
    }));
  });

  it('shows configuration and permission failures without inventing an answer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Your role cannot access business intelligence.' })
    }));
    render(<BusinessAssistant currency="NGN" />);
    fireEvent.change(screen.getByLabelText('What would you like to understand?'), {
      target: { value: 'How is my business performing?' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask Business Assistant' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('cannot access'));
    expect(screen.queryByText('Business Assistant', { selector: 'strong' })).toBeNull();
  });
});
