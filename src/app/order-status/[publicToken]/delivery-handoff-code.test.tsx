// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DeliveryHandoffCode from './delivery-handoff-code';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('customer delivery handoff SMS', () => {
  it('requests a code only after the customer taps and never displays a code', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ sent: true, destination: '+234 ••• ••• 4567' })
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<DeliveryHandoffCode publicToken={'f'.repeat(32)} shipmentId="f2200000-0000-4000-8000-000000000602" />);

    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send handoff code by SMS' }));
    await waitFor(() => expect(screen.getByText(/accepted by the SMS provider/)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/api/storefront/delivery-handoff-code', expect.objectContaining({
      method: 'POST',
      cache: 'no-store',
      body: JSON.stringify({ public_token: 'f'.repeat(32), shipment_id: 'f2200000-0000-4000-8000-000000000602' })
    }));
    expect(screen.queryByText(/[0-9]{6}/)).toBeNull();
  });

  it('shows provider/configuration failures without fabricating a sent message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'SMS handoff is not configured.' })
    }));
    render(<DeliveryHandoffCode publicToken={'f'.repeat(32)} shipmentId="f2200000-0000-4000-8000-000000000602" />);
    fireEvent.click(screen.getByRole('button', { name: 'Send handoff code by SMS' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('not configured'));
    expect(screen.queryByText(/accepted by the SMS provider/)).toBeNull();
  });
});
