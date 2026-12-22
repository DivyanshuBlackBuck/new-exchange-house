# Firebase setup (Spark — free plan, ₹0)

This app uses **only** Firebase services that are free on the Spark plan. You never need to
add a credit card, upgrade to Blaze, or enable billing. If Firebase Console ever offers
"Upgrade project", ignore it.

| Service | Used for | On Spark? |
|---|---|---|
| Authentication (email/password) | Sign-in, registration, password reset | ✅ Free |
| Cloud Firestore | Shared business records (one default database) | ✅ Free within daily quotas |
| Crashlytics, Analytics, App Check, Cloud Messaging | **Planned** (see "React Native notes" below) | ✅ Free |
| ~~Cloud Storage~~ | **Not used**: requires Blaze for new buckets. Images and PDFs stay on the device. | ❌ |
| ~~Cloud Functions~~ | **Not used**: requires Blaze | ❌ |
| ~~Managed backups / import-export~~ | **Not used**: requires billing. The app does its own JSON/CSV backup (More → Backup & restore). | ❌ |

---

## 1. Create the project

1. Go to <https://console.firebase.google.com> → **Add project**.
2. Name it, for example `new-exchange-house`. Google Analytics is optional and free; enable it if you want usage stats.
3. Keep the project on the **Spark** plan.

## 2. Register the Android app

1. Project overview → **Add app** → **Android**.
2. **Android package name:** `com.newexchangehouse` (it must match exactly).
3. App nickname: `New Exchange House`.
4. Debug signing certificate SHA-1: optional for email login. Recommended for App Check. To get it:
   ```bash
   ./gradlew signingReport     # copy the SHA-1 and SHA-256 of the "debug" variant
   ```
5. Download **`google-services.json`** and put it in the **project root folder**:
   ```
   New_Exchange_House/google-services.json
   ```
   `app.config.ts` reads the API key, app ID and project ID from it at build time, so nothing else
   needs configuring. After adding it, rebuild the app (`npx expo run:android`). Without the file the app
   still builds, but shows a *"Firebase setup needed"* screen. The file is git-ignored by default. It is
   not a secret (security comes from the rules), but it is project-specific.

## 3. Enable Email/Password sign-in

Build → **Authentication** → Get started → Sign-in method → **Email/Password** → Enable
(leave "Email link" off) → Save.

Optional: under Authentication → Templates, set the template language to Hindi or edit the
password-reset email text.

## 4. Create the Firestore database

1. Build → **Firestore Database** → Create database.
2. Choose **Production mode**. The app's own rules (step 5) replace the defaults.
3. Location: **`asia-south1` (Mumbai)** is closest for India. ⚠️ The location **cannot be changed later**.

## 5. Deploy the security rules and indexes

The rules live in [`firestore.rules`](firestore.rules) and the indexes in
[`firestore.indexes.json`](firestore.indexes.json). Deploying them is free.

> **Divisions (2026-12-22):** the rules now require `divisionId` on every journal entry and document, enforce
> each member's `divisions` on both reads and writes, and keep a product's or order's division permanent.
> The new indexes are (divisionId, syncedAt) and (divisionId, type, syncedAt) on journal entries, and
> (divisionId, syncedAt) on documents. **Deploy both again** after updating the app:
> `firebase deploy --only firestore:rules,firestore:indexes --project new-exchange-house`.

```bash
# One-time: the Firebase CLI is free. Either install globally…
npm install -g firebase-tools
# …or reuse the copy installed for the rules tests: ./rules-tests/node_modules/.bin/firebase

firebase login
cp .firebaserc.example .firebaserc         # then put your project ID in .firebaserc
firebase deploy --only firestore:rules,firestore:indexes
```

> **Upgrading to v1.0.0? Deploy again.** v1.0.0 adds the `documents` and `records` collections, role-scoped
> journal reads and an index on `journal_entries (type, syncedAt)`. With the old rules, uploads of sales,
> products and other records are refused (they stay safely queued on the phone, and **Sync now** retries them
> after you deploy). The index can take a few minutes to build after deploying.

> Never replace these rules with `allow read, write: if true`. That would expose every
> customer, supplier and financial record to anyone on the internet.

## 5b. One-time business setup (single business)

The app manages **only New Exchange House**. After deploying the rules:
1. The owner registers in the app (or signs in) → the app shows **"Set up New Exchange House"** → tap it once.
2. From then on the owner goes straight to the dashboard after login; there is no business-creation step.
3. Staff create an account (name, email, mobile, password). They join automatically as **Sales**. The owner
   changes their role or divisions, or deactivates them, in **More → Team**.

⚠️ The first account that completes the setup becomes the owner, so do step 1 yourself right after deploying.
After setup, the rules refuse any further business creation.

## 6. React Native notes: Crashlytics, App Check, Cloud Messaging

The React Native app talks to Firebase through the **Firebase JS SDK**. It covers Auth and Firestore
fully and needs no native Firebase setup. The JS SDK does **not** support Crashlytics, Analytics,
App Check (Play Integrity) or FCM on Android. Those need the native **React Native Firebase** modules,
and their build plugins need your real `google-services.json`. They will be added once the file
exists (Phase 8/9), and they are free on Spark. Until then:
* there is no automatic crash reporting;
* **App Check is not active**, so Firestore must stay **unenforced** for App Check. Security comes from
  the rules below, which apply to every client.

This is a known gap compared with the earlier native-Kotlin build, which had Crashlytics and App Check
wired in. It is tracked in DEVELOPMENT_PROGRESS.md.

