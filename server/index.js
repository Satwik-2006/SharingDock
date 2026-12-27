import { loadConfig } from './config.js';
import { openDatabase, purgeExpiredSessions } from './db.js';
import { createLocalStorage } from './storage.js';
import { createMailer } from './mailer.js';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);
const storage = createLocalStorage(config.uploadDir);
const mailer = createMailer(config);

if (process.env.SKIP_AUTO_SEED !== 'true') {
  await seedIfEmpty(db, storage);
}

purgeExpiredSessions(db);
const cleanupTimer = setInterval(() => purgeExpiredSessions(db), 60 * 60 * 1000);
cleanupTimer.unref();

const app = createApp({ config, db, storage, mailer });
const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`SharingDock listening on http://localhost:${config.port}`);
  console.log(
    `Access: ${config.allowedDomain ? `@${config.allowedDomain} only` : 'Open to all valid emails'} | Email verification: ${config.requireEmailVerification}`
  );
  if (!mailer.isSmtpConfigured && config.devPreviewLinks) {
    console.log('SMTP not configured: local dev verification links will be shown after signup/reset.');
  }
});

function shutdown() {
  clearInterval(cleanupTimer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
