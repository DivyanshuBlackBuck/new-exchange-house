import type { LocalNames } from '@/localization/dynamic';
import type { Paise } from '@/utils/money';
import type { EpochDay } from '@/utils/dates';
import type { Payment } from '@/features/accounting/postingRules';
import type { Division, DivisionScope } from '@/features/accounting/ledger';

/**
 * Business documents are IMMUTABLE once saved (like journal entries). A mistake is corrected by a
 * `void` document (which also reverses the linked journal entry) or by a return document.
 * Codes are persisted in SQLite and Firestore and checked by firestore.rules.
 */
export const DOC_TYPES = [
  'sale', 'sale_return', 'purchase', 'purchase_return', 'second_hand_purchase', 'consignment_intake', 'consignment_return',
  'stock_adjustment', 'refurbishment', 'void',
] as const;
export type DocType = (typeof DOC_TYPES)[number];
export const isDocType = (v: unknown): v is DocType => typeof v === 'string' && (DOC_TYPES as readonly string[]).includes(v);

/** Maximum lines per document (keeps journal entries under the 200-line limit). */
export const MAX_DOC_ITEMS = 40;

export type Ownership = 'new' | 'second_hand' | 'consignment';
export type Condition = 'new' | 'like_new' | 'good' | 'fair' | 'needs_repair';
export const CONDITIONS: Condition[] = ['new', 'like_new', 'good', 'fair', 'needs_repair'];

/** One item line on a sale / return / purchase. Money is integer paise. */
export interface DocItem {
  productId: string;
  /** Snapshot of the product name at the time (business data — never translated). */
  name: string;
  qty: number;
  unitPaise: Paise;
  /** All discounts on this line (line + share of invoice discount). */
  discountPaise: Paise;
  /** Taxable value = qty × unit − discount. */
  netPaise: Paise;
  taxBps: number;
  taxPaise: Paise;
  /** Inventory cost of the whole line (owned goods), or landed cost for purchases. */
  costPaise: Paise;
  kind: 'owned' | 'consignment';
  consignmentId?: string | null;
  ownerId?: string | null;
  /** Consignment: amount owed to the owner for this line. */
  ownerAmountPaise?: Paise;
}

export interface SaleBody {
  items: DocItem[];
  grossPaise: Paise; discountPaise: Paise; netPaise: Paise; taxPaise: Paise; deliveryPaise: Paise; totalPaise: Paise;
  payments: Payment[];
  advanceAppliedPaise: Paise;
  /** Total − payments − advance (customer credit). */
  duePaise: Paise;
  customerName: string; customerPhone: string;
  orderId: string | null;
  notes: string;
}
export interface SaleReturnBody {
  saleId: string; saleNumber: string;
  items: DocItem[];
  netPaise: Paise; taxPaise: Paise; totalPaise: Paise;
  refunds: Payment[];
  /** Value credited to the customer's account instead of refunded. */
  creditPaise: Paise;
  reason: string;
}
export interface PurchaseBody {
  billNumber: string;
  items: DocItem[];
  goodsPaise: Paise;
  /** Transport, loading and other costs, capitalised into the items' cost. */
  extraCostPaise: Paise;
  taxPaise: Paise;
  totalPaise: Paise;
  payments: Payment[];
  duePaise: Paise;
  supplierName: string;
  notes: string;
}
export interface PurchaseReturnBody {
  purchaseId: string; billNumber: string;
  items: DocItem[];
  costPaise: Paise; taxPaise: Paise; totalPaise: Paise;
  refunds: Payment[];
  reason: string;
}
/** One used item bought from a person: a unique stock item (quantity 1). */
export interface SecondHandItem {
  productId: string; productName: string; condition: Condition;
  /** Price paid to the seller for this item. */
  purchasePaise: Paise;
  /** Costs paid at purchase time and capitalised into this item (repair, transport, loading, other). */
  repairPaise: Paise; transportPaise: Paise; loadingPaise: Paise; otherPaise: Paise;
  totalCostPaise: Paise;
  expectedPricePaise: Paise;
}
export interface SecondHandBody {
  /** Several items can be bought from the same seller in one purchase. */
  items?: SecondHandItem[];
  /** Single-item purchases made before multi-item support (kept readable). */
  productId: string; productName: string;
  sellerName: string; sellerPhone: string; sellerAddress: string;
  /** Optional ID reference (e.g. last 4 digits of an ID card). Keep minimal. */
  sellerIdRef: string;
  condition: Condition;
  purchasePaise: Paise; repairPaise: Paise; transportPaise: Paise; loadingPaise: Paise; otherPaise: Paise;
  totalCostPaise: Paise;
  expectedPricePaise: Paise;
  payments: Payment[];
  duePaise: Paise;
  notes: string;
}

