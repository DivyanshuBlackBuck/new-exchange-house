/**
 * Business roles. The string value is stored in Firestore (members/{uid}.role) and checked by
 * firestore.rules — never rename without migrating data and rules together.
 */
export type Role = 'owner' | 'manager' | 'sales' | 'inventory' | 'accountant';
export const ROLES: Role[] = ['owner', 'manager', 'sales', 'inventory', 'accountant'];
/** Roles the owner can give when approving someone (never a second owner). */
export const ASSIGNABLE_ROLES: Role[] = ['manager', 'sales', 'inventory', 'accountant'];

export type Permission =
  | 'view_dashboard'
  | 'view_financial_summary'
  | 'manage_opening_balances'
  | 'manage_business_settings'
  | 'manage_members'
  | 'view_members'
  | 'manage_inventory'
  | 'manage_purchases'
  | 'manage_sales'
  | 'manage_expenses'
  | 'manage_accounting'
  | 'view_reports'
  | 'view_audit_log'
  | 'view_inventory'
  | 'view_costs'
  | 'manage_customers'
  | 'manage_orders'
  | 'manage_consignment'
  | 'receive_payments'
  | 'void_documents'
  | 'manage_backup';

const ALL: Permission[] = [
  'view_dashboard', 'view_financial_summary', 'manage_opening_balances', 'manage_business_settings', 'manage_members',
  'view_members', 'manage_inventory', 'manage_purchases', 'manage_sales', 'manage_expenses', 'manage_accounting',
  'view_reports', 'view_audit_log', 'view_inventory', 'view_costs', 'manage_customers', 'manage_orders', 'manage_consignment',
  'receive_payments', 'void_documents', 'manage_backup',
];

const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(ALL),
  // Only the owner manages staff (approvals, roles, deactivation), business settings and backups.
  manager: new Set(ALL.filter((p) => p !== 'manage_business_settings' && p !== 'manage_backup' && p !== 'manage_members')),
  accountant: new Set<Permission>([
    'view_dashboard', 'view_financial_summary', 'manage_opening_balances', 'manage_purchases', 'manage_expenses',
    'manage_accounting', 'view_reports', 'view_members', 'view_audit_log', 'view_inventory', 'view_costs', 'manage_sales',
    'manage_customers', 'manage_consignment', 'receive_payments', 'void_documents',
  ]),
  sales: new Set<Permission>(['view_dashboard', 'manage_sales', 'view_inventory', 'manage_customers', 'manage_orders', 'receive_payments']),
  inventory: new Set<Permission>([
    'view_dashboard', 'manage_inventory', 'view_inventory', 'view_costs', 'manage_purchases', 'manage_consignment', 'manage_orders',
  ]),
};

/** UI-side permission check. firestore.rules enforces the same rules on the server. */
export const can = (role: Role | null | undefined, p: Permission): boolean => !!role && MATRIX[role].has(p);
export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as string[]).includes(v);

/** Roles this role may assign: only the owner approves staff (firestore.rules enforces the same). */
export const assignableBy = (role: Role | null | undefined): Role[] => (role === 'owner' ? ASSIGNABLE_ROLES : []);

// ---- What each role may WRITE. Mirrors firestore.rules exactly (checked by rulesContract.test.ts). ----
const FINANCE: Role[] = ['owner', 'manager', 'accountant'];
const SALES_POST: Role[] = ['owner', 'manager', 'accountant', 'sales'];
const PURCHASE_POST: Role[] = ['owner', 'manager', 'accountant', 'inventory'];
const STOCK_POST: Role[] = ['owner', 'manager', 'inventory'];

export const ENTRY_POSTING_ROLES: Record<string, Role[]> = {
  opening_balance: FINANCE, capital: FINANCE, drawings: FINANCE, transfer: FINANCE, reversal: FINANCE, consignment_payout: FINANCE, expense: FINANCE,
  sale: SALES_POST, sale_return: SALES_POST, customer_receipt: SALES_POST, refund: SALES_POST,
  purchase: PURCHASE_POST, purchase_return: PURCHASE_POST, supplier_payment: PURCHASE_POST, second_hand_purchase: PURCHASE_POST,
  refurbishment: PURCHASE_POST,
  stock_adjustment: STOCK_POST,
};
export const DOC_CREATE_ROLES: Record<string, Role[]> = {
  sale: SALES_POST, sale_return: SALES_POST,
  purchase: PURCHASE_POST, purchase_return: PURCHASE_POST, second_hand_purchase: PURCHASE_POST,
  consignment_intake: PURCHASE_POST, consignment_return: PURCHASE_POST, refurbishment: PURCHASE_POST,
  stock_adjustment: STOCK_POST,
  void: FINANCE,
};
export const RECORD_EDIT_ROLES: Record<string, Role[]> = {
  product: ['owner', 'manager', 'accountant', 'inventory'],
  category: ['owner', 'manager', 'accountant', 'inventory'],
  party: ['owner', 'manager', 'accountant', 'sales', 'inventory'],
  order: ['owner', 'manager', 'sales', 'inventory'],
  expense_category: FINANCE,
  division_assignment: ['owner'],
};
export const canPostEntry = (role: Role | null | undefined, type: string) => !!role && (ENTRY_POSTING_ROLES[type] ?? []).includes(role);
export const canCreateDoc = (role: Role | null | undefined, docType: string) => !!role && (DOC_CREATE_ROLES[docType] ?? []).includes(role);
export const canEditRecord = (role: Role | null | undefined, kind: string) => !!role && (RECORD_EDIT_ROLES[kind] ?? []).includes(role);
/** Journal entry types a non-finance role may read (besides its own entries). Mirrors firestore.rules. */
export const READABLE_ENTRY_TYPES: Partial<Record<Role, string[]>> = {
  sales: ['sale', 'sale_return', 'customer_receipt', 'refund', 'reversal'],
  inventory: ['purchase', 'purchase_return', 'supplier_payment', 'second_hand_purchase', 'refurbishment', 'stock_adjustment', 'reversal'],
};
