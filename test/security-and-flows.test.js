import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { loadConfig } from '../server/config.js';
import { openDatabase } from '../server/db.js';
import { createLocalStorage } from '../server/storage.js';
import { createMailer } from '../server/mailer.js';
import { createApp } from '../server/app.js';

function createMinimalPdf(label = 'Test PDF') {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>endobj\n% ${label}\n%%EOF\n`,
    'utf8'
  );
}

function createJpegWithExif(secretText) {
  const soi = Buffer.from([0xff, 0xd8]);
  const payload = Buffer.from(`Exif\0\0GPS:${secretText}`, 'ascii');
  const app1 = Buffer.alloc(4 + payload.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(payload.length + 2, 2);
  payload.copy(app1, 4);

  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xaa, 0xbb]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app1, sos, eoi]);
}

class ClientSession {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookie = '';
  }

  async req(urlPath, { method = 'GET', json, body, csrf = true } = {}) {
    const headers = {};
    if (this.cookie) headers.Cookie = this.cookie;
    if (csrf && method !== 'GET' && method !== 'HEAD') {
      headers['X-Requested-With'] = 'SharingDock';
    }
    let reqBody = body;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      reqBody = JSON.stringify(json);
    }
    const res = await fetch(`${this.baseUrl}${urlPath}`, { method, headers, body: reqBody });
    const setCookie = res.headers.getSetCookie?.() || [];
    for (const c of setCookie) {
      const pair = c.split(';')[0];
      if (pair.startsWith('sd_session=')) {
        const val = pair.slice('sd_session='.length);
        this.cookie = val ? pair : '';
      }
    }
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, headers: res.headers, data };
  }
}

describe('SharingDock security & functional flows', () => {
  let tmpDir;
  let db;
  let server;
  let baseUrl;
  let storage;
  let config;

  let studentA;
  let studentB;
  let uploadedResourceId;
  let uploadedPdfFileId;
  let uploadedJpegStorageKey;

  const emailA = 'student.alpha@mlritm.ac.in';
  const emailB = 'student.beta@mlritm.ac.in';
  const passA = 'CampusStudy2026';
  const passB = 'NotesDock2026';

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharingdock-test-'));
    config = {
      ...loadConfig({
        DATA_DIR: tmpDir,
        NODE_ENV: 'development',
        COOKIE_SECURE: 'false',
        REQUIRE_EMAIL_VERIFICATION: 'true',
        DEV_PREVIEW_LINKS: 'true',
      }),
      disableRateLimit: true,
    };
    db = openDatabase(config.dbPath);
    storage = createLocalStorage(config.uploadDir);
    const mailer = createMailer(config);
    const app = createApp({ config, db, storage, mailer });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    studentA = new ClientSession(baseUrl);
    studentB = new ClientSession(baseUrl);
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks unauthenticated access to archive and files', async () => {
    const anon = new ClientSession(baseUrl);
    assert.equal((await anon.req('/api/resources')).status, 401);
    assert.equal((await anon.req('/api/files/nonexistent')).status, 401);
    const meAnon = await anon.req('/api/auth/me');
    assert.equal(meAnon.status, 200);
    assert.equal(meAnon.data.authenticated, false);
    assert.equal(meAnon.data.user, null);
    assert.equal((await anon.req('/api/users')).status, 404);
  });

  it('enforces CSRF header on mutating requests', async () => {
    const anon = new ClientSession(baseUrl);
    const res = await anon.req('/api/auth/login', {
      method: 'POST',
      json: { email: emailA, password: passA },
      csrf: false,
    });
    assert.equal(res.status, 403);
  });

  it('rejects non-MLRITM email domains on both register and login', async () => {
    const blockedEmails = [
      'outsider@gmail.com',
      'user@mlrit.ac.in',
      'spoof@sub.mlritm.ac.in',
      'spoof@mlritm.ac.in.evil.com',
      'bad@@mlritm.ac.in',
      'no-domain',
    ];
    for (const bad of blockedEmails) {
      const reg = await studentA.req('/api/auth/register', {
        method: 'POST',
        json: { email: bad, password: passA },
      });
      assert.equal(reg.status, 403, `register should reject ${bad}`);

      const login = await studentA.req('/api/auth/login', {
        method: 'POST',
        json: { email: bad, password: passA },
      });
      assert.equal(login.status, 403, `login should reject ${bad}`);
    }
  });

  it('blocks personal info patterns in anonymous study handles', async () => {
    const withEmail = await studentA.req('/api/auth/register', {
      method: 'POST',
      json: { email: emailA, password: passA, alias: 'bob@mlritm.ac.in' },
    });
    assert.equal(withEmail.status, 400);

    const withPhone = await studentA.req('/api/auth/register', {
      method: 'POST',
      json: { email: emailA, password: passA, alias: '9876543210' },
    });
    assert.equal(withPhone.status, 400);
  });

  it('requires email verification and stores ZERO raw emails in SQLite', async () => {
    const regA = await studentA.req('/api/auth/register', {
      method: 'POST',
      json: { email: emailA, password: passA, alias: 'AlgoPeer' },
    });
    assert.equal(regA.status, 201);
    assert.ok(regA.data.devPreviewUrl);

    // Unverified account cannot log in.
    const blockedLogin = await studentA.req('/api/auth/login', {
      method: 'POST',
      json: { email: emailA, password: passA },
    });
    assert.equal(blockedLogin.status, 403);
    assert.equal(blockedLogin.data.needsVerification, true);

    // Verify token from preview URL.
    const verifyTokenA = decodeURIComponent(regA.data.devPreviewUrl.split('#verify=')[1]);
    const verified = await studentA.req('/api/auth/verify', {
      method: 'POST',
      json: { token: verifyTokenA },
    });
    assert.equal(verified.status, 200);

    // Now login works and returns HttpOnly SameSite=Strict cookie with zero credential leak.
    const loginA = await studentA.req('/api/auth/login', {
      method: 'POST',
      json: { email: emailA, password: passA },
    });
    assert.equal(loginA.status, 200);
    const setCookieHeader = loginA.headers.get('set-cookie') || '';
    assert.match(setCookieHeader, /HttpOnly/i);
    assert.match(setCookieHeader, /SameSite=Strict/i);
    assert.equal(loginA.data.user.alias, 'AlgoPeer');
    assert.equal(loginA.data.user.email, undefined);
    assert.equal(loginA.data.user.email_hash, undefined);
    assert.equal(loginA.data.user.password_hash, undefined);

    // Register & verify Student B
    const regB = await studentB.req('/api/auth/register', {
      method: 'POST',
      json: { email: emailB, password: passB, alias: 'NoteSeeker' },
    });
    assert.equal(regB.status, 201);
    const verifyTokenB = decodeURIComponent(regB.data.devPreviewUrl.split('#verify=')[1]);
    await studentB.req('/api/auth/verify', { method: 'POST', json: { token: verifyTokenB } });
    assert.equal(
      (await studentB.req('/api/auth/login', { method: 'POST', json: { email: emailB, password: passB } })).status,
      200
    );

    // Prove raw emails do NOT appear anywhere in the SQLite file on disk.
    const dbBytes = fs.readFileSync(config.dbPath);
    assert.equal(dbBytes.includes(Buffer.from(emailA)), false);
    assert.equal(dbBytes.includes(Buffer.from(emailB)), false);
  });

  it('rejects spoofed PDFs and SVG uploads, and strips EXIF GPS from JPEGs', async () => {
    const fakePdfFd = new FormData();
    fakePdfFd.append('title', 'Spoofed File');
    fakePdfFd.append('category', 'notes');
    fakePdfFd.append('department', 'CSE');
    fakePdfFd.append('regulation', 'R22');
    fakePdfFd.append('semester', '4');
    fakePdfFd.append(
      'files',
      new Blob(['<script>alert(1)</script>'], { type: 'application/pdf' }),
      'evil.pdf'
    );
    assert.equal((await studentA.req('/api/resources', { method: 'POST', body: fakePdfFd })).status, 400);

    const svgFd = new FormData();
    svgFd.append('title', 'SVG Test');
    svgFd.append('category', 'notes');
    svgFd.append('department', 'CSE');
    svgFd.append('regulation', 'R22');
    svgFd.append('semester', '4');
    svgFd.append('files', new Blob(['<svg></svg>'], { type: 'image/svg+xml' }), 'xss.svg');
    assert.equal((await studentA.req('/api/resources', { method: 'POST', body: svgFd })).status, 400);

    const exifSecret = 'LAT17.56_LON78.42_SECRET';
    const okFd = new FormData();
    okFd.append('title', 'DBMS Unit 4 Notes');
    okFd.append('category', 'notes');
    okFd.append('department', 'CSE');
    okFd.append('regulation', 'R22');
    okFd.append('semester', '4');
    okFd.append('subjectCode', 'CS403PC');
    okFd.append('description', 'Transactions and concurrency control.');
    okFd.append('files', new Blob([createMinimalPdf('DBMS')], { type: 'application/pdf' }), 'dbms.pdf');
    okFd.append('files', new Blob([createJpegWithExif(exifSecret)], { type: 'image/jpeg' }), 'board.jpg');

    const created = await studentA.req('/api/resources', { method: 'POST', body: okFd });
    assert.equal(created.status, 201);
    const item = created.data.item;
    uploadedResourceId = item.id;
    assert.equal(item.isOwner, true);
    assert.equal(item.owner_id, undefined);
    assert.equal(item.files.length, 2);

    const pdfFile = item.files.find((f) => f.ext === '.pdf');
    const jpgFile = item.files.find((f) => f.ext === '.jpg');
    uploadedPdfFileId = pdfFile.id;
    assert.equal(jpgFile.metadataStripped, true);

    // Check file on disk no longer contains GPS/EXIF payload.
    const row = db.prepare('SELECT storage_key FROM resource_files WHERE id = ?').get(jpgFile.id);
    uploadedJpegStorageKey = row.storage_key;
    const savedJpg = fs.readFileSync(path.join(config.uploadDir, uploadedJpegStorageKey));
    assert.equal(savedJpg.includes(Buffer.from(exifSecret)), false);

    // Check secure download headers.
    const dl = await studentB.req(`/api/files/${uploadedPdfFileId}`);
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
    assert.match(dl.headers.get('cache-control') || '', /no-store/i);
  });

  it('prevents User B from editing, adding files to, removing files from, or deleting User A uploads', async () => {
    const listB = await studentB.req('/api/resources');
    assert.equal(listB.status, 200);
    const itemB = listB.data.items.find((r) => r.id === uploadedResourceId);
    assert.ok(itemB);
    assert.equal(itemB.isOwner, false);
    assert.equal(itemB.ownerAlias, 'AlgoPeer');
    assert.equal(itemB.owner_id, undefined);
    assert.equal(itemB.email, undefined);
    assert.equal(itemB.password_hash, undefined);

    // Edit blocked
    const editAttempt = await studentB.req(`/api/resources/${uploadedResourceId}`, {
      method: 'PATCH',
      json: { title: 'Hacked Title' },
    });
    assert.equal(editAttempt.status, 403);

    // File attach blocked
    const fd = new FormData();
    fd.append('files', new Blob([createMinimalPdf('Inject')], { type: 'application/pdf' }), 'inject.pdf');
    assert.equal(
      (await studentB.req(`/api/resources/${uploadedResourceId}/files`, { method: 'POST', body: fd })).status,
      403
    );

    // File remove blocked
    assert.equal(
      (await studentB.req(`/api/resources/${uploadedResourceId}/files/${uploadedPdfFileId}`, { method: 'DELETE' })).status,
      403
    );

    // Resource delete blocked
    assert.equal(
      (await studentB.req(`/api/resources/${uploadedResourceId}`, { method: 'DELETE' })).status,
      403
    );

    // Owner CAN edit and delete
    const ownerEdit = await studentA.req(`/api/resources/${uploadedResourceId}`, {
      method: 'PATCH',
      json: { title: 'DBMS Unit 4 Updated Notes' },
    });
    assert.equal(ownerEdit.status, 200);
    assert.equal(ownerEdit.data.item.title, 'DBMS Unit 4 Updated Notes');

    // User B can bookmark and upvote without edit rights
    const bm = await studentB.req(`/api/resources/${uploadedResourceId}/bookmark`, { method: 'POST', json: {} });
    assert.equal(bm.data.isSaved, true);
    const up = await studentB.req(`/api/resources/${uploadedResourceId}/helpful`, { method: 'POST', json: {} });
    assert.equal(up.data.helpfulCount, 1);

    // Owner deletes resource; files removed from disk
    const ownerDel = await studentA.req(`/api/resources/${uploadedResourceId}`, { method: 'DELETE' });
    assert.equal(ownerDel.status, 200);
    assert.equal(fs.existsSync(path.join(config.uploadDir, uploadedJpegStorageKey)), false);
  });

  it('revokes sessions on password reset and wipes user data on account delete', async () => {
    const forgot = await studentA.req('/api/auth/forgot-password', {
      method: 'POST',
      json: { email: emailA },
    });
    assert.equal(forgot.status, 200);
    const resetToken = decodeURIComponent(forgot.data.devPreviewUrl.split('#reset=')[1]);
    const reset = await studentA.req('/api/auth/reset-password', {
      method: 'POST',
      json: { token: resetToken, password: 'NewCampusPassword99' },
    });
    assert.equal(reset.status, 200);

    // Prior session must be invalidated
    const afterReset = await studentA.req('/api/auth/me');
    assert.equal(afterReset.status, 200);
    assert.equal(afterReset.data.user, null);

    // Sign in with new password and delete account
    assert.equal(
      (await studentA.req('/api/auth/login', {
        method: 'POST',
        json: { email: emailA, password: 'NewCampusPassword99' },
      })).status,
      200
    );
    assert.equal(
      (await studentA.req('/api/account', {
        method: 'DELETE',
        json: { password: 'NewCampusPassword99' },
      })).status,
      200
    );
    const afterDelete = await studentA.req('/api/auth/me');
    assert.equal(afterDelete.status, 200);
    assert.equal(afterDelete.data.user, null);
  });
});