/** Items of a second-hand purchase (new multi-item format, or the single item of an older one). */
export function secondHandItems(b: SecondHandBody): SecondHandItem[] {
  if (b.items?.length) return b.items;
  return [{ productId: b.productId, productName: b.productName, condition: b.condition, purchasePaise: b.purchasePaise, repairPaise: b.repairPaise,
    transportPaise: b.transportPaise, loadingPaise: b.loadingPaise, otherPaise: b.otherPaise, totalCostPaise: b.totalCostPaise, expectedPricePaise: b.expectedPricePaise }];
}

/**
 * Repair / refurbishment of one OLD-division item after it was bought. Every cost here is
 * capitalised into that item's cost (inventory), not booked as a shop expense — so it is counted
 * once, in the item's profit when it sells.
 */
export const REPAIR_CATEGORIES = ['carpentry', 'polishing', 'upholstery', 'painting', 'hardware', 'cleaning', 'other'] as const;
export interface RefurbishmentBody {
  productId: string; productName: string;
  category: (typeof REPAIR_CATEGORIES)[number];
  details: string;
  vendorName: string;
  repairPaise: Paise; polishPaise: Paise; materialPaise: Paise; transportPaise: Paise; otherPaise: Paise;
  totalPaise: Paise;
  payments: Payment[];
  duePaise: Paise;
}
export interface ConsignmentBody {
  productId: string; productName: string;
  ownerName: string; ownerPhone: string;
  qty: number;
  condition: Condition;
  /** What the owner gets for each unit sold (owner payable). */
  ownerAmountPerUnitPaise: Paise;
  /** Asking price in the shop (owner amount + shop margin). */
  expectedPricePaise: Paise;
  terms: string;
}
export interface ConsignmentReturnBody {
  consignmentId: string; productId: string; productName: string; qty: number; reason: string;
}
export type AdjustmentReason = 'damage' | 'loss' | 'found' | 'count' | 'opening';
export const ADJUSTMENT_REASONS: AdjustmentReason[] = ['opening', 'count', 'found', 'damage', 'loss'];
export interface StockAdjustmentBody {
  productId: string; productName: string;
  qtyDelta: number;
  unitCostPaise: Paise;
  valuePaise: Paise; // signed
  reason: AdjustmentReason;
  notes: string;
}
export interface VoidBody {
  voidsId: string;
  voidsType: DocType;
  voidsNumber: string;
  reason: string;
}

export interface DocBodies {
  sale: SaleBody; sale_return: SaleReturnBody; purchase: PurchaseBody; purchase_return: PurchaseReturnBody;
  second_hand_purchase: SecondHandBody; consignment_intake: ConsignmentBody; consignment_return: ConsignmentReturnBody;
  stock_adjustment: StockAdjustmentBody; refurbishment: RefurbishmentBody; void: VoidBody;
}

export interface BusinessDocument<T extends DocType = DocType> {
  id: string;
  businessId: string;
  branchId: string;
  /** NEW or OLD furniture division; permanent (null only for records made before divisions). */
  division: Division | null;
  docType: T;
  date: EpochDay;
  /** Human document number (invoice no., bill no.). */
  number: string | null;
  /** Customer / supplier / seller / owner. */
  partyId: string | null;
  /** The journal entry this document posted (null for non-financial documents). */
  journalEntryId: string | null;
  /** Referenced document (return → sale, void → voided doc, consignment return → intake). */
  refId: string | null;
  body: DocBodies[T];
  createdBy: string;
  createdAtMillis: number;
}

// ---------------------------------------------------------------------------------------------
// Editable master data ("records"): last-writer-wins by updatedAtMillis. Never deleted — deactivated.

