import type { Paise } from '@/utils/money';
import type { EpochDay } from '@/utils/dates';
import type { Payment } from '@/features/accounting/postingRules';

/**
 * Business documents are IMMUTABLE once saved (like journal entries). A mistake is corrected by a
 * `void` document (which also reverses the linked journal entry) or by a return document.
 * Codes are persisted in SQLite and Firestore and checked by firestore.rules.
 */
export const DOC_TYPES = [
  'sale', 'sale_return', 'purchase', 'purchase_return', 'second_hand_purchase', 'consignment_intake', 'consignment_return',
  'stock_adjustment', 'void',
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
export interface SecondHandBody {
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
  stock_adjustment: StockAdjustmentBody; void: VoidBody;
}

export interface BusinessDocument<T extends DocType = DocType> {
  id: string;
  businessId: string;
  branchId: string;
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

export const RECORD_KINDS = ['product', 'category', 'party', 'order', 'expense_category'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
export const isRecordKind = (v: unknown): v is RecordKind => typeof v === 'string' && (RECORD_KINDS as readonly string[]).includes(v);

export type PartyKind = 'customer' | 'supplier' | 'seller' | 'owner';
export const PARTY_KINDS: PartyKind[] = ['customer', 'supplier', 'seller', 'owner'];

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
}
export interface CategoryData { name: string; parentId: string | null }
export interface PartyData {
  name: string; kind: PartyKind; phone: string; email: string; address: string; gstin: string; notes: string;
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
}
export interface ExpenseCategoryData { name: string; code: string }

export interface RecordDatas {
  product: ProductData; category: CategoryData; party: PartyData; order: OrderData; expense_category: ExpenseCategoryData;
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
}

/** Built-in expense categories (codes are stored; labels are translated). */
export const EXPENSE_CATEGORIES = [
  'rent', 'salary', 'electricity', 'transport', 'repair', 'maintenance', 'marketing', 'tea_snacks', 'packing', 'bank_charges', 'misc',
] as const;
