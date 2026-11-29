# Guled Credit Management

Guled Credit Management replaces the shared receivables spreadsheet with a sign-in web app. It runs on Python 3.10+ and SQLite, with no third-party runtime packages. The browser receives only the records allowed for the signed-in user; the server enforces the same role rules on every data request.

Project folder: `/sdcard/Guled/Guled Credit Management`

## First start

From this project folder, create the initial super-admin account once:

```sh
python3 server.py create-super-admin
```

Enter a username, full name, and password of at least 12 characters when prompted. Then start the service:

```sh
bash launch.sh
```

`bash launch.sh` detects the Wi-Fi IPv4 address and prints the URL to open. If Wi-Fi is unavailable, it starts on `http://localhost:8080`. If the sign-in page says there is no super admin yet, run the setup command above in the server terminal. The server creates `~/.local/share/guled_credit_management/guled_credit_management.sqlite3` in the private app-home directory and loads the opening sheet snapshot the first time it starts.

When Wi-Fi is available, the launcher binds only to that Wi-Fi interface. It serves HTTPS on port 8443 and HTTP on port 8080 so devices whose browser cannot load the self-signed certificate can still try the app. HTTPS is preferred. HTTP sends passwords and session cookies without encryption, so use it only on a trusted Wi-Fi network. Both URLs are limited to the Wi-Fi interface; the service does not bind to cellular or other network interfaces. The HTTPS certificate is self-signed, so the browser may show a warning.

## Access from another Wi-Fi or network

Run `bash launch-anywhere.sh` to start the app on localhost and create a temporary HTTPS link through Cloudflare Quick Tunnel. Open the `https://…trycloudflare.com` URL printed in that terminal on any device with internet access. Sign-in and the app's role-based access rules still apply. Keep the terminal session running; stop it with Ctrl+C. The quick URL is temporary and changes after a restart. This mode is for testing; a permanent address requires a configured named tunnel and domain. The device running Guled Credit Management must stay powered on and connected to the internet.

For a certificate trusted by staff devices, provide your certificate and private key when starting the service:

```sh
GCM_HOST=<Wi-Fi-IP> GCM_PORT=8443 GCM_TLS_CERT=/path/to/cert.pem GCM_TLS_KEY=/path/to/key.pem python3 server.py
```

The server refuses non-local HTTP connections unless the Wi-Fi launcher explicitly enables the HTTP test listener. Do not forward either app port from the router to the internet.

## Roles and data access

| Role | Access |
| --- | --- |
| Super Admin | All business records, users, settings, and role assignment; the only role that can create or manage admin accounts. |
| Admin | All business records, settings, and team user management; cannot create, edit, or disable admin accounts. |
| Supervisor | Overview of assigned delivery routes, the DSRs assigned to those routes, and their customers, receivables, and payments. Admin policy can grant limited edits. |
| Delivery Man | Assigned delivery profile, its assigned DSRs, and their route/customer/receivable/payment data. Delivers orders and records money collected or returned goods. |
| DSR Salesman | Own DSR profile and assigned route, customers, receivables, and statements. Records customer orders; delivery staff record collections. Admin policy can grant limited edits. |
| Customer | Private portal for the linked customer profile, with its own account details, statement, balances, orders, collections, and returned goods. |

Create and manage logins from **User Management**. Link each DSR, delivery, or customer login to an existing profile. Assign delivery routes to DSRs first, then assign one or more delivery men to each supervisor. New users receive a temporary password and must replace it at first sign-in. Disabled accounts cannot sign in; profile, password, role, or team changes expire the affected user's active sessions.

Admins can manage operational profiles and records. Only a super admin can promote or change admin accounts. The app prevents disabling or demoting the last active super admin.

## Opening data and backups

The bundled CREDITS Google Sheet export is an opening snapshot dated 2026-11-23. The ledger contains 454 receivables for 430 named customers, 26 DSRs, and 14 delivery profiles. Eight named rows with zero debt are kept in the customer directory without creating zero-value receivables. Every opening receivable is posted with the opening date of 2026-11-23. The sheet's `TAREHE` is preserved separately as its source date; it is not treated as a due date. Rows with no customer name are kept in the protected seed metadata for review and are not shown as fake or unknown customers. Seven rows under Ezra with a blank DSR header are linked to Juma, the only DSR assigned to Ezra. Summary rows and off-table cells are excluded, including the two separate values on the `RAMA & ALAN` sheet. The workbook is not connected for ongoing sync.

