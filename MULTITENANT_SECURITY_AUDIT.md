# Multi-tenant implementation audit (2026-12-28)

## Release blocker confirmed

The current runtime is a single-household application. It is not safe to expose to unrelated households yet.

### Browser runtime findings
- `FAMILY_TEAM` is hard-coded to `home-hisab-family`.
- Both row permission helpers grant access through that same team.
- `list(table)` reads up to 500 rows without a tenant filter.
- `loadAll()` loads all application tables into one shared in-memory state.
- Direct row create/update/delete operations are spread through the UI handlers; they are not mediated by a tenant-aware repository.
- Receipt uploads use the same shared family permission helper.
- Backup/restore currently serializes and restores all loaded rows and therefore has no tenant boundary.
- The legacy permission migration rewrites permissions across all rows and receipt files for the single global team. It must not be reused as a multi-tenant migration.

### Member-admin Function findings
- Admin authorization checks membership in one fixed global team.
- Login finds a PIN secret by phone only, then finds the member by user ID; there is no tenant selection or tenant binding.
- Member creation adds the new user to the one global team.
- PIN reset checks only global-team admin status, not same-household ownership of the target member.
- A client-supplied family ID must never be trusted as proof of access.

## Required implementation boundary

A safe release needs both layers:
1. Appwrite row/file permissions scoped to a unique Team per household.
2. Server-side membership resolution for login, household creation, member invitation, PIN changes, and any privileged operation.

Client-side filtering alone is not a security control.

## Target schema

Create these platform tables before changing the live runtime:
- `families`: `owner_user_id`, `team_id`, `display_name`, `plan`, `subscription_status`, `grandfathered_free`, `created_at`.
- `family-memberships`: `family_id`, `team_id`, `user_id`, `phone`, `role`, `active`, `legacy_free`.
- `platform-admins`: server-managed allowlist of platform owner/admin user IDs. Never infer platform-admin rights from a household role.
- `member-login-secrets`: add a family/membership binding; keep PIN hashes inaccessible to client sessions.

Add `family_id` to every household-owned table:
`family-members`, `expenses`, `monthly-accounts`, `absences`, `payments`, `extra-expenses`, `expense-folders`, `income`, `budgets`, `activity-log`, `account-purchases`, `finance-transactions`, `loan-accounts`, `finance-accounts`, `credit-cards`, `loan-payments`.

Every family-owned row and receipt file must have permissions for only its household Team (plus tightly controlled server/platform administration).

## Migration invariants
- Preserve all existing row IDs, receipt IDs, business data, user IDs, and PIN hashes.
- Create exactly one legacy family for the current household.
- Map existing users by Appwrite user ID first; use phone only as a verified fallback.
- Set `grandfathered_free=true` on the legacy family and `legacy_free=true` on every currently existing member.
- Do not mark future signups grandfathered.
- Export and verify all rows and receipt objects before migration; keep old Team permissions available until cutover verification passes.
- Do not alter production until explicit owner approval.

## Required release gates
- Tenant A cannot list/read/update/delete Tenant B rows or files.
- Tenant B cannot list/read/update/delete Tenant A rows or files.
- Same-family roles continue to work as intended.
- Member login, creation, deactivation and PIN reset are family-bound.
- Backup, restore, search, reports, dashboard aggregates and receipts are tenant-scoped.
- The old family and all old members retain permanent Free access.
- Two synthetic households pass the isolation suite in a non-production environment.
