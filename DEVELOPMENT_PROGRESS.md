# Development progress

_Last updated: 2026-12-23 · app version 1.0.0 (versionCode 3) + New/Old furniture divisions + premium UI redesign_

**Technology: React Native + TypeScript (Expo SDK 58), Android.** The first Phase-1 build was native Kotlin; it is
archived in `legacy/kotlin-android/` for reference only and is not built or shipped.

| Area | Status |
|---|---|
| Phase 1: auth, business setup, staff invites, roles, SQLite, sync, dashboard | ✅ Kept unchanged and still passing its tests |
| All business modules (inventory → backup/restore, the brief's items 1–18) | ✅ **Implemented in v1.0.0** (details below) |
| Live test against your Firebase project | ⏳ **You need to deploy the new rules first** (see *What you need to do*) |
| Crashlytics / App Check | ⏳ Not active (needs React Native Firebase; see FIREBASE_SETUP.md §6) |

## New and Old furniture divisions (2026-12-22)

One business, **New Exchange House**, with two independent divisions: **New furniture (NEW)** and **Old furniture (OLD)**.

- **Division switcher** (Combined / New / Old) on the dashboard and on every list, book and report. It is remembered
  per user. Staff who work in only one division see only that division.
- **Every transaction names its division.** In the Combined view, forms ask for one before they will save.
  A sale's division comes from its items, and one bill cannot mix the divisions. Products and orders keep their
  division for life. **There is no stock transfer between divisions**, and both the app and firestore.rules
  enforce this.
- **Pooled money is SHARED:** capital, drawings, transfers, opening balances, and the payment of shared bills.
  Shared expenses (rent, electricity) are recorded once and split 50/50, by percentage, or by fixed amounts.
  Each division's books stay balanced through the account *Inter-division (3500)*, which nets to zero in Combined.
- **Divisions have their own books:** P&L, trial balance, balance sheet, cash/bank/UPI books, daybook, receivables,
  payables and all reports. The Combined figures equal New + Old, with nothing counted twice.
- **Shared party directory with several roles per party** (customer, dealer, seller, buyer, repair vendor,
  transporter, owner). Balances are kept per division, and a payment in one division never settles the other's.
- **Old furniture workflow:**
  - One purchase from an individual can contain several items.
  - Repairs and refurbishment (carpentry, polish, upholstery…) are added to that item's cost, so they are never
    counted as an expense.
  - Item status: Purchased → Under repair → Ready → Reserved → Sold.
  - The used-items report shows realised profit per item. Estimated margin on unsold items is shown separately
    and never counted as profit.
- **Staff division access** is set on each member by the owner (new sign-ups start with both). It is enforced in the app and
  in firestore.rules (reads are filtered by division as well as writes).
- **Data recorded before divisions:**
  - The SQLite v3 migration first makes a backup copy of the database (Documents/db-backups).
  - It then classifies only what is certain: second-hand items go to OLD, new items to NEW, documents whose items
    all belong to one division follow that division, and capital/opening balances go to SHARED.
  - Everything else is flagged. The owner decides those under **More → Classify old records**; each decision is
    permanent and logged. Nothing is deleted and nothing is guessed.
- **Redesign:**
  - The owner's colour palette in light and dark themes, with design tokens in `src/theme/`.
  - Animated splash, dashboard hero with counting-up figures, New vs Old comparison, sliding tab bar, press
    feedback with haptics, skeleton loaders, and the bottom-sheet and feedback-popup components.
  - New app icon colours. The launcher icon and splash need a native rebuild to change.

Verification on 2026-12-22:
- 106 Jest tests pass (16 of them cover divisions), and 45 Firestore-rules tests pass in the emulator.
- tsc, lint and the i18n check are clean (944 strings in English and Hindi).

## Premium UI/UX redesign (2026-12-23)

One design system drives every screen. It uses the owner's palette in light and dark (not inverted), with tokens in
`src/theme/`: colour, type scale, spacing, radius, three elevation levels, motion, and chart colours.

- **Shared components** (`src/components/`):
  - **Layout and navigation:**
    - `Screen`: large title that collapses into a compact bar, round header buttons, pull-to-refresh that runs a
      real sync, and a sticky footer.
    - `AppTabBar`: floating bar with a sliding indicator and a raised centre Sell button.
  - **Surfaces and rows:** `Card` (soft shadow, no border), `ListRow` (tinted icon tile or initials `Avatar`),
    `GroupedItem`, `SummaryStrip`, `ActionBar`, `TimelineRow`.
  - **Controls and status:** `ChipTabs` (pills), `SearchField`, `Fab`, `StatusChip`, `Banner`.
  - **Feedback states:** `EmptyState` (floating layered illustration), skeleton loaders with a shimmer, and the
    `SuccessMark` checkmark.
  - **Charts** (`charts.tsx`, using react-native-svg and Reanimated only):
    - an area chart whose lines draw in;
    - a bar chart whose bars grow in;
    - a donut chart that sweeps in;
    - sparklines, meters and split meters.
  - **Motion** (`motion.tsx`): spring press with a haptic tick, staggered list and section entrances, count-up
    numbers, a float effect, expand/collapse, a pulsing dot, bottom sheet, and the feedback popup.
- **Dashboard:**
  - A brand hero with greeting, avatar, live sync status, an alerts badge, the division switcher, the period's
    headline figure and a sparkline.
  - A KPI panel with different weights per figure.
  - Business notifications and quick actions.
  - A revenue vs expenses trend (area chart) and sales vs purchases for the last 6 months (bar chart).
  - New vs Old comparison, an inventory overview (donut plus low-stock meters), a money panel (cash/bank/UPI shares,
    receivables and payables), and recent activity.
  - Every figure comes from the ledger or stock of the selected view.
- **Screens with their own layouts:**
  - Sign-in and signup: brand hero and a rising card.
  - Stock: summary strip and product cards with stock meters.
  - Product: hero with stock status, action bar and a stock-history timeline.
  - POS: quick-add in-stock items, a cart card, a sticky total and an animated success screen.
  - Parties: avatars and a summary strip.
  - Party: balance hero, credit-limit meter, per-division balances and an account statement with a running balance.
  - Reports: grouped list; each report shows highlights, a matching chart and a styled table.
  - Accounting: money books with a split meter.
  - Expenses: donut by category.
  - Purchases and sales lists: summaries and grouped rows.
  - Documents: receipt-style header.
  - Alerts: by severity.
  - More: module hub.
  - Settings: grouped rows, theme previews, inline editors and live sync status.
  - Team: avatars and role/division chips.
- **Dashboard as the reference (2026-12-23):**
  - Every screen now opens with the dashboard's navy gradient hero: same depth circles, translucent round buttons
    and bold white title.
  - The division switcher sits inside the hero, as on the dashboard.
  - A solid navy bar with a small title appears on scroll.
  - Panels use the dashboard's 22 px radius and 800-weight titles. Section titles are bold sentence case. Summary
    strips follow the dashboard's KPI style.
  - The dashboard itself is unchanged.
- **Navigation fix:** Settings and Team moved from hidden tabs into the main stack. This expo-router version
  redirected hidden tabs to the first tab, so they could not be opened.
- **Unchanged:** business logic, data, Firebase and SQLite. Tests: 108 Jest; tsc, lint and i18n (1008 strings) clean.

## Simpler sign-in (2026-12-22)

- **No access codes anywhere.** The 10-character invite code, the join screen and invite sharing are removed. Old
  invite documents stay in Firestore untouched, but the rules block them.
- **Signup:** full name, email, password (6+ characters, no other rules), confirm password, mobile number. The new
  account **joins automatically as Sales** (the most limited role) in both divisions and the app opens. There is
  no approval step and never an automatic Owner.
- **The owner** can change anyone's role or divisions, or deactivate them, in Team. A deactivated account cannot
  rejoin by itself.
- **Login:** full name *or* email, plus password, with show/hide password, Forgot password and a loading state.
  - A name is matched exactly to its account's email through `login_names` (see DATABASE_SCHEMA.md).
  - An unknown name gets the same message as a wrong password.
  - A name shared by two accounts asks for the email instead.
  - The owner chose this free (Spark) design: someone who knows a person's exact full name can learn that
    person's login email, but never the password.
- **Sessions persist** until sign-out ("Remember me" was removed).
- **Existing accounts** get their name entry the next time they sign in with email.
  `scripts/provision-owner.mjs` also creates the owner's entry.

## What you need to do

0. **Deploy the updated rules and indexes again (divisions).** Every entry, document and product now carries
   `divisionId`/`division`. Until the new `firestore.rules` and `firestore.indexes.json` are deployed, uploads
   from this version are **refused** by the live rules. They stay queued on the phone and are retried, so
   nothing is lost.
1. **Deploy the updated Firestore rules and indexes** (free). v1.0.0 adds the `documents` and `records`
   collections and a new index. Until the new rules are deployed, sales, products and other records will be
   saved on the phone but uploads will be **refused by Firestore**. They are kept and retried with **Sync now**,
   so nothing is lost.
   ```bash
   firebase login
   cp .firebaserc.example .firebaserc     # put new-exchange-house (your project id) in it
   firebase deploy --only firestore:rules,firestore:indexes
   ```
2. Install the new build (`npx expo run:android`, or the APK in `android/app/build/outputs/apk/debug/`)
   and go through the manual checklist in TESTING_CHECKLIST.md.

`google-services.json` is in the project root (project `new-exchange-house`), so the build is configured for
your project. **No live Firebase test has been run by me.** All automated tests use local engines: sql.js for
SQLite, a fake Firestore for sync, and the Firestore emulator for the rules.

## Modules in v1.0.0

| # | Module | What works |
|---|---|---|
| 1 | **Dashboard** | Today and period sales, revenue, money received, purchases, expenses, gross/net profit; cash, bank and UPI; receivables, payables, owner payable, stock value, GST; trend chart; **needs-attention card**; quick actions for every module; tap recent activity to open the entry |
| 2 | **Inventory** | Products with category, SKU, barcode, unit, selling and purchase price, GST rate, condition, per-item low-stock level, description and **photos (camera/gallery, kept on the phone)**. Opening stock at cost. Stock adjustments (damage, loss, found, count) posted at cost. Stock history per product. Low-stock filter and alerts. SKU/barcode duplicate check. Deactivate instead of delete. Categories. |
| 3 | **Purchases** | Supplier bills with existing or **new products created on the bill**; quantity, unit cost and GST input per line; transport, loading and other costs **capitalised into stock** and split across lines exactly; cash, credit or split payment; **weighted-average cost**; purchase returns (to supplier); supplier payments (per bill or on account) |
| 4 | **Sales / POS** | Search, or type/scan SKU or barcode, then Enter to add; cart with quantity, rate, line discount and GST per line; bill discount (spread exactly over lines); delivery charge; walk-in or customer (quick add); **cash/UPI/card/bank split payments**, partial payment and credit (credit limit enforced); apply an order advance; stock check (owner/manager can override); invoice **print / share PDF**; sales history; **returns** with refund or credit note |
| 5 | **Second-hand purchases** | Buy a used item from a person: seller details, optional ID reference, condition, price + repair + transport + loading + other = stock cost, expected price and expected profit, cash/credit; printable purchase voucher; resale profit report |
| 6 | **Consignment** | Accept goods from an owner (agreed owner amount per item, asking price, terms, printable receipt). **No accounting entry until sold.** On sale: owner amount → *owner payable*, the rest → *commission*. Payouts per item, or across the owner's items (oldest first); status *in shop → sold, owner unpaid → partly paid → settled*; return unsold goods to the owner |
| 7 | **Customers** | Contact details, GSTIN, credit limit; dues and advance; ledger with running balance; purchase history; statement as CSV or PDF; call button |
| 8 | **Suppliers** (and sellers, owners) | Same party screens: payables ledger, bills, payments, statements |
| 9 | **Expenses** | Built-in categories (rent, salary, electricity…) plus your own; paid from cash/UPI/card/bank; payee and notes; **receipt photo** (on the phone); period totals by category; reversal |
| 10 | **Accounting** | Double-entry ledger; day book; **cash book, bank book, UPI book** with opening and closing balances; **trial balance**; **profit & loss** with expense breakdown; **balance sheet** (assets = liabilities + equity, checked); entry detail with ledger lines; **reversal** (never edit); transfers between accounts; capital and drawings |
| 11 | **Payments** | Receive (against an invoice or on account), pay supplier, pay consignment owner, take an advance, refund (from credit or advance); amounts capped at what is actually due; **printable receipts** |
| 12 | **Orders & delivery** | Order number, customer, items and prices, delivery address, date and slot, delivery charge; status *pending → confirmed → out for delivery → delivered / cancelled*; advance; **convert to invoice** (advance applied); late or due-today filters and alerts |
| 13 | **Reports** | Sales (daily/monthly/yearly), item-wise sales, purchases, expenses, profit, stock (value and low stock), customer dues, supplier dues, consignment dues, cash flow, used-item profit, GST summary. Date filters; **CSV and PDF export** for each |
| 14 | **Staff** | Phase-1 invites and roles kept; new permissions (view costs, customers, orders, consignment, payments, void, backup); **activity history per staff member**; deactivated staff keep their history |
| 15 | **Settings** | Shop profile, **logo** (printed on invoices), invoice prefix, **default GST**, **invoice note**, **UPI ID** on invoices, low-stock default, language and theme per user, sync status, links to backup, alerts and opening balances |
| 16 | **Backup & restore** | JSON backup of the whole business (versioned, with checksum and counts); CSV of products and contacts; restore with the Android document picker. A restore is **validated** (format, version, checksum, business, every entry balanced) and **previewed** (new vs. duplicate). It **only adds** missing or newer data in one transaction, writes a **safety backup** first, and queues un-uploaded items for sync |
| 17 | **Notifications** | Alerts screen: low or out of stock, overdue customers (> 30 days), supplier dues, deliveries due or late, owner payouts. **Optional daily local notification**, switched on per user (no server, no FCM) |
| 18 | **Audit log** | Every financial and admin action (sales, returns, voids, payments, product and contact edits, order status…) with user, time and reason; viewer, filter by staff member, CSV export; append-only in Firestore |

## How the accounting rules are enforced

All money is integer paise (`src/utils/money.ts`). Tax, discount splits and proportional returns use exact
BigInt arithmetic and largest-remainder allocation, so no paisa is lost or created. Every financial event is one
immutable, balanced journal entry built only by `PostingRules` (`src/features/accounting/postingRules.ts`):

| Rule from the brief | How |
|---|---|
| Unsold inventory is an asset; COGS only on sale | Purchases debit *Inventory* (per-product tag); COGS is posted inside the sale entry |
| Customer credit is a receivable | Unpaid part of a sale → *Receivables* (tagged with the invoice) |
| Supplier payable is a liability, not an expense | Unpaid part of a bill → *Payables* |
| Transfers are not income or expense | `transfer` touches only Cash/Bank/UPI |
| GST collected is a liability | → *GST output*; GST paid on purchases → *GST input* |
| Second-hand ≠ consignment | Second-hand goods are shop inventory at full cost; consignment goods never enter Inventory |
| Consignment ₹1,000 / ₹1,500 → ₹1,000 payable, ₹500 commission; ₹600 paid → ₹400 left; settled only at ₹0 | Tested end to end (`workflows.test.ts`) |
| Immutable; corrections by reversal | No update or delete path exists locally; rules forbid update/delete in Firestore; voids and reversals post mirror entries |
| No duplicates | Each form has one operation id; `committed_ops` makes a repeated commit write nothing (tested with 3 concurrent submits) |
| Transactions with rollback | `BusinessRepository.commit` writes entry + document + stock + records + audit + outbox in one SQLite transaction; a failed stock check rolls everything back (tested) |

## Architecture added in v1.0.0

* **Documents** (`documents` table and collection): immutable sale, return, purchase, second-hand, consignment
  and adjustment documents with item detail. **Stock is never a stored number**: quantity is the sum of movements
  derived from documents, so two phones selling offline can never overwrite each other's count.
* **Records** (`records`): editable master data (products, categories, contacts, orders, expense categories),
  synced **last-writer-wins** by `updatedAtMillis`, so a newer edit always wins on every phone. Never deleted, only deactivated.
* **Sync**: documents are uploaded create-if-absent; records are upserted only if newer. The pull order is
  records → documents → journal → audit. Sales staff download only sale-type journal entries; inventory staff
  only purchase-type entries (the rules enforce the same).
* **SQLite migration v2** adds `documents`, `records`, `stock_movements`, `local_files` and `committed_ops`. It
  runs once in a transaction and never touches v1 data.
* **Invoice numbers** are `PREFIX-<device code>-0001`: unique even when several phones bill offline at the same time.

## Verification performed (2026-12-07)

| Check | Result |
|---|---|
| `npm test` (Jest) | ✅ **81/81** (37 from Phase 1 plus 44 new: workflows, reports, backup, multi-device sync, rules contract, translations) |
| Firestore rules emulator (`rules-tests`) | ✅ **35/35** (28 from Phase 1 plus 7 new suites: documents, records, role-scoped reads, settings fields) |
| `tsc --noEmit` (strict) | ✅ clean |
| `expo lint` | ✅ 0 problems |
| `expo-doctor` | ✅ 20/20 |
| `npm run i18n:check` | ✅ 849/849 strings in Hindi, placeholders match |
| `expo prebuild --clean` + Gradle `assembleDebug` (arm64) | ✅ BUILD SUCCESSFUL (7 min 28 s), APK in `android/app/build/outputs/apk/debug/` |
| `expo export -p android` (production JS bundle) | ✅ compiles |
| Installed on a phone/emulator | ⏳ not in this session (no device connected) |
| Live Firebase / real phones | ⏳ not run (needs the rule deployment above) |

## Known limitations

* **No trusted server (Spark plan).** Rules check the shape, author, role and immutability of every write, but
  cannot re-add journal lines or recompute stock. Phones validate everything they write and everything they
  download. See FIREBASE_SETUP.md → *Security limitations*.
* **Read access:** every active staff member can read the business's documents and product records (needed to
  compute stock offline). That includes purchase costs, which the app hides from sales staff on screen. The
  journal (cash, profit) stays restricted by role.
