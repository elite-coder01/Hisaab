# HISAAB — India Market Product Research & Build Blueprint

Status: Research baseline, not a claim of production readiness.
Target: Indian small businesses, retailers, wholesalers and distributors.
Platforms requested: Web + Android mobile.
Default operating mode: Offline-first, local data works without cloud; cloud sync is optional and can be connected later.
Initial workspace: One business in the UI; keep the data model ready for multiple businesses/branches.
Brand direction: Premium, restrained light/deep green with white surfaces; fast, clear, mobile-friendly.

## 1. Competitive research

### TallyPrime
Public product materials emphasize integrated billing and inventory: invoices update stock and receivables, purchase entries update stock, returns reverse stock/account effects, alternate/compound units, barcode scanning, batches/expiry, reorder levels, order/delivery tracking, godowns, stock valuation, ledgers, receivables/payables, GST, e-invoicing and e-way bills.
Source: https://tallysolutions.com/inventory-management-software/billing/
Source: https://tallysolutions.com/inventory-management-software/

### myBillBook
Public product materials emphasize stock updates on sales/purchases/returns/adjustments, low-stock alerts, barcode generation/scanning, serial/IMEI tracking, godown/branch stock, batch/expiry and inventory reports.
Source: https://mybillbook.in/s/inventory-management-app/

### GSTN / CBIC compliance baseline
GST tax invoices require supplier identity/GSTIN, unique financial-year invoice serial, issue date, recipient details as applicable, HSN/SAC, description, quantity/UQC, taxable value and tax particulars. Implement configurable invoice profiles and validate mandatory fields based on transaction type and taxpayer settings.
Source: https://cbic-gst.gov.in/gst-invoice-rules.html

E-invoicing is an IRP reporting workflow for notified taxpayers: the accounting system prepares invoice data, sends it to an Invoice Registration Portal, receives IRN and signed QR data, and includes the required details on the issued invoice. It is not simply a PDF template feature. Applicability must be maintained as configurable, date-effective compliance logic and verified against current notifications before release.
Source: https://www.gstn.org.in/faqs-category-details

## 2. Product position

HISAAB should compete on:
1. Extremely fast everyday billing with minimal taps and keyboard-friendly desktop workflows.
2. One source of truth: posted sales/purchases/returns update stock, party balances and accounting together.
3. Offline-first reliability with optional, conflict-aware cloud sync.
4. Clear Gujarati/Hindi/English-ready UI and Indian business conventions (₹, Indian number formatting, FY-based invoice numbering, GST/non-GST).
5. Trust: audit trail, backups, data export, role permissions and transparent calculations.

Do not market as “India No. 1” until independently measured. Treat it as the product ambition.

## 3. Release scope

### Foundation (must work before feature breadth)
- Business profile, FY, invoice numbering, GST/non-GST mode, tax-inclusive/exclusive pricing.
- Product/service master: SKU, barcode, HSN/SAC, unit/UQC, GST rate, purchase/sale price, price levels, reorder point, active/archive.
- Party master: customers/suppliers, GSTIN, addresses, opening balance, credit limit, contacts.
- Sales invoice and purchase bill with multiple lines, discounts, round-off, payment mode, due date and printable/shareable invoice.
- Sales/purchase returns with linked original document and stock/account reversal.
- Stock ledger with opening stock, purchase, sale, return, adjustment and transfer movements.
- Receipts/payments allocated against one or multiple invoices; outstanding ageing.
- Expenses and cash/bank accounts.
- Reports: sales/purchase registers, stock summary/movement/valuation, party ledger, receivables/payables, cash/bank book, P&L, balance sheet, trial balance and daybook.
- Search, filters, date range, pagination, import/export and backup/restore.

### Advanced differentiators (after core is reliable)
- Barcode scan and label printing.
- Multiple godowns, stock transfers, batch/manufacturing/expiry and serial tracking.
- Sales orders, delivery challans, purchase orders and reorder suggestions.
- WhatsApp/share integrations, payment QR and bank statement reconciliation.
- GST return preparation/reconciliation, IRP e-invoice and e-way bill integration through authorized providers/API access.
- Multi-user roles, activity log and optional multi-branch sync.
- OCR-assisted purchase bill entry, always reviewed by a human before posting.

## 4. Accounting and inventory invariants

- Money is stored as integer paise; never use floating-point for monetary calculations.
- Quantities use fixed precision and explicit units; conversions are stored and validated.
- Posted transactions are immutable financial events. Corrections use cancellation/reversal/credit-note/debit-note flows, not silent edits.
- Every posted sale/purchase/return produces balanced journal entries and stock movements in the same database transaction.
- Stock on hand is derived from an append-only stock ledger; cached balances must be reconcilable.
- Prevent negative stock by default with a business-level override and explicit warning/audit record.
- Invoice number sequences are unique per business, document type and financial year.
- GST tax calculations must support intra-state CGST+SGST, inter-state IGST, cess where applicable, place of supply, tax-inclusive/exclusive prices, HSN/SAC and rounding rules.
- P&L, balance sheet and trial balance must derive from posted journal entries, not hard-coded dashboard figures.

## 5. Architecture direction

- Web: responsive browser application; desktop-first for data entry, mobile responsive for field access.
- Android: native Kotlin/Jetpack Compose client using the same domain rules and sync contract.
- Local-first persistence: relational local database and an explicit repository/domain layer.
- Cloud: optional sync service, versioned API, per-business tenant boundary, idempotent mutations, conflict resolution, encryption in transit and at rest.
- Do not make Supabase mandatory. Keep the application useful when disconnected and when cloud is not configured.
- Keep web and Android calculations in shared, tested domain contracts; avoid separate implementations of tax and ledger math.
- Security: least-privilege roles, local app lock option, encrypted secrets, audit events, safe exports and tested backup restoration.

## 6. Quality gates

Before calling a release production-ready:
- Automated unit tests for tax, discounts, rounding, units, stock, payment allocation and accounting.
- Invariant tests: debits equal credits; stock ledger equals stock summary; party balance reconciles to open invoices and allocations.
- Integration tests for create/post/cancel/return workflows.
- Migration tests from every supported database version.
- Backup/restore test on a clean device.
- Offline create/edit/post and reconnect sync tests, including duplicate submissions and conflict cases.
- GST scenarios reviewed against current official rules and real CA/accountant feedback.
- Accessibility, performance, low-end Android device and browser compatibility tests.
- No sample/demo figures presented as real business data.

## 7. Suggested build phases

1. Audit and stabilize current repository and existing Android prototype.
2. Implement domain model, database schema, migrations and accounting/stock invariants.
3. Complete core Android offline workflows and tests.
4. Build the responsive web client against the same API/domain contract.
5. Add optional cloud sync, authentication and conflict handling.
6. Add GST compliance integrations and advanced inventory features.
7. Pilot with real Indian businesses, fix reconciliation errors, then widen rollout.

## 8. Existing repository baseline

At research time, the default branch contains a small Android Compose foundation and a static HTML preview. The current Android screen includes dashboard/sample figures and navigation placeholders; it is not a complete billing/inventory product. The current P&L helper is a simple formula and must not be treated as a complete accounting engine. No production release automation is present in the current default branch. Keep this distinction explicit in all status reporting.
