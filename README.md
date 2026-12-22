# Home Hisab

A Hindi-first household income and expense manager, kept separate from Bombay Selection House ERP.

## Project separation
- Appwrite project: `home-hisab-2026`
- Database: `home-hisab-db`
- Receipts bucket: `home-hisab-receipts`
- Appwrite Site: `home-hisab-web`

Do not point this application at the Bombay Selection House ERP Appwrite project or reuse ERP credentials/configuration.

## Source files
- `index.html` — application shell and Appwrite SDK loader
- `app.js` — runtime loader for the application logic
- `app.js.gz.b64` — gzip-compressed application source payload (decoded in the browser using the Compression Streams API)
- `styles.css` — responsive UI

## Current modules
- Dashboard and monthly overview
- Daily household expenses and income
- Custom expense folders and budgets
- Milk/fodder supplier accounts, purchases, absences, payments and balances
- Supplier-specific billing mode and billing-cycle fields
- Finance accounts and transaction basics
- Credit-card and loan account basics
- Manual backup/restore and print reporting

## Known limitations — do not treat these as finished
- Separate secure family-member login and server-enforced role permissions are not complete; client-side profile controls are not a security boundary.
- Billing-cycle finalization/locking and immutable historical bill snapshots need end-to-end verification before production use.
- Bank reconciliation, transfers, CSV import, complete credit-card statement/payment lifecycle and full loan amortization are not complete.
- Receipt OCR is not implemented.
- Verify all Appwrite table/column statuses and permissions before production use.

## Local checks
The application source payload was checked locally by decoding the gzip/base64 file and running `node --check` on the recovered JavaScript. The runtime requires a modern browser with `DecompressionStream` support. Serve this directory using a local static HTTP server for browser testing.

## Appwrite Site deployment settings
- Site ID: `home-hisab-web`
- Framework: `other`
- Build runtime: `node-26`
- Build command: `mkdir -p dist && cp index.html app.js styles.css dist/`
- Output directory: `dist`
- Fallback file: `index.html`

Create a `.tar.gz` containing the source files at the root for Appwrite manual deployment, or connect this repository to Appwrite Git deployments after the repository is created.
