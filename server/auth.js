import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };

/**
 * Validates email syntax and optionally restricts to a specific domain when `allowedDomain` is set.
 * By default (`allowedDomain === ''`), any valid email address can register and sign in.
 */
export function validateCollegeEmail(raw, allowedDomain = '') {
  const required = String(allowedDomain || '').trim().toLowerCase().replace(/^@/, '');
  if (typeof raw !== 'string') {
    return {
      ok: false,
      error: required
        ? `Please enter your official @${required} email address.`
        : 'Please enter a valid email address.',
    };
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized.length > 254) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  const parts = normalized.split('@');
  if (parts.length !== 2) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  const [localPart, domain] = parts;
  const localValid =
    localPart.length >= 1 &&
    localPart.length <= 64 &&
    !localPart.includes('..') &&
    /^[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?$|^[a-z0-9]$/.test(localPart);

  const domainValid =
    domain.length >= 3 &&
    domain.length <= 253 &&
    !domain.includes('..') &&
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain);

  if (!localValid || !domainValid) {
    return { ok: false, error: 'Please enter a valid email address (e.g. name@example.com).' };
  }

  if (required && domain !== required) {
    return {
      ok: false,
      error: `Access restricted: only @${required} emails can register or sign in.`,
    };
  }

  return { ok: true, email: normalized };
}

/**
 * Computes a keyed HMAC-SHA256 digest of the normalized email so the database
 * never stores raw email addresses (zero PII at rest).
 */
export function hashEmail(normalizedEmail, pepper) {
  return crypto.createHmac('sha256', pepper).update(normalizedEmail, 'utf8').digest('hex');
}

export function validatePasswordStrength(password) {
  if (typeof password !== 'string') {
    return { ok: false, error: 'Password is required.' };
  }
  if (password.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { ok: false, error: 'Password must be 128 characters or fewer.' };
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return { ok: false, error: 'Password must include at least one letter and one number.' };
  }
  return { ok: true };
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, SCRYPT_PARAMS.keylen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
  });
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!salt || !expectedHex || !Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) {
    return false;
  }
  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const derived = await scryptAsync(password, salt, expectedBuf.length, { N, r, p });
    return derived.length === expectedBuf.length && crypto.timingSafeEqual(derived, expectedBuf);
  } catch {
    return false;
  }
}

export function generateOpaqueToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || ''), 'utf8').digest('hex');
}

/**
 * Generates or sanitizes a non-identifying study handle.
 * Actively rejects email addresses and long digit sequences (phone/roll numbers)
 * so users do not accidentally store personal information.
 */
export function resolveStudyAlias(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    const num = crypto.randomInt(1000, 9999);
    const prefixes = ['Scholar', 'Reader', 'Peer', 'Node', 'Spark', 'Ink'];
    return { ok: true, alias: `${prefixes[crypto.randomInt(0, prefixes.length)]}-${num}` };
  }

  const cleaned = trimmed.replace(/\s+/g, ' ');
  if (cleaned.length < 3 || cleaned.length > 28) {
    return { ok: false, error: 'Study handle must be 3 to 28 characters long.' };
  }
  if (!/^[a-zA-Z0-9 _.-]+$/.test(cleaned)) {
    return { ok: false, error: 'Study handle can only use letters, numbers, spaces, _, ., or -.' };
  }
  if (cleaned.includes('@') || /\d{7,}/.test(cleaned)) {
    return {
      ok: false,
      error: 'Please use a non-personal alias (avoid emails, phone numbers, or long ID numbers).',
    };
  }
  return { ok: true, alias: cleaned };
}

export function createSession(db, userId, ttlMs) {
  const rawToken = generateOpaqueToken();
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  const expiresAt = now + ttlMs;
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, expiresAt, now);
  return { rawToken, expiresAt };
}

export function deleteSession(db, rawToken) {
  if (!rawToken) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
}

export function deleteAllSessionsForUser(db, userId, exceptRawToken = null) {
  if (exceptRawToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
      userId,
      hashToken(exceptRawToken)
    );
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

/**
 * Returns strictly non-PII public account details for the authenticated session holder.
 * Never selects from `auth_credentials`.
 */
export function getUserBySessionToken(db, rawToken) {
  if (!rawToken) return null;
  const row = db
    .prepare(
      `SELECT a.id, a.alias, a.created_at, s.expires_at
       FROM sessions s
       JOIN accounts a ON a.id = s.user_id
       WHERE s.token_hash = ? AND a.is_system = 0`
    )
    .get(hashToken(rawToken));

  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
    return null;
  }

  return {
    id: row.id,
    alias: row.alias,
    createdAt: row.created_at,
  };
}

export function setSessionCookie(res, config, rawToken) {
  res.cookie(config.cookieName, rawToken, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.cookieSecure,
    maxAge: config.sessionTtlMs,
    path: '/',
  });
}

export function clearSessionCookie(res, config) {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.cookieSecure,
    path: '/',
  });
}
