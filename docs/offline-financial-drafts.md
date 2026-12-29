# Offline financial drafts

HISAAB stores offline financial drafts in the encrypted-backup-covered local SQLite document-draft table. Drafts are scoped by company and document type.

## Expenses

- An expense can be saved locally while offline after its expense and Cash/Bank accounts have been loaded in the current app session.
- When the desktop app starts with internet access or reconnects, local expense drafts are sent to `save_expense_draft` using the original local UUID.
- A local copy is deleted only after the cloud draft save is acknowledged.
- The resulting cloud expense remains a DRAFT. It is not posted automatically.

## Payments

- Customer receipt and supplier payment details can be saved as device-only drafts.
- A payment draft is not a cloud payment, does not change invoice balances, and does not create ledger entries.
- Load and review the saved draft while online, confirm the outstanding amount, then explicitly post it.
- A local payment draft is removed only after the posting RPC reports success.

## Current limitations

- Payment drafts are not automatically uploaded as cloud drafts; the current payment RPC posts directly, so automatic replay is intentionally avoided.
- Party, invoice, expense-account and Cash/Bank selectors require data previously loaded from the cloud. Starting offline on a fresh device does not yet populate these selectors.
- Offline draft persistence requires the Tauri desktop runtime. The browser preview cannot access the local SQLite database.
- Offline draft storage is included in the encrypted local backup. It is not a cloud backup.
