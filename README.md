# HISAAB

Cross-platform accounting software for Windows and Android.

## Product direction

- One shared accounting core for Windows and Android.
- Cloud-first data model with an offline-first SQLite workspace.
- Supabase PostgreSQL is the source of truth.
- Financial values are stored as integer paise to avoid floating-point rounding.
- Double-entry accounting with immutable posted journal entries and reversals.
- Multi-company tenancy with Row Level Security (RLS).
- Idempotent sync operations and per-device sync cursors.

## Technology

- Desktop/mobile shell: Tauri 2
- UI: React + TypeScript
- Local database: SQLite
- Cloud: Supabase PostgreSQL + Auth + Edge Functions
- Repository and CI: GitHub

## Repository status

The Supabase project has a new core schema applied. Existing application tables and public RPC functions were moved into the private `hisaab_legacy` schema as a rollback archive; they are not part of the new application API.

The application clients, secure company onboarding, posting APIs, sync protocol, and automated integration tests are still under implementation. Do not use this as production accounting software until those items and backup/restore tests are complete.

## Database

Migrations are stored in `supabase/migrations`. Apply them in timestamp order to a fresh Supabase project. Existing production projects must be backed up before migration.

## Non-negotiable correctness rules

1. Every posted journal entry must have at least two lines.
2. Total debit must equal total credit.
3. Posted financial documents are immutable; corrections use reversals.
4. Never evict a local change before the server confirms its commit.
5. Every sync operation has a stable idempotency key.
6. Every tenant-owned row is scoped by `company_id` and protected by RLS.
7. Never ship a Supabase service-role/secret key in a client application.
