/**
 * Zero-backend browser-local persistence engine (IndexedDB + Web Crypto API).
 * Automatically used when SharingDock is hosted statically on GitHub Pages
 * (no Node.js/SQLite server reachable). Keeps separated object stores for
 * `accounts` and `auth_credentials`, hashes emails (SHA-256) and passwords
 * (PBKDF2-SHA256), strips file extension spoofs, and enforces uploader ownership.
 */

const DB_NAME = 'sharingdock_local_v1';
const DB_VERSION = 1;
const SESSION_KEY = 'sharingdock_session_token';
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 5;

const LOCAL_META = {
  allowedDomain: '',
  requireEmailVerification: false,
  smtpConfigured: false,
  devPreviewLinks: true,
  localMode: true,
  maxFileSizeBytes: MAX_FILE_BYTES,
  maxFilesPerResource: MAX_FILES,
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

const ALLOWED_EXT_MIME = new Map([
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

const INLINE_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md']);

class LocalError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
    this.payload = { error: message };
  }
}

let dbPromise = null;
const blobUrlCache = new Map();

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('accounts')) {
        db.createObjectStore('accounts', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('auth_credentials')) {
        const s = db.createObjectStore('auth_credentials', { keyPath: 'user_id' });
        s.createIndex('email_hash', 'email_hash', { unique: true });
      }
      if (!db.objectStoreNames.contains('sessions')) {
        db.createObjectStore('sessions', { keyPath: 'token_hash' });
      }
      if (!db.objectStoreNames.contains('resources')) {
        db.createObjectStore('resources', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('files')) {
        const s = db.createObjectStore('files', { keyPath: 'id' });
        s.createIndex('resource_id', 'resource_id', { unique: false });
      }
      if (!db.objectStoreNames.contains('bookmarks')) {
        db.createObjectStore('bookmarks', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('helpful_votes')) {
        db.createObjectStore('helpful_votes', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function idbReq(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getRecord(storeName, key) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readonly');
  return idbReq(tx.objectStore(storeName).get(key));
}

async function getAllRecords(storeName) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readonly');
  return idbReq(tx.objectStore(storeName).getAll());
}

async function putRecord(storeName, value) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  await idbReq(tx.objectStore(storeName).put(value));
}

async function deleteRecord(storeName, key) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  await idbReq(tx.objectStore(storeName).delete(key));
}

function toHex(bytes) {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(text) {
  const buf = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return toHex(digest);
}

async function pbkdf2Hash(password, saltHex = null) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$${toHex(salt)}$${toHex(bits)}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const computed = await pbkdf2Hash(password, parts[1]);
  return timingSafeHexEqual(computed.split('$')[2], parts[2]);
}

function randomToken() {
  return toHex(crypto.getRandomValues(new Uint8Array(24)));
}

function validateEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  const parts = email.split('@');
  if (parts.length !== 2 || email.length > 254) {
    throw new LocalError('Please enter a valid email address.', 400);
  }
  const [local, domain] = parts;
  const localOk =
    local.length >= 1 &&
    local.length <= 64 &&
    !local.includes('..') &&
    /^[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?$|^[a-z0-9]$/.test(local);
  const domainOk =
    domain.length >= 3 &&
    domain.length <= 253 &&
    !domain.includes('..') &&
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain);
  if (!localOk || !domainOk) {
    throw new LocalError('Please enter a valid email address (e.g. name@example.com).', 400);
  }
  return email;
}

function validatePassword(pw) {
  const str = String(pw || '');
  if (str.length < 8) throw new LocalError('Password must be at least 8 characters long.', 400);
  if (!/[A-Za-z]/.test(str) || !/[0-9]/.test(str)) {
    throw new LocalError('Password must include at least one letter and one number.', 400);
  }
}

function resolveAlias(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    const prefixes = ['Scholar', 'Reader', 'Peer', 'Node', 'Spark', 'Ink'];
    const num = 1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000);
    return `${prefixes[num % prefixes.length]}-${num}`;
  }
  const cleaned = trimmed.replace(/\s+/g, ' ');
  if (cleaned.length < 3 || cleaned.length > 28) {
    throw new LocalError('Study handle must be 3 to 28 characters long.', 400);
  }
  if (!/^[a-zA-Z0-9 _.-]+$/.test(cleaned)) {
    throw new LocalError('Study handle can only use letters, numbers, spaces, _, ., or -.', 400);
  }
  if (cleaned.includes('@') || /\d{7,}/.test(cleaned)) {
    throw new LocalError(
      'Please use a non-personal alias (avoid emails, phone numbers, or long ID numbers).',
      400
    );
  }
  return cleaned;
}

