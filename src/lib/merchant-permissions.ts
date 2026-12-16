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

/**
 * POS sales remain restricted to merchant operators until the product has
 * a dedicated cashier permission and register/session model.
 */
export function canOperatePos(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

/**
 * Order state transitions remain restricted to merchant operators until
 * assigned fulfilment roles and permissions are implemented.
 */
export function canManageOrders(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

/** Financial state transitions and gateway setup are operator-only until roles are expanded. */
export function canManagePayments(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

/** Only workspace owners and admins may manage staff invitations. */
export function canManageTeam(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin';
}
