# HISAAB Android

Native offline-first accounting and inventory application.

## Architecture
- Kotlin + Jetpack Compose, Material 3
- MVVM with lifecycle-aware ViewModel state
- Room / SQLite local database
- Repository layer with transactional stock updates
- Integer paise for all currency values
- WorkManager-backed optional update checks from GitHub Releases

## Currently implemented
- Dashboard backed by local transaction data (no sample balances)
- Parties: create, list and delete
- Products: create, list and delete, opening stock, sale/purchase rates and low-stock indicator
- Sales and purchase entry with one product line, quantity, rate, paid amount and party
- Sale stock validation and automatic stock movement
- Purchase stock increase
- Expenses and customer/supplier payment entries
- Transaction history and cancellation with stock reversal
- Operational totals and party ledger overview
- Settings with automatic update toggle and manual update check
- Transparent status/navigation bars and animated screen transitions

## Important limitations
This is an actively developed first usable data layer, not yet a complete accounting suite. Multi-line GST invoices, invoice PDF/print/share, payment allocation across invoices, formal double-entry journal, opening/closing stock period accounting, accurate P&L and balance sheet, bank reconciliation, backup/restore, search/filter/date ranges and edit workflows remain to be implemented and tested. Reports currently show operational totals and must not be treated as statutory financial statements.

## Build and release status

Automated APK build workflows and signed APK release workflows have been removed from this repository. Android source code and Gradle project files are retained for development; no APK is built or published automatically.


Pushes to `preview-ui` trigger GitHub Actions to build and upload a debug APK artifact. Debug builds are for testing only.

## Build and release status

Automated APK build workflows and signed APK release workflows have been removed from this repository. Android source code and Gradle project files are retained for development; no APK is built or published automatically.