* **Offline overselling:** two phones selling the last unit while both offline can take stock below zero. Each
  phone blocks it locally; after sync, the product shows negative stock and an alert so it can be corrected.
* **Average cost** is kept on the product record. If two phones record purchases of the same product while both
  offline, the later edit's average wins (the books themselves stay exact; only the average used for future
  sales can be slightly off).
* **Invoice numbering is per phone** (`NEH-K7Q-0001`, `NEH-M2P-0001`…), not one continuous series across phones.
  A single continuous series needs a server.
* **Photos, receipts and the logo stay on the phone that added them** (no Cloud Storage on Spark). They are not
  in the JSON backup.
* **Barcode** is a text field: hardware or Bluetooth scanners that type into the field work. Camera scanning is
  not included.
* **GST**: prices are entered excluding tax; the GST summary is not a filing-ready GSTR report.
* Crashlytics and App Check are not active yet (React Native Firebase is needed).
* The development build shows Expo's developer menu; a release build does not.

## Environment notes

* The disk was almost full (733 MB free) at the start. The previous build's intermediates (`android/app/build`,
  ~1 GB) were deleted and regenerated by this build. Global caches (`~/.npm`, `~/.gradle`) and the emulator were not touched.
* `rules-tests/node_modules` was reinstalled (≈420 MB) to run the rules suite. Delete it again if you need the space.
