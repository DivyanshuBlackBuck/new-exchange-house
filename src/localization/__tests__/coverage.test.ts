/**
 * @jest-environment node
 *
 * Every translation key used by a screen exists in English and Hindi, including keys built from
 * codes (document types, accounts, statuses…), so no screen ever shows a raw key.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import en from '../en.json';
import enModules from '../en.modules.json';
import hi from '../hi.json';
import hiModules from '../hi.modules.json';
import { ACCOUNTS, ENTRY_TYPES, TENDER_METHODS } from '@/features/accounting/ledger';
import { ADJUSTMENT_REASONS, CONDITIONS, DOC_TYPES, EXPENSE_CATEGORIES, ITEM_STATUSES, ORDER_STATUSES, PARTY_KINDS, PARTY_ROLES, REPAIR_CATEGORIES } from '@/features/documents/types';
import { REPORTS } from '@/features/reports/screens';
import { ROLES } from '@/types/roles';

jest.mock('@/features/reports/screens', () => ({
  REPORTS: ['sales', 'items', 'purchases', 'expenses', 'profit', 'stock', 'customer_dues', 'supplier_dues', 'consignment_dues', 'cash_flow', 'second_hand', 'gst'].map((type) => ({ type })),
}));

const EN: Record<string, string> = { ...en, ...enModules };
const HI: Record<string, string> = { ...hi, ...hiModules };
const SRC = join(__dirname, '../..');
/** Same in every language (brand name, language names in their own script). */
const UNTRANSLATED = new Set(['app_name', 'language_english', 'language_hindi']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === '__tests__' ? [] : files(p);
    return /\.tsx?$/.test(f) ? [p] : [];
  });
}

describe('translations', () => {
  it('every literal t("key") used in the app exists in both languages', () => {
    const used = new Set<string>();
    for (const f of files(SRC)) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([a-z0-9_]+)'/g)) used.add(m[1]);
    const missing = [...used].filter((k) => !(k in EN) || (!(k in HI) && !UNTRANSLATED.has(k)));
    expect(missing).toEqual([]);
  });

  it('keys built from stored codes exist in both languages', () => {
    const keys = [
      ...TENDER_METHODS.map((m) => `method_${m}`), ...['new', 'second_hand', 'consignment'].map((o) => `ownership_${o}`),
      ...CONDITIONS.map((c) => `condition_${c}`), ...DOC_TYPES.map((d) => `doc_${d}`), ...ENTRY_TYPES.map((e) => `entry_${e}`),
      ...PARTY_KINDS.flatMap((k) => [`party_${k}`, `party_${k}_plural`, `action_add_${k}`]), ...ADJUSTMENT_REASONS.map((r) => `reason_${r}`),
      ...ORDER_STATUSES.map((s) => `ostatus_${s}`), ...EXPENSE_CATEGORIES.map((c) => `expcat_${c}`),
      ...Object.keys(ACCOUNTS).map((a) => `account_${a}`), ...ROLES.map((r) => `role_${r}`),
      ...REPORTS.flatMap((r) => [`report_${r.type}`, `report_${r.type}_sub`]),
      ...['in_stock', 'partly_sold', 'sold_unpaid', 'partly_paid', 'settled', 'returned', 'voided'].map((s) => `cstatus_${s}`),
      ...['insufficient_stock', 'exceeds_due', 'exceeds_total', 'customer_required', 'already_voided', 'has_returns', 'not_returnable', 'duplicate',
        'too_many_items', 'future_date', 'same_account', 'already_sold', 'inactive', 'use_void', 'already_reversed',
        'wrong_division', 'unclassified', 'not_available', 'mismatch', 'duplicate_name'].map((r) => `error_${r}`),
      ...['NEW', 'OLD', 'SHARED', 'all', 'both'].map((d) => `division_${d}`), ...PARTY_ROLES.map((r) => `prole_${r}`),
      ...[...ITEM_STATUSES, 'sold'].map((s) => `istatus_${s}`), ...REPAIR_CATEGORIES.map((c) => `repair_${c}`),
      'alloc_percent_error', 'alloc_fixed_error', 'greeting_morning', 'greeting_afternoon', 'greeting_evening', 'hero_net_profit', 'hero_sales',
      'report_group_sales', 'report_group_buying', 'report_group_money', 'report_group_parties',
    ];
    expect(keys.filter((k) => !(k in EN) || !(k in HI))).toEqual([]);
  });
});
