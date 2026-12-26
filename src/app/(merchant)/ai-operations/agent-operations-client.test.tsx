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
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ conversations: [], active_conversation_id: null, messages: [] }) }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('shows exact impact and requires a second explicit confirmation before execution', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ conversations: [], active_conversation_id: null, messages: [] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'approved' } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [] }) });
    vi.stubGlobal('fetch', fetchMock);

    render(<AgentOperationsClient
      initialApprovals={[approval]}
      workspaceName="Test Workspace"
      userId="owner-user"
      canDecide
      defaultCurrency="NGN"
      initialPrompt=""
    />);

    expect(screen.getByText('Everyday cotton shirt · DRAFT listing')).toBeTruthy();
    expect(screen.getByText('12 units at Main warehouse')).toBeTruthy();
    expect(screen.getByText(/creates a private draft listing/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Review and approve' }));
    expect(screen.getByRole('group', { name: 'Confirm this exact operation' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/merchant/agent');

    fireEvent.click(screen.getByRole('button', { name: 'Confirm and execute' }));
    await screen.findByText('No actions waiting');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const historyCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit | undefined];
    expect(historyCall[0]).toBe('/api/merchant/agent');
    const decisionCall = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(decisionCall[0]).toBe('/api/merchant/agent-approvals');
    expect(String(decisionCall[1].body)).toContain('"decision":"approve"');
  });

  it('does not render an approval control for the person who requested the action', () => {
    render(<AgentOperationsClient
      initialApprovals={[{ ...approval, requested_by: 'owner-user' }]}
      workspaceName="Test Workspace"
      userId="owner-user"
      canDecide
      defaultCurrency="NGN"
      initialPrompt=""
    />);
    expect(screen.queryByRole('button', { name: 'Review and approve' })).toBeNull();
    expect(screen.getByText(/cannot approve your own proposal/i)).toBeTruthy();
  });
  it('restores the selected merchant conversation and renders persisted messages', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        conversations: [{ id: 'fa180000-0000-4000-8000-000000000801', title: 'Inventory planning', last_message_at: '2026-12-24T11:00:00.000Z', created_at: '2026-12-24T10:00:00.000Z' }],
        active_conversation_id: 'fa180000-0000-4000-8000-000000000801',
        messages: [
          { id: 'fa180000-0000-4000-8000-000000000901', role: 'user', content: 'Review stock levels for the main warehouse.', request_id: null, created_at: '2026-12-24T10:01:00.000Z' },
          { id: 'fa180000-0000-4000-8000-000000000902', role: 'assistant', content: 'I found two products below their reorder point.', request_id: null, created_at: '2026-12-24T10:02:00.000Z' }
        ]
      })
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<AgentOperationsClient
      initialApprovals={[]}
      workspaceName="Test Workspace"
      userId="owner-user"
      canDecide
      defaultCurrency="NGN"
      initialPrompt=""
    />);
    expect(await screen.findByText('Inventory planning')).toBeTruthy();
    expect(screen.getByText('Review stock levels for the main warehouse.')).toBeTruthy();
    expect(screen.getByText('I found two products below their reorder point.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/merchant/agent', { cache: 'no-store' });
  });

  it('sends a merchant message to the AI and displays the saved response', async () => {
    const conversationId = 'fa180000-0000-4000-8000-000000000811';
    const requestId = 'fa180000-0000-4000-8000-000000000812';
    const prompt = 'Review my current product catalogue and stock levels.';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ conversations: [], active_conversation_id: null, messages: [] })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          message: 'I reviewed your catalogue. Two products need stock attention.',
          conversation_id: conversationId,
          request_id: requestId,
          proposals: [],
          actions_executed: 0
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          conversations: [{
            id: conversationId,
            title: prompt,
            last_message_at: '2026-12-27T10:02:00.000Z',
            created_at: '2026-12-27T10:00:00.000Z'
          }],
          active_conversation_id: conversationId,
          messages: [
            { id: 'fa180000-0000-4000-8000-000000000813', role: 'user', content: prompt, request_id: requestId, created_at: '2026-12-27T10:01:00.000Z' },
            { id: 'fa180000-0000-4000-8000-000000000814', role: 'assistant', content: 'I reviewed your catalogue. Two products need stock attention.', request_id: requestId, created_at: '2026-12-27T10:02:00.000Z' }
          ]
        })
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [] }) });

    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('crypto', { randomUUID: () => requestId });

    render(<AgentOperationsClient
      initialApprovals={[]}
      workspaceName="Test Workspace"
      userId="owner-user"
      canDecide
      defaultCurrency="NGN"
      initialPrompt=""
    />);

    await screen.findByText('No saved conversations yet. Your first message will start one.');
    fireEvent.change(screen.getByLabelText('What should the agent investigate or prepare?'), { target: { value: prompt } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask Commerce agent' }));

    expect(await screen.findAllByText('I reviewed your catalogue. Two products need stock attention.')).toHaveLength(2);
    expect(await screen.findByText(prompt, { selector: 'p' })).toBeTruthy();

    const postCall = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(postCall[0]).toBe('/api/merchant/agent');
    expect(postCall[1].method).toBe('POST');
    expect(JSON.parse(String(postCall[1].body))).toMatchObject({ prompt, request_id: requestId });
    expect(fetchMock).toHaveBeenCalledWith('/api/merchant/agent?conversation_id=' + conversationId, { cache: 'no-store' });
    expect(fetchMock).toHaveBeenCalledWith('/api/merchant/agent-approvals', { cache: 'no-store' });
  });

  it('keeps the merchant message visible and explains when AI conversation storage is unavailable', async () => {
    const prompt = 'Review my current catalogue and identify low-stock products.';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ conversations: [], active_conversation_id: null, messages: [] })
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Commerce AI chat storage is not installed in this database yet. Apply the Commerce AI conversation-history migration after Database CI passes, then try sending your message again.' })
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<AgentOperationsClient
      initialApprovals={[]}
      workspaceName="Test Workspace"
      userId="owner-user"
      canDecide
      defaultCurrency="NGN"
      initialPrompt=""
    />);

    await screen.findByText('No saved conversations yet. Your first message will start one.');
    const textarea = screen.getByLabelText('What should the agent investigate or prepare?') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: prompt } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask Commerce agent' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent ?? '').toContain('AI chat storage is not installed in this database');
    expect(textarea.value).toBe(prompt);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('prefills a bounded Store Builder handoff for the merchant to review and send', () => {
    const prompt = 'Review these Store Builder product ideas. Ask for missing verified prices and stock; prepare proposals only after confirmation.';
    render(<AgentOperationsClient
      initialApprovals={[]}
      workspaceName="Test Workspace"
      userId="owner-user"
      canDecide
      defaultCurrency="NGN"
      initialPrompt={prompt}
    />);
    expect((screen.getByLabelText('What should the agent investigate or prepare?') as HTMLTextAreaElement).value).toBe(prompt);
    expect(screen.getByRole('button', { name: 'Ask Commerce agent' })).toBeTruthy();
  });

  it('shows exact delivery-rate impact before another owner executes it', () => {
    const deliveryApproval: AgentApprovalView = {
      ...approval,
      id: 'fa180000-0000-4000-8000-000000000702',
      tool_key: 'delivery_rate_upsert',
      arguments: {
        store_id: 'fa180000-0000-4000-8000-000000000801',
        state: 'LAGOS',
        delivery_fee_minor: 185000,
        estimated_days_min: 2,
        estimated_days_max: 4,
        is_active: true,
        expected_rate: null
      },
      rationale: 'Set the approved Lagos delivery charge and estimated delivery window.',
      display: { store_name: 'Test Store' }
    };
    render(<AgentOperationsClient
      initialApprovals={[deliveryApproval]}
      workspaceName="Test Workspace"
      userId="owner-user"
      canDecide
      defaultCurrency="NGN"
      initialPrompt=""
    />);
    expect(screen.getByText('Configure state delivery rate')).toBeTruthy();
    expect(screen.getByText('Test Store')).toBeTruthy();
    expect(screen.getByText('LAGOS')).toBeTruthy();
    expect(screen.getByText('2–4 days')).toBeTruthy();
    expect(screen.getAllByText('No existing rate')).toHaveLength(3);
  });

});
