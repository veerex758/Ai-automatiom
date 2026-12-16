import { describe, expect, it } from 'vitest';
import {
  canManageCatalogue,
  canManageInventory,
  canManageOrders,
  canManagePayments,
  canManageStores,
  canManageTeam,
  canOperatePos
} from './merchant-permissions';

describe('merchant role capabilities', () => {
  it('restricts team invitations to owners and admins', () => {
    expect(canManageTeam('owner')).toBe(true);
    expect(canManageTeam('admin')).toBe(true);
    expect(canManageTeam('manager')).toBe(false);
    expect(canManageTeam('staff')).toBe(false);
  });

  it('restricts store administration to owners and admins', () => {
    expect(canManageStores('owner')).toBe(true);
    expect(canManageStores('admin')).toBe(true);
    expect(canManageStores('manager')).toBe(false);
    expect(canManageStores('staff')).toBe(false);
  });

  it('allows catalogue and inventory changes to owners, admins and managers only', () => {
    for (const role of ['owner', 'admin', 'manager'] as const) {
      expect(canManageCatalogue(role)).toBe(true);
      expect(canManageInventory(role)).toBe(true);
    }

    expect(canManageCatalogue('staff')).toBe(false);
    expect(canManageInventory('staff')).toBe(false);
  });
});

describe('order and POS capabilities', () => {
  it('restricts order transitions and POS sales to owner, admin and manager', () => {
    for (const role of ['owner', 'admin', 'manager'] as const) {
      expect(canManageOrders(role)).toBe(true);
      expect(canManagePayments(role)).toBe(true);
      expect(canOperatePos(role)).toBe(true);
    }

    expect(canManageOrders('staff')).toBe(false);
    expect(canManagePayments('staff')).toBe(false);
    expect(canOperatePos('staff')).toBe(false);
  });
});
