# Home Hisab commercial multi-tenant rollout

## Safety rules
- Work on `commercial-multitenant`; do not deploy this branch to the live Worker.
- Do not alter production Appwrite rows, permissions, memberships, or the legacy team during development.
- Back up production data and receipt objects before any migration.
- Require an explicit owner approval before merging, migrating, or deploying.

## Product rules
- One shared Home Hisab application serves many independent households.
- Every household is a tenant; each tenant's members share only that tenant's authorized data.
- Existing household and all its existing members receive permanent grandfathered Free access.
- New households start on the Free plan. Do not invent plan prices or limits; obtain owner approval before enabling paid billing.
- The app owner needs a separate platform-admin view for customer, plan, subscription, and payment administration. Household admins must never become platform admins.

## Current architecture facts
- Appwrite project: `home-hisab-2026`; database: `home-hisab-db`; receipt bucket: `home-hisab-receipts`.
- Current browser runtime uses a single hard-coded Appwrite Team ID, `home-hisab-family`, for row and file access.
- The member-admin Function also hard-codes that Team for membership checks and member creation/reset.
- Current tables include family-members, expenses, monthly-accounts, absences, payments, extra-expenses, expense-folders, income, budgets, activity-log, account-purchases, finance-transactions, loan-accounts, finance-accounts, credit-cards, member-login-secrets, and loan-payments.
- Current repo does not contain Android Gradle source; the previously built Android release artifacts are kept separately in the user's Library.

## Target tenant model
- Create a tenant/family record with owner user ID, display name, plan, subscription state, and legacy-free marker.
- Create one Appwrite Team per household and a server-managed membership mapping between Appwrite user IDs, tenant IDs, team IDs, and household roles.
- Add a tenant/family identifier to every household-owned data row. Keep PIN hashes and login secrets server-only.
- Apply tenant Team permissions to each row and receipt file. Derive tenant/team identity from authenticated membership on the server; never trust a client-supplied tenant ID.
- Scope every list, report, search, dashboard aggregate, backup, restore, export, and receipt operation to the active tenant.
- Keep platform administration separate from household membership and enforce it server-side.

## Legacy migration
1. Export all TablesDB rows and receipt file metadata/objects; record counts and checksums.
2. Create exactly one legacy tenant for the existing household.
3. Map existing users by Appwrite user ID first, then verified phone number; preserve PINs, sessions where possible, row IDs, and receipt IDs.
4. Attach every existing row and receipt to the legacy tenant/team without changing business data.
5. Mark the legacy tenant and all existing household members as permanently grandfathered Free.
6. Keep the old Team and old permissions available for rollback until verification is complete.
7. Verify counts, access, login, and backups before any production cutover.

## Required tests before release
- Tenant A cannot list/read/update/delete Tenant B rows; Tenant B cannot access Tenant A.
- Members of the same household can access only what their household role allows.
- A household owner cannot administer another household or the platform.
- Receipt upload, preview, download, and deletion are tenant-isolated.
- Reports, dashboards, search, exports, backups, and restores are tenant-scoped.
- PIN login, lockout, member creation, deactivation, and reset cannot cross tenants.
- Existing users retain access and are never prompted to pay.
- Test rollback from a clean backup in a non-production environment.

## Google Play release track
- Android application ID found in the existing signed bundle: `com.homehisab.family`.
- Existing release artifacts are present in the user's Library: `app-release.aab` and `app-release.apk`; a signing keystore is also present there. Never replace or regenerate that key without an explicit, verified recovery plan.
- The GitHub repository currently has no Android Gradle project, so a reproducible Android build pipeline must be recovered or added before future app updates.
- Inspect the existing Play Console listing, package ownership, signing configuration, version code, policy declarations, screenshots, privacy policy, and testing-track status before uploading.
- First release/update should go to an internal testing track. Do not submit production rollout without owner approval.
- Since the Android wrapper loads the live website, keep the web deployment compatible with the installed app and test login, session, file upload, navigation, and offline/error states on real devices.

## Work log
- 2026-12-28: Confirmed the `commercial-multitenant` branch exists and currently points to the same starting application commit as the legacy codebase.
- 2026-12-28: Confirmed the branch contains no Android Gradle project files.
- 2026-12-28: Inspected the stored release AAB/APK; the AAB is signed and identifies package `com.homehisab.family`.
- No production data, production permissions, or live Worker deployments have been changed.
