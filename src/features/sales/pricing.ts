import { type Paise, add, allocate, mul, mulDivRound, sub, sumBy, MoneyError } from '@/utils/money';

/** GST rates are stored in basis points: 1800 = 18 %. Allowed: 0 – 28 %. */
export const TAX_RATES_BPS = [0, 500, 1200, 1800, 2800];
export const MAX_TAX_BPS = 2800;

export interface PriceInput {
  qty: number;
  unitPaise: Paise;
  /** Line discount (absolute paise). */
  discountPaise?: Paise;
  taxBps?: number;
}
export interface PricedLine {
  qty: number; unitPaise: Paise; gross: Paise;
  /** Line discount + this line's share of the invoice discount. */
  discount: Paise;
  /** Taxable value = gross − discount. */
  net: Paise;
  taxBps: number; tax: Paise;
}
export interface PricedInvoice {
  lines: PricedLine[]; gross: Paise; discount: Paise; net: Paise; tax: Paise; delivery: Paise; total: Paise;
}

export class PricingError extends Error {
  constructor(public reason: 'qty' | 'price' | 'discount' | 'tax') { super(reason); }
}

/** GST on a taxable value, rounded to the nearest paisa. */
export const taxOn = (net: Paise, bps: number): Paise => (bps ? mulDivRound(net, bps, 10_000) : 0);

/**
 * Prices an invoice exactly in integer paise. Tax-exclusive prices: tax is computed per line on
 * (qty × price − discounts). The invoice-level discount is spread over the lines in proportion to
 * their value so revenue/commission splits stay correct.
 */
export function priceInvoice(inputs: PriceInput[], invoiceDiscount: Paise = 0, delivery: Paise = 0): PricedInvoice {
  if (!Number.isSafeInteger(invoiceDiscount) || invoiceDiscount < 0) throw new PricingError('discount');
  if (!Number.isSafeInteger(delivery) || delivery < 0) throw new PricingError('price');
  const base = inputs.map((i) => {
    if (!Number.isSafeInteger(i.qty) || i.qty <= 0) throw new PricingError('qty');
    if (!Number.isSafeInteger(i.unitPaise) || i.unitPaise < 0) throw new PricingError('price');
    const taxBps = i.taxBps ?? 0;
    if (!Number.isSafeInteger(taxBps) || taxBps < 0 || taxBps > MAX_TAX_BPS) throw new PricingError('tax');
    const gross = mul(i.unitPaise, i.qty);
    const lineDisc = i.discountPaise ?? 0;
    if (!Number.isSafeInteger(lineDisc) || lineDisc < 0 || lineDisc > gross) throw new PricingError('discount');
    return { qty: i.qty, unitPaise: i.unitPaise, gross, lineDisc, taxBps };
  });
  const afterLine = base.map((b) => sub(b.gross, b.lineDisc));
  const subtotal = sumBy(afterLine, (x) => x);
  if (invoiceDiscount > subtotal) throw new PricingError('discount');
  const shares = allocate(invoiceDiscount, afterLine);
  const lines: PricedLine[] = base.map((b, i) => {
    const discount = add(b.lineDisc, shares[i]);
    const net = sub(b.gross, discount);
    return { qty: b.qty, unitPaise: b.unitPaise, gross: b.gross, discount, net, taxBps: b.taxBps, tax: taxOn(net, b.taxBps) };
  });
  const gross = sumBy(lines, (l) => l.gross), discount = sumBy(lines, (l) => l.discount);
  const net = sumBy(lines, (l) => l.net), tax = sumBy(lines, (l) => l.tax);
  return { lines, gross, discount, net, tax, delivery, total: add(add(net, tax), delivery) };
}

/**
 * Moving weighted-average unit cost after receiving stock. Negative or zero stock on hand restarts
 * the average at the new cost.
 */
export function averageCost(onHandQty: number, currentUnitCost: Paise, addedQty: number, addedTotalCost: Paise): Paise {
  if (!Number.isSafeInteger(addedQty) || addedQty <= 0) throw new MoneyError('Quantity must be positive');
  if (onHandQty <= 0) return mulDivRound(addedTotalCost, 1, addedQty);
  return mulDivRound(add(mul(currentUnitCost, onHandQty), addedTotalCost), 1, onHandQty + addedQty);
}

/** Proportional share of a line for a partial return (e.g. 1 of 3 units), exact for the last unit. */
export function proportion(value: Paise, part: number, whole: number): Paise {
  if (!Number.isSafeInteger(part) || !Number.isSafeInteger(whole) || whole <= 0 || part < 0 || part > whole) throw new MoneyError('Bad proportion');
  return part === whole ? value : mulDivRound(value, part, whole);
}
