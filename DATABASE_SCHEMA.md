# Database schema

Two stores work together:

* **SQLite on the phone** (`expo-sqlite`) is the source of truth for the screens. It works offline.
* **Cloud Firestore** is the shared copy that keeps all staff devices in step.

Sync rules are described at the end of this document.

## Money

* All amounts are **integer paise** (`Long`): ₹1,500.50 is stored as `150050`. Column and field names end in `Paise`.
* `Float` and `Double` are **never** used for money. Input is parsed with exact string arithmetic (`parseRupees`), and display uses Indian grouping (`₹1,23,456.00`).
* JavaScript numbers are exact for integers up to 2^53 (≈ ₹90 lakh crore). Every money operation (`add`, `sub`, `mul` in `src/utils/money.ts`) throws on any non-integer or unsafe value instead of losing precision.

## Accounting model (double entry)

Every financial event is one immutable **journal entry** whose lines balance: Σ debit = Σ credit.
All dashboard and report figures are sums over these lines. Nothing is hardcoded and nothing is
stored as an editable total.

### Chart of accounts (`ACCOUNTS` in `src/features/accounting/ledger.ts`, code is persisted)

| Code | Account | Type | Notes |
|---|---|---|---|
| 1000 | Cash | Asset | |
| 1010 | Bank | Asset | |
| 1020 | UPI | Asset | |
| 1100 | Receivables | Asset | Per customer via `partyId` |
| 1200 | Inventory | Asset | **Shop-owned stock only** (new + second-hand). Consignment goods are never here. |
| 1300 | GST input credit | Asset | |
| 1400 | Supplier advances | Asset | |
| 2000 | Payables | Liability | Suppliers and second-hand sellers, per `partyId` |
| 2100 | Consignment owner payable | Liability | Per owner via `partyId` |
| 2200 | GST output | Liability | GST collected is **not** revenue |
| 2300 | Customer advances | Liability | Order advances (Phase 8) |
| 3000 | Capital | Equity | |
| 3100 | Drawings | Equity | |
| 3900 | Opening balance equity | Equity | |
| 4000 | Sales revenue | Income | Owned goods only |
| 4100 | Consignment commission | Income | Shop margin on consignment sales |
| 4200 | Delivery income | Income | |
| 4900 | Other income | Income | |
| 5000 | Cost of goods sold | Expense | Posted when owned goods are sold |
| 5100 | Stock loss | Expense | Authorised write-downs |
| 6000 | Operating expenses | Expense | Category stored in the line `tag` |

### How key events post (see `src/features/accounting/postingRules.ts`)

| Event | Debit | Credit |
|---|---|---|
| Opening balances | Cash / Bank / UPI | Opening balance equity |
| Supplier purchase | Inventory (goods + transport/loading/other), GST input | Cash/Bank/UPI paid; Payables (remainder) |
| Second-hand purchase | Inventory (price + repair + transport + loading + other) | Paid; Payables (seller, remainder) |
| Sale of owned goods | Paid accounts; Receivables (unpaid) · COGS | Sales revenue; GST output; Delivery income · Inventory (cost) |
| **Consignment sale** ₹1,500, owner agreed ₹1,000 | Cash ₹1,500 | **Owner payable ₹1,000** + **Consignment commission ₹500** |
| **Owner payout** ₹600 | Owner payable ₹600 | Cash ₹600 *(a liability settlement, not an expense)* |
| Customer payment | Cash/Bank/UPI | Receivables |
| Supplier payment | Payables | Cash/Bank/UPI |
| Expense | Operating expenses (`tag` = category) | Cash/Bank/UPI |
| Transfer | Destination account | Source account *(no income or expense)* |
| Sale return | Sales revenue / GST output / owner payable & commission (returned share) · Inventory | Refund (cash…) and/or Receivables (credit note) · COGS |
| Purchase return | Payables and/or refund received | Inventory (per product) · GST input |
| Stock loss / gain / opening | Stock loss · Inventory | Inventory · Other income (`stock_gain`) / Opening balance equity |
| Customer advance (order) | Cash/Bank/UPI | Customer advances (liability) |
| Advance applied in a sale | Customer advances | (part of the sale) |
| Refund to customer | Receivables or Customer advances | Cash/Bank/UPI |
| Capital / drawings | Cash · Drawings | Capital · Cash |
| Cancellation / correction | Mirror image of the original (type `reversal`, `reversesEntryId`) | |

