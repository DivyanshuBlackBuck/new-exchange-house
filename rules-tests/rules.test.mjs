// Firestore Security Rules tests. Run: cd rules-tests && npm install && npm test
// Uses the local emulator with a demo project id: no real Firebase project, no cost.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, collection, query, where, getDocs,
  serverTimestamp, Timestamp, limit,
} from 'firebase/firestore';

let env;
const BID = 'biz1';
const OTHER = 'biz2';

const db = (uid, name = uid) => (uid ? env.authenticatedContext(uid, { email: `${uid}@x.in`, name }) : env.unauthenticatedContext()).firestore();
const nameKey = (n) => createHash('sha256').update(n.trim().replace(/[\t\n\f\r ]+/g, ' ').toLowerCase(), 'utf8').digest('hex');

function member(uid, role, bid = BID, active = true) {
  return { uid, businessId: bid, role, displayName: uid, email: `${uid}@x.in`, active, joinedAt: Timestamp.now() };
}
function business(owner, id = BID) {
  return {
    id, name: 'New Exchange House', ownerUid: owner, address: '', phone: '', email: '', gstin: '',
    currency: 'INR', invoicePrefix: 'NEH', lowStockThreshold: 2, createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  };
}
function entry(id, createdBy, type = 'expense', overrides = {}) {
  return {
    id, businessId: BID, branchId: 'main', divisionId: 'NEW', type, epochDay: 20000, amountPaise: 500000, sourceId: null, narration: '',
    reversesEntryId: null, createdBy, createdAtMillis: 1, totalDebitPaise: 500000, totalCreditPaise: 500000,
    lines: [{ a: '6000', d: 500000, c: 0, p: null, t: 'rent' }, { a: '1000', d: 0, c: 500000, p: null, t: null }],
    schemaVersion: 1, syncedAt: serverTimestamp(), ...overrides,
  };
}
/** Seed data bypassing rules. */
async function seed(fn) {
  await env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore()));
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-neh',
    firestore: { rules: readFileSync('../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
after(async () => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (s) => {
    await setDoc(doc(s, 'app/business'), { businessId: BID, name: 'New Exchange House', createdBy: 'owner', createdAt: Timestamp.now() });
    await setDoc(doc(s, `businesses/${BID}`), business('owner'));
    await setDoc(doc(s, `businesses/${BID}/members/owner`), member('owner', 'owner'));
    await setDoc(doc(s, `businesses/${BID}/members/manager`), member('manager', 'manager'));
    await setDoc(doc(s, `businesses/${BID}/members/sales`), member('sales', 'sales'));
    await setDoc(doc(s, `businesses/${BID}/members/inventory`), member('inventory', 'inventory'));
    await setDoc(doc(s, `businesses/${BID}/members/accountant`), member('accountant', 'accountant'));
    await setDoc(doc(s, `businesses/${BID}/members/fired`), member('fired', 'sales', BID, false));
    await setDoc(doc(s, `businesses/${BID}/members/salesnew`), { ...member('salesnew', 'sales'), divisions: ['NEW'] });
    await setDoc(doc(s, `businesses/${BID}/members/acctold`), { ...member('acctold', 'accountant'), divisions: ['OLD'] });
    await setDoc(doc(s, `businesses/${OTHER}`), business('otherowner', OTHER));
    await setDoc(doc(s, `businesses/${OTHER}/members/otherowner`), member('otherowner', 'owner', OTHER));
    await setDoc(doc(s, `businesses/${BID}/journal_entries/seed-owner`), { ...entry('seed-owner', 'owner'), syncedAt: Timestamp.now() });
    await setDoc(doc(s, `businesses/${BID}/journal_entries/seed-sales`), { ...entry('seed-sales', 'sales', 'sale'), syncedAt: Timestamp.now() });
  });
});

describe('default deny & isolation', () => {
  it('unauthenticated users cannot read a business', async () => {
    await assertFails(getDoc(doc(db(null), `businesses/${BID}`)));
  });
  it('members cannot read another business', async () => {
    await assertFails(getDoc(doc(db('owner'), `businesses/${OTHER}`)));
    await assertFails(getDocs(collection(db('owner'), `businesses/${OTHER}/journal_entries`)));
  });
  it('strangers cannot read business data', async () => {
    await assertFails(getDoc(doc(db('stranger'), `businesses/${BID}`)));
    await assertFails(getDoc(doc(db('stranger'), `businesses/${BID}/journal_entries/seed-owner`)));
  });
  it('businesses cannot be listed', async () => {
    await assertFails(getDocs(collection(db('owner'), 'businesses')));
  });
  it('deactivated members lose access', async () => {
    await assertFails(getDoc(doc(db('fired'), `businesses/${BID}`)));
    await assertFails(setDoc(doc(db('fired'), `businesses/${BID}/journal_entries/x`), entry('x', 'fired', 'sale')));
  });
});

