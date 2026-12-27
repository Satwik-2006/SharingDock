import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

export const ACADEMIC_OPTIONS = {
  categories: [
    { value: 'notes', label: 'Notes' },
    { value: 'exam-papers', label: 'Exam Papers' },
    { value: 'lab-manuals', label: 'Lab Manuals' },
    { value: 'study-info', label: 'Study Info' },
  ],
  departments: [
    'CSE',
    'CSE (AI & ML)',
    'CSE (DS)',
    'CSE (CS) / IT / CSIT',
    'ECE',
    'EEE',
    'MECH',
    'CIVIL',
    'Freshman (1st Yr)',
    'MBA',
    'All Departments',
  ],
  regulations: ['R24', 'R22', 'R18', 'Other'],
  semesters: [1, 2, 3, 4, 5, 6, 7, 8],
  examTypes: ['Mid-1', 'Mid-2', 'Semester End', 'Supplementary', 'Model Paper'],
};

export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  const dataDir = path.resolve(env.DATA_DIR || path.join(ROOT_DIR, 'data'));
  const uploadDir = path.join(dataDir, 'uploads');
  const dbPath = path.resolve(env.DB_PATH || path.join(dataDir, 'sharingdock.sqlite'));

  fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });

  const pepper = resolveAuthPepper(env.AUTH_PEPPER, dataDir);
  const nodeEnv = env.NODE_ENV || 'development';
  const smtpConfigured = Boolean(env.SMTP_HOST && env.SMTP_FROM);
  const requireEmailVerification =
    env.REQUIRE_EMAIL_VERIFICATION === 'true' ||
    (env.REQUIRE_EMAIL_VERIFICATION !== 'false' && smtpConfigured);
  const devPreviewLinks =
    env.DEV_PREVIEW_LINKS === 'true' ||
    (env.DEV_PREVIEW_LINKS !== 'false' && !smtpConfigured && nodeEnv !== 'production');

  const allowedDomain = (env.ALLOWED_EMAIL_DOMAIN || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '');

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port: Number(env.PORT || 3000),
    appOrigin: env.APP_ORIGIN ? env.APP_ORIGIN.replace(/\/$/, '') : '',
    dataDir,
    uploadDir,
    dbPath,
    authPepper: pepper,
    allowedDomain,
    requireEmailVerification,
    devPreviewLinks,
    cookieName: 'sd_session',
    cookieSecure: env.COOKIE_SECURE === 'true' || nodeEnv === 'production',
    sessionTtlMs: 7 * 24 * 60 * 60 * 1000, // 7 days
    verifyTokenTtlMs: 30 * 60 * 1000, // 30 minutes
    resetTokenTtlMs: 15 * 60 * 1000, // 15 minutes
    maxFileSizeBytes: 20 * 1024 * 1024, // 20 MB per file
    maxFilesPerResource: 5,
    trustProxy: env.TRUST_PROXY === 'true',
    smtp: smtpConfigured
      ? {
          host: env.SMTP_HOST,
          port: Number(env.SMTP_PORT || 587),
          secure: env.SMTP_SECURE === 'true',
          user: env.SMTP_USER || '',
          pass: env.SMTP_PASS || '',
          from: env.SMTP_FROM,
        }
      : null,
  };
}

function resolveAuthPepper(envPepper, dataDir) {
  if (envPepper && envPepper.length >= 16) {
    return envPepper;
  }
  const pepperFile = path.join(dataDir, '.auth-pepper');
  try {
    if (fs.existsSync(pepperFile)) {
      const existing = fs.readFileSync(pepperFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch {
    // Fall through to generate a new secret.
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(pepperFile, `${generated}\n`, { mode: 0o600 });
  } catch {
    // Non-fatal in read-only test contexts.
  }
  return generated;
}
