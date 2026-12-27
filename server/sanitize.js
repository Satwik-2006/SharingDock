import path from 'node:path';

/**
 * Allowed academic file extensions mapped to canonical MIME types.
 * SVG and HTML are intentionally disallowed to prevent stored XSS and embedded scripts.
 */
export const ALLOWED_EXTENSIONS = new Map([
  ['.pdf', 'application/pdf'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.doc', 'application/msword'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.ppt', 'application/vnd.ms-powerpoint'],
  ['.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['.xls', 'application/vnd.ms-excel'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.md', 'text/markdown; charset=utf-8'],
  ['.csv', 'text/csv; charset=utf-8'],
]);

export const INLINE_SAFE_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md']);

const ZIP_SIG = [0x50, 0x4b, 0x03, 0x04];
const ZIP_EMPTY_SIG = [0x50, 0x4b, 0x05, 0x06];
const OLE_SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIG = [0xff, 0xd8, 0xff];

function startsWithBytes(buf, sig) {
  if (!buf || buf.length < sig.length) return false;
  for (let i = 0; i < sig.length; i += 1) {
    if (buf[i] !== sig[i]) return false;
  }
  return true;
}

export function sanitizeDisplayFilename(originalName) {
  const base = path.basename(String(originalName || 'document')).normalize('NFKC');
  // Remove control characters, bidi overrides, and unsafe path/header chars.
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'study-file';
  }
  if (cleaned.length <= 120) return cleaned;
  const ext = path.extname(cleaned);
  const stem = cleaned.slice(0, 120 - ext.length);
  return `${stem}${ext}`;
}

export function validateAndSanitizeFile(originalName, buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }

  const displayName = sanitizeDisplayFilename(originalName);
  const ext = path.extname(displayName).toLowerCase();
  const canonicalMime = ALLOWED_EXTENSIONS.get(ext);

  if (!canonicalMime) {
    return {
      ok: false,
      error: `Unsupported file type (${ext || 'unknown'}). Allowed: PDF, images (PNG/JPG/WebP), Office docs (DOC/DOCX/PPT/PPTX/XLS/XLSX), and text/CSV notes.`,
    };
  }

  if (!matchesMagicBytes(ext, buffer)) {
    return {
      ok: false,
      error: `File content does not match the ${ext} format.`,
    };
  }

  let output = buffer;
  let metadataStripped = false;

  if (ext === '.jpg' || ext === '.jpeg') {
    output = stripJpegMetadata(buffer);
    metadataStripped = output.length !== buffer.length;
  } else if (ext === '.png') {
    output = stripPngMetadata(buffer);
    metadataStripped = output.length !== buffer.length;
  } else if (ext === '.webp') {
    output = stripWebpMetadata(buffer);
    metadataStripped = output.length !== buffer.length;
  }

  return {
    ok: true,
    displayName,
    ext,
    mimeType: canonicalMime,
    buffer: output,
    metadataStripped,
  };
}

function matchesMagicBytes(ext, buf) {
  switch (ext) {
    case '.pdf': {
      // Allow leading whitespace/BOM before %PDF-
      const header = buf.subarray(0, 64).toString('latin1');
      return header.includes('%PDF-');
    }
    case '.png':
      return startsWithBytes(buf, PNG_SIG);
    case '.jpg':
    case '.jpeg':
      return startsWithBytes(buf, JPEG_SIG);
    case '.webp':
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case '.docx':
    case '.pptx':
    case '.xlsx':
      return startsWithBytes(buf, ZIP_SIG) || startsWithBytes(buf, ZIP_EMPTY_SIG);
    case '.doc':
    case '.ppt':
    case '.xls':
      return startsWithBytes(buf, OLE_SIG);
    case '.txt':
    case '.md':
    case '.csv':
      // Reject binary content containing null bytes.
      return !buf.subarray(0, 8192).includes(0x00);
    default:
      return false;
  }
}

/**
 * Strips EXIF/GPS/XMP/IPTC/Comment segments from JPEG buffers (APP1-APP13, APP15, COM)
 * so phone photos of handwritten notes do not leak camera or location metadata.
 */
export function stripJpegMetadata(buf) {
  if (!startsWithBytes(buf, JPEG_SIG)) return buf;
  const parts = [buf.subarray(0, 2)]; // SOI
  let offset = 2;

  while (offset + 1 < buf.length) {
    if (buf[offset] !== 0xff) break;
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;

    const marker = buf[offset];
    offset += 1;

    // EOI or standalone markers
    if (marker === 0xd9) {
      parts.push(Buffer.from([0xff, 0xd9]));
      return Buffer.concat(parts);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(Buffer.from([0xff, marker]));
      continue;
    }

    // Start of Scan: copy remaining compressed image data as-is
    if (marker === 0xda) {
      parts.push(buf.subarray(offset - 2));
      return Buffer.concat(parts);
    }

    if (offset + 2 > buf.length) break;
    const length = buf.readUInt16BE(offset);
    if (length < 2 || offset + length > buf.length) break;

    const isMetadataMarker =
      (marker >= 0xe1 && marker <= 0xed) || // APP1 (EXIF/XMP) .. APP13 (IPTC/Photoshop)
      marker === 0xef || // APP15
      marker === 0xfe; // COM comment

    if (!isMetadataMarker) {
      parts.push(Buffer.from([0xff, marker]));
      parts.push(buf.subarray(offset, offset + length));
    }
    offset += length;
  }

  return buf;
}

const PNG_DROP_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

/**
 * Removes ancillary metadata chunks from PNG buffers (EXIF, text comments, timestamps).
 */
export function stripPngMetadata(buf) {
  if (!startsWithBytes(buf, PNG_SIG)) return buf;
  const parts = [buf.subarray(0, 8)];
  let offset = 8;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > buf.length) return buf;

    if (!PNG_DROP_CHUNKS.has(type)) {
      parts.push(buf.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
    if (type === 'IEND') break;
  }

  return Buffer.concat(parts);
}

/**
 * Removes EXIF and XMP metadata chunks from WebP RIFF containers and updates flags/size.
 */
export function stripWebpMetadata(buf) {
  if (
    buf.length < 12 ||
    buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buf.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    return buf;
  }

  const chunks = [];
  let offset = 12;
  let droppedAny = false;

  while (offset + 8 <= buf.length) {
    const fourCC = buf.subarray(offset, offset + 4).toString('ascii');
    const size = buf.readUInt32LE(offset + 4);
    const paddedSize = size + (size % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (chunkEnd > buf.length) return buf;

    if (fourCC === 'EXIF' || fourCC === 'XMP ') {
      droppedAny = true;
    } else {
      const chunk = Buffer.from(buf.subarray(offset, chunkEnd));
      if (fourCC === 'VP8X' && size >= 1) {
        // Clear XMP (0x04) and EXIF (0x08) flags
        chunk[8] = chunk[8] & ~(0x04 | 0x08);
      }
      chunks.push(chunk);
    }
    offset = chunkEnd;
  }

  if (!droppedAny) return buf;

  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WEBP', 8, 'ascii');
  return Buffer.concat([header, body]);
}

export function sanitizeExternalUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: true, value: '' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'Reference link must start with https:// or http://.' };
    }
    if (parsed.href.length > 1000) {
      return { ok: false, error: 'Reference link is too long.' };
    }
    return { ok: true, value: parsed.href };
  } catch {
    return { ok: false, error: 'Please enter a valid reference URL (https://...).' };
  }
}
