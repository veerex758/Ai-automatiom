export type MerchantRole = 'owner' | 'admin' | 'manager' | 'cashier' | 'staff';

export function canManageStores(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function canManageCatalogue(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

export function canManageInventory(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

/** Cashiers can record a counter sale, but only through the cash-tender flow. */
export function canOperatePos(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager' || role === 'cashier';
}

/** Cashiers cannot browse or transition workspace orders. */
export function canManageOrders(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

/** Cashiers cannot initiate, reconcile, refund or configure payments. */
export function canManagePayments(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

/** Only workspace owners and admins may manage staff invitations. */
export function canManageTeam(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin';
}
