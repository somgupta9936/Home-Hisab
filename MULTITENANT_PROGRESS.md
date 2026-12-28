# Home Hisab multi-tenant progress

Updated: 2026-12-28

## Completed on branch `commercial-multitenant`
- Audited the current browser runtime and member-admin function.
- Confirmed the current app is single-family only: one hard-coded Team, unfiltered table reads, global member-admin authorization, and unscoped backup/restore.
- Added `MULTITENANT_SECURITY_AUDIT.md` with the target tenant schema, migration invariants, security boundary, and release gates.
- Added `tests/multitenant-policy.test.mjs` for permanent legacy-Free access, new Free-plan defaults, cross-family denial, inactive-member denial, and fail-closed membership checks.
- Added reusable fail-closed server authorization primitives in `functions/member-admin/src/tenant-security.js` for exact active membership resolution, same-family admin authorization, family-scope assertions, and grandfathered-Free checks.
- Added `TENANT_SCHEMA_MIGRATION_CONTRACT.md` documenting the exact platform/data table fields, family-bound login rules, per-family Team permissions, legacy-Free invariants, dry-run migration sequence, and two-household release gates.
- Added `buildLegacyMigrationPlan()` as a pure dry-run planner. It maps existing members by Appwrite user ID first, uses phone only as an unambiguous fallback, rejects duplicate/ambiguous identities and foreign-family rows, preserves record IDs, and reports row/member/receipt totals without performing writes.
- Added migration planner tests for legacy Free grandfathering, identity matching, receipt Team assignment, ambiguous phone rejection, duplicate IDs, and foreign-family rejection.
- Added `tenant-schema.js` as the canonical list of 16 household-owned tables, platform tables, and function-only secret table, plus a validator that checks required tables and `family_id` attributes before migration. Added tests for incomplete and complete schema inventories.
- Extended policy coverage for duplicate memberships, cross-family member administration, inactive memberships, and permanent legacy-Free behavior. Executed the five new primitive tests locally: 5 passed, 0 failed. (The earlier five policy tests remain separate.)

- Added `createTenantAuthorizer()` to resolve a caller's active membership and family record using trusted server-side lookup adapters, then verify the membership Team matches the family's Team. It returns a minimal immutable authorization context and fails closed on missing/mismatched data.
- Added tests for server-side family resolution, cross-family denial, and Team-ID mismatch.
- Added a Node test script and GitHub Actions workflow for repeatable policy-test execution. GitHub has not reported a workflow run yet, so CI execution is pending; no new pass claim is made.

## Not yet implemented
- No multi-tenant runtime or member-admin changes have been deployed.
- No Appwrite schema, permissions, rows, users, teams, or receipt files have been modified.
- No Cloudflare Worker or live website deployment has been changed.
- The legacy migration and tenant-isolation integration tests still need implementation and a non-production environment.

## Next engineering sequence
1. Add platform/family schema and server-side tenant membership APIs. The new helper is not yet wired into the live member-admin handler.
2. Convert member-admin login/create/PIN reset to family-bound operations.
3. Route browser CRUD, reads, receipts, backup, and restore through tenant-scoped access.
4. Add migration tooling with export, counts/checksums, dry-run, rollback, and grandfathered-Free mapping.
5. Run two-household integration tests in a non-production Appwrite project before requesting approval for production migration.

- Hardened the legacy migration planner: it now requires the verified owner Appwrite User ID explicitly and refuses to guess an owner from role order or the first member. The owner must map to an existing active household member; tests cover missing, foreign, inactive, and valid owner cases.

- Added a family-bound phone membership resolver for the upcoming login flow. It requires a selected family, matches phone only within that family, and rejects inactive or duplicate matches. Added cross-family and ambiguity tests.
- Appwrite account inspection confirms only the production `home-hisab-2026` project is currently available and it has no staging environment. Production schema/data remain untouched; end-to-end tenant integration is blocked until a separate staging project is provisioned.

- Added a membership-bound PIN-secret resolver: tenant-aware login accepts a secret only when both `membership_id` and `family_id` match the resolved active membership, and rejects duplicates, missing hashes, and legacy phone-only secrets. Added isolation tests.
- Fixed an escaped-regex defect found by CI in phone normalization; the failing test exposed that formatted phone numbers were not being normalized as intended.

- Expanded the schema gate beyond table existence: it now checks required columns for `families`, `family-memberships`, `platform-admins`, and membership-bound `member-login-secrets`, including `membership_id` and `family_id`. Added a regression test for missing secret bindings.


