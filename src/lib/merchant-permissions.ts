export type MerchantRole =
  | 'owner' | 'admin' | 'manager' | 'cashier' | 'staff'
  | 'warehouse_operator' | 'inventory_clerk'
  | 'purchasing_agent' | 'purchasing_manager'
  | 'finance_manager' | 'accountant'
  | 'sales_agent' | 'customer_support' | 'analyst' | 'custom';

export function canManageStores(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function canManageCatalogue(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

export function canManageInventory(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager'
    || role === 'warehouse_operator' || role === 'inventory_clerk';
}

export function canAdjustInventory(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

export function canTransferInventory(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager' || role === 'warehouse_operator';
}

export function canCountInventory(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager'
    || role === 'warehouse_operator' || role === 'inventory_clerk';
}

export function canManageReplenishment(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager'
    || role === 'purchasing_agent' || role === 'purchasing_manager';
}

/** Cashiers can record counter sales only through the cash-tender POS flow. */
export function canOperatePos(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager' || role === 'cashier';
}

/** Read-only order roles can see order history but cannot transition fulfilment. */
export function canManageOrders(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

export function canManagePayments(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager'
    || role === 'finance_manager' || role === 'purchasing_manager';
}

/** Only owners and admins can manage staff identities and role grants. */
export function canManageTeam(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function canAccessPurchasing(role: MerchantRole): boolean {
  return ['owner','admin','manager','purchasing_agent','purchasing_manager','warehouse_operator','finance_manager','accountant'].includes(role);
}

export function canAccessCrm(role: MerchantRole): boolean {
  return ['owner','admin','manager','sales_agent','customer_support'].includes(role);
}

export function canAccessFinance(role: MerchantRole): boolean {
  return ['owner','admin','finance_manager','accountant'].includes(role);
}

export function canReadReports(role: MerchantRole): boolean {
  return ['owner','admin','manager','analyst','finance_manager','accountant'].includes(role);
}

export function canReadIntegrations(role: MerchantRole): boolean {
  return ['owner','admin','finance_manager'].includes(role);
}

export function canReadAutomation(role: MerchantRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}