Three nameless rows remain outside the live ledger: two blank-customer credit rows on Iddy Kiegezo (payments of 30,000 and 1,580,000 with negative balances) and one blank-customer Nassoro receivable (debt 328,900, paid 241,889, balance 87,011). Add their customer names before importing them. One named row in Frank has no debt or paid value but lists a balance of 11,659; its opening debt amount is set to 11,659 so the ledger row reconciles. The Elisha row for Aziza Min has debt 460,800, paid 226,800, and source balance 200,000, a 34,000 difference; the stated source balance is preserved.

The first server start imports the snapshot into SQLite. **Settings → Load Opening Sheet Snapshot** replaces the ledger with that snapshot and clears payment history; it leaves users and supervisor assignments in place. Settings can also download a JSON backup of business records before restoring, reloading, or clearing the ledger. Keep a backup somewhere outside the project folder.

The JSON export does not include user accounts or supervisor team assignments. To back up those controls too, stop the service and copy `~/.local/share/guled_credit_management/guled_credit_management.sqlite3` to a secure location. Protect that file and its backups as confidential account data. Set `GCM_DB` if the device uses a different private storage path.

Old browser-only records do not move to the server automatically. Export a JSON backup from the old app, sign in as an administrator, and use **Settings → Restore JSON** to bring those records into the server database. The initial server snapshot will be replaced for each section present in that backup.

## Features

- Role-scoped dashboard and records with server-side authorization
- Customer, DSR, delivery, supervisor, admin, and super-admin accounts with profile linking and role-scoped pages
- Admin-configurable pages and menus by role, with server checks for restricted admin screens and actions
- Per-role and per-user receivable edit permissions, edit windows, and report-history limits
- Customer, DSR, and delivery statements with date filters, running balances, CSV export, and print-to-PDF
- Delivery workflow tracks awaiting delivery, out for delivery, delivered, partial delivery, and returns to warehouse; each update records its actor and time
- Delivery collection workflow for cash/payment methods and returned goods; return quantity, reason, value, and collector are recorded separately
- Admin audit trail with record field changes and before/after values, login failures, access denials, password resets, deletes, restores, and high-impact alerts
- Online/last-seen account activity in User Management
- Supervisor delivery-team assignment with DSR visibility derived from route assignments
- Receivables, payment and return history, aging, customer, DSR, delivery, and business-profile views
- Receivables require a named customer and a DSR-to-delivery assignment; the server rejects blank or placeholder customer links
- CSV import/export and JSON backup/restore controls for administrators
- Duplicate spelling review, aliases, customer cleanup indicators, and a reversible merge confirmation
- Responsive phone navigation, swipe-from-edge menu gesture, theme, accent, font, text size, table density, table text size, sticky header, striped rows, content width, and keyboard search (`Ctrl+K`)

The application stores SQLite outside the project folder by default. Treat the database and its backups as confidential business and account records. The server blocks direct web access to its database and bundled opening-data files.

## Free cloud deployment (always-on, no custom domain needed)

The app is a single Python file with no dependencies (stdlib only) plus static
assets, and stores everything in SQLite. Docker + `render.yaml` are included.

**Recommended free host: Render (Docker, free plan)** — your team's phones poll
`/api/session` every 60 seconds, which keeps the free instance awake during work
hours.

### One-time setup
1. Push this repo to a **private** GitHub repo.
2. Create a fine-grained GitHub PAT (Settings → Developer settings → Fine-grained
   tokens): Repository access → your repo; Permissions → **Contents: Read and write**.
3. Render → New → Web Service → connect the repo (Docker is auto-detected).
4. Set the env vars from `render.yaml`:
   - `GCM_BACKUP_REPO` = `yourname/guled-credit-management`
   - `GCM_BACKUP_TOKEN` = the PAT (backups are pushed every 5 minutes after changes)
   - `GCM_SEED_URL` = `https://api.github.com/repos/yourname/guled-credit-management/contents/backups/guled_backup.json`
   - `GCM_SEED_TOKEN` = the same PAT (restores data on boot if the disk was wiped)
5. First deploy: create the admin on the server shell —
   Render shell: `python3 server.py create-super-admin`
   (or restore an existing backup into a fresh DB via Settings → Restore JSON,
   downloaded earlier from your old server).

### Why the GitHub backup matters
Free hosts wipe the disk on every deploy. The server keeps a live JSON backup of
business data in your private repo and restores it automatically on boot, so your
ledger survives restarts and redeploys. Download a manual JSON backup from
Settings → Data Management before big changes.

### Other free options
- **Koyeb / Hugging Face Spaces (Docker)**: same Dockerfile works; set the same env vars.
- **Oracle Cloud Always Free**: a real VM with persistent disk — best long-term
  home if you can sign up with a card; run with Caddy for automatic HTTPS.
