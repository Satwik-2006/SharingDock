import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { createLocalStorage } from './storage.js';

/**
 * Minimal pure-JS PDF 1.4 generator so seeded MLRITM notes and question papers
 * render crisply inside the built-in PDF preview drawer with zero external deps.
 */
function buildSamplePdf(title, subtitle, lines) {
  const esc = (str) =>
    String(str)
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
    if (line === '') {
      ops.push('0 -11 Td');
    } else if (line.startsWith('# ')) {
      ops.push('/F2 12 Tf');
      ops.push(`(${esc(line.slice(2))}) Tj`);
      ops.push('/F1 10.5 Tf');
      ops.push('0 -17 Td');
    } else {
      ops.push(`(${esc(line)}) Tj`);
      ops.push('0 -16 Td');
    }
  }

  ops.push('0.47 0.51 0.55 rg');
  ops.push('/F1 8.5 Tf');
  ops.push('ET');
  ops.push('BT /F1 8.5 Tf 48 42 Td (SharingDock MLRITM Study Archive  |  Sample reference document  |  Zero personal data stored) Tj ET');

  const streamContent = ops.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj',
    `6 0 obj << /Length ${Buffer.byteLength(streamContent, 'utf8')} >> stream\n${streamContent}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${obj}\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

export async function seedIfEmpty(db, storage) {
  const existing = db.prepare('SELECT COUNT(*) AS cnt FROM resources').get().cnt;
  if (existing > 0) return false;

  const systemOwnerId = '00000000-0000-4000-8000-000000000001';
  const now = Date.now();
  const daysAgo = (d) => new Date(now - d * 24 * 60 * 60 * 1000).toISOString();

  db.prepare(
    'INSERT OR IGNORE INTO accounts (id, alias, is_system, created_at) VALUES (?, ?, 1, ?)'
  ).run(systemOwnerId, 'MLR-Archive', daysAgo(45));

  const samples = [
    {
      title: 'DBMS Complete Unit 1-3 Lecture Notes (Normalization & ER Models)',
      category: 'notes',
      department: 'CSE',
      regulation: 'R22',
      semester: 4,
      subjectCode: 'CS403PC',
      subjectName: 'Database Management Systems',
      examType: '',
      examYear: null,
      description:
        'Condensed revision notes covering ER diagrams, relational algebra, functional dependencies, 1NF to BCNF decomposition, and indexing basics.',
      bodyText:
        'Key revision takeaways:\n\n1. Lossless-join decomposition check: R1 intersect R2 must be a superkey of R1 or R2.\n2. BCNF strictly requires X -> Y to have X as a superkey (always lossless, not always dependency preserving).\n3. 3NF guarantees both lossless join and dependency preservation.\n4. B+ Trees keep all data pointers at leaf nodes linked sequentially for fast range queries.',
      externalUrl: '',
      helpfulCount: 14,
      createdAt: daysAgo(2),
      files: [
        {
          name: 'CS403PC_DBMS_Units_1_to_3_Notes.pdf',
          ext: '.pdf',
          mimeType: 'application/pdf',
          buffer: buildSamplePdf(
            'Database Management Systems (CS403PC)',
            'MLRITM  |  CSE  |  R22  |  Semester IV  |  Sample Revision Notes (Units 1-3)',
            [
              '# Unit I: ER Modelling & Relational Basics',
              '- Entity sets, weak entities, total vs partial participation, cardinality ratios.',
              '- Mapping ER diagrams to relational schemas; handling composite and multivalued attributes.',
              '- Integrity constraints: Domain, Entity Integrity (PK not null), Referential Integrity (FK).',
              '',
              '# Unit II: Relational Algebra & SQL',
              '- Core operators: Selection (sigma), Projection (pi), Union, Set Difference, Cartesian Product.',
              '- Division operator is essential for "for all" queries in mid/semester exams.',
              '- Triggers, views, correlated subqueries, GROUP BY / HAVING execution order.',
              '',
              '# Unit III: Schema Refinement & Normalization',
              '- Closure of attribute sets (X+) and canonical (minimal) cover algorithm.',
              '- 1NF: atomic values. 2NF: no partial dependency on candidate key.',
              '- 3NF: no transitive dependency for non-prime attributes.',
              '- BCNF: for every non-trivial X -> Y, X must be a superkey.',
              '',
              '# Quick Exam Tip',
              'Always list candidate keys first before proving highest normal form, then check',
              'lossless join and dependency preservation explicitly for full marks.',
            ]
          ),
        },
      ],
    },
    {
      title: 'Operating Systems Semester End Question Paper - R22 Pattern',
      category: 'exam-papers',
      department: 'CSE',
      regulation: 'R22',
      semester: 4,
      subjectCode: 'CS402PC',
      subjectName: 'Operating Systems',
      examType: 'Semester End',
      examYear: 2025,
      description:
        'Sample Part-A (short answers) and Part-B (essay) layout for OS covering CPU scheduling, deadlocks, paging, and disk scheduling.',
      bodyText:
        'Format reminder: Part A carries 10 compulsory short questions (1 mark/2 mark style). Part B has 5 either-or unit questions. Practice Banker algorithm tables and page-fault counts (FIFO, LRU, Optimal) cleanly.',
      externalUrl: '',
      helpfulCount: 19,
      createdAt: daysAgo(5),
      files: [
        {
          name: 'CS402PC_OS_SemEnd_2025_Sample.pdf',
          ext: '.pdf',
          mimeType: 'application/pdf',
          buffer: buildSamplePdf(
            'Operating Systems (CS402PC) - Model Sem Paper',
            'MLRITM  |  CSE  |  R22  |  Semester IV  |  Exam Pattern: 3 Hours, Max 60 Marks',
            [
              '# Part A (Short Answer Questions)',
              '1. Distinguish between preemptive and non-preemptive CPU scheduling.',
              '2. State the four Coffman conditions necessary for deadlock.',
              '3. What is Belady anomaly? Which page replacement algorithm exhibits it?',
              '4. Compare internal fragmentation with external fragmentation.',
              '5. Explain the role of the inode structure in Unix file systems.',
              '',
              '# Part B (Unit-Wise Essay Questions)',
              'Unit I: Compare monolithic, layered, and microkernel architectures with diagrams.',
              'Unit II: Calculate avg waiting & turnaround time for RR (q=3), SRTF, and Priority.',
              'Unit III: Solve Banker safety algorithm and illustrate Producer-Consumer with semaphores.',
              'Unit IV: Compute page faults for 7,0,1,2,0,3,0,4,2,3,0,3 with 3 frames (FIFO, LRU, Opt).',
              'Unit V: Compare SSTF, SCAN, and C-SCAN disk scheduling head movement.',
            ]
          ),
        },
      ],
    },
    {
      title: 'Design & Analysis of Algorithms — Mid-2 Preparation Sheet',
      category: 'exam-papers',
      department: 'CSE (AI & ML)',
      regulation: 'R22',
      semester: 4,
      subjectCode: 'AM401PC',
      subjectName: 'Design and Analysis of Algorithms',
      examType: 'Mid-2',
      examYear: 2026,
      description:
        'Dynamic programming, backtracking, and branch-and-bound practice problems compiled for Mid-2 revision.',
      bodyText:
        'Focus topics:\n- 0/1 Knapsack DP table vs Greedy Fractional Knapsack\n- Matrix Chain Multiplication recurrence & optimal parenthesization\n- N-Queens & Graph Coloring state-space tree\n- P, NP, NP-Complete, NP-Hard reductions (SAT -> 3-SAT -> Clique)',
      externalUrl: '',
      helpfulCount: 11,
      createdAt: daysAgo(7),
      files: [
        {
          name: 'DAA_Mid2_Important_Problems.md',
          ext: '.md',
          mimeType: 'text/markdown; charset=utf-8',
          buffer: Buffer.from(
            `# DAA Mid-2 Revision Checklist\n\n## Dynamic Programming\n- 0/1 Knapsack: \`dp[i][w] = max(dp[i-1][w], val[i] + dp[i-1][w-wt[i]])\`\n- Optimal Binary Search Tree (OBST) cost matrix\n- All-Pairs Shortest Path (Floyd-Warshall): O(V^3)\n- Travelling Salesperson Problem (TSP) held-karp recurrence\n\n## Backtracking\n- 4-Queens / 8-Queens bounding function\n- Sum of Subsets with pruning (` +
              '`s + w[k] <= M`' +
              `)\n- Hamiltonian Cycles\n\n## NP Complexity\n- Explain polynomial-time verification vs solvability.\n- Cook's Theorem statement & reduction diagram.\n`,
            'utf8'
          ),
        },
      ],
    },
    {
      title: 'Digital Logic & Computer Organization Lab Manual Summary',
      category: 'lab-manuals',
      department: 'ECE',
      regulation: 'R24',
      semester: 3,
      subjectCode: 'EC305PC',
      subjectName: 'Digital Electronics Lab',
      examType: '',
      examYear: null,
      description:
        'Concise pinout checklist, IC numbers, truth-table verification list, and viva questions for Semester 3 Digital Electronics Lab.',
      bodyText:
        'IC Quick Sheet:\n- 7400: Quad 2-input NAND\n- 7402: Quad 2-input NOR\n- 7404: Hex Inverter (NOT)\n- 7408: Quad 2-input AND\n- 7432: Quad 2-input OR\n- 7486: Quad 2-input XOR\n- 7474: Dual D Flip-Flop\n- 7476: Dual JK Flip-Flop\n\nAlways verify VCC (pin 14 or 16) and GND before powering the breadboard trainer kit.',
      externalUrl: '',
      helpfulCount: 9,
      createdAt: daysAgo(11),
      files: [],
    },
    {
      title: 'Engineering Mathematics-I Formula Sheet (Matrices & Calculus)',
      category: 'notes',
      department: 'Freshman (1st Yr)',
      regulation: 'R24',
      semester: 1,
      subjectCode: 'MA101BS',
      subjectName: 'Matrices and Calculus',
      examType: '',
      examYear: null,
      description:
        'Quick last-minute formulas for eigenvalues, Cayley-Hamilton theorem, Rolle/Lagrange MVT, Beta-Gamma functions, and multiple integrals.',
      bodyText:
        'Remember: for Beta-Gamma conversion, B(m, n) = Gamma(m) * Gamma(n) / Gamma(m + n), and Gamma(1/2) = sqrt(pi).',
      externalUrl: '',
      helpfulCount: 24,
      createdAt: daysAgo(14),
      files: [
        {
          name: 'MA101BS_Formula_Digest.pdf',
          ext: '.pdf',
          mimeType: 'application/pdf',
          buffer: buildSamplePdf(
            'Matrices & Calculus (MA101BS) Formula Sheet',
            'MLRITM  |  Freshman Engineering (1st Year)  |  R24  |  Semester I',
            [
              '# Matrices & Linear Systems',
              '- Rank(A) = number of non-zero rows in echelon form.',
              '- Consistent iff Rank(A) = Rank([A|B]); unique iff Rank = n.',
              '- Cayley-Hamilton: every square matrix satisfies its characteristic eqn |A - lambda I| = 0.',
              '- Quadratic forms: index (p), signature (2p - r), positive definite iff all eigenvalues > 0.',
              '',
              '# Mean Value Theorems & Multivariable Calculus',
              '- Rolle: f(a)=f(b) => f\'(c)=0.  Lagrange: f\'(c) = (f(b)-f(a))/(b-a).',
              '- Jacobian J = det(d(u,v)/d(x,y)); polar dx dy = r dr dtheta.',
              '- Spherical coordinates: dx dy dz = r^2 sin(phi) dr dphi dtheta.',
              '',
              '# Improper Integrals (Beta & Gamma)',
              '- Gamma(n+1) = n * Gamma(n) = n!   |   Gamma(1/2) = sqrt(pi).',
              '- B(m,n) = integral_0^1 x^(m-1)(1-x)^(n-1) dx = Gamma(m)Gamma(n)/Gamma(m+n).',
            ]
          ),
        },
      ],
    },
    {
      title: 'Thermodynamics — Important Derivations & Mollier Chart Guide',
      category: 'notes',
      department: 'MECH',
      regulation: 'R22',
      semester: 3,
      subjectCode: 'ME302PC',
      subjectName: 'Thermodynamics',
      examType: '',
      examYear: null,
      description:
        'Step-by-step summary of SFEE applications (nozzle, turbine, compressor), Carnot cycle, entropy inequality, and pure substance properties.',
      bodyText:
        'Always convert gauge pressure to absolute pressure (P_abs = P_atm + P_gauge) and Celsius to Kelvin (+273.15) before substituting in ideal gas relations!',
      externalUrl: '',
      helpfulCount: 7,
      createdAt: daysAgo(18),
      files: [
        {
          name: 'ME302PC_SFEE_CheatSheet.txt',
          ext: '.txt',
          mimeType: 'text/plain; charset=utf-8',
          buffer: Buffer.from(
            'STEADY FLOW ENERGY EQUATION (SFEE)\n' +
              'h1 + V1^2/2000 + g*z1/1000 + q = h2 + V2^2/2000 + g*z2/1000 + w  (in kJ/kg)\n\n' +
              'Common Devices:\n' +
              '- Nozzle / Diffuser: q = 0, w = 0, dz = 0 -> V2 = sqrt(V1^2 + 2000*(h1 - h2))\n' +
              '- Turbine: q = 0, dz = 0 -> w = h1 - h2\n' +
              '- Compressor / Pump: q = 0, dz = 0 -> w_in = h2 - h1\n' +
              '- Throttling valve: q = 0, w = 0 -> h1 = h2 (isenthalpic)\n',
            'utf8'
          ),
        },
      ],
    },
    {
      title: 'Official MLRITM Exam Circulars & Semester Prep Links',
      category: 'study-info',
      department: 'All Departments',
      regulation: 'R24',
      semester: 1,
      subjectCode: 'INFO',
      subjectName: 'General Academic Information',
      examType: '',
      examYear: null,
      description:
        'Bookmark list of official MLRITM examination portal notices, CBT timetable updates, and central library digital resource reminders.',
      bodyText:
        'How to use SharingDock safely:\n- Never upload documents containing student phone numbers, addresses, hall-ticket personal sheets, or ID scans.\n- Always double-check final exam timetables directly on the official MLRITM website before your exam day.\n- Use your own uploads tab to keep your study notes updated for juniors.',
      externalUrl: 'https://www.mlritm.ac.in/',
      helpfulCount: 16,
      createdAt: daysAgo(1),
      files: [],
    },
  ];

  const insertResource = db.prepare(
    `INSERT INTO resources (
       id, owner_id, title, category, department, regulation, semester,
       subject_code, subject_name, exam_type, exam_year, description,
       body_text, external_url, helpful_count, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const insertFile = db.prepare(
    `INSERT INTO resource_files (
       id, resource_id, owner_id, storage_key, display_name,
       mime_type, ext, size_bytes, sha256, metadata_stripped, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  );

  for (const s of samples) {
    const resourceId = crypto.randomUUID();
    insertResource.run(
      resourceId,
      systemOwnerId,
      s.title,
      s.category,
      s.department,
      s.regulation,
      s.semester,
      s.subjectCode,
      s.subjectName,
      s.examType,
      s.examYear,
      s.description,
      s.bodyText,
      s.externalUrl,
      s.helpfulCount,
      s.createdAt,
      s.createdAt
    );

    for (const f of s.files) {
      const stored = await storage.save(f.buffer, f.ext);
      insertFile.run(
        crypto.randomUUID(),
        resourceId,
        systemOwnerId,
        stored.storageKey,
        f.name,
        f.mimeType,
        f.ext,
        stored.sizeBytes,
        stored.sha256,
        s.createdAt
      );
    }
  }

  return true;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  const storage = createLocalStorage(config.uploadDir);
  const didSeed = await seedIfEmpty(db, storage);
  console.log(didSeed ? 'Seeded sample MLRITM archive resources.' : 'Archive already has resources; skipped seeding.');
  db.close();
}