function sanitizeFilename(name) {
  const base = String(name || 'document').split(/[\\/]/).pop() || 'document';
  return base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 120);
}

function buildSamplePdfBlob(title, subtitle, lines) {
  const esc = (s) =>
    String(s)
      .replace(/[^\x20-\x7e]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  const ops = [
    '0.106 0.227 0.361 rg',
    '48 742 516 3 re f',
    'BT',
    '/F2 18 Tf',
    '48 708 Td',
    `(${esc(title)}) Tj`,
    '0.32 0.37 0.41 rg',
    '/F1 11 Tf',
    '0 -22 Td',
    `(${esc(subtitle)}) Tj`,
    '0.086 0.118 0.153 rg',
    '/F1 11 Tf',
    '0 -32 Td',
  ];
  for (const line of lines) {
    if (line === '') ops.push('0 -11 Td');
    else if (line.startsWith('# ')) {
      ops.push('/F2 12 Tf', `(${esc(line.slice(2))}) Tj`, '/F1 10.5 Tf', '0 -17 Td');
    } else {
      ops.push(`(${esc(line)}) Tj`, '0 -16 Td');
    }
  }
  ops.push('ET');
  ops.push('BT /F1 8.5 Tf 48 42 Td (SharingDock Study Archive  |  Sample reference PDF  |  Zero personal data stored) Tj ET');

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj',
    `6 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += `${obj}\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([pdf], { type: 'application/pdf' });
}

let seedPromise = null;
async function ensureSeeded() {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    const existing = await getAllRecords('resources');
    if (existing.length > 0) return;

    const systemId = '00000000-0000-4000-8000-000000000001';
    const now = Date.now();
    const ago = (d) => new Date(now - d * 86400000).toISOString();

    await putRecord('accounts', { id: systemId, alias: 'Archive-Curator', is_system: 1, created_at: ago(40) });

    const samples = [
      {
        id: 'sample-dbms-notes',
        title: 'DBMS Complete Unit 1-3 Lecture Notes (Normalization & ER Models)',
        category: 'notes',
        department: 'CSE',
        regulation: 'R22',
        semester: 4,
        subject_code: 'CS403PC',
        subject_name: 'Database Management Systems',
        description:
          'Condensed revision notes covering ER diagrams, relational algebra, functional dependencies, 1NF to BCNF decomposition, and indexing basics.',
        body_text:
          'Key revision takeaways:\n\n1. Lossless-join decomposition check: R1 intersect R2 must be a superkey of R1 or R2.\n2. BCNF strictly requires X -> Y to have X as a superkey.\n3. 3NF guarantees both lossless join and dependency preservation.\n4. B+ Trees keep data pointers at leaf nodes linked sequentially for fast range queries.',
        helpful_count: 14,
        created_at: ago(2),
        file: {
          name: 'CS403PC_DBMS_Units_1_to_3_Notes.pdf',
          ext: '.pdf',
          blob: buildSamplePdfBlob(
            'Database Management Systems (CS403PC)',
            'CSE  |  R22  |  Semester IV  |  Sample Revision Notes (Units 1-3)',
            [
              '# Unit I: ER Modelling & Relational Basics',
              '- Entity sets, weak entities, total vs partial participation, cardinality ratios.',
              '- Mapping ER diagrams to relational schemas and integrity constraints.',
              '',
              '# Unit II: Relational Algebra & SQL',
              '- Selection, Projection, Union, Set Difference, Cartesian Product, Division.',
              '- Triggers, views, correlated subqueries, GROUP BY / HAVING order.',
              '',
              '# Unit III: Schema Refinement & Normalization',
              '- Attribute closure (X+) and canonical minimal cover.',
              '- 1NF, 2NF, 3NF, and BCNF decomposition rules.',
            ]
          ),
        },
      },
      {
        id: 'sample-os-paper',
        title: 'Operating Systems Semester End Question Paper - R22 Pattern',
        category: 'exam-papers',
        department: 'CSE',
        regulation: 'R22',
        semester: 4,
        subject_code: 'CS402PC',
        subject_name: 'Operating Systems',
        exam_type: 'Semester End',
        exam_year: 2025,
        description:
          'Sample Part-A short answers and Part-B essay layout covering CPU scheduling, deadlocks, paging, and disk scheduling.',
        body_text:
          'Format reminder: Part A has 10 short questions. Part B has 5 either-or unit questions. Practice Banker algorithm tables and page-fault counts.',
        helpful_count: 19,
        created_at: ago(5),
        file: {
          name: 'CS402PC_OS_SemEnd_2025_Sample.pdf',
          ext: '.pdf',
          blob: buildSamplePdfBlob(
            'Operating Systems (CS402PC) - Model Paper',
            'CSE  |  R22  |  Semester IV  |  3 Hours, Max 60 Marks',
            [
              '# Part A (Short Answer Questions)',
              '1. Distinguish between preemptive and non-preemptive CPU scheduling.',
              '2. State the four Coffman conditions for deadlock.',
              '3. Explain Belady anomaly and which algorithm exhibits it.',
              '4. Compare internal and external fragmentation.',
              '',
              '# Part B (Unit-Wise Essay Questions)',
              'Unit I: Compare monolithic, layered, and microkernel architectures.',
              'Unit II: Compute avg waiting time for RR (q=3), SRTF, and Priority.',
              'Unit III: Solve Banker safety algorithm with a safe sequence.',
              'Unit IV: Compare FIFO, LRU, and Optimal page replacement faults.',
            ]
          ),
        },
      },
      {
        id: 'sample-daa-mid2',
        title: 'Design & Analysis of Algorithms — Mid-2 Preparation Sheet',
        category: 'exam-papers',
        department: 'CSE (AI & ML)',
        regulation: 'R22',
        semester: 4,
        subject_code: 'AM401PC',
        subject_name: 'Design and Analysis of Algorithms',
        exam_type: 'Mid-2',
        exam_year: 2026,
        description:
          'Dynamic programming, backtracking, and branch-and-bound practice problems compiled for Mid-2 revision.',
        body_text:
          'Focus topics:\n- 0/1 Knapsack DP table vs Greedy Fractional Knapsack\n- Matrix Chain Multiplication recurrence\n- N-Queens & Graph Coloring state-space tree\n- P, NP, NP-Complete, NP-Hard reductions',
        helpful_count: 11,
        created_at: ago(7),
        file: {
          name: 'DAA_Mid2_Important_Problems.md',
          ext: '.md',
          blob: new Blob(
            [
              '# DAA Mid-2 Revision Checklist\n\n## Dynamic Programming\n- 0/1 Knapsack DP table\n- OBST cost matrix\n- Floyd-Warshall O(V^3)\n\n## Backtracking\n- 4-Queens / 8-Queens bounding function\n- Sum of Subsets pruning\n',
            ],
            { type: 'text/markdown; charset=utf-8' }
          ),
        },
      },
      {
        id: 'sample-de-lab',
        title: 'Digital Logic & Computer Organization Lab Manual Summary',
        category: 'lab-manuals',
        department: 'ECE',
        regulation: 'R24',
        semester: 3,
        subject_code: 'EC305PC',
        subject_name: 'Digital Electronics Lab',
        description:
          'Concise pinout checklist, IC numbers, truth-table verification list, and viva questions.',
        body_text:
          'IC Quick Sheet:\n- 7400: Quad NAND | 7402: Quad NOR | 7404: Hex NOT\n- 7408: Quad AND | 7432: Quad OR | 7486: Quad XOR\n- 7474: Dual D Flip-Flop | 7476: Dual JK Flip-Flop',
        helpful_count: 9,
        created_at: ago(11),
      },
      {
        id: 'sample-maths-sheet',
        title: 'Engineering Mathematics-I Formula Sheet (Matrices & Calculus)',
        category: 'notes',
        department: 'Freshman (1st Yr)',
        regulation: 'R24',
        semester: 1,
        subject_code: 'MA101BS',
        subject_name: 'Matrices and Calculus',
        description:
          'Quick last-minute formulas for eigenvalues, Cayley-Hamilton theorem, MVT, Beta-Gamma functions, and multiple integrals.',
        body_text:
          'Beta-Gamma identity: B(m, n) = Gamma(m) * Gamma(n) / Gamma(m + n), and Gamma(1/2) = sqrt(pi).',
        helpful_count: 24,
        created_at: ago(14),
        file: {
          name: 'MA101BS_Formula_Digest.pdf',
          ext: '.pdf',
          blob: buildSamplePdfBlob(
            'Matrices & Calculus (MA101BS) Formula Sheet',
            'Freshman Engineering  |  R24  |  Semester I',
            [
              '# Matrices & Linear Systems',
              '- Consistent iff Rank(A) = Rank([A|B]); unique iff Rank = n.',
              '- Cayley-Hamilton: every square matrix satisfies its characteristic eqn.',
              '',
              '# Calculus & Beta-Gamma',
              '- Rolle & Lagrange Mean Value Theorems.',
              '- Gamma(n+1) = n * Gamma(n), Gamma(1/2) = sqrt(pi).',
            ]
          ),
        },
      },
      {
        id: 'sample-study-info',
        title: 'Exam Prep Checklist & Open Study Resources',
        category: 'study-info',
        department: 'All Departments',
        regulation: 'R24',
        semester: 1,
        subject_code: 'INFO',
        subject_name: 'General Academic Information',
        description:
          'How to organize unit revision, past paper practice, and safe zero-PII note sharing.',
        body_text:
          'Study safely on SharingDock:\n- Never upload documents containing phone numbers, addresses, or ID scans.\n- Only the original uploader can edit or delete their uploaded files.\n- Use the Saved tab to bookmark resources for finals week.',
        external_url: 'https://www.mlritm.ac.in/',
        helpful_count: 16,
        created_at: ago(1),
      },
    ];

    for (const s of samples) {
      await putRecord('resources', {
        id: s.id,
        owner_id: systemId,
        title: s.title,
        category: s.category,
        department: s.department,
        regulation: s.regulation,
        semester: s.semester,
        subject_code: s.subject_code || '',
        subject_name: s.subject_name || '',
        exam_type: s.exam_type || '',
        exam_year: s.exam_year || null,
        description: s.description || '',
        body_text: s.body_text || '',
        external_url: s.external_url || '',
        helpful_count: s.helpful_count || 0,
        created_at: s.created_at,
        updated_at: s.created_at,
      });

      if (s.file) {
        await putRecord('files', {
          id: `file-${s.id}`,
          resource_id: s.id,
          owner_id: systemId,
          display_name: s.file.name,
          mime_type: s.file.blob.type,
          ext: s.file.ext,
          size_bytes: s.file.blob.size,
          metadata_stripped: false,
          blob: s.file.blob,
          created_at: s.created_at,
        });
      }
    }
  })();
  return seedPromise;
}

