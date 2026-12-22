# Testing checklist

Legend: ✅ automated and passing (actually executed) · 👤 manual check on a phone · ⏳ not yet possible

```bash
npm test                                   # Jest: 81 tests (accounting, workflows, SQLite, sync, backup, reports, rules contract, i18n)
npm run typecheck && npm run lint          # TypeScript strict + ESLint
npm run i18n:check                         # 849 strings, Hindi complete
cd rules-tests && npm install && npm test  # Firestore Security Rules in the local emulator (35 tests)
```

All SQLite tests run the app's real queries and transactions on a real SQLite engine (`sql.js`) through the same
interface the phone uses with `expo-sqlite`. Workflow tests call the **same functions the screens call**
(`src/features/workflows/*`), end to end through the atomic commit.

## Mandatory scenarios from the brief

| Requirement | Test(s) | Status |
|---|---|---|
| Sales and purchase calculations | `workflows.test.ts` → *pricing*, *cash sale with discount and GST*, *purchase on credit…* | ✅ |
| Stock quantity and valuation | *purchase… updates average cost*, *stock value per product adds up to the Inventory account*, *stock adjustments*, *blocks selling more than in stock* | ✅ |
| Direct second-hand purchase and resale | *used item is shop inventory at full cost; resale profit = price − total cost* | ✅ |
| Consignment payable, commission, partial payouts | *₹1,500 sale… ₹1,000 owner… ₹600 paid leaves ₹400; settled only when fully paid*, *payout without choosing an item settles oldest first*, *sold below the agreed amount*, *unsold goods returned* | ✅ |
| Double-entry balance | Every builder is validated; *trial balance balances and balance sheet satisfies A = L + E*; `postingRules.test.ts` | ✅ |
| Customer and supplier outstanding | *credit sale needs a customer; partial payment leaves a receivable*, *supplier payments reduce the payable and cannot exceed it*, *dues allocation* | ✅ |
| Cash/bank transfers | *expenses reduce profit; transfers, capital and drawings do not*; cash-flow report shows transfers netting to zero | ✅ |
| Expense and profit calculations | same test + *a reversed expense restores profit and cash* + *profit report* | ✅ |
| Returns and refunds | *full return nets the sale to zero; partial returns are exact*, *return refunded… customer credit refunded later*, purchase return | ✅ |
| Duplicate transaction prevention | *duplicate submission (same operation id) is stored once* (3 concurrent calls), ledger double post, sync retry after unacknowledged upload | ✅ |
| Offline operations and synchronisation | `multiDevice.test.ts`: two phones selling offline converge; void arriving before its sale; last-writer-wins edits; restart with queued ops; network failure → retry | ✅ |
| Role-based access and data isolation | *each role can only do its job*, *data of another business never appears*, staff journal pulls limited by type; **rules emulator** for documents, records and role-scoped reads | ✅ |
| Backup, restore and validation | *restores the full business on a new phone*, *restoring twice adds nothing*, *rejects damaged, foreign, newer or unbalanced backups* | ✅ |

## Other automated checks

| Check | Where |
|---|---|
| Phase-1 accounting scenarios 1–5, money parsing/formatting, reversal rules | `postingRules.test.ts`, `utils.test.ts` |
| Order advance is a liability until invoiced, then applied | `workflows.test.ts` |
| Voiding a sale restores stock and reverses the books; cannot void twice; doc-owned entries can't be reversed directly | `workflows.test.ts` |
| Reports agree with the ledger (sales, purchases, expenses, stock value = Inventory, dues, consignment dues, cash flow, second-hand, GST) | `reportsBackup.test.ts` |
| Alerts: low stock, overdue customer (age), supplier due, late delivery, owner payout; staff get stock alerts only | `reportsBackup.test.ts` |
| CSV escaping and spreadsheet-formula injection protection | `reportsBackup.test.ts` |
| Corrupt/foreign documents and records from the server are never imported | `multiDevice.test.ts` |
| App role maps (`roles.ts`) equal the role functions in `firestore.rules`; uploaded fields equal the rules' allow-lists | `rulesContract.test.ts` |
| Every translation key used on any screen exists in English and Hindi | `localization/__tests__/coverage.test.ts` |

## Firestore Security Rules (`rules-tests/rules.test.mjs`, 45 tests in the emulator)

Phase 1 (28): isolation, atomic business creation, invites, owner-only role changes, role-based posting,
immutable ledger and audit log, allow-lists, integer amounts, server timestamps, private preferences.
New (7): role-specific document creation; documents immutable and well-formed (no spoofed author, foreign business,
unknown fields, > 40 items, void without reference); all members (and only members) read documents; record
roles; no forged record kind, creation time or author; sales/inventory staff may query only their entry types;
owner-only business settings with GST range.

## Build

