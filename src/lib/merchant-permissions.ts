export type MerchantRole = 'owner' | 'admin' | 'manager' | 'staff';

export function canManageStores(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function canManageCatalogue(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

export function canManageInventory(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}