### Entry types and who may post them (enforced by firestore.rules)

| Types | Roles |
|---|---|
| `opening_balance`, `capital`, `drawings`, `transfer`, `reversal`, `consignment_payout`, `expense` | owner, manager, accountant |
| `sale`, `sale_return`, `customer_receipt`, `refund` | owner, manager, accountant, sales |
| `purchase`, `purchase_return`, `supplier_payment`, `second_hand_purchase` | owner, manager, accountant, inventory |
| `stock_adjustment` | owner, manager, inventory |

---

## Firestore collections

All business data is nested under `businesses/{businessId}` so the rules can scope every access.
Every business document carries `businessId`, and transactional documents also carry `branchId`.

```
users/{uid}                                  profile + activeBusinessId
users/{uid}/private/preferences              theme, language (private to that user)
invites/{code}                               invite codes (top level so a joiner can look one up)
businesses/{bid}                             business profile & settings (owner-editable)
businesses/{bid}/members/{uid}               role, active flag
businesses/{bid}/branches/{branchId}         "main" now; ready for multi-branch
businesses/{bid}/journal_entries/{entryId}   immutable financial ledger
businesses/{bid}/audit_logs/{logId}          immutable audit trail
```

### `users/{uid}`
`uid`, `email`, `displayName`, `activeBusinessId` (must be a business you are a member of), `createdAt`.

### `users/{uid}/private/preferences`
`theme` (`system|light|dark`), `language` (`en|hi`). Only that user can read or write it.

### `invites/{code}`
`code` (10 chars, no 0/O/1/I/L), `businessId`, `businessName`, `role` (staff roles only), `createdBy`,
`createdAt`, `expiresAt` (≤ 7 days), `status` (`pending|used|revoked`), `usedBy`, `usedAt`.

### `businesses/{bid}`
`id`, `name`, `ownerUid`, `address`, `phone`, `email`, `gstin`, `currency` (`INR`), `invoicePrefix`,
`lowStockThreshold`, `createdAt`, `updatedAt`.

### `businesses/{bid}/members/{uid}`
`uid`, `businessId`, `role` (`owner|manager|sales|inventory|accountant`), `displayName`, `email`,
`active`, `inviteCode` (null for the owner), `joinedAt`, `updatedAt`.

### `businesses/{bid}/branches/{branchId}`
`id`, `businessId`, `name`, `address`, `createdAt`.

### `businesses/{bid}/journal_entries/{entryId}`
| Field | Type | Notes |
|---|---|---|
| `id` | string | Same as the document ID; generated on the device (idempotency key) |
| `businessId`, `branchId` | string | |
| `type` | string | Entry type code |
| `epochDay` | int | Accounting date (days since 1970-01-01) |
| `amountPaise` | int | Headline document amount (invoice total etc.) |
| `sourceId` | string? | Source document (sale/purchase id) |
| `narration` | string | ≤ 500 chars |
| `reversesEntryId` | string? | Set only on reversals |
| `createdBy` | string | Must equal the writer's uid |
| `createdAtMillis` | int | Device time |
| `totalDebitPaise`, `totalCreditPaise` | int | Must be equal |
| `lines` | array | `{a: accountCode, d: debitPaise, c: creditPaise, p: partyId?, t: tag?}`, 2–200 items |
| `schemaVersion` | int | `1` |
| `syncedAt` | timestamp | Server time of upload (sync cursor) |