| Check | Result |
|---|---|
| `tsc --noEmit`, `expo lint`, `expo-doctor` | ✅ clean, 0 problems, 20/20 |
| `expo prebuild --clean` with new plugins (sharing, document picker, notifications, image picker) | ✅ |
| Gradle `assembleDebug` (arm64-v8a) | ✅ BUILD SUCCESSFUL in 7 min 28 s → `android/app/build/outputs/apk/debug/app-debug.apk`; merged manifest includes CAMERA and POST_NOTIFICATIONS |
| Production JS bundle (`expo export -p android`) | ✅ compiles (7.5 MB Hermes bytecode) |
| Run on phone/emulator in this session | ⏳ not run (no device connected) |

## Manual checklist (on a phone, after deploying the new rules)

Basics
1. 👤 Sign in as owner → dashboard loads with ₹0 everywhere (no fake data); tabs: Home, Sell, Stock, Parties, More.
2. 👤 Settings → set default GST 18 %, UPI ID, invoice note, logo → save.

Inventory and purchases
3. 👤 Stock → add product "Teak chair", price ₹2,000, cost ₹1,200, opening stock 3 → shows 3 in stock; stock value ₹3,600.
4. 👤 Add two photos (camera and gallery) → they appear; remove one.
5. 👤 More → Purchases → New purchase → new supplier, add Teak chair ×5 @ ₹1,000, transport ₹500, pay ₹2,000 cash → bill shows due ₹3,500 (+GST if set); stock 8; supplier ledger shows the bill.

Sales
6. 👤 Sell → scan/type SKU → add 2 chairs → bill discount ₹100 → pay split ₹2,000 UPI + rest cash → invoice saved → Print and Share PDF work; logo and UPI ID appear.
7. 👤 Sale on credit to a new customer (quick add) paying ₹500 → customer shows the due; Parties → receive payment → due drops; printable receipt.
8. 👤 Return 1 chair from the invoice with a cash refund → stock +1; sales report shows the return.
9. 👤 Owner cancels (voids) an invoice with a reason → stock restored, entry marked reversed, audit log entry.

Second-hand and consignment
10. 👤 Buy used item: price ₹2,500 + repair ₹500 → stock cost ₹3,000; sell for ₹4,000 → used-item profit report ₹1,000.
11. 👤 Accept consignment: owner gets ₹1,000, price ₹1,500 → sell it → consignment shows "Sold · owner unpaid", owner due ₹1,000, commission ₹500 → pay ₹600 → "partly paid", ₹400 due → pay ₹400 → "Settled".

Money, accounts and reports
12. 👤 Expense ₹300 tea with receipt photo → P&L shows it; reverse it with a reason → P&L back.
13. 👤 Transfer ₹1,000 cash → bank → cash book and bank book change; P&L does not.
14. 👤 Trial balance shows "Balanced"; balance sheet shows A = L + E.
15. 👤 Every report: change dates, export CSV (opens in Sheets, Hindi names readable) and PDF.

Orders, alerts, staff, backup
16. 👤 New order for tomorrow with advance ₹1,000 → "Create invoice" → advance applied; mark delivered.
17. 👤 Alerts → switch on daily reminders → allow notifications → a summary notification appears (once per day).
18. 👤 A new sign-up (joins as sales staff) → their phone: Sell tab, no costs, no accounts, no backup; their sale appears on the owner's phone after sync; owner sees their activity in Team → history icon.
19. 👤 Backup → create backup file → save to Drive. On a second phone (same owner, fresh install) → restore → preview → data appears; restoring again adds 0.
20. 👤 Airplane mode → make 3 sales → "3 changes waiting" → reconnect → uploaded; second phone receives them.
21. 👤 Hindi + dark theme on all new screens; customer and product names stay as typed.
22. 👤 Tablet / landscape → side rail, centred content.

## Divisions (manual, after deploying the new rules)

- [ ] Switch Combined / New / Old on the dashboard; the choice is kept after restarting the app.
- [ ] In Combined, a new sale/purchase/expense/payment cannot be saved until a division is chosen.
- [ ] A bill with a New item refuses an Old item ("This bill is for New furniture…").
- [ ] Shared rent 60/40: cash goes down once; New P&L shows 60 %, Old shows 40 %; Combined shows 100 %.
- [ ] Buy 2 used items from one seller; add a repair to one; sell it; the used-items report shows profit for that
      item only, and the estimated margin of the other item is not counted as profit.
- [ ] Owner sets a staff member to New only; they see only New figures and cannot record Old or shared entries.
- [ ] Owner: More → Classify old records lists only records that could not be classified automatically.

## Sign-in (manual, after deploying the new rules)

- [ ] Sign up with name, email, password (e.g. 123456), confirm password and mobile number; the app opens as Sales.
- [ ] Owner: Team → pencil → change the new user's role/divisions or deactivate; a deactivated user is locked out.
- [ ] Sign out; sign in with the email; sign out; sign in with the full name (any capitals or extra spaces).
- [ ] Wrong password, and a name that does not exist, both show "Incorrect name, email or password."
- [ ] Two accounts with the same name: signing in with the name asks for the email.
- [ ] Close and reopen the app: still signed in. Forgot password sends the reset email.
- [ ] Owner (admin@gmail.com) signs in with email, then with the owner name; all owner menus are present.
