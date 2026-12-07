/**
 * Money is ALWAYS an integer number of paise (₹1 = 100 paise). Never use fractional numbers for money.
 * JavaScript numbers are exact for integers up to 2^53 (≈ ₹90 lakh crore), far above any real amount;
 * every operation checks this and throws instead of silently losing precision.
 */
export type Paise = number;

export class MoneyError extends Error {}

function check(v: number): Paise {
  if (!Number.isSafeInteger(v)) throw new MoneyError(`Unsafe money value: ${v}`);
  return v;
}

export const ZERO: Paise = 0;
export const paise = (v: number): Paise => check(v);
export const rupees = (r: number): Paise => check(r * 100);
export const add = (a: Paise, b: Paise): Paise => check(check(a) + check(b));
export const sub = (a: Paise, b: Paise): Paise => check(check(a) - check(b));
export const mul = (a: Paise, qty: number): Paise => {
  if (!Number.isSafeInteger(qty)) throw new MoneyError('Quantity must be an integer');
  return check(check(a) * qty);
};
export const neg = (a: Paise): Paise => check(-a);
export const sum = (values: Iterable<Paise>): Paise => {
  let t = 0;
  for (const v of values) t = add(t, v);
  return t;
};
export const sumBy = <T>(items: Iterable<T>, f: (t: T) => Paise): Paise => {
  let t = 0;
  for (const i of items) t = add(t, f(i));
  return t;
};

/**
 * Parses user input like "1500", "1,500.5", "₹ 1,23,456.75" using string arithmetic (no floating
 * point). Returns null for invalid input, negatives or more than 2 decimals.
 */
export function parseRupees(input: string): Paise | null {
  const cleaned = input.trim().replace(/₹/g, '').replace(/,/g, '').replace(/\s/g, '');
  if (!/^\d{1,13}(\.\d{0,2})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  const p = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(p) ? p : null;
}

/** Indian grouping: 12345678 → "1,23,45,678". */
export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  let rest = digits.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) parts.unshift(rest);
  return `${parts.join(',')},${last3}`;
}

/** "₹1,23,456.50" (always 2 decimals unless showPaise=false). */
export function formatINR(value: Paise, opts: { symbol?: boolean; showPaise?: boolean } = {}): string {
  const { symbol = true, showPaise = true } = opts;
  const negative = value < 0;
  const abs = Math.abs(value);
  const r = Math.floor(abs / 100);
  const p = abs % 100;
  const body = groupIndian(String(r)) + (showPaise ? `.${String(p).padStart(2, '0')}` : '');
  return `${negative ? '-' : ''}${symbol ? '₹' : ''}${body}`;
}

/** Compact display for small tiles: ₹1.25L, ₹3.4Cr (display only). */
export function formatCompact(value: Paise): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const trim = (n: number) => n.toFixed(2).replace(/\.?0+$/, '');
  if (abs >= 1_00_00_000_00) return `${sign}₹${trim(abs / 1_00_00_000_00)}Cr`;
  if (abs >= 1_00_000_00) return `${sign}₹${trim(abs / 1_00_000_00)}L`;
  return formatINR(value, { showPaise: abs % 100 !== 0 });
}

/** Running totals of a list of deltas (e.g. a ledger's balance after each line). */
export function runningTotals(start: Paise, deltas: Paise[]): Paise[] {
  const out: Paise[] = [];
  deltas.reduce((acc, d) => {
    const next = add(acc, d);
    out.push(next);
    return next;
  }, start);
  return out;
}

/** round(a × b ÷ c), half away from zero, computed exactly with BigInt (no floating point). */
export function mulDivRound(a: Paise, b: number, c: number): Paise {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(c) || c === 0) throw new MoneyError('mulDivRound needs integers');
  const n = BigInt(a) * BigInt(b);
  const d = BigInt(c);
  const neg = (n < 0n) !== (d < 0n);
  const an = n < 0n ? -n : n, ad = d < 0n ? -d : d;
  const q = (an * 2n + ad) / (ad * 2n);
  return check(Number(neg ? -q : q));
}

/**
 * Splits `total` across `weights` proportionally so the parts add up EXACTLY to the total
 * (largest-remainder method). Used for invoice discounts and extra purchase costs.
 */
export function allocate(total: Paise, weights: number[]): Paise[] {
  check(total);
  if (!weights.length) return [];
  const w = weights.map((x) => Math.max(0, check(x)));
  const sumW = w.reduce((a, b) => a + b, 0);
  if (sumW === 0) {
    const out = w.map(() => 0);
    out[0] = total;
    return out;
  }
  const big = BigInt(total), bigSum = BigInt(sumW);
  const parts = w.map((x) => (big * BigInt(x)) / bigSum);
  const rema = w.map((x, i) => ({ i, r: (big * BigInt(x)) % bigSum }));
  let left = big - parts.reduce((a, b) => a + b, 0n);
  rema.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of rema) {
    if (left <= 0n) break;
    parts[i] += 1n;
    left -= 1n;
  }
  return parts.map((p) => check(Number(p)));
}
