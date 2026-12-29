# HISAAB architecture

## Runtime targets
- Windows desktop is the current supported target; Android is a future target.
- SQLite on the device is the primary and authoritative working database.
- The app starts and all local workflows remain available without internet, Supabase credentials, or a cloud account.
- Supabase is an optional integration configured by the user in Settings.
- GitHub stores source code and repeatable migrations.

## Offline-first behaviour
1. Create and open a local business workspace without cloud authentication.
2. Persist operational data locally in SQLite.
3. Keep pending cloud operations in the local outbox; never discard pending or rejected work.
4. Cloud connection must never be required for startup, local reads, local writes, or local backups.
5. Disconnecting cloud removes locally stored cloud credentials and sessions only; it must not delete local business data.

## Optional cloud integration
- Supabase URL and publishable key are optional user settings.
- Never ship a service-role/secret key in desktop or mobile clients.
- Connecting credentials alone does not mean synchronization is ready. Authentication, cloud business/workspace mapping, secure sync endpoints, idempotency, and conflict resolution must be completed and tested before enabling production sync.
- If cloud is unavailable, the app remains fully usable locally.

## Accounting invariants
- Currency values use integer paise.
- Quantities use fixed precision.
- Every posted journal entry has at least two lines.
- Total debit equals total credit.
- Posted financial documents and journal entries are immutable.
- Corrections use reversal entries and preserve audit history.

## Production boundary
This commit makes local workspace startup independent of Supabase and adds optional cloud credential settings. It does not certify every business workflow as complete or enable cloud synchronization. Validate every module against local SQLite and complete cloud identity mapping and sync before production use.