async function getCurrentUser() {
  const token = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
  if (!token) return null;
  const session = await getRecord('sessions', await sha256Hex(token));
  if (!session || session.expires_at <= Date.now()) {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
  const account = await getRecord('accounts', session.user_id);
  if (!account) return null;
  return { id: account.id, alias: account.alias, createdAt: account.created_at };
}

async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new LocalError('Please sign in to continue.', 401);
  return user;
}

async function findCredentialByEmailHash(emailHash) {
  const db = await openDb();
  const tx = db.transaction('auth_credentials', 'readonly');
  const idx = tx.objectStore('auth_credentials').index('email_hash');
  return idbReq(idx.get(emailHash));
}

async function formatResource(r, currentUserId, accountsMap, filesMap, savedSet, helpfulSet) {
  const owner = accountsMap.get(r.owner_id);
  return {
    id: r.id,
    title: r.title,
    category: r.category,
    department: r.department,
    regulation: r.regulation,
    semester: r.semester,
    subjectCode: r.subject_code,
    subjectName: r.subject_name,
    examType: r.exam_type,
    examYear: r.exam_year,
    description: r.description,
    bodyText: r.body_text,
    externalUrl: r.external_url,
    helpfulCount: r.helpful_count || 0,
    isHelpful: helpfulSet.has(r.id),
    isSaved: savedSet.has(r.id),
    ownerAlias: owner?.alias || 'Unknown',
    isOwner: r.owner_id === currentUserId,
    files: (filesMap.get(r.id) || []).map((f) => ({
      id: f.id,
      displayName: f.display_name,
      mimeType: f.mime_type,
      ext: f.ext,
      sizeBytes: f.size_bytes,
      metadataStripped: Boolean(f.metadata_stripped),
      canInlinePreview: INLINE_EXTS.has(f.ext),
      createdAt: f.created_at,
    })),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function loadFormattedResource(id, currentUserId) {
  const r = await getRecord('resources', id);
  if (!r) throw new LocalError('Resource not found.', 404);
  const [accounts, allFiles, bms, votes] = await Promise.all([
    getAllRecords('accounts'),
    getAllRecords('files'),
    getAllRecords('bookmarks'),
    getAllRecords('helpful_votes'),
  ]);
  const accountsMap = new Map(accounts.map((a) => [a.id, a]));
  const filesMap = new Map();
  for (const f of allFiles) {
    if (!filesMap.has(f.resource_id)) filesMap.set(f.resource_id, []);
    filesMap.get(f.resource_id).push(f);
  }
  const savedSet = new Set(bms.filter((b) => b.user_id === currentUserId).map((b) => b.resource_id));
  const helpfulSet = new Set(votes.filter((v) => v.user_id === currentUserId).map((v) => v.resource_id));
  return formatResource(r, currentUserId, accountsMap, filesMap, savedSet, helpfulSet);
}

function validateFileItem(file) {
  const name = sanitizeFilename(file.name);
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : '';
  const mime = ALLOWED_EXT_MIME.get(ext);
  if (!mime) {
    throw new LocalError(`Unsupported file type (${ext || 'unknown'}). Allowed: PDF, images, Office docs, TXT/MD/CSV.`, 400);
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new LocalError(`${name} exceeds the 20 MB file limit.`, 400);
  }
  return { name, ext, mime };
}

export const localEngine = {
  getMeta: async () => {
    await ensureSeeded();
    return { ...LOCAL_META };
  },

  me: async () => {
    await ensureSeeded();
    const user = await getCurrentUser();
    return { authenticated: Boolean(user), user };
  },

  register: async ({ email, password, alias }) => {
    await ensureSeeded();
    const normalized = validateEmail(email);
    validatePassword(password);
    const cleanAlias = resolveAlias(alias);
    const emailHash = await sha256Hex(normalized);
    if (await findCredentialByEmailHash(emailHash)) {
      throw new LocalError('An account with this email already exists. Please sign in.', 409);
    }
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const passwordHash = await pbkdf2Hash(password);

    await putRecord('accounts', { id, alias: cleanAlias, is_system: 0, created_at: nowIso });
    await putRecord('auth_credentials', {
      user_id: id,
      email_hash: emailHash,
      password_hash: passwordHash,
      reset_token_hash: null,
      reset_expires_at: null,
      updated_at: nowIso,
    });

    const token = randomToken();
    await putRecord('sessions', {
      token_hash: await sha256Hex(token),
      user_id: id,
      expires_at: Date.now() + 7 * 86400000,
    });
    sessionStorage.setItem(SESSION_KEY, token);
    localStorage.setItem(SESSION_KEY, token);
    return { ok: true, requiresVerification: false, user: { id, alias: cleanAlias, createdAt: nowIso } };
  },

  verifyEmail: async () => ({ ok: true, message: 'No verification required in browser-local mode.' }),

  resendVerification: async () => ({ ok: true, message: 'No verification required in browser-local mode.' }),

  login: async ({ email, password }) => {
    await ensureSeeded();
    const normalized = validateEmail(email);
    const emailHash = await sha256Hex(normalized);
    const cred = await findCredentialByEmailHash(emailHash);
    if (!cred || !(await verifyPassword(password, cred.password_hash))) {
      throw new LocalError('Invalid email or password.', 401);
    }
    const account = await getRecord('accounts', cred.user_id);
    if (!account || account.is_system === 1) throw new LocalError('Invalid email or password.', 401);

    const token = randomToken();
    await putRecord('sessions', {
      token_hash: await sha256Hex(token),
      user_id: account.id,
      expires_at: Date.now() + 7 * 86400000,
    });
    sessionStorage.setItem(SESSION_KEY, token);
    localStorage.setItem(SESSION_KEY, token);
    return { ok: true, user: { id: account.id, alias: account.alias, createdAt: account.created_at } };
  },

  logout: async () => {
    const token = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
    if (token) await deleteRecord('sessions', await sha256Hex(token));
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
    return { ok: true };
  },

  forgotPassword: async (email) => {
    const normalized = validateEmail(email);
    const cred = await findCredentialByEmailHash(await sha256Hex(normalized));
    let previewUrl = null;
    if (cred) {
      const tok = randomToken();
      await putRecord('auth_credentials', {
        ...cred,
        reset_token_hash: await sha256Hex(tok),
        reset_expires_at: Date.now() + 15 * 60000,
        updated_at: new Date().toISOString(),
      });
      previewUrl = `${location.origin}${location.pathname}#reset=${encodeURIComponent(tok)}`;
    }
    return {
      ok: true,
      message: 'If an account exists in this browser for that email, a one-time reset link is ready below.',
      devPreviewUrl: previewUrl,
    };
  },

  resetPassword: async (token, password) => {
    validatePassword(password);
    const tokHash = await sha256Hex(String(token || ''));
    const creds = await getAllRecords('auth_credentials');
    const match = creds.find((c) => c.reset_token_hash === tokHash && c.reset_expires_at > Date.now());
    if (!match) throw new LocalError('This reset link is invalid or expired.', 400);
    await putRecord('auth_credentials', {
      ...match,
      password_hash: await pbkdf2Hash(password),
      reset_token_hash: null,
      reset_expires_at: null,
      updated_at: new Date().toISOString(),
    });
    const sessions = await getAllRecords('sessions');
    for (const s of sessions) {
      if (s.user_id === match.user_id) await deleteRecord('sessions', s.token_hash);
    }
    return { ok: true, message: 'Password updated. All previous sessions were signed out.' };
  },

  updateAlias: async (alias) => {
    const user = await requireUser();
    const clean = resolveAlias(alias);
    const acc = await getRecord('accounts', user.id);
    await putRecord('accounts', { ...acc, alias: clean });
    return { ok: true, user: { ...user, alias: clean } };
  },

  changePassword: async (currentPassword, newPassword) => {
    const user = await requireUser();
    validatePassword(newPassword);
    const cred = await getRecord('auth_credentials', user.id);
    if (!cred || !(await verifyPassword(currentPassword, cred.password_hash))) {
      throw new LocalError('Current password is incorrect.', 401);
    }
    await putRecord('auth_credentials', {
      ...cred,
      password_hash: await pbkdf2Hash(newPassword),
      updated_at: new Date().toISOString(),
    });
    return { ok: true, message: 'Password updated.' };
  },

  deleteAccount: async (password) => {
    const user = await requireUser();
    const cred = await getRecord('auth_credentials', user.id);
    if (!cred || !(await verifyPassword(password, cred.password_hash))) {
      throw new LocalError('Password confirmation failed.', 401);
    }
    const [resources, files, sessions] = await Promise.all([
      getAllRecords('resources'),
      getAllRecords('files'),
      getAllRecords('sessions'),
    ]);
    for (const f of files) {
      if (f.owner_id === user.id) await deleteRecord('files', f.id);
    }
    for (const r of resources) {
      if (r.owner_id === user.id) await deleteRecord('resources', r.id);
    }
    for (const s of sessions) {
      if (s.user_id === user.id) await deleteRecord('sessions', s.token_hash);
    }
    await deleteRecord('auth_credentials', user.id);
    await deleteRecord('accounts', user.id);
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
    return { ok: true };
  },

  listResources: async (params = {}) => {
    await ensureSeeded();
    const user = await requireUser();
    const [allResources, accounts, allFiles, bms, votes] = await Promise.all([
      getAllRecords('resources'),
      getAllRecords('accounts'),
      getAllRecords('files'),
      getAllRecords('bookmarks'),
      getAllRecords('helpful_votes'),
    ]);

    const accountsMap = new Map(accounts.map((a) => [a.id, a]));
    const filesMap = new Map();
    for (const f of allFiles) {
      if (!filesMap.has(f.resource_id)) filesMap.set(f.resource_id, []);
      filesMap.get(f.resource_id).push(f);
    }
    const savedSet = new Set(bms.filter((b) => b.user_id === user.id).map((b) => b.resource_id));
    const helpfulSet = new Set(votes.filter((v) => v.user_id === user.id).map((v) => v.resource_id));

    const q = String(params.q || '').trim().toLowerCase();
    let filtered = allResources.filter((r) => {
      if (params.category && params.category !== 'all' && r.category !== params.category) return false;
      if (params.department && params.department !== 'all' && r.department !== params.department) return false;
      if (params.regulation && params.regulation !== 'all' && r.regulation !== params.regulation) return false;
      if (params.semester && params.semester !== 'all' && Number(r.semester) !== Number(params.semester)) return false;
      if (params.mine === 'true' && r.owner_id !== user.id) return false;
      if (params.saved === 'true' && !savedSet.has(r.id)) return false;
      if (q) {
        const hay = `${r.title} ${r.subject_code} ${r.subject_name} ${r.description} ${r.body_text} ${accountsMap.get(r.owner_id)?.alias || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (params.sort === 'helpful') {
      filtered.sort((a, b) => (b.helpful_count || 0) - (a.helpful_count || 0));
    } else if (params.sort === 'title') {
      filtered.sort((a, b) => a.title.localeCompare(b.title));
    } else {
      filtered.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    }

    const items = await Promise.all(
      filtered.map((r) => formatResource(r, user.id, accountsMap, filesMap, savedSet, helpfulSet))
    );

    const counts = { all: allResources.length, notes: 0, 'exam-papers': 0, 'lab-manuals': 0, 'study-info': 0, mine: 0, saved: savedSet.size };
    for (const r of allResources) {
      if (counts[r.category] !== undefined) counts[r.category] += 1;
      if (r.owner_id === user.id) counts.mine += 1;
    }

    return { items, total: items.length, counts };
  },

  getResource: async (id) => {
    const user = await requireUser();
    return { item: await loadFormattedResource(id, user.id) };
  },

  createResource: async (formData) => {
    const user = await requireUser();
    const title = String(formData.get('title') || '').trim();
    if (title.length < 3) throw new LocalError('Title must be at least 3 characters long.', 400);
    const bodyText = String(formData.get('bodyText') || '').trim();
    const externalUrl = String(formData.get('externalUrl') || '').trim();
    const rawFiles = formData.getAll('files').filter((f) => f && f.size > 0);
    if (!bodyText && !externalUrl && rawFiles.length === 0) {
      throw new LocalError('Please attach a file, add study notes text, or provide a link.', 400);
    }
    if (rawFiles.length > MAX_FILES) throw new LocalError(`Max ${MAX_FILES} files per resource.`, 400);
    if (externalUrl && !/^https?:\/\//i.test(externalUrl)) {
      throw new LocalError('Reference link must start with https:// or http://.', 400);
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    await putRecord('resources', {
      id,
      owner_id: user.id,
      title,
      category: String(formData.get('category') || 'notes'),
      department: String(formData.get('department') || 'CSE'),
      regulation: String(formData.get('regulation') || 'R22'),
      semester: Number(formData.get('semester') || 1),
      subject_code: String(formData.get('subjectCode') || '').trim().toUpperCase(),
      subject_name: String(formData.get('subjectName') || '').trim(),
      exam_type: String(formData.get('examType') || '').trim(),
      exam_year: formData.get('examYear') ? Number(formData.get('examYear')) : null,
      description: String(formData.get('description') || '').trim(),
      body_text: bodyText,
      external_url: externalUrl,
      helpful_count: 0,
      created_at: nowIso,
      updated_at: nowIso,
    });

    for (const file of rawFiles) {
      const check = validateFileItem(file);
      await putRecord('files', {
        id: crypto.randomUUID(),
        resource_id: id,
        owner_id: user.id,
        display_name: check.name,
        mime_type: check.mime,
        ext: check.ext,
        size_bytes: file.size,
        metadata_stripped: false,
        blob: file,
        created_at: nowIso,
      });
    }

    return { ok: true, item: await loadFormattedResource(id, user.id) };
  },

  updateResource: async (id, payload) => {
    const user = await requireUser();
    const existing = await getRecord('resources', id);
    if (!existing) throw new LocalError('Resource not found.', 404);
    if (existing.owner_id !== user.id) {
      throw new LocalError('Permission denied. Only the uploader can edit this resource.', 403);
    }
    await putRecord('resources', {
      ...existing,
      title: String(payload.title || existing.title).trim(),
      category: payload.category || existing.category,
      department: payload.department || existing.department,
      regulation: payload.regulation || existing.regulation,
      semester: Number(payload.semester || existing.semester),
      subject_code: String(payload.subjectCode ?? existing.subject_code).trim().toUpperCase(),
      subject_name: String(payload.subjectName ?? existing.subject_name).trim(),
      exam_type: String(payload.examType ?? existing.exam_type).trim(),
      exam_year: payload.examYear ? Number(payload.examYear) : null,
      description: String(payload.description ?? existing.description).trim(),
      body_text: String(payload.bodyText ?? existing.body_text).trim(),
      external_url: String(payload.externalUrl ?? existing.external_url).trim(),
      updated_at: new Date().toISOString(),
    });
    return { ok: true, item: await loadFormattedResource(id, user.id) };
  },

  addResourceFiles: async (id, formData) => {
    const user = await requireUser();
    const existing = await getRecord('resources', id);
    if (!existing) throw new LocalError('Resource not found.', 404);
    if (existing.owner_id !== user.id) {
      throw new LocalError('Permission denied. Only the uploader can add files.', 403);
    }
    const allFiles = (await getAllRecords('files')).filter((f) => f.resource_id === id);
    const incoming = formData.getAll('files').filter((f) => f && f.size > 0);
    if (allFiles.length + incoming.length > MAX_FILES) {
      throw new LocalError(`A resource can have at most ${MAX_FILES} files.`, 400);
    }
    const nowIso = new Date().toISOString();
    for (const file of incoming) {
      const check = validateFileItem(file);
      await putRecord('files', {
        id: crypto.randomUUID(),
        resource_id: id,
        owner_id: user.id,
        display_name: check.name,
        mime_type: check.mime,
        ext: check.ext,
        size_bytes: file.size,
        metadata_stripped: false,
        blob: file,
        created_at: nowIso,
      });
    }
    return { ok: true, item: await loadFormattedResource(id, user.id) };
  },

  deleteResourceFile: async (id, fileId) => {
    const user = await requireUser();
    const existing = await getRecord('resources', id);
    if (!existing) throw new LocalError('Resource not found.', 404);
    if (existing.owner_id !== user.id) {
      throw new LocalError('Permission denied. Only the uploader can remove files.', 403);
    }
    await deleteRecord('files', fileId);
    if (blobUrlCache.has(fileId)) {
      URL.revokeObjectURL(blobUrlCache.get(fileId));
      blobUrlCache.delete(fileId);
    }
    return { ok: true, item: await loadFormattedResource(id, user.id) };
  },

  deleteResource: async (id) => {
    const user = await requireUser();
    const existing = await getRecord('resources', id);
    if (!existing) throw new LocalError('Resource not found.', 404);
    if (existing.owner_id !== user.id) {
      throw new LocalError('Permission denied. Only the uploader can delete this resource.', 403);
    }
    const files = (await getAllRecords('files')).filter((f) => f.resource_id === id);
    for (const f of files) {
      await deleteRecord('files', f.id);
      if (blobUrlCache.has(f.id)) {
        URL.revokeObjectURL(blobUrlCache.get(f.id));
        blobUrlCache.delete(f.id);
      }
    }
    await deleteRecord('resources', id);
    return { ok: true };
  },

  toggleBookmark: async (id) => {
    const user = await requireUser();
    const key = `${user.id}:${id}`;
    const existing = await getRecord('bookmarks', key);
    if (existing) {
      await deleteRecord('bookmarks', key);
      return { ok: true, isSaved: false };
    }
    await putRecord('bookmarks', { key, user_id: user.id, resource_id: id });
    return { ok: true, isSaved: true };
  },

  toggleHelpful: async (id) => {
    const user = await requireUser();
    const key = `${user.id}:${id}`;
    const existing = await getRecord('helpful_votes', key);
    if (existing) await deleteRecord('helpful_votes', key);
    else await putRecord('helpful_votes', { key, user_id: user.id, resource_id: id });
    const votes = (await getAllRecords('helpful_votes')).filter((v) => v.resource_id === id);
    const r = await getRecord('resources', id);
    const baseSeed = r?.id?.startsWith('sample-') ? r.helpful_count - (existing ? 1 : -1) : votes.length;
    const nextCount = r?.id?.startsWith('sample-') ? Math.max(0, baseSeed) : votes.length;
    if (r) await putRecord('resources', { ...r, helpful_count: nextCount });
    return { ok: true, isHelpful: !existing, helpfulCount: nextCount };
  },

  getFileUrl: async (fileId) => {
    if (blobUrlCache.has(fileId)) return blobUrlCache.get(fileId);
    const rec = await getRecord('files', fileId);
    if (!rec?.blob) throw new LocalError('File not found.', 404);
    const url = URL.createObjectURL(rec.blob);
    blobUrlCache.set(fileId, url);
    return url;
  },

  fetchFileText: async (fileId) => {
    const rec = await getRecord('files', fileId);
    if (!rec?.blob) throw new LocalError('File not found.', 404);
    return rec.blob.text();
  },
};
