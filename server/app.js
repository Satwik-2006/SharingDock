import crypto from 'node:crypto';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import { ACADEMIC_OPTIONS, ROOT_DIR } from './config.js';
import {
  clearSessionCookie,
  createSession,
  deleteAllSessionsForUser,
  deleteSession,
  generateOpaqueToken,
  getUserBySessionToken,
  hashEmail,
  hashPassword,
  hashToken,
  resolveStudyAlias,
  setSessionCookie,
  validateCollegeEmail,
  validatePasswordStrength,
  verifyPassword,
} from './auth.js';
import {
  INLINE_SAFE_EXTS,
  sanitizeExternalUrl,
  validateAndSanitizeFile,
} from './sanitize.js';

const CATEGORY_VALUES = new Set(ACADEMIC_OPTIONS.categories.map((c) => c.value));
const DEPARTMENT_VALUES = new Set(ACADEMIC_OPTIONS.departments);
const REGULATION_VALUES = new Set(ACADEMIC_OPTIONS.regulations);
const EXAM_TYPE_VALUES = new Set(['', ...ACADEMIC_OPTIONS.examTypes]);

// Pre-computed dummy scrypt hash so login timing stays uniform for missing accounts.
const DUMMY_PASSWORD_HASH =
  'scrypt$16384$8$1$00000000000000000000000000000000$' + '0'.repeat(128);

