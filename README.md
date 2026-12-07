# New Exchange House — Android ERP (React Native + TypeScript)

Business management app for **New Exchange House**, a furniture shop that sells new furniture,
buys and resells second-hand goods, and sells goods on consignment for their owners.

* **React Native + TypeScript** with Expo SDK 58 (development build), Expo Router, React Native Paper (Material 3), Zustand
* **Offline-first**: SQLite (`expo-sqlite`) is the local source of truth. A persistent outbox syncs it with Cloud Firestore.
* Firebase **Spark (free) plan only**: Auth and Firestore through the Firebase JS SDK. No Cloud Functions, no Cloud Storage, ₹0 per month.
* **Double-entry accounting core**: consignment money is a liability, never revenue. Corrections are made by reversal only.
* English and Hindi, light/dark/system theme, chosen per user
* **Modules (v1.0.0):** dashboard, inventory with photos, purchases, POS billing with split payments and printable
  invoices, second-hand buying, consignment with owner payouts, customers and suppliers with ledgers, expenses,
  full accounting (day book, cash/bank/UPI books, trial balance, P&L, balance sheet), payments and receipts,
  orders and delivery, 12 reports with CSV/PDF export, staff roles and activity, settings, backup and restore,
  local reminders and an audit log. See [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md).

> The first Phase-1 build was native Kotlin. It is archived, unchanged, in
> [`legacy/kotlin-android/`](legacy/kotlin-android/) for reference only. It is not built or shipped.

## Documents

| File | What's inside |
|---|---|
| [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) | Phase status, migration notes, decisions, next steps |
| [FIREBASE_SETUP.md](FIREBASE_SETUP.md) | Free Firebase setup, quotas, security limitations |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | Accounting model, Firestore collections, SQLite tables, sync protocol |
| [TESTING_CHECKLIST.md](TESTING_CHECKLIST.md) | Automated and manual test status |

## Requirements

Node 20+ (tested with 24), JDK 17, Android SDK with platform 37, build-tools 37, NDK 27.1.12297006.

## Commands

```bash
npm install                       # install JS dependencies
npm test                          # 81 tests: accounting, workflows, SQLite, sync, backup, reports, rules contract, i18n
npm run typecheck                 # TypeScript
npm run lint                      # ESLint (expo lint)
npm run i18n:check                # every English string has a Hindi translation

npx expo prebuild -p android      # (re)generate ./android from app.config.ts — never edit ./android by hand
npx expo run:android              # build + install the development build on a phone/emulator, start Metro
cd android && ./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a   # APK only

cd rules-tests && npm install && npm test                    # Firestore Security Rules, 35 tests (local emulator)
firebase deploy --only firestore:rules,firestore:indexes     # REQUIRED after upgrading to v1.0.0 (see FIREBASE_SETUP.md §5)
node scripts/generate-icons.mjs                              # regenerate brand icons
```

The app needs `google-services.json` from your own Firebase project in the **project root**
(see [FIREBASE_SETUP.md](FIREBASE_SETUP.md)), then rebuild. Without it the app builds and opens a
"Firebase setup needed" screen.

## Project structure

```
src/
├── app/                 Expo Router routes (thin re-export files)
│   ├── (auth)/, setup, inactive, firebase-setup
│   └── (main)/          (tabs)/{dashboard, pos, inventory, parties, more, team*, settings*} + one file per module screen
├── components/          ui.tsx (fields, buttons, dialogs) and kit.tsx (screen scaffold, lists, pickers, date range, payment split…)
├── features/
│   ├── accounting/      ledger.ts (chart of accounts), postingRules.ts (the ONLY place events become entries), calculator.ts (P&L, balances, trial balance, balance sheet), screens
│   ├── workflows/       business operations used by every screen: sales, purchases, consignment, money, catalog, orders, documents (void/reverse), balances
│   ├── documents/       document & record types; document viewer, sales history, returns
│   ├── sales/ inventory/ purchases/ consignment/ parties/ orders/ reports/ admin/ (alerts, audit, backup, more)
│   ├── backup/          JSON backup, validation, preview, restore      alerts/   computed alerts
│   ├── print/           escaped HTML templates for invoices, vouchers, receipts, reports
│   └── auth/ business/ dashboard/ opening/ team/ settings/   (Phase 1)
├── database/            SQLite interface, schema & migrations (v2), DAOs, sql.js test adapter
├── firebase/            client, auth/business services, DTOs, Firestore sync remote
├── repositories/        ledger repository; business repository (atomic commit, imports, queries)
├── services/            sync engine & scheduler, files (CSV/PDF/share/pick), notifications, printing
├── stores/  hooks/  localization/ (en/hi core + modules)  theme/  types/  utils/ (money, dates, csv)
android/                 generated by `expo prebuild` (git-ignored)
firestore.rules, firestore.indexes.json, firebase.json, rules-tests/
legacy/kotlin-android/   archived native Kotlin Phase 1 (reference only)
```
`*` reached from the More tab.
