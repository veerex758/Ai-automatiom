// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AgentOperationsClient, { type AgentApprovalView } from './agent-operations-client';

const approval: AgentApprovalView = {
  id: 'fa180000-0000-4000-8000-000000000701',
  requested_by: 'manager-user',
  decided_by: null,
  tool_key: 'product_create',
  arguments: {
    title: 'Everyday cotton shirt',
    description: 'A cotton shirt for everyday wear.',
    sku: 'SHIRT-001',
    price_minor: 1250000,
    initial_stock: 12,
    location_id: 'fa180000-0000-4000-8000-000000000401'
  },
  rationale: 'Create the merchant-requested active listing with the reviewed price and opening quantity.',
  status: 'pending',
  created_at: '2026-12-24T10:00:00.000Z',
  expires_at: '2026-12-25T10:00:00.000Z',
  decided_at: null,
  executed_at: null,
  result: null,
  display: { location_name: 'Main warehouse' }
};

describe('AgentOperationsClient approval controls', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => cleanup());

  it('shows exact impact and requires a second explicit confirmation before execution', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'approved' } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [] }) });
    vi.stubGlobal('fetch', fetchMock);

    render(<AgentOperationsClient
      initialApprovals={[approval]}
      workspaceName="Test Workspace"
      userId="owner-user"
      canDecide
      defaultCurrency="NGN"
    />);

    expect(screen.getByText('Everyday cotton shirt · DRAFT listing')).toBeTruthy();
    expect(screen.getByText('12 units at Main warehouse')).toBeTruthy();
    expect(screen.getByText(/creates a private draft listing/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Review and approve' }));
    expect(screen.getByRole('group', { name: 'Confirm this exact operation' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm and execute' }));
    await screen.findByText('No actions waiting');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(firstCall[0]).toBe('/api/merchant/agent-approvals');
    expect(String(firstCall[1].body)).toContain('"decision":"approve"');
  });

  it('does not render an approval control for the person who requested the action', () => {
    render(<AgentOperationsClient
      initialApprovals={[{ ...approval, requested_by: 'owner-user' }]}
      workspaceName="Test Workspace"
      userId="owner-user"
      canDecide
      defaultCurrency="NGN"
    />);
    expect(screen.queryByRole('button', { name: 'Review and approve' })).toBeNull();
    expect(screen.getByText(/cannot approve your own proposal/i)).toBeTruthy();
  });
});
