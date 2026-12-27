import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Local disk storage adapter using opaque UUID storage keys outside `public/`.
 * Designed as a thin interface so Google Cloud Storage can be dropped in later.
 */
export function createLocalStorage(uploadDir) {
  fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });

  function resolveSafePath(storageKey) {
    if (!/^[a-f0-9-]+\.[a-z0-9]+$/i.test(storageKey)) {
      throw new Error('Invalid storage key');
    }
    const target = path.resolve(uploadDir, storageKey);
    const base = path.resolve(uploadDir);
    if (!target.startsWith(`${base}${path.sep}`)) {
      throw new Error('Path traversal blocked');
    }
    return target;
  }

  return {
    async save(buffer, ext) {
      const safeExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
      const storageKey = `${crypto.randomUUID()}${safeExt}`;
      const target = resolveSafePath(storageKey);
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      await fs.promises.writeFile(target, buffer, { mode: 0o600 });
      return { storageKey, sizeBytes: buffer.length, sha256 };
    },

    createReadStream(storageKey) {
      const target = resolveSafePath(storageKey);
      return fs.createReadStream(target);
    },

    async exists(storageKey) {
      try {
        const target = resolveSafePath(storageKey);
        await fs.promises.access(target, fs.constants.R_OK);
        return true;
      } catch {
        return false;
      }
    },

    async remove(storageKey) {
      try {
        const target = resolveSafePath(storageKey);
        await fs.promises.unlink(target);
      } catch (err) {
        if (err && err.code !== 'ENOENT') throw err;
      }
    },
  };
}
