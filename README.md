# SharingDock — MLRITM Study Archive

A private, zero-PII academic study dock built exclusively for **Marri Laxman Reddy Institute of Technology and Management (MLRITM)** students to share lecture notes, previous exam papers, lab manuals, and study updates.

## Key Features

- **MLRITM-Only Access (`@mlritm.ac.in`):** Registration, login, verification resend, and password reset all strictly require an exact `@mlritm.ac.in` domain on the server. Lookalike domains, subdomains, and external email providers are rejected.
- **Zero Personal Information Stored:**
  - Raw `@mlritm.ac.in` emails are **never persisted** in the database, sessions, or logs — only a keyed HMAC-SHA256 hash (`email_hash`) is stored for account uniqueness and login lookup.
  - No names, phone numbers, roll numbers, hall-ticket numbers, IP addresses, or user-agents are stored.
  - Users post under an anonymous study handle (auto-generated like `Scholar-4821` or customized — emails and long digit strings are blocked).
  - EXIF, GPS, XMP, IPTC, and text/comment metadata are automatically stripped server-side from uploaded JPEG, PNG, and WebP images.
- **Credential Isolation:**
  - `auth_credentials` is physically separated from `accounts` and never joined or returned in public/archive API responses.
  - Passwords are hashed with Node `crypto.scrypt` + random per-user salt and verified with `crypto.timingSafeEqual`.
  - Session tokens are stored only as SHA-256 hashes and delivered in `HttpOnly; SameSite=Strict` cookies.
  - Mutating API requests require the `X-Requested-With: SharingDock` CSRF header and same-origin validation.
- **Strict Upload Ownership:**
  - Every `PATCH`, `DELETE`, file-attach, and file-removal route checks `owner_id === req.user.id` on the server and returns `403 Forbidden` for other users.
  - Archive responses expose only `ownerAlias` and `isOwner` — never internal user IDs or credentials.
- **Built-In Document Previews & Filters:**
  - Browse by category (`Notes`, `Exam Papers`, `Lab Manuals`, `Study Info`), `My uploads`, or `Saved`.
  - Filter by department, regulation (`R24`, `R22`, `R18`), semester, subject code, or keyword search.
  - Upload up to 5 validated files per post (PDF, PNG/JPG/WebP, Word, PPT, Excel, TXT/MD/CSV — max 20 MB each; HTML/SVG disallowed; magic-byte verified) plus inline PDF, image, and text previews.
- **Password Reset, Change Password, & Account Deletion:** Self-only controls revoke prior sessions on password change/reset and wipe all uploaded files on account deletion.

## Run Locally

Requires **Node.js 22.5+** (uses the built-in `node:sqlite` module — no native compiler needed).

```bash
npm install
npm start
```

Open `http://localhost:3000`.

- In local mode (when `SMTP_HOST` is unset), after registering or requesting a password reset, a one-time **Local preview mode** link appears right in the card so you can verify and test immediately without SMTP credentials.
- On first startup, SharingDock automatically seeds a small set of sample MLRITM study documents (owned by a non-loginable `MLR-Archive` system account). Set `SKIP_AUTO_SEED=true` to start with an empty archive.

### Useful Commands

```bash
npm run dev    # Start with --watch auto-reload
npm test       # Run automated security & workflow tests
npm run seed   # Seed sample MLRITM archive resources manually
```

## Connecting Google Cloud Later

SharingDock is structured so local adapters can be swapped for cloud services without rewriting application logic:

1. **Environment & Secrets:** Copy `.env.example` to environment variables in Cloud Run / Secret Manager. Always set a strong `AUTH_PEPPER` (`openssl rand -hex 32`), `NODE_ENV=production`, `COOKIE_SECURE=true`, `TRUST_PROXY=true`, and `APP_ORIGIN=https://<your-domain>`.
2. **Container:** A production `Dockerfile` is included for Cloud Run (`PORT=8080`, non-root `node` user).
3. **Email Delivery:** Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` to switch automatically from local preview links to real `@mlritm.ac.in` verification and reset emails.
4. **Database & File Storage:**
   - Replace `server/storage.js` (currently UUID local files in `data/uploads/`) with Google Cloud Storage (`@google-cloud/storage`).
   - Replace `server/db.js` (currently SQLite in `data/sharingdock.sqlite`) with Firestore or Cloud SQL (PostgreSQL) while preserving the separated `accounts` and `auth_credentials` collections/tables.

---

`built by sage`
