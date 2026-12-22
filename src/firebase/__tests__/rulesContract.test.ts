/**
 * @jest-environment node
 *
 * Contract test: the documents this app uploads contain exactly the fields firestore.rules allows
 * (keys().hasOnly([...])). If either side changes without the other, this fails.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PostingRules } from '@/features/accounting/postingRules';
import { rupees } from '@/utils/money';
import { AUDIT_LOGS, DOCUMENTS, JOURNAL_ENTRIES, RECORDS, SCHEMA_VERSION, documentToDto, entryToDto, recordToDto, type AuditLogDto } from '../dtos';
import { DOC_CREATE_ROLES, ENTRY_POSTING_ROLES, READABLE_ENTRY_TYPES, RECORD_EDIT_ROLES } from '@/types/roles';
import { DOC_TYPES, RECORD_KINDS } from '@/features/documents/types';
import { ENTRY_TYPES } from '@/features/accounting/ledger';
import { emptyProduct } from '@/features/workflows/catalog';

const rules = readFileSync(join(__dirname, '../../../firestore.rules'), 'utf8');

function allowedKeys(matchPath: string): string[] {
  const block = rules.slice(rules.indexOf(`match /${matchPath}/`));
  const m = block.match(/keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/);
  if (!m) throw new Error(`no hasOnly for ${matchPath}`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
}
// What firestoreRemote.createIfAbsent adds to every outbox payload.
const uploaded = (payload: object) => Object.keys({ ...payload, schemaVersion: SCHEMA_VERSION, syncedAt: 'server' }).sort();

describe('Firestore rules contract', () => {
  it('journal entry documents match the journal_entries allow-list', () => {
    const e = PostingRules.sale(
      { id: 'x', businessId: 'b', branchId: 'main', division: 'NEW', date: 1, createdBy: 'u', createdAtMillis: 1 },
      { customerId: 'c', items: [{ kind: 'owned', amount: rupees(10), cost: rupees(5) }], tax: rupees(1), payments: [] },
    );
    const dto = entryToDto(e);
    expect(uploaded(dto)).toEqual(allowedKeys(JOURNAL_ENTRIES));
    expect(dto.totalDebitPaise).toBe(dto.totalCreditPaise);
    for (const v of [dto.amountPaise, dto.epochDay, dto.createdAtMillis, ...dto.lines.flatMap((l) => [l.d, l.c])]) {
      expect(Number.isInteger(v)).toBe(true); // rules require `is int`
    }
  });

  it('audit log documents match the audit_logs allow-list', () => {
    const a: AuditLogDto = {
      id: 'a', businessId: 'b', userId: 'u', action: 'x', recordType: 'journal_entries', recordId: 'r', timestampMillis: 1,
      before: null, after: '{}', reason: null,
    };
    expect(uploaded(a)).toEqual(allowedKeys(AUDIT_LOGS));
  });

  it('every entry type the app can post is listed in the rules', () => {
    for (const type of ['opening_balance', 'sale', 'purchase', 'second_hand_purchase', 'consignment_payout', 'expense', 'transfer', 'reversal']) {
      expect(rules).toContain(`'${type}'`);
    }
  });
});


/** Parses a rules helper like postingRoles(type) into { value → roles }. */
function ruleMap(fn: string): Record<string, string[]> {
  const start = rules.indexOf(`function ${fn}(`);
  const body = rules.slice(start, rules.indexOf('\n    }', start));
  const finance = ['owner', 'manager', 'accountant'];
  const out: Record<string, string[]> = {};
  const re = /\w+ (?:in \[([^\]]*)\]|== '([^']+)')\s*\?\s*(\[[^\]]*\]|financeRoles\(\))/g;
  for (const m of body.matchAll(re)) {
    const keys = m[1] ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : [m[2]];
    const roles = m[3] === 'financeRoles()' ? finance : [...m[3].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    for (const k of keys) out[k] = roles;
  }
  return out;
}
const sorted = (m: Record<string, string[]>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, [...v].sort()]).sort());

describe('Firestore rules contract (business modules)', () => {
  it('app role maps match the rules exactly', () => {
    expect(sorted(ruleMap('postingRoles'))).toEqual(sorted(ENTRY_POSTING_ROLES));
    expect(sorted(ruleMap('documentRoles'))).toEqual(sorted(DOC_CREATE_ROLES));
    expect(sorted(ruleMap('recordRoles'))).toEqual(sorted(RECORD_EDIT_ROLES));
    expect(sorted(ruleMap('readableTypes'))).toEqual(sorted(READABLE_ENTRY_TYPES as Record<string, string[]>));
  });
  it('every entry type, document type and record kind has rules', () => {
    for (const t of ENTRY_TYPES) expect(ENTRY_POSTING_ROLES[t]).toBeDefined();
    for (const t of DOC_TYPES) expect(DOC_CREATE_ROLES[t]).toBeDefined();
    for (const k of RECORD_KINDS) expect(RECORD_EDIT_ROLES[k]).toBeDefined();
  });
  it('document and record uploads match the allow-lists', () => {
    const d = documentToDto({
      id: 'd', businessId: 'b', branchId: 'main', division: 'NEW', docType: 'void', date: 1, number: null, partyId: null, journalEntryId: null, refId: 'x',
      body: { voidsId: 'x', voidsType: 'sale', voidsNumber: '', reason: '' }, createdBy: 'u', createdAtMillis: 1,
    });
    expect(uploaded(d)).toEqual(allowedKeys(DOCUMENTS));
    const r = recordToDto({ id: 'r', businessId: 'b', kind: 'product', data: emptyProduct({ name: 'x' }), active: true, updatedAtMillis: 1, updatedBy: 'u', createdAtMillis: 1 });
    expect(uploaded(r)).toEqual(allowedKeys(RECORDS));
    expect(Object.keys(r.data).length).toBeLessThanOrEqual(40);
  });
});