describe('business provisioning (single business, admin-only)', () => {
  it('signing up can never create a business or make anyone owner, even in one batch', async () => {
    const f = db('founder');
    const b = writeBatch(f);
    b.set(doc(f, 'businesses/new1'), business('founder', 'new1'));
    b.set(doc(f, 'businesses/new1/members/founder'), member('founder', 'owner', 'new1'));
    b.set(doc(f, 'businesses/new1/branches/main'), { id: 'main', businessId: 'new1', name: 'Main', address: '', createdAt: serverTimestamp() });
    b.set(doc(f, 'app/business'), { businessId: 'new1', name: 'New Exchange House', createdBy: 'founder', createdAt: serverTimestamp() });
    await assertFails(b.commit());
    await assertFails(setDoc(doc(f, 'businesses/new2'), business('founder', 'new2')));
  });
  it('single-business pointer: readable when signed in; nobody can write it from the app', async () => {
    await seed(async (s2) => setDoc(doc(s2, 'app/business'), { businessId: BID, name: 'New Exchange House', createdBy: 'owner', createdAt: Timestamp.now() }));
    await assertFails(getDoc(doc(db(null), 'app/business')));
    await assertSucceeds(getDoc(doc(db('stranger'), 'app/business')));
    await assertFails(getDocs(collection(db('owner'), 'app')));
    await assertFails(updateDoc(doc(db('owner'), 'app/business'), { businessId: OTHER }));
    await assertFails(deleteDoc(doc(db('owner'), 'app/business')));
    await assertFails(setDoc(doc(db('owner'), 'app/other'), { businessId: BID, name: 'x', createdBy: 'owner', createdAt: serverTimestamp() }));
  });
  it('a new user cannot give themselves owner (or any) role', async () => {
    await assertFails(setDoc(doc(db('newuser'), `businesses/${BID}/members/newuser`), member('newuser', 'owner')));
  });
  it('profile may carry a phone number; no other new fields', async () => {
    await assertSucceeds(setDoc(doc(db('newuser'), 'users/newuser'), { uid: 'newuser', email: 'n@x.in', displayName: 'N', phone: '9876543210', activeBusinessId: null }));
    await assertFails(setDoc(doc(db('newuser'), 'users/newuser'), { uid: 'newuser', email: 'n@x.in', role: 'owner', activeBusinessId: null }));
  });
  it('nobody can make themselves owner of an existing business', async () => {
    await assertFails(setDoc(doc(db('stranger'), `businesses/${BID}/members/stranger`), member('stranger', 'owner')));
  });
  it('business without matching owner membership is rejected', async () => {
    await assertFails(setDoc(doc(db('founder'), 'businesses/new2'), business('founder', 'new2')));
  });
  it('users cannot point their profile at a business they do not belong to', async () => {
    await assertFails(setDoc(doc(db('stranger'), 'users/stranger'), { uid: 'stranger', email: 's@x.in', displayName: 'S', activeBusinessId: BID }));
    await assertSucceeds(setDoc(doc(db('stranger'), 'users/stranger'), { uid: 'stranger', email: 's@x.in', displayName: 'S', activeBusinessId: null }));
  });
  it('only the owner edits the business profile', async () => {
    await assertSucceeds(updateDoc(doc(db('owner'), `businesses/${BID}`), { name: 'NEH Furniture', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('manager'), `businesses/${BID}`), { name: 'Hacked' }));
    await assertFails(updateDoc(doc(db('owner'), `businesses/${BID}`), { ownerUid: 'someoneelse' }));
  });
  it('only the owner sets the app-wide furniture mode, to New, Old or Combined only', async () => {
    await assertSucceeds(updateDoc(doc(db('owner'), `businesses/${BID}`), { furnitureMode: 'NEW', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db('owner'), `businesses/${BID}`), { furnitureMode: 'ALL', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('owner'), `businesses/${BID}`), { furnitureMode: 'BOTH' }));
    for (const role of ['manager', 'accountant', 'sales', 'inventory']) {
      await assertFails(updateDoc(doc(db(role), `businesses/${BID}`), { furnitureMode: 'OLD' }));
    }
  });
});