export const RECORD_KINDS = ['product', 'category', 'party', 'order', 'expense_category', 'division_assignment'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
export const isRecordKind = (v: unknown): v is RecordKind => typeof v === 'string' && (RECORD_KINDS as readonly string[]).includes(v);

export type PartyKind = 'customer' | 'supplier' | 'seller' | 'owner';
export const PARTY_KINDS: PartyKind[] = ['customer', 'supplier', 'seller', 'owner'];
/**
 * One shared party directory: a person or firm can have several roles (e.g. a dealer who also buys
 * old furniture). Balances are always kept per division from the ledger.
 */
export const PARTY_ROLES = ['customer', 'dealer', 'seller', 'buyer', 'repair_vendor', 'transporter', 'owner'] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];
/** Roles of a party, including parties saved before multi-role support (their `kind`). */
export function partyRoles(d: { kind?: PartyKind; roles?: PartyRole[] }): PartyRole[] {
  const base: PartyRole[] = d.kind === 'supplier' ? ['dealer'] : d.kind ? [d.kind] : [];
  return [...new Set([...(d.roles ?? []), ...base])];
}

/** Lifecycle of a second-hand (OLD division) item. "sold" and "returned" are derived from stock. */
export const ITEM_STATUSES = ['purchased', 'under_repair', 'ready', 'reserved'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number] | 'sold' | 'returned';

export interface ProductData {
  name: string;
  categoryId: string | null;
  sku: string;
  barcode: string;
  unit: string;
  pricePaise: Paise;
  /** Current average unit cost (purchase price). Hidden from sales staff in the UI. */
  costPaise: Paise;
  taxBps: number;
  ownership: Ownership;
  condition: Condition;
  /** null = use the business default. */
  lowStock: number | null;
  description: string;
  /** Second-hand seller / consignment owner (party id). */
  sourcePartyId: string | null;
  consignmentId: string | null;
  /** NEW or OLD furniture; set once when the item is created and never changed (no stock transfers). */
  division?: Division | null;
  /** OLD-division items: purchased / under repair / ready for sale / reserved. */
  itemStatus?: (typeof ITEM_STATUSES)[number];
  /** Name / description per language (optional; `name` / `description` stay the original values). */
  names?: LocalNames; descriptions?: LocalNames;
}
export interface CategoryData {
  name: string; parentId: string | null; /** Optional note shown on the category list. */ description?: string;
  /** Name / description per language (optional; `name` stays the original value). */
  names?: LocalNames; descriptions?: LocalNames;
}
export interface PartyData {
  name: string;
  /** Primary role (kept for compatibility); `roles` lists every role the party has. */
  kind: PartyKind;
  roles?: PartyRole[];
  phone: string; email: string; address: string; gstin: string; notes: string;
  /** 0 = no limit. */
  creditLimitPaise: Paise;
}
export type OrderStatus = 'pending' | 'confirmed' | 'out_for_delivery' | 'delivered' | 'cancelled';
export const ORDER_STATUSES: OrderStatus[] = ['pending', 'confirmed', 'out_for_delivery', 'delivered', 'cancelled'];
export interface OrderItem { productId: string; name: string; qty: number; unitPaise: Paise }
export interface OrderData {
  number: string;
  /** Records need a name for sorting/search: the customer's name. */
  name: string;
  customerId: string | null;
  phone: string;
  address: string;
  items: OrderItem[];
  deliveryPaise: Paise;
  /** Delivery date (epoch day) or null when not scheduled. */
  deliveryDay: EpochDay | null;
  deliverySlot: string;
  status: OrderStatus;
  saleId: string | null;
  notes: string;
  /** Orders belong to one division (their products' division). */
  division?: Division | null;
}
export interface ExpenseCategoryData { name: string; code: string }
/** Owner's classification of a record created before divisions existed. Only fills a missing division. */
export interface DivisionAssignmentData { name: string; targetType: 'product' | 'document' | 'entry'; targetId: string; division: DivisionScope; reason: string }

export interface RecordDatas {
  product: ProductData; category: CategoryData; party: PartyData; order: OrderData; expense_category: ExpenseCategoryData;
  division_assignment: DivisionAssignmentData;
}

export interface BusinessRecord<K extends RecordKind = RecordKind> {
  id: string;
  businessId: string;
  kind: K;
  data: RecordDatas[K];
  active: boolean;
  updatedAtMillis: number;
  updatedBy: string;
  createdAtMillis: number;
  /** Division of division-bound records (products, orders); null for shared ones (parties…). */
  division?: Division | null;
}

/** Built-in expense categories (codes are stored; labels are translated). */
export const EXPENSE_CATEGORIES = [
  'rent', 'salary', 'electricity', 'transport', 'repair', 'maintenance', 'marketing', 'tea_snacks', 'packing', 'bank_charges', 'misc',
] as const;
