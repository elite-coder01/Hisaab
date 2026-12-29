# HISAAB architecture

## Runtime targets

- Windows desktop and Android share a Tauri 2 + React + TypeScript UI.
- SQLite is the device-local workspace and offline outbox.
- Supabase PostgreSQL is the cloud source of truth.
- Supabase Auth identifies users; tenant-owned rows are protected by RLS.
- GitHub stores source code and repeatable migrations.

## Data flow

1. Validate the user action in the shared domain layer.
2. Commit the local change and sync outbox record in one SQLite transaction.
3. Send operations with stable idempotency keys.
4. Validate membership, business rules, versions and accounting invariants on the server.
5. Commit the operation and return an acknowledgement plus cloud cursor.
6. Only after acknowledgement may the client clear the outbox payload and evict eligible cached transaction details.

Pending or rejected operations must never be silently removed. Cache eviction must never remove unsynced data.

## Accounting invariants

- Currency values use integer paise.
- Quantities use fixed precision.
- Every posted journal entry has at least two lines.
- Total debit equals total credit.
- Posted financial documents and journal entries are immutable.
- Corrections use reversal entries and preserve audit history.
- Company IDs are carried through tenant-owned foreign keys.

## Security

- Never ship a service-role/secret key in desktop or mobile clients.
- Public clients use only the Supabase publishable key.
- RLS is enabled on every exposed public table.
- Legacy application tables and RPC functions are archived in a private schema with no client grants.
- Privileged operations must be implemented server-side with explicit authentication and authorization checks.

## Current implementation boundary

The current foundation contains the cloud schema, RLS, local SQLite outbox schema, Supabase client bootstrap and Tauri shell. Secure posting endpoints, complete sync protocol, conflict resolution, encrypted local storage, onboarding, backups and full business modules remain gated work. Do not use this foundation as production accounting software until those are implemented and tested.