describe('access codes are retired', () => {
  it('nobody can create, read or redeem invite codes any more', async () => {
    await seed((s2) => setDoc(doc(s2, 'invites/OLDCODE234'), { code: 'OLDCODE234', businessId: BID, role: 'sales', status: 'pending' }));
    await assertFails(getDoc(doc(db('stranger'), 'invites/OLDCODE234')));
    await assertFails(getDoc(doc(db('owner'), 'invites/OLDCODE234')));
    await assertFails(setDoc(doc(db('owner'), 'invites/NEWCODE234'), { code: 'NEWCODE234', businessId: BID, role: 'sales', status: 'pending' }));
    await assertFails(updateDoc(doc(db('stranger'), 'invites/OLDCODE234'), { status: 'used', usedBy: 'stranger' }));
  });
});

describe('normal signup joins as sales', () => {
  const me = (uid, extra = {}) => ({ uid, businessId: BID, role: 'sales', displayName: `Name ${uid}`, email: `${uid}@x.in`, active: true,
    divisions: ['NEW', 'OLD'], joinedAt: serverTimestamp(), ...extra });
  const mref = (uid, who = uid, bid = BID) => doc(db(who), `businesses/${bid}/members/${uid}`);
  it('a new account joins New Exchange House by itself, only as sales in both divisions', async () => {
    await assertFails(setDoc(mref('newbie'), me('newbie', { role: 'owner' })));
    await assertFails(setDoc(mref('newbie'), me('newbie', { role: 'manager' })));
    await assertFails(setDoc(mref('newbie'), me('newbie', { role: 'accountant' })));
    await assertFails(setDoc(mref('newbie'), me('newbie', { divisions: ['NEW'] })));
    await assertFails(setDoc(mref('newbie'), me('newbie', { email: 'someone@else.in' })));
    await assertFails(setDoc(mref('newbie'), me('newbie', { approvedBy: 'owner' })));
    await assertFails(setDoc(mref('newbie', 'other'), me('newbie'))); // only for oneself
    await assertFails(setDoc(mref('newbie', 'newbie', OTHER), { ...me('newbie'), businessId: OTHER })); // only the home business
    await assertSucceeds(setDoc(mref('newbie'), me('newbie')));
    await assertSucceeds(setDoc(doc(db('newbie'), 'users/newbie'), { uid: 'newbie', email: 'newbie@x.in', displayName: 'N', activeBusinessId: BID }));
    await assertFails(updateDoc(mref('newbie'), { role: 'manager' })); // cannot promote itself
  });
  it('a deactivated member cannot rejoin; only the owner changes the role', async () => {
    await assertFails(setDoc(mref('fired'), me('fired')));
    await assertSucceeds(setDoc(mref('newbie'), me('newbie')));
    await assertSucceeds(updateDoc(mref('newbie', 'owner'), { role: 'inventory', active: true, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(mref('newbie', 'owner'), { active: false, updatedAt: serverTimestamp() }));
  });
});

describe('login by full name', () => {
  const acct = (key, uid, name = uid) => doc(db(uid, name), `login_names/${key}/accounts/${uid}`);
  const entryFor = (uid, name, email = `${uid}@x.in`) => ({ uid, email, name: name.trim().replace(/\s+/g, ' ').toLowerCase(), updatedAt: serverTimestamp() });
  it('an account registers only its own name (from its token) and its own email', async () => {
    const k = nameKey('Ramesh  Kumar ');
    await assertSucceeds(setDoc(acct(k, 'u1', 'Ramesh  Kumar '), entryFor('u1', 'Ramesh Kumar')));
    await assertFails(setDoc(acct(nameKey('Owner Person'), 'u2', 'Ramesh Kumar'), entryFor('u2', 'Owner Person'))); // not its name
    await assertFails(setDoc(acct(nameKey('Ramesh Kumar'), 'u3', 'Ramesh Kumar'), entryFor('u3', 'Ramesh Kumar', 'victim@x.in'))); // not its email
    await assertFails(setDoc(doc(db('u4', 'Ramesh Kumar'), `login_names/${k}/accounts/u1`), entryFor('u1', 'Ramesh Kumar'))); // someone else's entry
    await assertFails(setDoc(acct('not-the-hash', 'u5', 'Ramesh Kumar'), entryFor('u5', 'Ramesh Kumar')));
  });
  it('anyone may look up an exact name (max 2 results); entries cannot be browsed', async () => {
    const k = nameKey('Ramesh Kumar');
    await seed(async (s2) => {
      await setDoc(doc(s2, `login_names/${k}/accounts/u1`), { uid: 'u1', email: 'u1@x.in', name: 'ramesh kumar' });
      await setDoc(doc(s2, `login_names/${k}/accounts/u2`), { uid: 'u2', email: 'u2@x.in', name: 'ramesh kumar' });
    });
    const res = await assertSucceeds(getDocs(query(collection(db(null), `login_names/${k}/accounts`), limit(2))));
    if (res.size !== 2) throw new Error('expected 2 accounts (duplicate name)');
    await assertFails(getDocs(collection(db(null), `login_names/${k}/accounts`))); // no limit
    await assertFails(getDocs(query(collection(db(null), `login_names/${k}/accounts`), limit(50))));
    await assertFails(getDocs(collection(db('stranger'), 'login_names')));
    await assertFails(getDoc(doc(db(null), `login_names/${k}/accounts/u1`)));
  });
});

describe('members', () => {
  it('only the owner changes staff roles; owner record is locked', async () => {
    await assertSucceeds(updateDoc(doc(db('owner'), `businesses/${BID}/members/sales`), { role: 'inventory', active: true, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('manager'), `businesses/${BID}/members/sales`), { role: 'accountant' }));
    await assertFails(updateDoc(doc(db('owner'), `businesses/${BID}/members/owner`), { role: 'manager' }));
    await assertFails(updateDoc(doc(db('owner'), `businesses/${BID}/members/sales`), { role: 'owner' }));
    await assertFails(updateDoc(doc(db('sales'), `businesses/${BID}/members/sales`), { role: 'manager' }));
    await assertFails(deleteDoc(doc(db('owner'), `businesses/${BID}/members/sales`)));
  });
});

describe('journal entries (financial ledger)', () => {
  const je = (uid, id) => doc(db(uid), `businesses/${BID}/journal_entries/${id}`);

  it('finance roles can post expenses; sales/inventory cannot', async () => {
    await assertSucceeds(setDoc(je('owner', 'e1'), entry('e1', 'owner')));
    await assertSucceeds(setDoc(je('accountant', 'e2'), entry('e2', 'accountant')));
    await assertFails(setDoc(je('sales', 'e3'), entry('e3', 'sales')));
    await assertFails(setDoc(je('inventory', 'e4'), entry('e4', 'inventory')));
  });
  it('sales staff can post sales; inventory staff can post purchases', async () => {
    await assertSucceeds(setDoc(je('sales', 's1'), entry('s1', 'sales', 'sale')));
    await assertSucceeds(setDoc(je('inventory', 'p1'), entry('p1', 'inventory', 'purchase')));
    await assertFails(setDoc(je('sales', 'p2'), entry('p2', 'sales', 'purchase')));
  });
  it('unbalanced, spoofed or malformed entries are rejected', async () => {
    await assertFails(setDoc(je('owner', 'b1'), entry('b1', 'owner', 'expense', { totalCreditPaise: 1 })));
    await assertFails(setDoc(je('owner', 'b2'), entry('b2', 'sales')));                           // createdBy spoof
    await assertFails(setDoc(je('owner', 'b3'), entry('b3', 'owner', 'expense', { businessId: OTHER })));
    await assertFails(setDoc(je('owner', 'b4'), entry('wrong-id', 'owner')));
    await assertFails(setDoc(je('owner', 'b5'), entry('b5', 'owner', 'expense', { lines: [] })));
    await assertFails(setDoc(je('owner', 'b6'), entry('b6', 'owner', 'expense', { amountPaise: -5 })));
    await assertFails(setDoc(je('owner', 'b7'), entry('b7', 'owner', 'expense', { amountPaise: 1.5 })));  // no floats
    await assertFails(setDoc(je('owner', 'b8'), entry('b8', 'owner', 'expense', { hacked: true })));
    await assertFails(setDoc(je('owner', 'b9'), entry('b9', 'owner', 'expense', { syncedAt: Timestamp.fromMillis(0) })));
    await assertFails(setDoc(je('owner', 'b10'), entry('b10', 'owner', 'made_up_type')));
  });
  it('entries are immutable: no update, no delete, no overwrite', async () => {
    await assertFails(updateDoc(je('owner', 'seed-owner'), { amountPaise: 1 }));
    await assertFails(deleteDoc(je('owner', 'seed-owner')));
    await assertFails(setDoc(je('owner', 'seed-owner'), entry('seed-owner', 'owner')));
  });
  it('reversals must reference an existing entry', async () => {
    await assertSucceeds(setDoc(je('owner', 'r1'), entry('r1', 'owner', 'reversal', { reversesEntryId: 'seed-owner' })));
    await assertFails(setDoc(je('owner', 'r2'), entry('r2', 'owner', 'reversal', { reversesEntryId: 'missing' })));
    await assertFails(setDoc(je('sales', 'r3'), entry('r3', 'sales', 'reversal', { reversesEntryId: 'seed-sales' })));
  });
  it('finance roles read all entries; staff read only their own', async () => {
    await assertSucceeds(getDocs(collection(db('accountant'), `businesses/${BID}/journal_entries`)));
    await assertFails(getDocs(collection(db('sales'), `businesses/${BID}/journal_entries`)));
    await assertSucceeds(getDocs(query(collection(db('sales'), `businesses/${BID}/journal_entries`), where('createdBy', '==', 'sales'))));
    await assertFails(getDoc(je('sales', 'seed-owner')));
    await assertSucceeds(getDoc(je('sales', 'seed-sales')));
    await assertSucceeds(getDoc(je('sales', 'does-not-exist')));
  });
});

describe('audit logs', () => {
  const log = (uid, id, extra = {}) => setDoc(doc(db(uid), `businesses/${BID}/audit_logs/${id}`), {
    id, businessId: BID, userId: uid, action: 'expense.create', recordType: 'journal_entries', recordId: 'e1',
    timestampMillis: 1, before: null, after: '{}', reason: null, schemaVersion: 1, syncedAt: serverTimestamp(), ...extra,
  });
  it('members append their own audit records; nobody edits or deletes them', async () => {
    await assertSucceeds(log('sales', 'a1'));
    await assertFails(log('sales', 'a2', { userId: 'owner' }));
    await assertFails(updateDoc(doc(db('owner'), `businesses/${BID}/audit_logs/a1`), { action: 'x' }));
    await assertFails(deleteDoc(doc(db('owner'), `businesses/${BID}/audit_logs/a1`)));
  });
  it('only finance roles can read the audit log', async () => {
    await assertSucceeds(getDocs(collection(db('owner'), `businesses/${BID}/audit_logs`)));
    await assertFails(getDocs(collection(db('sales'), `businesses/${BID}/audit_logs`)));
  });
});

describe('per-user preferences', () => {
  it('users read/write only their own preferences, with valid values', async () => {
    await assertSucceeds(setDoc(doc(db('sales'), 'users/sales/private/preferences'), { theme: 'dark', language: 'hi' }));
    await assertFails(setDoc(doc(db('sales'), 'users/owner/private/preferences'), { theme: 'dark' }));
    await assertFails(getDoc(doc(db('sales'), 'users/owner/private/preferences')));
    await assertFails(setDoc(doc(db('sales'), 'users/sales/private/preferences'), { theme: 'neon' }));
    await assertFails(setDoc(doc(db('sales'), 'users/sales/private/other'), { theme: 'dark' }));
  });
});

// ---------------------------------------------------------------------------------------------
// Business modules (documents, records, role-scoped journal reads)

function document(id, createdBy, docType = 'sale', overrides = {}) {
  return {
    id, businessId: BID, branchId: 'main', divisionId: 'NEW', docType, epochDay: 20000, number: 'NEH-ABC-0001', partyId: null, journalEntryId: `${id}-je`,
    refId: null, body: { items: [{ productId: 'p1', name: 'Chair', qty: 1, unitPaise: 100000 }], totalPaise: 100000 },
    createdBy, createdAtMillis: 1, schemaVersion: 1, syncedAt: serverTimestamp(), ...overrides,
  };
}
function record(id, uid, kind = 'product', overrides = {}) {
  return {
    id, businessId: BID, kind, data: { name: 'Teak sofa', pricePaise: 150000 }, active: true, updatedAtMillis: 10, updatedBy: uid,
    createdAtMillis: 1, schemaVersion: 1, syncedAt: serverTimestamp(), ...overrides,
  };
}
const docRef = (uid, id) => doc(db(uid), `businesses/${BID}/documents/${id}`);
const recRef = (uid, id) => doc(db(uid), `businesses/${BID}/records/${id}`);

describe('business documents', () => {
  it('each role creates only its own document types', async () => {
    await assertSucceeds(setDoc(docRef('sales', 's1'), document('s1', 'sales', 'sale')));
    await assertFails(setDoc(docRef('sales', 'p1'), document('p1', 'sales', 'purchase')));
    await assertSucceeds(setDoc(docRef('inventory', 'p2'), document('p2', 'inventory', 'purchase')));
    await assertSucceeds(setDoc(docRef('inventory', 'c1'), document('c1', 'inventory', 'consignment_intake', { journalEntryId: null })));
    await assertFails(setDoc(docRef('inventory', 's2'), document('s2', 'inventory', 'sale')));
    await assertFails(setDoc(docRef('sales', 'v1'), document('v1', 'sales', 'void', { refId: 's1' })));
    await assertSucceeds(setDoc(docRef('accountant', 'v2'), document('v2', 'accountant', 'void', { refId: 's1' })));
    await assertFails(setDoc(docRef('fired', 's3'), document('s3', 'fired', 'sale')));
    await assertFails(setDoc(docRef('stranger', 's4'), document('s4', 'stranger', 'sale')));
  });
  it('documents are immutable and well-formed', async () => {
    await assertSucceeds(setDoc(docRef('sales', 's1'), document('s1', 'sales')));
    await assertFails(setDoc(docRef('sales', 's1'), document('s1', 'sales', 'sale', { number: 'changed' })));
    await assertFails(updateDoc(docRef('owner', 's1'), { number: 'x' }));
    await assertFails(deleteDoc(docRef('owner', 's1')));
    await assertFails(setDoc(docRef('sales', 'x1'), document('x1', 'owner')));                 // spoofed author
    await assertFails(setDoc(docRef('sales', 'x2'), document('x2', 'sales', 'sale', { extra: 1 })));  // unknown field
    await assertFails(setDoc(docRef('sales', 'x3'), document('x3', 'sales', 'sale', { body: 'nope' })));
    await assertFails(setDoc(docRef('sales', 'x4'), document('x4', 'sales', 'sale', { businessId: OTHER })));
    await assertFails(setDoc(docRef('owner', 'x5'), document('x5', 'owner', 'void', { refId: null })));
    await assertFails(setDoc(docRef('sales', 'x6'), document('x6', 'sales', 'hack')));
    const tooMany = Array.from({ length: 41 }, (_, i) => ({ productId: `p${i}`, qty: 1 }));
    await assertFails(setDoc(docRef('sales', 'x7'), document('x7', 'sales', 'sale', { body: { items: tooMany } })));
  });
  it('all active members read documents of their business only', async () => {
    await assertSucceeds(setDoc(docRef('inventory', 'p2'), document('p2', 'inventory', 'purchase')));
    await assertSucceeds(getDocs(collection(db('sales'), `businesses/${BID}/documents`)));
    await assertFails(getDocs(collection(db('fired'), `businesses/${BID}/documents`)));
    await assertFails(getDocs(collection(db('otherowner'), `businesses/${BID}/documents`)));
  });
});

describe('master records (last-writer-wins)', () => {
  it('roles create and edit only their kinds; nobody deletes', async () => {
    await assertSucceeds(setDoc(recRef('inventory', 'r1'), record('r1', 'inventory')));
    await assertFails(setDoc(recRef('sales', 'r2'), record('r2', 'sales')));                       // sales cannot edit products
    await assertSucceeds(setDoc(recRef('sales', 'c1'), record('c1', 'sales', 'party')));            // but can add customers
    await assertSucceeds(setDoc(recRef('sales', 'o1'), record('o1', 'sales', 'order')));
    await assertFails(setDoc(recRef('sales', 'e1'), record('e1', 'sales', 'expense_category')));
    await assertSucceeds(setDoc(recRef('accountant', 'e2'), record('e2', 'accountant', 'expense_category')));
    await assertSucceeds(setDoc(recRef('manager', 'r1'), record('r1', 'manager', 'product', { updatedAtMillis: 20, active: false })));
    await assertFails(deleteDoc(recRef('owner', 'r1')));
  });
  it('kind, creation time and author cannot be forged', async () => {
    await assertSucceeds(setDoc(recRef('inventory', 'r1'), record('r1', 'inventory')));
    await assertFails(setDoc(recRef('inventory', 'r1'), record('r1', 'inventory', 'party')));
    await assertFails(setDoc(recRef('inventory', 'r1'), record('r1', 'inventory', 'product', { createdAtMillis: 99 })));
    await assertFails(setDoc(recRef('inventory', 'r3'), record('r3', 'owner')));
    await assertFails(setDoc(recRef('inventory', 'r4'), record('r4', 'inventory', 'product', { data: { pricePaise: 1 } }))); // no name
    await assertFails(setDoc(recRef('inventory', 'r5'), record('r5', 'inventory', 'product', { hacked: true })));
    await assertFails(setDoc(recRef('otherowner', 'r6'), record('r6', 'otherowner')));
  });
});

describe('role-scoped journal reads', () => {
  it('sales staff can query sale-type entries but not expenses; inventory staff purchase types', async () => {
    const jr = (uid) => collection(db(uid), `businesses/${BID}/journal_entries`);
    await assertSucceeds(getDocs(query(jr('sales'), where('type', 'in', ['sale', 'sale_return', 'customer_receipt', 'refund', 'reversal']))));
    await assertFails(getDocs(query(jr('sales'), where('type', 'in', ['sale', 'expense']))));
    await assertSucceeds(getDocs(query(jr('inventory'), where('type', 'in', ['purchase', 'purchase_return', 'supplier_payment', 'second_hand_purchase', 'stock_adjustment', 'reversal']))));
    await assertFails(getDocs(query(jr('inventory'), where('type', 'in', ['sale']))));
    await assertSucceeds(getDoc(doc(db('sales'), `businesses/${BID}/journal_entries/seed-sales`)));
    await assertFails(getDoc(doc(db('inventory'), `businesses/${BID}/journal_entries/seed-sales`)));
  });
});

describe('business settings fields', () => {
  it('owner may set default GST and invoice note within limits', async () => {
    const ref = doc(db('owner'), `businesses/${BID}`);
    await assertSucceeds(updateDoc(ref, { defaultTaxBps: 1800, invoiceNote: 'Thank you', upiId: 'shop@upi' }));
    await assertFails(updateDoc(ref, { defaultTaxBps: 5000 }));
    await assertFails(updateDoc(doc(db('manager'), `businesses/${BID}`), { defaultTaxBps: 500 }));
  });
});


// ---------------------------------------------------------------------------------------------
// Two divisions (NEW / OLD furniture) under one business

describe('divisions', () => {
  const jr = (uid, id) => doc(db(uid), `businesses/${BID}/journal_entries/${id}`);
  const dr = (uid, id) => doc(db(uid), `businesses/${BID}/documents/${id}`);
  const sale = (id, by, div) => entry(id, by, 'sale', { divisionId: div });

  it('every entry and document must name a valid division', async () => {
    const e = entry('nodiv', 'owner');
    delete e.divisionId;
    await assertFails(setDoc(jr('owner', 'nodiv'), e));
    await assertFails(setDoc(jr('owner', 'baddiv'), entry('baddiv', 'owner', 'expense', { divisionId: 'MIXED' })));
    const d = document('nodoc', 'owner');
    delete d.divisionId;
    await assertFails(setDoc(dr('owner', 'nodoc'), d));
    await assertFails(setDoc(dr('owner', 'shareddoc'), document('shareddoc', 'owner', 'sale', { divisionId: 'SHARED' })));
  });
  it('staff limited to NEW can write only NEW; never OLD or SHARED', async () => {
    await assertSucceeds(setDoc(jr('salesnew', 's-new'), sale('s-new', 'salesnew', 'NEW')));
    await assertFails(setDoc(jr('salesnew', 's-old'), sale('s-old', 'salesnew', 'OLD')));
    await assertFails(setDoc(jr('salesnew', 's-sh'), sale('s-sh', 'salesnew', 'SHARED')));
    await assertSucceeds(setDoc(dr('salesnew', 'd-new'), document('d-new', 'salesnew', 'sale', { divisionId: 'NEW' })));
    await assertFails(setDoc(dr('salesnew', 'd-old'), document('d-old', 'salesnew', 'sale', { divisionId: 'OLD' })));
  });
  it('pooled money (SHARED) needs access to both divisions', async () => {
    await assertSucceeds(setDoc(jr('owner', 'cap'), entry('cap', 'owner', 'capital', { divisionId: 'SHARED' })));
    await assertSucceeds(setDoc(jr('accountant', 'rent'), entry('rent', 'accountant', 'expense', { divisionId: 'SHARED' })));
    await assertFails(setDoc(jr('acctold', 'rent2'), entry('rent2', 'acctold', 'expense', { divisionId: 'SHARED' })));
    await assertSucceeds(setDoc(jr('acctold', 'exp-old'), entry('exp-old', 'acctold', 'expense', { divisionId: 'OLD' })));
  });
  it('staff limited to one division only read that division', async () => {
    await seed(async (s2) => {
      await setDoc(doc(s2, `businesses/${BID}/documents/doc-old`), { ...document('doc-old', 'owner', 'sale', { divisionId: 'OLD' }), syncedAt: Timestamp.now() });
      await setDoc(doc(s2, `businesses/${BID}/documents/doc-new`), { ...document('doc-new', 'owner', 'sale', { divisionId: 'NEW' }), syncedAt: Timestamp.now() });
      await setDoc(doc(s2, `businesses/${BID}/journal_entries/je-old`), { ...entry('je-old', 'owner', 'sale', { divisionId: 'OLD' }), syncedAt: Timestamp.now() });
      await setDoc(doc(s2, `businesses/${BID}/journal_entries/je-sh`), { ...entry('je-sh', 'owner', 'capital', { divisionId: 'SHARED' }), syncedAt: Timestamp.now() });
    });
    const docs = (uid) => collection(db(uid), `businesses/${BID}/documents`);
    await assertSucceeds(getDocs(query(docs('salesnew'), where('divisionId', '==', 'NEW'))));
    await assertFails(getDocs(docs('salesnew')));
    await assertFails(getDoc(dr('salesnew', 'doc-old')));
    await assertSucceeds(getDoc(dr('salesnew', 'doc-new')));
    await assertSucceeds(getDocs(docs('sales'))); // unrestricted staff: both divisions
    const jes = (uid) => collection(db(uid), `businesses/${BID}/journal_entries`);
    await assertSucceeds(getDocs(query(jes('salesnew'), where('type', 'in', ['sale', 'sale_return', 'customer_receipt', 'refund', 'reversal']), where('divisionId', '==', 'NEW'))));
    await assertFails(getDoc(jr('salesnew', 'je-old')));
    await assertSucceeds(getDocs(query(jes('acctold'), where('divisionId', 'in', ['OLD', 'SHARED']))));
    await assertFails(getDocs(jes('acctold')));
    await assertSucceeds(getDoc(jr('acctold', 'je-sh')));
  });
  it("a product's division is permanent; staff only touch their division's products", async () => {
    const pr = (uid, id) => doc(db(uid), `businesses/${BID}/records/${id}`);
    const prod = (id, uid, div, extra = {}) => record(id, uid, 'product', { data: { name: 'Chair', division: div }, ...extra });
    await assertSucceeds(setDoc(pr('inventory', 'p-new'), prod('p-new', 'inventory', 'NEW')));
    await assertFails(setDoc(pr('inventory', 'p-new'), prod('p-new', 'inventory', 'OLD', { updatedAtMillis: 99 }))); // no transfer
    await assertSucceeds(setDoc(pr('inventory', 'p-new'), prod('p-new', 'inventory', 'NEW', { updatedAtMillis: 99 })));
    await seed(async (s2) => setDoc(doc(s2, `businesses/${BID}/members/invnew`), { ...member('invnew', 'inventory'), divisions: ['NEW'] }));
    await assertFails(setDoc(pr('invnew', 'p-old'), prod('p-old', 'invnew', 'OLD')));
    await assertSucceeds(setDoc(pr('invnew', 'p-new2'), prod('p-new2', 'invnew', 'NEW')));
  });
  it('the owner can change a member\'s divisions later; nobody else can', async () => {
    await assertSucceeds(updateDoc(doc(db('owner'), `businesses/${BID}/members/salesnew`), { divisions: ['NEW', 'OLD'], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('owner'), `businesses/${BID}/members/salesnew`), { divisions: ['MIXED'] }));
    await assertFails(updateDoc(doc(db('manager'), `businesses/${BID}/members/salesnew`), { divisions: ['NEW'] }));
    await assertFails(updateDoc(doc(db('salesnew'), `businesses/${BID}/members/salesnew`), { divisions: ['NEW', 'OLD'] }));
  });
  it('only the owner classifies pre-division records; a legacy product gets its division once', async () => {
    const pr = (uid, id) => doc(db(uid), `businesses/${BID}/records/${id}`);
    await seed(async (s2) => setDoc(doc(s2, `businesses/${BID}/records/p-legacy`), { ...record('p-legacy', 'owner', 'product', { data: { name: 'Old chair' } }), syncedAt: Timestamp.now() }));
    const assign = (uid, id) => record(id, uid, 'division_assignment', { data: { name: 'Old chair', targetType: 'product', targetId: 'p-legacy', division: 'OLD', reason: '' } });
    await assertFails(setDoc(pr('manager', 'div-1'), assign('manager', 'div-1')));
    await assertFails(setDoc(pr('salesnew', 'div-1'), assign('salesnew', 'div-1')));
    await assertSucceeds(setDoc(pr('owner', 'div-1'), assign('owner', 'div-1')));
    const legacy = (uid, div) => record('p-legacy', uid, 'product', { data: { name: 'Old chair', division: div }, updatedAtMillis: 50 });
    await assertFails(setDoc(pr('invnew2', 'p-legacy'), legacy('invnew2', 'NEW'))); // not a member with both divisions
    await assertSucceeds(setDoc(pr('owner', 'p-legacy'), legacy('owner', 'OLD')));
    await assertFails(setDoc(pr('owner', 'p-legacy'), { ...legacy('owner', 'NEW'), updatedAtMillis: 60 })); // never moved afterwards
  });
});
