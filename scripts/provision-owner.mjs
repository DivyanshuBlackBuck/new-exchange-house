#!/usr/bin/env node
/**
 * Owner provisioning for New Exchange House (administrator tool — never shipped in the app).
 *
 * Runs with YOUR Firebase CLI login (`npx firebase login`, project owner), i.e. with administrator
 * rights outside the app, so the app itself never needs to create businesses or grant roles.
 * Safe to run again: it creates only what is missing and never makes duplicates.
 *
 *   OWNER_EMAIL=you@example.com OWNER_NAME="Shop Owner" node scripts/provision-owner.mjs
 *   (asks for the password if OWNER_PASSWORD is not set; it is never printed or saved)
 *
 * Options (env): BUSINESS_ID (default new-exchange-house), BUSINESS_NAME (default New Exchange House),
 *   OWNER_PHONE, FIREBASE_PROJECT (default from google-services.json).
 * Flags: --dry-run (show the plan only), --reset-password (set OWNER_PASSWORD on an existing account).
 *
 * What it guarantees:
 *   • Firebase Auth user for OWNER_EMAIL (created only if missing).
 *   • businesses/{BUSINESS_ID} owned by that user, branch "main", members/{uid} role=owner active=true,
 *     users/{uid} profile linked to the business, and app/business pointing at it — in ONE atomic commit.
 *   • Then signs in as the owner (public API) and reads the membership through the security rules.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');

const gs = JSON.parse(readFileSync(join(root, 'google-services.json'), 'utf8'));
const PROJECT = process.env.FIREBASE_PROJECT || gs.project_info.project_id;
const API_KEY = (gs.client.find((c) => c.client_info.android_client_info.package_name === 'com.newexchangehouse') ?? gs.client[0]).api_key[0].current_key;
const BUSINESS_ID = process.env.BUSINESS_ID || 'new-exchange-house';
const BUSINESS_NAME = process.env.BUSINESS_NAME || 'New Exchange House';
const EMAIL = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
const NAME = (process.env.OWNER_NAME || 'Owner').trim();
const PHONE = (process.env.OWNER_PHONE || '').trim();
if (!EMAIL) fail('Set OWNER_EMAIL.');
if (!/^[a-z0-9-]{3,64}$/.test(BUSINESS_ID)) fail('BUSINESS_ID must be 3–64 lowercase letters, digits or dashes.');

function fail(msg) { console.error(`✖ ${msg}`); process.exit(1); }
const ok = (msg) => console.log(`✔ ${msg}`);
const info = (msg) => console.log(`• ${msg}`);

async function askHidden(q) {
  if (process.env.OWNER_PASSWORD) return process.env.OWNER_PASSWORD;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (!s.includes(q)) rl.output.write(''); else rl.output.write(s); };
  return new Promise((r) => rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); r(a); }));
}

// ---- administrator access token from the Firebase CLI login (nothing stored by this script) ----
async function adminToken() {
  const auth = require('firebase-tools/lib/auth');
  const scopes = require('firebase-tools/lib/scopes');
  let cfg;
  try { cfg = JSON.parse(readFileSync(join(homedir(), '.config/configstore/firebase-tools.json'), 'utf8')); } catch { fail('Run `npx firebase login` first.'); }
  if (!cfg.tokens?.refresh_token) fail('Run `npx firebase login` first.');
  const t = await auth.getAccessToken(cfg.tokens.refresh_token, [scopes.CLOUD_PLATFORM]);
  return t.access_token || t;
}

const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const docName = (path) => `projects/${PROJECT}/databases/(default)/documents/${path}`;
let H;
async function call(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { ...H, ...(init.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 404) fail(`${init.method || 'GET'} ${url.split('?')[0].replace(FS, '')} → ${r.status} ${body.error?.message ?? ''}`);
  return r.status === 404 ? null : body;
}
const getDoc = (path) => call(`${FS}/${path}`);
const field = (d, k) => { const v = d?.fields?.[k]; return v ? (v.stringValue ?? v.booleanValue ?? v.integerValue ?? null) : null; };
const enc = (v) => (v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : Number.isInteger(v) ? { integerValue: String(v) }
  : v instanceof Date ? { timestampValue: v.toISOString() } : { stringValue: String(v) });
const fields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enc(v)]));
const hasAny = async (path) => ((await call(`${FS}/${path}?pageSize=1&mask.fieldPaths=__name__`))?.documents?.length ?? 0) > 0;

// ---- Auth (Identity Toolkit, administrator endpoints) ----
const IT = `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT}`;
async function lookupUser(email) {
  const r = await call(`${IT}/accounts:lookup`, { method: 'POST', body: JSON.stringify({ email: [email] }) });
  return r?.users?.[0] ?? null;
}

async function main() {
  H = { Authorization: `Bearer ${await adminToken()}`, 'Content-Type': 'application/json', 'x-goog-user-project': PROJECT };
  info(`Project ${PROJECT} · business ${BUSINESS_ID} ("${BUSINESS_NAME}") · owner ${EMAIL}${DRY ? ' · DRY RUN' : ''}`);

  // 1. Auth user (no duplicates: looked up by email first).
  let user = await lookupUser(EMAIL);
  let password = null;
  if (user) {
    ok(`Auth user exists (uid ${user.localId})`);
    if (args.has('--reset-password')) {
      password = await askHidden('New password for the owner: ');
      if (password.length < 6) fail('Password must be at least 6 characters (Firebase minimum).');
      if (!DRY) await call(`${IT}/accounts:update`, { method: 'POST', body: JSON.stringify({ localId: user.localId, password }) });
      ok('Password updated');
    } else if (process.env.OWNER_PASSWORD) {
      password = process.env.OWNER_PASSWORD; // used only to verify the login below
    }
  } else {
    password = await askHidden(`Password for new owner ${EMAIL}: `);
    if (password.length < 6) fail('Password must be at least 6 characters (Firebase minimum).');
    if (DRY) { info('Would create the Auth user'); user = { localId: '<new-uid>' }; }
    else {
      user = await call(`${IT}/accounts`, { method: 'POST', body: JSON.stringify({ email: EMAIL, password, displayName: NAME, emailVerified: false }) });
      ok(`Auth user created (uid ${user.localId})`);
    }
  }
  const uid = user.localId;

  // 2. Which business the app runs (app/business). Re-point only from an EMPTY business.
  const ptr = await getDoc('app/business');
  const current = field(ptr, 'businessId');
  if (current && current !== BUSINESS_ID) {
    const used = (await Promise.all(['journal_entries', 'documents', 'records'].map((c) => hasAny(`businesses/${current}/${c}`)))).some(Boolean);
    if (used) fail(`app/business points at "${current}", which already has business data. Not changing it. Run again with BUSINESS_ID=${current}.`);
    info(`app/business points at an empty business "${current}" → will point at "${BUSINESS_ID}"`);
  }

  // 3. The business, its owner membership, branch, profile and pointer — one atomic commit.
  const biz = await getDoc(`businesses/${BUSINESS_ID}`);
  if (biz && field(biz, 'ownerUid') !== uid) fail(`businesses/${BUSINESS_ID} belongs to another user (${field(biz, 'ownerUid')}). Not changing it.`);
  const now = new Date();
  const writes = [];
  if (!biz) {
    writes.push({ update: { name: docName(`businesses/${BUSINESS_ID}`), fields: fields({
      id: BUSINESS_ID, name: BUSINESS_NAME, ownerUid: uid, address: '', phone: '', email: '', gstin: '', currency: 'INR', invoicePrefix: 'NEH',
      lowStockThreshold: 2, createdAt: now, updatedAt: now }) }, currentDocument: { exists: false } });
  }
  const member = await getDoc(`businesses/${BUSINESS_ID}/members/${uid}`);
  if (!member || field(member, 'role') !== 'owner' || field(member, 'active') !== true) {
    writes.push({ update: { name: docName(`businesses/${BUSINESS_ID}/members/${uid}`), fields: fields({
      uid, businessId: BUSINESS_ID, role: 'owner', displayName: NAME, email: EMAIL, active: true, divisions: ['NEW', 'OLD'], joinedAt: now }) } });
  }
  if (!(await getDoc(`businesses/${BUSINESS_ID}/branches/main`))) {
    writes.push({ update: { name: docName(`businesses/${BUSINESS_ID}/branches/main`), fields: fields({ id: 'main', businessId: BUSINESS_ID, name: 'Main', address: '', createdAt: now }) } });
  }
  const profile = await getDoc(`users/${uid}`);
  // Login by full name (same normalisation and key as src/utils/loginName.ts and firestore.rules).
  const loginDisplayName = (field(profile, 'displayName') || NAME).trim();
  const normalized = loginDisplayName.replace(/[\t\n\f\r ]+/g, ' ').toLowerCase();
  const loginPath = `login_names/${createHash('sha256').update(normalized, 'utf8').digest('hex')}/accounts/${uid}`;
  if (normalized && !(await getDoc(loginPath))) {
    writes.push({ update: { name: docName(loginPath), fields: fields({ uid, email: EMAIL, name: normalized, updatedAt: now }) } });
  }
  const profileFields = { uid, email: EMAIL, displayName: field(profile, 'displayName') || NAME, activeBusinessId: BUSINESS_ID, ...(PHONE ? { phone: PHONE } : {}) };
  if (!profile) profileFields.createdAt = now;
  if (!profile || field(profile, 'activeBusinessId') !== BUSINESS_ID || (PHONE && field(profile, 'phone') !== PHONE)) {
    writes.push({ update: { name: docName(`users/${uid}`), fields: fields(profileFields) }, updateMask: { fieldPaths: Object.keys(profileFields) } });
  }
  if (current !== BUSINESS_ID) {
    writes.push({ update: { name: docName('app/business'), fields: fields({ businessId: BUSINESS_ID, name: BUSINESS_NAME, createdBy: uid, createdAt: now }) } });
  }
  if (!writes.length) ok('Everything already provisioned — nothing to change');
  else if (DRY) writes.forEach((w) => info(`Would write ${w.update.name.split('/documents/')[1]}`));
  else {
    await call(`${FS}:commit`, { method: 'POST', body: JSON.stringify({ writes }) });
    writes.forEach((w) => ok(`Wrote ${w.update.name.split('/documents/')[1]}`));
  }
  if (DRY) return;

  // 4. Verify as the owner, through the security rules (public sign-in, no admin rights).
  if (!password) { info('Skipping login check (no password given; use --reset-password or OWNER_PASSWORD to verify).'); return; }
  const s = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password, returnSecureToken: true }) }).then((r) => r.json());
  if (!s.idToken) fail(`Owner sign-in failed: ${s.error?.message}`);
  ok('Owner can sign in (email/password)');
  const asOwner = (path) => fetch(`${FS}/${path}`, { headers: { Authorization: `Bearer ${s.idToken}` } }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const [m, b, p] = await Promise.all([asOwner(`businesses/${BUSINESS_ID}/members/${uid}`), asOwner(`businesses/${BUSINESS_ID}`), asOwner('app/business')]);
  if (m.status !== 200 || field(m.body, 'role') !== 'owner' || field(m.body, 'active') !== true) fail(`Membership check failed (${m.status})`);
  if (b.status !== 200) fail(`Owner cannot read the business through the rules (${b.status})`);
  if (field(p.body, 'businessId') !== BUSINESS_ID) fail('app/business does not point at the business');
  ok(`Verified through security rules: role=owner, active, business "${field(b.body, 'name')}" readable, app/business → ${BUSINESS_ID}`);
}

main().catch((e) => fail(e.message));
