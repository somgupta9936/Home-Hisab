# Tenant schema and migration contract

Status: design artifact only. This file does not provision or modify Appwrite.

## Required platform tables

### families
| Attribute | Type | Required | Notes |
|---|---|---:|---|
| owner_user_id | string | yes | Appwrite user ID of the household owner |
| team_id | string | yes | Unique Appwrite Team ID for this household |
| display_name | string | yes | Household display name |
| plan | string | yes | Initially `free`; do not invent paid tiers |
| subscription_status | string | yes | Initially `free` |
| grandfathered_free | boolean | yes | True only for the pre-commercial legacy household |
| created_at | datetime/string | yes | Server-generated timestamp |

### family-memberships
| Attribute | Type | Required | Notes |
|---|---|---:|---|
| family_id | string | yes | References families.$id |
| team_id | string | yes | Must equal the family team_id |
| user_id | string | yes | Appwrite user ID |
| phone | string | yes | Normalized 10-digit phone |
| role | string | yes | owner, admin, editor, viewer |
| active | boolean | yes | Inactive membership denies access |
| legacy_free | boolean | yes | True for every member present at migration |

### platform-admins
- Server-only allowlist of platform operator user IDs.
- Never infer platform admin rights from a household owner/admin role.
- No client read/write permission.

## Household data tables

Add required `family_id` string attribute to each table:
`family-members`, `expenses`, `monthly-accounts`, `absences`, `payments`, `extra-expenses`, `expense-folders`, `income`, `budgets`, `activity-log`, `account-purchases`, `finance-transactions`, `loan-accounts`, `finance-accounts`, `credit-cards`, `loan-payments`.

Add family/member context to `member-login-secrets`, but keep that table function-only with no client permissions. Do not return PIN hashes in API responses. Add private function-only `tenant-transactions` with `family_id`, `user_id`, `transaction_id`, and `created_at`; it binds open Appwrite transaction IDs to the authenticated tenant and caller.

## Identity and access invariants

1. Each household receives a distinct Appwrite Team; the Team ID is resolved from a server-read family record.
2. A client-supplied family ID is only a selector, never proof of authorization.
3. Every privileged request resolves exactly one active membership for (user_id, family_id); zero or duplicate matches fail closed.
4. Member create/edit/deactivate/PIN reset must verify actor and target memberships belong to the same family.
5. Login by phone must resolve an unambiguous family-bound secret. If the same phone can exist in more than one family, require a household code/selector and validate it server-side.
6. All household rows and receipt files are readable/updatable only by that household's Team. Owner-only deletes remain role constrained.
7. Browser list, search, reports, dashboard totals, backup, restore, and file access must be family scoped. Client-side filtering is insufficient.
8. Existing household and every existing member receive permanent Free grandfathering. New households start Free but are not grandfathered.

## Migration sequence (must be dry-run first)

1. Export every table and receipt file metadata; record row/file counts and stable IDs.
2. Create the legacy family and its unique Team; do not delete the existing Team.
3. Create memberships from existing Appwrite user IDs; use phone only as a verified fallback.
4. Mark legacy family `grandfathered_free=true`; mark every current membership `legacy_free=true`.
5. Assign `family_id` to all legacy household rows, preserving row IDs and all business fields.
6. Apply legacy Team permissions while validating the new family Team permissions.
7. Verify counts, IDs, membership totals, and file access before any cutover.
8. Keep a rollback export and old Team until all release gates pass.

## Release gates

- Two synthetic households cannot list/read/update/delete each other's rows.
- Receipt upload/download is isolated both ways.
- Same-household role behavior is preserved.
- Login and PIN reset cannot cross family boundaries.
- Backup/restore, dashboard aggregates, reports, and search cannot cross boundaries.
- Legacy household and every existing member remain permanently Free.
- Staging validation succeeds before requesting approval for production migration.