### `businesses/{bid}/audit_logs/{logId}`
`id`, `businessId`, `userId`, `action` (for example `opening_balance.create`), `recordType`, `recordId`,
`timestampMillis`, `before`, `after` (small JSON summaries without sensitive detail), `reason`,
`schemaVersion`, `syncedAt`.

### Indexes (`firestore.indexes.json`)
* `journal_entries`: `createdBy ASC, syncedAt ASC`. This lets staff without financial access download only their own entries.
* All other queries use automatic single-field indexes.

### `businesses/{bid}/documents/{docId}` (v1.0.0, immutable)
Business documents with item detail. Created once, never updated or deleted (a cancellation is a new `void`
document plus a journal reversal). Readable by every active member: staff need them to compute stock offline.

| Field | Notes |
|---|---|
| `id`, `businessId`, `branchId` | `id` is generated on the phone (= operation id, idempotent) |
| `docType` | `sale`, `sale_return`, `purchase`, `purchase_return`, `second_hand_purchase`, `consignment_intake`, `consignment_return`, `stock_adjustment`, `void` |
| `epochDay`, `number` | Accounting date; human number such as `NEH-K7Q-0001` (device code makes it unique offline) |
| `partyId` | Customer, supplier, seller or consignment owner |
| `journalEntryId` | The entry this document posted (`null` for consignment intake/return, which have no money effect) |
| `refId` | Return → sale/purchase; void → voided document; consignment return → intake |
| `body` | Map: items `{productId, name, qty, unitPaise, discountPaise, netPaise, taxBps, taxPaise, costPaise, kind, consignmentId, ownerId, ownerAmountPaise}` and totals/payments per type (see `src/features/documents/types.ts`). ≤ 40 items |
| `createdBy`, `createdAtMillis`, `schemaVersion`, `syncedAt` | Author must be the writer; server time is the sync cursor |

Who may create which type: see `documentRoles()` in firestore.rules (mirrors `DOC_CREATE_ROLES`).

### `businesses/{bid}/records/{recordId}` (v1.0.0, editable, last-writer-wins)
`id`, `businessId`, `kind` (`product`, `category`, `party`, `order`, `expense_category`), `data` (map, ≤ 40 fields, must
have `name`), `active`, `updatedAtMillis`, `updatedBy`, `createdAtMillis`, `schemaVersion`, `syncedAt`.
A newer `updatedAtMillis` always wins (ties broken by user id). Upload is a transaction that skips if the server
copy is newer. `kind` and `createdAtMillis` can never change; records are never deleted (deactivated instead).

| Kind | `data` |
|---|---|
| `product` | name, categoryId, sku, barcode, unit, pricePaise, costPaise (average cost), taxBps, ownership (`new`/`second_hand`/`consignment`), condition, lowStock, description, sourcePartyId, consignmentId |
| `category` | name, parentId |
| `party` | name, kind (`customer`/`supplier`/`seller`/`owner`), phone, email, address, gstin, notes, creditLimitPaise |
| `order` | number, name, customerId, phone, address, items, deliveryPaise, deliveryDay, deliverySlot, status, saleId, notes |
| `expense_category` | name, code (stored on ledger lines; never changes) |

**There are no separate ledger collections.** Customer ledgers, supplier ledgers, owner ledgers, cash book, bank
book and payment history are **queries over `journal_entries`** filtered by account, party and tag. This is what
prevents double counting.

### Line `tag` conventions (sub-ledgers)

| Account | `t` (tag) holds | Used for |
|---|---|---|
| Inventory | productId | Stock value per product (sums to the Inventory account) |
| Receivables, Payables, Customer advances | document id (invoice, bill, order) | Per-invoice dues (tagged first, then FIFO) |
| Owner payable, Consignment commission | consignment (intake document) id | Per-item owner balance and settled status |
| Operating expenses | expense category code | Expense report |
| Cash/Bank/UPI | `card` for card payments (card settles to Bank) | Tender reporting |
| Stock loss / Other income | adjustment reason / `stock_gain` | Stock adjustment report |