## 2026-12-28 staging environment provisioned
- Connected both Appwrite OAuth accounts in ChatGPT: Production account `somgupta729@gmail.com` and separate Staging account `somgupta9936@gmail.com`.
- Created the isolated Appwrite project `Home Hisab Staging` (`6b3209c2000c4fc7c4ec`) in the new account; Production project `home-hisab-2026` was not modified.
- Created staging TablesDB database `home-hisab-db` (`Home Hisab Multi Tenant`).
- Created the 3 private platform tables: `families`, `family-memberships`, and `platform-admins`.
- Recreated all 16 household-owned tables with a required `family_id` column and private table permissions; created the private `member-login-secrets` table with `family_id` and `membership_id` bindings.
- Added family_id lookup indexes to all 16 household tables, family/user membership uniqueness, platform-admin uniqueness, and tenant-bound PIN-secret uniqueness indexes.
- Staging schema currently contains 20 tables and no household/customer rows, users, teams, functions, or storage buckets. Indexes were submitted and must be checked for final `available` status.
- Runtime code is still not wired to this staging schema. No production app code, data, Appwrite permissions, or Cloudflare deployment has been changed.
- Next: verify every index is available; create staging receipt bucket and tenant-aware member-admin Function; implement tenant-scoped browser data access and two-household isolation tests before any production migration.


- Verified staging schema inventory: all 20 expected tables exist; all 16 household tables have required `family_id`; platform tables and secret bindings are present; all created indexes report `available`.
- Created private staging receipt bucket `home-hisab-receipts` with per-file security, encryption, antivirus, metadata stripping, and image/PDF extension allowlist.
- Staging currently contains schema and empty storage only; no household records, Auth users, Teams, or Functions have been created yet.


## 2026-12-28 tenant runtime building blocks
- Added `tenant-data-access.js`: verified-context requirement, family-filtered list query builder, server-stamped create rows, family-immutable updates, fetched-row ownership assertions, Team-only row permissions, family-namespaced receipt paths, and a thin TablesDB repository adapter.
- Added `tenant-family-service.js`: server-side household bootstrap orchestration. New households are always Free and not grandfathered; owner membership is linked to a newly generated family Team. Partial provisioning triggers compensating rollback.
- Expanded policy tests for list filtering, create/update tenant stamping, cross-family read/update/delete rejection, Team-only permission construction, receipt path namespacing, new household bootstrap, and rollback.
- GitHub Actions confirmed success for the helper and bootstrap commits. The newest repository-adapter test run is queued/in progress and must be checked before claiming the entire latest test set is green.
- Runtime integration is still pending: current `app.runtime.js` contains direct TablesDB operations (3 list, 14 create, 19 update, 8 delete calls) and hard-coded production project/team constants. Do not simply replace constants; all these operations, login, backup/restore, and receipt handling need a verified tenant context. No production runtime or deployment has been changed.

## PIN lockout concurrency hardening (2026-12-28)
- Added `functions/tenant-platform/src/pin-attempt-store.js` to persist PIN attempt transitions through Appwrite TablesDB transactions.
- Each attempt rereads the private secret row, verifies the PIN against the current hash, stages the counter/lock update, and commits. Transaction conflicts trigger a bounded retry against fresh row state; non-conflict errors fail closed.
- Login now uses the transaction-backed helper instead of a direct stale read-modify-write update.
- Added tests for a concurrent counter update winning the first commit, retrying from the newer count, and the fifth failed attempt locking for 15 minutes.
- GitHub Actions run #63 passed for the initial transaction retry tests; latest run #65 passed after strengthening the concurrent-counter regression test.
- This is code and CI only. No Function deployment, staging customer data, production DB, or live Worker was changed.
- Remaining verification: exercise the transaction conflict behavior against the staging Appwrite project with concurrent requests before relying on it in a deployed login flow.

## Server-authorized tenant data API scaffold (2026-12-28)
- Added `functions/tenant-data/` as a separate Node 22-compatible Appwrite Function source package; it is not deployed.
- Every request validates `x-appwrite-user-jwt` through Appwrite Account before creating a privileged server client.
- Resolves exactly one active `family-memberships` row for the selected family and verifies its Team ID matches the family record.
- Provides family-scoped list/create/update/delete for the explicit household-table allowlists. List adds a server-derived `family_id` query and rejects any foreign row returned by the database.
- Create stamps the verified family ID and applies Team-role-specific row permissions. Update/delete first fetch and verify the target row's family. Viewer/editor/admin/owner actions are checked server-side.
- Platform tables and PIN secret storage are not exposed by generic CRUD. Member profile rows are read-only through this API; member lifecycle remains a separate privileged workflow.
- Added six code-level security contract tests and wired them into `npm run test:all`. GitHub Actions run #70 passed.
- This is a backend scaffold only. The existing browser runtime is not switched over; its direct Appwrite CRUD, transactions, receipts, and backup/restore still need a complete adapter and staging integration. Do not deploy this Function or expose it to users until those workflows are implemented and exercised against staging.
