import { describe, expect, it } from 'vitest';
import { canManageCatalogue, canManageInventory, canManageStores } from './merchant-permissions';

describe('merchant role capabilities', () => {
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