### Indexes (`firestore.indexes.json`)
* `journal_entries`: `createdBy ASC, syncedAt ASC` (staff download their own entries).
* `journal_entries`: `type ASC, syncedAt ASC` (sales/inventory staff download the entry types their job needs).
* All other queries (`documents`, `records`, `audit_logs` by `syncedAt`) use automatic single-field indexes.

---

## SQLite tables (schema v2, `src/database/schema.ts`)

| Table | Since | Purpose |
|---|---|---|
| `journal_entries` | v1 | Local copy of entries (+ `synced` flag) |
| `journal_lines` | v1 | One row per line, denormalised (`businessId`, `entryEpochDay`, `entryType`, `createdBy`) for fast aggregate queries |
| `sync_operations` | v1 | **Outbox**: written in the same transaction as the record |
| `sync_cursors` | v1 | Download position per business and collection (and per role filter) |
| `audit_logs` | v1 | Local audit trail (own actions + pulled for finance roles) |
| `kv` | v1 | Device values: last sync, last error, `device_code`, per-device number series |
| `documents` | v2 | Business documents (`bodyJson`), `synced` flag |
| `records` | v2 | Master data (`dataJson`) with denormalised `name` and `subKind` (party kind / product ownership / order status) |
| `stock_movements` | v2 | **Derived** from documents: one row per item line (`qty` ±). Quantity on hand = `SUM(qty)`. Voids insert the negation. Rebuildable; never edited |
| `local_files` | v2 | Photos and receipts on this phone (`ownerType`, `ownerId`, `uri`). Never synced |
| `committed_ops` | v2 | Idempotency: one row per completed operation id; a repeated id writes nothing |

Migrations: `MIGRATIONS[]` in `schema.ts`, applied in order inside a transaction and tracked with
`PRAGMA user_version`. v2 only **adds** tables; nothing from v1 is changed. Existing tables are never dropped.
Every business operation goes through `BusinessRepository.commit` (`src/repositories/businessRepository.ts`),
which writes journal entries, documents, derived stock movements, records, the audit record and the outbox in
**one exclusive transaction**, checks stock inside that transaction, and rolls everything back on any error.

The session (profile, business, membership), per-user preferences, notification setting and the shop logo path
are kept in AsyncStorage.

## Synchronisation protocol

1. **Write locally first.** Posting stores the entry, its lines, an audit record and two outbox
   operations in **one SQLite transaction**. The screen updates immediately, online or offline.
2. **Push.** `syncService` runs immediately after a write, when the app returns to the foreground,
   when the network comes back, and in the background about every 15 minutes or more (`expo-background-task`, which uses
   WorkManager on Android). Each outbox op is uploaded as *create-if-absent* inside a Firestore
   transaction, then removed from the outbox.
   * The same ID is used in SQLite and Firestore, so retries after a crash never duplicate anything.
   * Transient errors (offline, timeouts) are retried with exponential backoff.
   * Rule rejections are parked as `FAILED_PERMANENT`, shown in Settings → Sync, and retried by **Sync now**.
3. **Pull.** New entries from other devices are fetched by `(syncedAt, documentId)` cursor and
   inserted with insert-or-ignore. Each one is checked to balance and to belong to the business first.
4. **No conflicts for money.** Financial records are immutable, so two devices can never edit the
   same record. Corrections are new reversal entries. Editable master data (products, customers,
   arriving in Phase 2+) will use `updatedAt` and `version` fields with last-writer-wins plus an audit log.
5. Nothing is lost on app close or reboot: the outbox lives in SQLite and is retried on the next run.
6. **Documents** sync like journal entries (create-if-absent; immutable). On import, stock movements are derived;
   a `void` that arrives before the document it cancels is applied when that document arrives.
7. **Records** use last-writer-wins: only the latest version of a record is queued; the server keeps the newest
   `updatedAtMillis`; a phone keeps its own newer unsynced edit until it uploads.
8. Pull order: records → documents → journal entries → audit logs (finance roles). Every downloaded item is
   checked (business id, balance, structure) before import; anything malformed is skipped.
