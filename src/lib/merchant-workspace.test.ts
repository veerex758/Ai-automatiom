import { describe, expect, it } from 'vitest';
import { selectActiveWorkspaceMembership, type WorkspaceMembership } from './merchant-workspace';

const first: WorkspaceMembership = {
  workspace_id: '11111111-1111-4111-8111-111111111111',
  role: 'owner',
  created_at: '2026-01-01T00:00:00.000Z'
};
const second: WorkspaceMembership = {
  workspace_id: '22222222-2222-4222-8222-222222222222',
  role: 'manager',
  created_at: '2026-02-01T00:00:00.000Z'
};

describe('active merchant workspace selection', () => {
  it('uses the requested workspace only when it is a current membership', () => {
    expect(selectActiveWorkspaceMembership([first, second], second.workspace_id)).toEqual(second);
  });

  it('does not let a forged workspace ID select a workspace without membership', () => {
    const forged = '33333333-3333-4333-8333-333333333333';
    expect(selectActiveWorkspaceMembership([first, second], forged)).toEqual(first);
  });

  it('falls back safely for malformed or missing cookie values', () => {
    expect(selectActiveWorkspaceMembership([first, second], '../../admin')).toEqual(first);
    expect(selectActiveWorkspaceMembership([first, second], null)).toEqual(first);
  });

  it('returns no workspace for a user without memberships', () => {
    expect(selectActiveWorkspaceMembership([], second.workspace_id)).toBeNull();
  });
});
