import { formatINR, type Paise } from './money';

export type Cell = string | number | null | undefined;

/**
 * RFC 4180 CSV. Text that a spreadsheet would treat as a formula (=, +, -, @) is prefixed with an
 * apostrophe so exported customer names can never execute in Excel/Sheets (CSV injection).
 */
export function toCsv(rows: Cell[][]): string {
  const cell = (v: Cell) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM so Excel opens UTF-8 (Hindi names) correctly.
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Money for CSV: plain rupees with 2 decimals, no symbol or grouping (machine readable). */
export const csvMoney = (p: Paise) => formatINR(p, { symbol: false }).replace(/,/g, '');