## 7. Background sync and notifications

Sync runs immediately after each entry, when the app returns to the foreground, when the network
comes back, and in the background about every 15 minutes or more (Android WorkManager through
`expo-background-task`; Android decides the exact time).

## 8. Testing the rules locally (free, no project needed)

```bash
cd rules-tests
npm install
npm test          # starts the Firestore emulator and runs rules.test.mjs
```
35 tests: the 28 Phase-1 tests plus documents, records, role-scoped journal reads and business settings. They
were run with the cached Firestore emulator v1.19.8 on JDK 17. If a newer emulator asks for Java 21, use
Android Studio's bundled JDK:
`export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"`.

---

## Staying inside the free quota

Spark Firestore limits (per project, reset daily at midnight US Pacific time ≈ 1:30 pm IST):

| Limit | Spark quota | How the app keeps usage low |
|---|---|---|
| Document reads | 50,000 / day | SQLite on the phone is the local source of truth. Screens read SQLite, not Firestore. Sync downloads only **new** entries using a cursor. Only three small live listeners run (your profile, business, membership), plus the Team screen while it is open. |
| Document writes | 20,000 / day | A sale or purchase = 3 writes (journal entry + document + audit record) plus 1 per changed product/contact; a payment = 2 writes. Each upload does 1 read for the duplicate check. Even 1,000 transactions a day is about 4,000 writes. |
| Deletes | 20,000 / day | Financial records are never deleted. |
| Stored data | 1 GiB | Entries are small (about 1–2 KB). Images and PDFs never go to Firestore. |
| Network egress | 10 GiB / month | Incremental sync only. |

Background sync runs at most about every 15 minutes, only while a business is open on the phone. An empty sync
costs about 5 reads (records, documents, journal, audit queries, membership), so even 4 syncs per hour on 5 phones is
about 2,400 reads a day. A phone downloads each document only once (cursor), so a new phone joining a busy shop
reads everything once. Signing out stops it.

**Monitor usage:** Firebase Console → Firestore → **Usage** tab. If a quota is ever exceeded,
Firestore refuses requests until the daily reset. **Nothing is lost**: entries stay queued on
the phone and upload after the reset.

---

## Security limitations (no trusted backend)

Spark has no Cloud Functions, so there is no server that you control to run business logic. Please understand what that means:

1. **Rules check structure, not arithmetic over lists.** Firestore rules cannot loop. They verify
   that an entry's declared total debit equals its total credit, that it belongs to the right
   business and author, that the user's role may post that type of entry, its size, its types
   and that it is immutable. They **cannot add up each line** of an entry. The app validates every
   line before writing (`validateEntry`), and every downloaded entry is re-validated before it
   is imported. A user who extracts credentials and writes to Firestore with a custom client could,
   within their own role, post a self-consistent but dishonest entry. They could **not** edit or
   delete existing entries, read another business, or escalate their role.
2. **Business totals are computed on devices**, not on a server. There is no server-side
   "official" balance. Every device recomputes the same numbers from the same immutable entries.
3. **Uniqueness rules are best-effort.** For example, recording opening balances "once" is
   enforced by the app, not by the rules.
4. **The audit log is append-only and written by the client.** It records who did what, but a
   malicious client could omit an audit record. The journal entry itself always records `createdBy`,
   and the rules verify that value.
5. **Operational data is readable by all active staff.** Documents (sales, purchases with costs) and product
   records are readable by every active member of the business, because each phone computes stock offline from
   them. The app hides costs and accounts from sales staff, but a technically skilled staff member using their own
   credentials could read those documents. The journal (cash balances, profit) and the audit log stay limited to
   finance roles; sales and inventory staff can read only the journal entry types their job needs.
6. **Stock and dues are computed on phones.** Two phones offline can both sell the last unit; stock then shows
   negative and an alert appears. There is no server to reject the second sale.
7. **Login by name reveals the email for an exact full name.** The Spark plan has no server, so a full name is
   matched to its email by a Firestore lookup.
   - Anyone who types a person's exact full name can learn that person's login email, but never the password.
   - Entries cannot be listed or browsed, and an account can register only its own name and email.
   - Signing in with the email avoids this entirely.

**Mitigations in place:** append-only financial collections (and App Check once it is added),
per-role write permissions, strict field allow-lists, server timestamps, and keeping the full
history so any problem can be traced and reversed.

If you later need tamper-proof server validation, the standard answer is Cloud Functions, which
needs Blaze. That is outside this project's ₹0 budget, so it is **not** used.

## Notifications without Cloud Functions (implemented)

FCM itself is free, but *sending* a push from a server event needs a trusted sender such as Cloud Functions, which
is not available on Spark. So v1.0.0 uses **local notifications only** (`expo-notifications`, no FCM, no server):
each phone computes its alerts from local data (low or out of stock, customers overdue > 30 days, supplier dues,
deliveries due or late, owner payouts) and, if the user turned on *Daily reminders* in **More → Alerts**,
shows at most one summary notification a day when the app is opened. Android asks for notification permission
the first time. Everything works offline and costs nothing.

## Images and documents

Firebase Storage is not used. Product photos, expense receipts and the shop logo are stored **on the phone that
added them** and are **not synced** to other devices (and are not in the JSON backup). PDFs (invoices, statements) are generated on the device and
shared through Android's share sheet (WhatsApp, email and so on) or saved with the system file picker.
