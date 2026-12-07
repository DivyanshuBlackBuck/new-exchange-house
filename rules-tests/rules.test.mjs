// Firestore Security Rules tests. Run: cd rules-tests && npm install && npm test
// Uses the local emulator with a demo project id: no real Firebase project, no cost.
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, collection, query, where, getDocs,
  serverTimestamp, Timestamp, runTransaction,
} from 'firebase/firestore';

let env;
const BID = 'biz1';
const OTHER = 'biz2';

const db = (uid) => (uid ? env.authenticatedContext(uid, { email: `${uid}@x.in` }) : env.unauthenticatedContext()).firestore();

function member(uid, role, bid = BID, active = true, inviteCode = null) {
  return { uid, businessId: bid, role, displayName: uid, email: `${uid}@x.in`, active, inviteCode, joinedAt: Timestamp.now() };
}
function business(owner, id = BID) {
  return {
    id, name: 'New Exchange House', ownerUid: owner, address: '', phone: '', email: '', gstin: '',
    currency: 'INR', invoicePrefix: 'NEH', lowStockThreshold: 2, createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  };
}
function entry(id, createdBy, type = 'expense', overrides = {}) {
  return {
    id, businessId: BID, branchId: 'main', type, epochDay: 20000, amountPaise: 500000, sourceId: null, narration: '',
    reversesEntryId: null, createdBy, createdAtMillis: 1, totalDebitPaise: 500000, totalCreditPaise: 500000,
    lines: [{ a: '6000', d: 500000, c: 0, p: null, t: 'rent' }, { a: '1000', d: 0, c: 500000, p: null, t: null }],
    schemaVersion: 1, syncedAt: serverTimestamp(), ...overrides,
  };
}
function invite(code, role, createdBy, days = 7, extra = {}) {
  return {
    code, businessId: BID, businessName: 'New Exchange House', role, createdBy, createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + days * 86400000), status: 'pending', usedBy: null, ...extra,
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
    await setDoc(doc(s, `businesses/${BID}`), business('owner'));
    await setDoc(doc(s, `businesses/${BID}/members/owner`), member('owner', 'owner'));
    await setDoc(doc(s, `businesses/${BID}/members/manager`), member('manager', 'manager'));
    await setDoc(doc(s, `businesses/${BID}/members/sales`), member('sales', 'sales'));
    await setDoc(doc(s, `businesses/${BID}/members/inventory`), member('inventory', 'inventory'));
    await setDoc(doc(s, `businesses/${BID}/members/accountant`), member('accountant', 'accountant'));
    await setDoc(doc(s, `businesses/${BID}/members/fired`), member('fired', 'sales', BID, false));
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

describe('business creation', () => {
  it('founder creates business + owner membership + branch + profile atomically', async () => {
    const f = db('founder');
    const b = writeBatch(f);
    b.set(doc(f, 'businesses/new1'), business('founder', 'new1'));
    b.set(doc(f, 'businesses/new1/members/founder'), member('founder', 'owner', 'new1'));
    b.set(doc(f, 'businesses/new1/branches/main'), { id: 'main', businessId: 'new1', name: 'Main', address: '', createdAt: serverTimestamp() });
    b.set(doc(f, 'users/founder'), { uid: 'founder', email: 'founder@x.in', displayName: 'F', activeBusinessId: 'new1' });
    await assertSucceeds(b.commit());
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
});

describe('invites', () => {
  it('owner can invite any staff role; manager cannot invite managers; sales cannot invite', async () => {
    await assertSucceeds(setDoc(doc(db('owner'), 'invites/AAAAAAAAA2'), invite('AAAAAAAAA2', 'manager', 'owner')));
    await assertSucceeds(setDoc(doc(db('manager'), 'invites/AAAAAAAAA3'), invite('AAAAAAAAA3', 'sales', 'manager')));
    await assertFails(setDoc(doc(db('manager'), 'invites/AAAAAAAAA4'), invite('AAAAAAAAA4', 'manager', 'manager')));
    await assertFails(setDoc(doc(db('sales'), 'invites/AAAAAAAAA5'), invite('AAAAAAAAA5', 'sales', 'sales')));
    await assertFails(setDoc(doc(db('owner'), 'invites/AAAAAAAAA6'), invite('AAAAAAAAA6', 'owner', 'owner')));
  });
  it('invites cannot be valid for more than ~7 days', async () => {
    await assertFails(setDoc(doc(db('owner'), 'invites/AAAAAAAAA7'), invite('AAAAAAAAA7', 'sales', 'owner', 30)));
  });
  it('owner/manager can list their invites, staff cannot', async () => {
    await seed((s) => setDoc(doc(s, 'invites/BBBBBBBBB2'), invite('BBBBBBBBB2', 'sales', 'owner')));
    const q = (u) => query(collection(db(u), 'invites'), where('businessId', '==', BID), where('status', '==', 'pending'));
    await assertSucceeds(getDocs(q('owner')));
    await assertFails(getDocs(q('sales')));
  });

  async function redeem(uid, code, role) {
    const f = db(uid);
    return runTransaction(f, async (tx) => {
      await tx.get(doc(f, `invites/${code}`));
      await tx.get(doc(f, `businesses/${BID}/members/${uid}`));
      tx.update(doc(f, `invites/${code}`), { status: 'used', usedBy: uid, usedAt: serverTimestamp() });
      tx.set(doc(f, `businesses/${BID}/members/${uid}`), member(uid, role, BID, true, code));
      tx.set(doc(f, `users/${uid}`), { uid, email: `${uid}@x.in`, displayName: uid, activeBusinessId: BID }, { merge: true });
    });
  }

  it('a new user joins with a valid code, for exactly the invited role', async () => {
    await seed((s) => setDoc(doc(s, 'invites/CCCCCCCCC2'), invite('CCCCCCCCC2', 'sales', 'owner')));
    await assertFails(redeem('newbie', 'CCCCCCCCC2', 'manager')); // role escalation
    await assertSucceeds(redeem('newbie', 'CCCCCCCCC2', 'sales'));
    await assertSucceeds(getDoc(doc(db('newbie'), `businesses/${BID}`)));
  });
  it('a used code cannot be reused', async () => {
    await seed((s) => setDoc(doc(s, 'invites/DDDDDDDDD2'), invite('DDDDDDDDD2', 'sales', 'owner')));
    await assertSucceeds(redeem('first', 'DDDDDDDDD2', 'sales'));
    await assertFails(redeem('second', 'DDDDDDDDD2', 'sales'));
  });
  it('an expired or revoked code cannot be used', async () => {
    await seed(async (s) => {
      await setDoc(doc(s, 'invites/EEEEEEEEE2'), invite('EEEEEEEEE2', 'sales', 'owner', -1));
      await setDoc(doc(s, 'invites/EEEEEEEEE3'), invite('EEEEEEEEE3', 'sales', 'owner', 7, { status: 'revoked' }));
    });
    await assertFails(redeem('late', 'EEEEEEEEE2', 'sales'));
    await assertFails(redeem('late', 'EEEEEEEEE3', 'sales'));
  });
  it('membership cannot be created without redeeming an invite', async () => {
    await seed((s) => setDoc(doc(s, 'invites/FFFFFFFFF2'), invite('FFFFFFFFF2', 'sales', 'owner')));
    await assertFails(setDoc(doc(db('sneaky'), `businesses/${BID}/members/sneaky`), member('sneaky', 'sales', BID, true, 'FFFFFFFFF2')));
  });
  it('owner/manager can revoke, sales cannot', async () => {
    await seed((s) => setDoc(doc(s, 'invites/GGGGGGGGG2'), invite('GGGGGGGGG2', 'sales', 'owner')));
    await assertFails(updateDoc(doc(db('sales'), 'invites/GGGGGGGGG2'), { status: 'revoked' }));
    await assertSucceeds(updateDoc(doc(db('manager'), 'invites/GGGGGGGGG2'), { status: 'revoked' }));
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
    id, businessId: BID, branchId: 'main', docType, epochDay: 20000, number: 'NEH-ABC-0001', partyId: null, journalEntryId: `${id}-je`,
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