export function createApp({ config, db, storage, mailer }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) {
    app.set('trust proxy', 1);
  }

  // Security headers with CSP tailored for our zero-inline-script app and Google Fonts.
  app.use(
    helmet({
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'blob:', 'data:'],
          connectSrc: ["'self'"],
          frameSrc: ["'self'"],
          frameAncestors: ["'self'"],
          objectSrc: ["'self'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      referrerPolicy: { policy: 'no-referrer' },
    })
  );

  app.use(express.json({ limit: '256kb' }));
  app.use(cookieParser());

  // Rate limiters (relaxed when explicitly disabled in automated unit tests via config.disableRateLimit).
  const authLimiter = config.disableRateLimit
    ? (_req, _res, next) => next()
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 40,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Too many requests. Please wait a few minutes and try again.' },
      });

  const apiLimiter = config.disableRateLimit
    ? (_req, _res, next) => next()
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 400,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Rate limit exceeded. Please slow down and try again.' },
      });

  app.use('/api', apiLimiter);

  // CSRF defense for all mutating API requests.
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return next();
    }
    if (req.get('x-requested-with') !== 'SharingDock') {
      return res.status(403).json({ error: 'Missing required security header.' });
    }
    const origin = req.get('origin');
    if (origin) {
      try {
        const originUrl = new URL(origin);
        const host = req.get('host');
        const expectedOrigin = config.appOrigin ? new URL(config.appOrigin).origin : null;
        if (originUrl.host !== host && (!expectedOrigin || originUrl.origin !== expectedOrigin)) {
          return res.status(403).json({ error: 'Cross-origin request blocked.' });
        }
      } catch {
        return res.status(403).json({ error: 'Invalid origin header.' });
      }
    }
    return next();
  });

  // Multer memory storage so files are strictly validated and EXIF-stripped before writing to disk.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxFileSizeBytes,
      files: config.maxFilesPerResource,
      fields: 30,
      fieldSize: 200 * 1024,
    },
  });

  function handleUpload(req, res, next) {
    upload.array('files', config.maxFilesPerResource)(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({
            error: `Each file must be ${Math.round(config.maxFileSizeBytes / (1024 * 1024))} MB or smaller.`,
          });
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          return res.status(400).json({
            error: `You can attach up to ${config.maxFilesPerResource} files per resource.`,
          });
        }
      }
      return res.status(400).json({ error: 'Could not process uploaded files.' });
    });
  }

  function resolveBaseOrigin(req) {
    if (config.appOrigin) return config.appOrigin;
    return `${req.protocol}://${req.get('host')}`;
  }

  const emailDesc = config.allowedDomain ? `@${config.allowedDomain} ` : '';

  function requireAuth(req, res, next) {
    const token = req.cookies?.[config.cookieName];
    const user = getUserBySessionToken(db, token);
    if (!user) {
      return res.status(401).json({ error: `Please sign in with your ${emailDesc}account.` });
    }
    req.user = user;
    req.sessionToken = token;
    return next();
  }

  function formatResourceRow(row, currentUserId, filesMap, savedSet, helpfulSet) {
    return {
      id: row.id,
      title: row.title,
      category: row.category,
      department: row.department,
      regulation: row.regulation,
      semester: row.semester,
      subjectCode: row.subject_code,
      subjectName: row.subject_name,
      examType: row.exam_type,
      examYear: row.exam_year,
      description: row.description,
      bodyText: row.body_text,
      externalUrl: row.external_url,
      helpfulCount: row.helpful_count,
      isHelpful: helpfulSet.has(row.id),
      isSaved: savedSet.has(row.id),
      ownerAlias: row.owner_alias,
      isOwner: row.owner_id === currentUserId,
      files: (filesMap.get(row.id) || []).map((f) => ({
        id: f.id,
        displayName: f.display_name,
        mimeType: f.mime_type,
        ext: f.ext,
        sizeBytes: f.size_bytes,
        metadataStripped: Boolean(f.metadata_stripped),
        canInlinePreview: INLINE_SAFE_EXTS.has(f.ext),
        createdAt: f.created_at,
      })),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function loadResourcesMeta(resourceIds, currentUserId) {
    const filesMap = new Map();
    const savedSet = new Set();
    const helpfulSet = new Set();
    if (resourceIds.length === 0) return { filesMap, savedSet, helpfulSet };

    const placeholders = resourceIds.map(() => '?').join(',');
    const fileRows = db
      .prepare(
        `SELECT id, resource_id, display_name, mime_type, ext, size_bytes, metadata_stripped, created_at
         FROM resource_files
         WHERE resource_id IN (${placeholders})
         ORDER BY created_at ASC`
      )
      .all(...resourceIds);

    for (const f of fileRows) {
      if (!filesMap.has(f.resource_id)) filesMap.set(f.resource_id, []);
      filesMap.get(f.resource_id).push(f);
    }

    const savedRows = db
      .prepare(
        `SELECT resource_id FROM bookmarks
         WHERE user_id = ? AND resource_id IN (${placeholders})`
      )
      .all(currentUserId, ...resourceIds);
    for (const s of savedRows) savedSet.add(s.resource_id);

    const helpfulRows = db
      .prepare(
        `SELECT resource_id FROM helpful_votes
         WHERE user_id = ? AND resource_id IN (${placeholders})`
      )
      .all(currentUserId, ...resourceIds);
    for (const h of helpfulRows) helpfulSet.add(h.resource_id);

    return { filesMap, savedSet, helpfulSet };
  }

  function validateResourceFields(body, { partial = false } = {}) {
    const out = {};

    if (!partial || body.title !== undefined) {
      const title = String(body.title || '').trim();
      if (title.length < 3 || title.length > 140) {
        return { ok: false, error: 'Title must be between 3 and 140 characters.' };
      }
      out.title = title;
    }

    if (!partial || body.category !== undefined) {
      const category = String(body.category || '').trim();
      if (!CATEGORY_VALUES.has(category)) {
        return { ok: false, error: 'Please select a valid resource category.' };
      }
      out.category = category;
    }

    if (!partial || body.department !== undefined) {
      const department = String(body.department || '').trim();
      if (!DEPARTMENT_VALUES.has(department)) {
        return { ok: false, error: 'Please select a valid department.' };
      }
      out.department = department;
    }

    if (!partial || body.regulation !== undefined) {
      const regulation = String(body.regulation || '').trim();
      if (!REGULATION_VALUES.has(regulation)) {
        return { ok: false, error: 'Please select a valid regulation.' };
      }
      out.regulation = regulation;
    }

    if (!partial || body.semester !== undefined) {
      const semester = Number(body.semester);
      if (!Number.isInteger(semester) || semester < 1 || semester > 8) {
        return { ok: false, error: 'Semester must be between 1 and 8.' };
      }
      out.semester = semester;
    }

    if (!partial || body.subjectCode !== undefined) {
      const subjectCode = String(body.subjectCode || '').trim().toUpperCase().slice(0, 24);
      out.subject_code = subjectCode;
    }

    if (!partial || body.subjectName !== undefined) {
      out.subject_name = String(body.subjectName || '').trim().slice(0, 90);
    }

    if (!partial || body.examType !== undefined) {
      const examType = String(body.examType || '').trim();
      if (!EXAM_TYPE_VALUES.has(examType)) {
        return { ok: false, error: 'Invalid exam type.' };
      }
      out.exam_type = examType;
    }

    if (!partial || body.examYear !== undefined) {
      const rawYear = String(body.examYear ?? '').trim();
      if (!rawYear) {
        out.exam_year = null;
      } else {
        const yr = Number(rawYear);
        if (!Number.isInteger(yr) || yr < 2010 || yr > 2035) {
          return { ok: false, error: 'Exam year must be between 2010 and 2035.' };
        }
        out.exam_year = yr;
      }
    }

    if (!partial || body.description !== undefined) {
      out.description = String(body.description || '').trim().slice(0, 600);
    }

    if (!partial || body.bodyText !== undefined) {
      out.body_text = String(body.bodyText || '').trim().slice(0, 20000);
    }

    if (!partial || body.externalUrl !== undefined) {
      const checked = sanitizeExternalUrl(body.externalUrl);
      if (!checked.ok) return { ok: false, error: checked.error };
      out.external_url = checked.value;
    }

    return { ok: true, fields: out };
  }

  function fetchSingleResource(resourceId, currentUserId) {
    const row = db
      .prepare(
        `SELECT r.*, a.alias AS owner_alias
         FROM resources r
         JOIN accounts a ON a.id = r.owner_id
         WHERE r.id = ?`
      )
      .get(resourceId);
    if (!row) return null;
    const { filesMap, savedSet, helpfulSet } = loadResourcesMeta([row.id], currentUserId);
    return formatResourceRow(row, currentUserId, filesMap, savedSet, helpfulSet);
  }

  // ---- Public metadata & health ----

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/meta', (_req, res) => {
    res.json({
      allowedDomain: config.allowedDomain,
      requireEmailVerification: config.requireEmailVerification,
      smtpConfigured: mailer.isSmtpConfigured,
      devPreviewLinks: config.devPreviewLinks,
      maxFileSizeBytes: config.maxFileSizeBytes,
      maxFilesPerResource: config.maxFilesPerResource,
      ...ACADEMIC_OPTIONS,
    });
  });

  // ---- Authentication (Zero-PII: raw emails are hashed transiently and never persisted) ----

  app.post('/api/auth/register', authLimiter, async (req, res, next) => {
    try {
      const emailCheck = validateCollegeEmail(req.body?.email, config.allowedDomain);
      if (!emailCheck.ok) {
        return res.status(config.allowedDomain ? 403 : 400).json({ error: emailCheck.error });
      }
      const passwordCheck = validatePasswordStrength(req.body?.password);
      if (!passwordCheck.ok) {
        return res.status(400).json({ error: passwordCheck.error });
      }
      const aliasCheck = resolveStudyAlias(req.body?.alias);
      if (!aliasCheck.ok) {
        return res.status(400).json({ error: aliasCheck.error });
      }

      const emailHash = hashEmail(emailCheck.email, config.authPepper);
      const existing = db
        .prepare('SELECT user_id, email_verified FROM auth_credentials WHERE email_hash = ?')
        .get(emailHash);

      const nowIso = new Date().toISOString();
      const verifyToken = config.requireEmailVerification ? generateOpaqueToken() : null;
      const verifyTokenHash = verifyToken ? hashToken(verifyToken) : null;
      const verifyExpiresAt = verifyToken ? Date.now() + config.verifyTokenTtlMs : null;

      if (existing) {
        if (existing.email_verified === 1) {
          return res.status(409).json({
            error: `An account for this ${emailDesc}email is already active. Please sign in or reset your password.`,
          });
        }

        // Refresh verification link for an unverified account without exposing previous details.
        if (verifyTokenHash) {
          db.prepare(
            `UPDATE auth_credentials
             SET verify_token_hash = ?, verify_expires_at = ?, updated_at = ?
             WHERE user_id = ?`
          ).run(verifyTokenHash, verifyExpiresAt, nowIso, existing.user_id);

          const verifyUrl = `${resolveBaseOrigin(req)}/#verify=${encodeURIComponent(verifyToken)}`;
          const mailResult = await mailer.sendVerificationEmail(emailCheck.email, verifyUrl);
          return res.status(200).json({
            ok: true,
            requiresVerification: true,
            message: mailResult.delivered
              ? `A fresh verification link was sent to your ${emailDesc}inbox.`
              : `Local mode: confirm your ${emailDesc}address using the one-time link below.`,
            devPreviewUrl: mailResult.previewUrl,
          });
        }
      }

      const userId = crypto.randomUUID();
      const passwordHash = await hashPassword(req.body.password);

      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('INSERT INTO accounts (id, alias, is_system, created_at) VALUES (?, ?, 0, ?)').run(
          userId,
          aliasCheck.alias,
          nowIso
        );
        db.prepare(
          `INSERT INTO auth_credentials
           (user_id, email_hash, password_hash, email_verified, verify_token_hash, verify_expires_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          userId,
          emailHash,
          passwordHash,
          config.requireEmailVerification ? 0 : 1,
          verifyTokenHash,
          verifyExpiresAt,
          nowIso
        );
        db.exec('COMMIT');
      } catch (dbErr) {
        db.exec('ROLLBACK');
        throw dbErr;
      }

      if (!config.requireEmailVerification) {
        const session = createSession(db, userId, config.sessionTtlMs);
        setSessionCookie(res, config, session.rawToken);
        return res.status(201).json({
          ok: true,
          requiresVerification: false,
          user: { id: userId, alias: aliasCheck.alias, createdAt: nowIso },
        });
      }

      const verifyUrl = `${resolveBaseOrigin(req)}/#verify=${encodeURIComponent(verifyToken)}`;
      const mailResult = await mailer.sendVerificationEmail(emailCheck.email, verifyUrl);

      return res.status(201).json({
        ok: true,
        requiresVerification: true,
        message: mailResult.delivered
          ? `Account created. Check your ${emailDesc}inbox to verify before signing in. Your email address was not saved.`
          : `Account created without storing your email. Use the local verification link below to activate it.`,
        devPreviewUrl: mailResult.previewUrl,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/auth/verify', authLimiter, (req, res) => {
    const rawToken = String(req.body?.token || '').trim();
    if (!rawToken || rawToken.length < 16) {
      return res.status(400).json({ error: 'Invalid verification token.' });
    }
    const tokenHash = hashToken(rawToken);
    const cred = db
      .prepare(
        `SELECT user_id, verify_expires_at
         FROM auth_credentials
         WHERE verify_token_hash = ?`
      )
      .get(tokenHash);

    if (!cred || !cred.verify_expires_at || cred.verify_expires_at <= Date.now()) {
      return res.status(400).json({
        error: 'This verification link is invalid or has expired. Request a new one below.',
      });
    }

    db.prepare(
      `UPDATE auth_credentials
       SET email_verified = 1, verify_token_hash = NULL, verify_expires_at = NULL, updated_at = ?
       WHERE user_id = ?`
    ).run(new Date().toISOString(), cred.user_id);

    return res.json({ ok: true, message: 'Email verified. You can now sign in to SharingDock.' });
  });

  app.post('/api/auth/resend-verification', authLimiter, async (req, res, next) => {
    try {
      const emailCheck = validateCollegeEmail(req.body?.email, config.allowedDomain);
      if (!emailCheck.ok) {
        return res.status(config.allowedDomain ? 403 : 400).json({ error: emailCheck.error });
      }
      const emailHash = hashEmail(emailCheck.email, config.authPepper);
      const cred = db
        .prepare('SELECT user_id, email_verified FROM auth_credentials WHERE email_hash = ?')
        .get(emailHash);

      let previewUrl = null;
      if (cred && cred.email_verified === 0) {
        const verifyToken = generateOpaqueToken();
        db.prepare(
          `UPDATE auth_credentials
           SET verify_token_hash = ?, verify_expires_at = ?, updated_at = ?
           WHERE user_id = ?`
        ).run(
          hashToken(verifyToken),
          Date.now() + config.verifyTokenTtlMs,
          new Date().toISOString(),
          cred.user_id
        );
        const verifyUrl = `${resolveBaseOrigin(req)}/#verify=${encodeURIComponent(verifyToken)}`;
        const mailResult = await mailer.sendVerificationEmail(emailCheck.email, verifyUrl);
        previewUrl = mailResult.previewUrl;
      }

      return res.json({
        ok: true,
        message: `If an unverified ${emailDesc}account exists for that address, a fresh verification link has been prepared.`,
        devPreviewUrl: previewUrl,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/auth/login', authLimiter, async (req, res, next) => {
    try {
      const emailCheck = validateCollegeEmail(req.body?.email, config.allowedDomain);
      if (!emailCheck.ok) {
        return res.status(config.allowedDomain ? 403 : 400).json({ error: emailCheck.error });
      }
      const password = String(req.body?.password || '');
      if (!password) {
        return res.status(400).json({ error: 'Please enter your password.' });
      }

      const emailHash = hashEmail(emailCheck.email, config.authPepper);
      const row = db
        .prepare(
          `SELECT a.id, a.alias, a.created_at, a.is_system,
                  c.password_hash, c.email_verified
           FROM auth_credentials c
           JOIN accounts a ON a.id = c.user_id
           WHERE c.email_hash = ?`
        )
        .get(emailHash);

      const passwordValid = await verifyPassword(
        password,
        row ? row.password_hash : DUMMY_PASSWORD_HASH
      );

      if (!row || row.is_system === 1 || !passwordValid) {
        return res.status(401).json({ error: `Invalid credentials for this ${emailDesc}account.` });
      }

      if (config.requireEmailVerification && row.email_verified !== 1) {
        return res.status(403).json({
          error: `Please verify your ${emailDesc}email before signing in.`,
          needsVerification: true,
        });
      }

      const session = createSession(db, row.id, config.sessionTtlMs);
      setSessionCookie(res, config, session.rawToken);

      return res.json({
        ok: true,
        user: {
          id: row.id,
          alias: row.alias,
          createdAt: row.created_at,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = req.cookies?.[config.cookieName];
    deleteSession(db, token);
    clearSessionCookie(res, config);
    return res.json({ ok: true });
  });

  app.post('/api/auth/forgot-password', authLimiter, async (req, res, next) => {
    try {
      const emailCheck = validateCollegeEmail(req.body?.email, config.allowedDomain);
      if (!emailCheck.ok) {
        return res.status(config.allowedDomain ? 403 : 400).json({ error: emailCheck.error });
      }
      const emailHash = hashEmail(emailCheck.email, config.authPepper);
      const cred = db
        .prepare('SELECT user_id FROM auth_credentials WHERE email_hash = ?')
        .get(emailHash);

      let previewUrl = null;
      if (cred) {
        const resetToken = generateOpaqueToken();
        db.prepare(
          `UPDATE auth_credentials
           SET reset_token_hash = ?, reset_expires_at = ?, updated_at = ?
           WHERE user_id = ?`
        ).run(
          hashToken(resetToken),
          Date.now() + config.resetTokenTtlMs,
          new Date().toISOString(),
          cred.user_id
        );
        const resetUrl = `${resolveBaseOrigin(req)}/#reset=${encodeURIComponent(resetToken)}`;
        const mailResult = await mailer.sendPasswordResetEmail(emailCheck.email, resetUrl);
        previewUrl = mailResult.previewUrl;
      }

      return res.json({
        ok: true,
        message: `If an account exists for that ${emailDesc}address, a password reset link has been prepared.`,
        devPreviewUrl: previewUrl,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/auth/reset-password', authLimiter, async (req, res, next) => {
    try {
      const rawToken = String(req.body?.token || '').trim();
      const passwordCheck = validatePasswordStrength(req.body?.password);
      if (!rawToken || rawToken.length < 16) {
        return res.status(400).json({ error: 'Invalid password reset token.' });
      }
      if (!passwordCheck.ok) {
        return res.status(400).json({ error: passwordCheck.error });
      }

      const tokenHash = hashToken(rawToken);
      const cred = db
        .prepare(
          `SELECT user_id, reset_expires_at
           FROM auth_credentials
           WHERE reset_token_hash = ?`
        )
        .get(tokenHash);

      if (!cred || !cred.reset_expires_at || cred.reset_expires_at <= Date.now()) {
        return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
      }

      const newHash = await hashPassword(req.body.password);
      db.prepare(
        `UPDATE auth_credentials
         SET password_hash = ?, reset_token_hash = NULL, reset_expires_at = NULL, updated_at = ?
         WHERE user_id = ?`
      ).run(newHash, new Date().toISOString(), cred.user_id);

      deleteAllSessionsForUser(db, cred.user_id);
      return res.json({ ok: true, message: 'Password updated. All previous sessions were signed out.' });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const token = req.cookies?.[config.cookieName];
    const user = getUserBySessionToken(db, token);
    if (!user) {
      return res.json({ authenticated: false, user: null });
    }
    return res.json({ authenticated: true, user });
  });

  // ---- Self-only Account Management ----

  app.patch('/api/account/alias', requireAuth, (req, res) => {
    const aliasCheck = resolveStudyAlias(req.body?.alias);
    if (!aliasCheck.ok) {
      return res.status(400).json({ error: aliasCheck.error });
    }
    db.prepare('UPDATE accounts SET alias = ? WHERE id = ?').run(aliasCheck.alias, req.user.id);
    return res.json({
      ok: true,
      user: { ...req.user, alias: aliasCheck.alias },
    });
  });

  app.post('/api/account/password', requireAuth, async (req, res, next) => {
    try {
      const currentPassword = String(req.body?.currentPassword || '');
      const check = validatePasswordStrength(req.body?.newPassword);
      if (!check.ok) {
        return res.status(400).json({ error: check.error });
      }
      const cred = db
        .prepare('SELECT password_hash FROM auth_credentials WHERE user_id = ?')
        .get(req.user.id);
      if (!cred || !(await verifyPassword(currentPassword, cred.password_hash))) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
      const newHash = await hashPassword(req.body.newPassword);
      db.prepare(
        'UPDATE auth_credentials SET password_hash = ?, updated_at = ? WHERE user_id = ?'
      ).run(newHash, new Date().toISOString(), req.user.id);
      deleteAllSessionsForUser(db, req.user.id, req.sessionToken);
      return res.json({ ok: true, message: 'Password updated and other sessions signed out.' });
    } catch (err) {
      return next(err);
    }
  });

  app.delete('/api/account', requireAuth, async (req, res, next) => {
    try {
      const password = String(req.body?.password || '');
      const cred = db
        .prepare('SELECT password_hash FROM auth_credentials WHERE user_id = ?')
        .get(req.user.id);
      if (!cred || !(await verifyPassword(password, cred.password_hash))) {
        return res.status(401).json({ error: 'Password confirmation failed.' });
      }

      const files = db
        .prepare('SELECT storage_key FROM resource_files WHERE owner_id = ?')
        .all(req.user.id);

      db.prepare('DELETE FROM accounts WHERE id = ?').run(req.user.id);
      await Promise.all(files.map((f) => storage.remove(f.storage_key)));

      clearSessionCookie(res, config);
      return res.json({ ok: true, message: 'Your account and uploaded resources were deleted.' });
    } catch (err) {
      return next(err);
    }
  });

  // ---- Study Archive (all routes strictly require authenticated session) ----

  app.get('/api/resources', requireAuth, (req, res) => {
    const clauses = [];
    const params = [];

    const category = String(req.query.category || '').trim();
    if (category && category !== 'all' && CATEGORY_VALUES.has(category)) {
      clauses.push('r.category = ?');
      params.push(category);
    }

    const department = String(req.query.department || '').trim();
    if (department && department !== 'all' && DEPARTMENT_VALUES.has(department)) {
      clauses.push('r.department = ?');
      params.push(department);
    }

    const regulation = String(req.query.regulation || '').trim();
    if (regulation && regulation !== 'all' && REGULATION_VALUES.has(regulation)) {
      clauses.push('r.regulation = ?');
      params.push(regulation);
    }

    const semesterRaw = String(req.query.semester || '').trim();
    if (semesterRaw && semesterRaw !== 'all') {
      const sem = Number(semesterRaw);
      if (Number.isInteger(sem) && sem >= 1 && sem <= 8) {
        clauses.push('r.semester = ?');
        params.push(sem);
      }
    }

    const examType = String(req.query.examType || '').trim();
    if (examType && examType !== 'all' && EXAM_TYPE_VALUES.has(examType)) {
      clauses.push('r.exam_type = ?');
      params.push(examType);
    }

    if (req.query.mine === 'true') {
      clauses.push('r.owner_id = ?');
      params.push(req.user.id);
    }

    if (req.query.saved === 'true') {
      clauses.push(
        'EXISTS (SELECT 1 FROM bookmarks b WHERE b.resource_id = r.id AND b.user_id = ?)'
      );
      params.push(req.user.id);
    }

    const q = String(req.query.q || '').trim().slice(0, 120);
    if (q) {
      const like = `%${q.replace(/[%_]/g, '\\$&')}%`;
      clauses.push(
        `(r.title LIKE ? ESCAPE '\\' OR r.subject_code LIKE ? ESCAPE '\\' OR r.subject_name LIKE ? ESCAPE '\\' OR r.description LIKE ? ESCAPE '\\' OR r.body_text LIKE ? ESCAPE '\\' OR a.alias LIKE ? ESCAPE '\\')`
      );
      params.push(like, like, like, like, like, like);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sortMap = {
      newest: 'r.created_at DESC',
      helpful: 'r.helpful_count DESC, r.created_at DESC',
      title: 'LOWER(r.title) ASC',
    };
    const orderBy = sortMap[String(req.query.sort || 'newest')] || sortMap.newest;
    const limit = Math.min(Math.max(Number(req.query.limit || 60), 1), 100);
    const offset = Math.max(Number(req.query.offset || 0), 0);

    const totalRow = db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM resources r
         JOIN accounts a ON a.id = r.owner_id
         ${whereSql}`
      )
      .get(...params);

    const rows = db
      .prepare(
        `SELECT r.*, a.alias AS owner_alias
         FROM resources r
         JOIN accounts a ON a.id = r.owner_id
         ${whereSql}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    const ids = rows.map((r) => r.id);
    const { filesMap, savedSet, helpfulSet } = loadResourcesMeta(ids, req.user.id);
    const items = rows.map((row) =>
      formatResourceRow(row, req.user.id, filesMap, savedSet, helpfulSet)
    );

    const countsRow = db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN category = 'notes' THEN 1 ELSE 0 END) AS notes,
           SUM(CASE WHEN category = 'exam-papers' THEN 1 ELSE 0 END) AS examPapers,
           SUM(CASE WHEN category = 'lab-manuals' THEN 1 ELSE 0 END) AS labManuals,
           SUM(CASE WHEN category = 'study-info' THEN 1 ELSE 0 END) AS studyInfo,
           SUM(CASE WHEN owner_id = ? THEN 1 ELSE 0 END) AS mine
         FROM resources`
      )
      .get(req.user.id);

    const savedCountRow = db
      .prepare('SELECT COUNT(*) AS saved FROM bookmarks WHERE user_id = ?')
      .get(req.user.id);

    return res.json({
      items,
      total: totalRow.total,
      counts: {
        all: countsRow.total || 0,
        notes: countsRow.notes || 0,
        'exam-papers': countsRow.examPapers || 0,
        'lab-manuals': countsRow.labManuals || 0,
        'study-info': countsRow.studyInfo || 0,
        mine: countsRow.mine || 0,
        saved: savedCountRow.saved || 0,
      },
    });
  });

  app.get('/api/resources/:id', requireAuth, (req, res) => {
    const item = fetchSingleResource(req.params.id, req.user.id);
    if (!item) return res.status(404).json({ error: 'Resource not found.' });
    return res.json({ item });
  });

  app.post('/api/resources', requireAuth, handleUpload, async (req, res, next) => {
    const savedKeys = [];
    try {
      const validated = validateResourceFields(req.body || {});
      if (!validated.ok) return res.status(400).json({ error: validated.error });
      const fields = validated.fields;

      const uploadedFiles = req.files || [];
      if (!fields.body_text && !fields.external_url && uploadedFiles.length === 0) {
        return res.status(400).json({
          error: 'Please attach at least one file, add study notes text, or provide a reference link.',
        });
      }

      const sanitizedFiles = [];
      for (const f of uploadedFiles) {
        const check = validateAndSanitizeFile(f.originalname, f.buffer);
        if (!check.ok) {
          return res.status(400).json({ error: check.error });
        }
        sanitizedFiles.push(check);
      }

      const storedFiles = [];
      for (const sf of sanitizedFiles) {
        const stored = await storage.save(sf.buffer, sf.ext);
        savedKeys.push(stored.storageKey);
        storedFiles.push({
          id: crypto.randomUUID(),
          storageKey: stored.storageKey,
          displayName: sf.displayName,
          mimeType: sf.mimeType,
          ext: sf.ext,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
          metadataStripped: sf.metadataStripped ? 1 : 0,
        });
      }

      const resourceId = crypto.randomUUID();
      const nowIso = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          `INSERT INTO resources (
             id, owner_id, title, category, department, regulation, semester,
             subject_code, subject_name, exam_type, exam_year, description,
             body_text, external_url, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          resourceId,
          req.user.id,
          fields.title,
          fields.category,
          fields.department,
          fields.regulation,
          fields.semester,
          fields.subject_code,
          fields.subject_name,
          fields.exam_type,
          fields.exam_year,
          fields.description,
          fields.body_text,
          fields.external_url,
          nowIso,
          nowIso
        );

        const insertFile = db.prepare(
          `INSERT INTO resource_files (
             id, resource_id, owner_id, storage_key, display_name,
             mime_type, ext, size_bytes, sha256, metadata_stripped, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        for (const sf of storedFiles) {
          insertFile.run(
            sf.id,
            resourceId,
            req.user.id,
            sf.storageKey,
            sf.displayName,
            sf.mimeType,
            sf.ext,
            sf.sizeBytes,
            sf.sha256,
            sf.metadataStripped,
            nowIso
          );
        }
        db.exec('COMMIT');
      } catch (dbErr) {
        db.exec('ROLLBACK');
        throw dbErr;
      }

      return res.status(201).json({
        ok: true,
        item: fetchSingleResource(resourceId, req.user.id),
      });
    } catch (err) {
      await Promise.all(savedKeys.map((key) => storage.remove(key)));
      return next(err);
    }
  });

  app.patch('/api/resources/:id', requireAuth, (req, res) => {
    const existing = db
      .prepare('SELECT id, owner_id FROM resources WHERE id = ?')
      .get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Resource not found.' });
    if (existing.owner_id !== req.user.id) {
      return res.status(403).json({
        error: 'Permission denied. Only the student who uploaded this resource can edit it.',
      });
    }

    const validated = validateResourceFields(req.body || {}, { partial: true });
    if (!validated.ok) return res.status(400).json({ error: validated.error });
    const fields = validated.fields;

    const entries = Object.entries(fields);
    if (entries.length === 0) {
      return res.json({ ok: true, item: fetchSingleResource(existing.id, req.user.id) });
    }

    const setClause = entries.map(([col]) => `${col} = ?`).join(', ');
    const values = entries.map(([, val]) => val);
    db.prepare(`UPDATE resources SET ${setClause}, updated_at = ? WHERE id = ? AND owner_id = ?`).run(
      ...values,
      new Date().toISOString(),
      existing.id,
      req.user.id
    );

    return res.json({
      ok: true,
      item: fetchSingleResource(existing.id, req.user.id),
    });
  });

  app.post('/api/resources/:id/files', requireAuth, handleUpload, async (req, res, next) => {
    const savedKeys = [];
    try {
      const existing = db
        .prepare('SELECT id, owner_id FROM resources WHERE id = ?')
        .get(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Resource not found.' });
      if (existing.owner_id !== req.user.id) {
        return res.status(403).json({
          error: 'Permission denied. Only the uploader can add files to this resource.',
        });
      }

      const uploadedFiles = req.files || [];
      if (uploadedFiles.length === 0) {
        return res.status(400).json({ error: 'Select at least one file to attach.' });
      }

      const countRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM resource_files WHERE resource_id = ?')
        .get(existing.id);
      if (countRow.cnt + uploadedFiles.length > config.maxFilesPerResource) {
        return res.status(400).json({
          error: `A resource can have at most ${config.maxFilesPerResource} files.`,
        });
      }

      const sanitized = [];
      for (const f of uploadedFiles) {
        const check = validateAndSanitizeFile(f.originalname, f.buffer);
        if (!check.ok) return res.status(400).json({ error: check.error });
        sanitized.push(check);
      }

      const nowIso = new Date().toISOString();
      const insertFile = db.prepare(
        `INSERT INTO resource_files (
           id, resource_id, owner_id, storage_key, display_name,
           mime_type, ext, size_bytes, sha256, metadata_stripped, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const sf of sanitized) {
        const stored = await storage.save(sf.buffer, sf.ext);
        savedKeys.push(stored.storageKey);
        insertFile.run(
          crypto.randomUUID(),
          existing.id,
          req.user.id,
          stored.storageKey,
          sf.displayName,
          sf.mimeType,
          sf.ext,
          stored.sizeBytes,
          stored.sha256,
          sf.metadataStripped ? 1 : 0,
          nowIso
        );
      }

      db.prepare('UPDATE resources SET updated_at = ? WHERE id = ? AND owner_id = ?').run(
        nowIso,
        existing.id,
        req.user.id
      );

      return res.status(201).json({
        ok: true,
        item: fetchSingleResource(existing.id, req.user.id),
      });
    } catch (err) {
      await Promise.all(savedKeys.map((k) => storage.remove(k)));
      return next(err);
    }
  });

  app.delete('/api/resources/:id/files/:fileId', requireAuth, async (req, res, next) => {
    try {
      const resource = db
        .prepare('SELECT id, owner_id FROM resources WHERE id = ?')
        .get(req.params.id);
      if (!resource) return res.status(404).json({ error: 'Resource not found.' });
      if (resource.owner_id !== req.user.id) {
        return res.status(403).json({
          error: 'Permission denied. Only the uploader can remove files from this resource.',
        });
      }

      const fileRow = db
        .prepare(
          'SELECT id, storage_key FROM resource_files WHERE id = ? AND resource_id = ? AND owner_id = ?'
        )
        .get(req.params.fileId, resource.id, req.user.id);
      if (!fileRow) return res.status(404).json({ error: 'File not found.' });

      db.prepare('DELETE FROM resource_files WHERE id = ? AND owner_id = ?').run(
        fileRow.id,
        req.user.id
      );
      db.prepare('UPDATE resources SET updated_at = ? WHERE id = ? AND owner_id = ?').run(
        new Date().toISOString(),
        resource.id,
        req.user.id
      );
      await storage.remove(fileRow.storage_key);

      return res.json({
        ok: true,
        item: fetchSingleResource(resource.id, req.user.id),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.delete('/api/resources/:id', requireAuth, async (req, res, next) => {
    try {
      const resource = db
        .prepare('SELECT id, owner_id FROM resources WHERE id = ?')
        .get(req.params.id);
      if (!resource) return res.status(404).json({ error: 'Resource not found.' });
      if (resource.owner_id !== req.user.id) {
        return res.status(403).json({
          error: 'Permission denied. Only the student who uploaded this resource can delete it.',
        });
      }

      const files = db
        .prepare('SELECT storage_key FROM resource_files WHERE resource_id = ?')
        .all(resource.id);

      db.prepare('DELETE FROM resources WHERE id = ? AND owner_id = ?').run(
        resource.id,
        req.user.id
      );
      await Promise.all(files.map((f) => storage.remove(f.storage_key)));

      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/resources/:id/bookmark', requireAuth, (req, res) => {
    const exists = db.prepare('SELECT id FROM resources WHERE id = ?').get(req.params.id);
    if (!exists) return res.status(404).json({ error: 'Resource not found.' });

    const existing = db
      .prepare('SELECT 1 FROM bookmarks WHERE user_id = ? AND resource_id = ?')
      .get(req.user.id, req.params.id);

    if (existing) {
      db.prepare('DELETE FROM bookmarks WHERE user_id = ? AND resource_id = ?').run(
        req.user.id,
        req.params.id
      );
      return res.json({ ok: true, isSaved: false });
    }

    db.prepare('INSERT INTO bookmarks (user_id, resource_id, created_at) VALUES (?, ?, ?)').run(
      req.user.id,
      req.params.id,
      new Date().toISOString()
    );
    return res.json({ ok: true, isSaved: true });
  });

  app.post('/api/resources/:id/helpful', requireAuth, (req, res) => {
    const exists = db.prepare('SELECT id FROM resources WHERE id = ?').get(req.params.id);
    if (!exists) return res.status(404).json({ error: 'Resource not found.' });

    const existing = db
      .prepare('SELECT 1 FROM helpful_votes WHERE user_id = ? AND resource_id = ?')
      .get(req.user.id, req.params.id);

    if (existing) {
      db.prepare('DELETE FROM helpful_votes WHERE user_id = ? AND resource_id = ?').run(
        req.user.id,
        req.params.id
      );
    } else {
      db.prepare(
        'INSERT INTO helpful_votes (user_id, resource_id, created_at) VALUES (?, ?, ?)'
      ).run(req.user.id, req.params.id, new Date().toISOString());
    }

    const cnt = db
      .prepare('SELECT COUNT(*) AS cnt FROM helpful_votes WHERE resource_id = ?')
      .get(req.params.id).cnt;
    db.prepare('UPDATE resources SET helpful_count = ? WHERE id = ?').run(cnt, req.params.id);

    return res.json({ ok: true, isHelpful: !existing, helpfulCount: cnt });
  });

  // ---- Authenticated file download / inline preview ----

  app.get('/api/files/:fileId', requireAuth, async (req, res, next) => {
    try {
      const fileRow = db
        .prepare(
          `SELECT id, storage_key, display_name, mime_type, ext, size_bytes
           FROM resource_files
           WHERE id = ?`
        )
        .get(req.params.fileId);

      if (!fileRow) return res.status(404).json({ error: 'File not found.' });
      if (!(await storage.exists(fileRow.storage_key))) {
        return res.status(404).json({ error: 'File is no longer available on disk.' });
      }

      const inline = req.query.inline === '1' && INLINE_SAFE_EXTS.has(fileRow.ext);
      const asciiFallback = fileRow.display_name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
      const encodedName = encodeURIComponent(fileRow.display_name);

      res.setHeader('Content-Type', fileRow.mime_type);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
      );
      if (inline && fileRow.ext !== '.pdf') {
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'"
        );
      }

      const stream = storage.createReadStream(fileRow.storage_key);
      stream.on('error', next);
      stream.pipe(res);
    } catch (err) {
      return next(err);
    }
  });

  // Unknown API route
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve frontend static assets cleanly.
  const publicDir = path.join(ROOT_DIR, 'public');
  app.use(express.static(publicDir, { index: 'index.html', dotfiles: 'deny' }));

  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      return res.sendFile(path.join(publicDir, 'index.html'));
    }
    return next();
  });

  // Global error handler without leaking stack traces or internal paths.
  app.use((err, _req, res, _next) => {
    if (!config.isProduction) {
      console.error('[SharingDock]', err.message);
    }
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  return app;
}
