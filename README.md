# SharingDock — Study Archive

Open-access, zero-PII academic study dock for sharing lecture notes, previous exam papers, lab manuals, and study updates.

- **Live web app / PWA (GitHub Pages):** https://satwik-2006.github.io/SharingDock/
- **Android APK download:** https://github.com/Satwik-2006/SharingDock/releases/latest/download/SharingDock.apk
- **Repository:** https://github.com/Satwik-2006/SharingDock

## Key Features

- **Open to Everyone:** Any valid email address can register and sign in (no domain lock by default). Set `ALLOWED_EMAIL_DOMAIN=example.edu` in `.env` if you ever want to restrict access to a specific domain.
- **Zero Personal Information Stored:**
  - Raw emails are **never persisted** in the database, sessions, or logs — only a keyed HMAC-SHA256 hash (`email_hash`) is stored (SHA-256 in static browser-local mode).
  - No names, phone numbers, roll numbers, IP addresses, or user-agents are stored.
  - Users post under an anonymous study handle (auto-generated like `Scholar-4821` or customized — emails and long digit strings are rejected).
  - Uploaded JPEG, PNG, and WebP images automatically have EXIF, GPS, XMP, IPTC, and comment metadata stripped server-side.
- **Credential Isolation:**
  - `auth_credentials` is physically separated from `accounts` and never returned in archive API responses.
  - Server mode hashes passwords with `scrypt` + per-user random salt and stores sessions as SHA-256 hashes in `HttpOnly; SameSite=Strict` cookies with CSRF header checks.
  - Static GitHub Pages mode hashes passwords with Web Crypto `PBKDF2-SHA256` (100,000 iterations) in separated IndexedDB object stores.
- **Strict Upload Ownership:** Only the original uploader can edit, attach files to, remove files from, or delete their uploads (`403 Forbidden` on the server). Others see `View only`.
- **Built-In Document Previews:** Browse by category (`Notes`, `Exam Papers`, `Lab Manuals`, `Study Info`), `My uploads`, or `Saved`, filter by department/regulation/semester, and preview PDFs, images, and text notes inline.

## Important: GitHub Pages vs. Full Multi-User Server

- **GitHub Pages (`https://satwik-2006.github.io/SharingDock/`)** serves the static frontend directly from the `gh-pages` branch using a built-in **IndexedDB + Web Crypto API browser-local engine** (`public/js/local-engine.js`). Accounts, uploads, bookmarks, and PDF previews work right in the browser, but data stays **inside each visitor's own browser** and does not sync across different users or devices.
- **Full shared multi-user mode** runs the Node.js + Express + SQLite backend on `main` (`npm start` or Docker). Deploy the included `Dockerfile` / `render.yaml` to Render, Railway, Fly.io, or Google Cloud Run when you want shared multi-user storage, true server-side credential isolation, and real email delivery.

## Run the Full Server Locally

Requires **Node.js 22.5+** (built-in `node:sqlite`, zero native compiler needed).

```bash
npm install
npm start
```

Open `http://localhost:3000`.

### Useful Commands

```bash
npm run dev    # Start with auto-reload
npm test       # Run automated security & workflow tests
```

## Connecting Cloud / Backend Later

1. Deploy `main` using `Dockerfile` or `render.yaml` (listens on `PORT=8080`, non-root `node` user).
2. Set `AUTH_PEPPER` (`openssl rand -hex 32`), `NODE_ENV=production`, `COOKIE_SECURE=true`, `TRUST_PROXY=true`, and optional `SMTP_*` variables (see `.env.example`).
3. Optional: set `ALLOWED_EMAIL_DOMAIN=example.edu` to restrict accounts to a single domain.
4. To connect a static GitHub Pages frontend to your hosted backend URL, define `window.SHARINGDOCK_API_BASE = "https://your-backend-url"` before loading `js/app.js`.

---

`built by sage`
