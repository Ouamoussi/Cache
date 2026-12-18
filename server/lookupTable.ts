import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const MAX_LOOKUP_BYTES = 1024 * 1024 * 1024; // 1 GB hard disk cap

export interface LookupEntry {
  id: string;
  title: string;
  subject: string;
  language: 'en' | 'fr' | 'ar';
  content: string;
  tags: string[];
  source: 'core' | 'wikipedia' | 'custom';
  url?: string;
  updatedAt: string;
}

export interface LookupSearchHit extends LookupEntry {
  score: number;
}

interface LookupPackMeta {
  id: string;
  label: string;
  file: string;
  entryCount: number;
  bytes: number;
  updatedAt: string;
}

interface LookupManifest {
  version: number;
  status: 'idle' | 'syncing' | 'ready' | 'partial' | 'error';
  lastSyncedAt: string | null;
  lastError: string | null;
  maxBytes: number;
  diskBytes: number;
  entryCount: number;
  packs: LookupPackMeta[];
}

const ALLOWED_WIKI_HOSTS = new Set([
  'en.wikipedia.org',
  'fr.wikipedia.org',
  'ar.wikipedia.org',
]);

// Curated curriculum topics auto-fetched by the server into the offline lookup table
const AUTO_SYNC_TOPICS: Array<{ lang: 'en' | 'fr' | 'ar'; subject: string; title: string }> = [
  // Mathematics
  { lang: 'en', subject: 'Math', title: 'Pythagorean theorem' },
  { lang: 'en', subject: 'Math', title: 'Quadratic formula' },
  { lang: 'en', subject: 'Math', title: 'Linear equation' },
  { lang: 'en', subject: 'Math', title: 'Prime number' },
  { lang: 'en', subject: 'Math', title: 'Fraction' },
  { lang: 'en', subject: 'Math', title: 'Exponentiation' },
  { lang: 'en', subject: 'Math', title: 'Probability' },
  { lang: 'en', subject: 'Math', title: 'Pi' },
  { lang: 'en', subject: 'Math', title: 'Triangle' },
  { lang: 'en', subject: 'Math', title: 'Cartesian coordinate system' },
  // Physics
  { lang: 'en', subject: 'Physics', title: "Newton's laws of motion" },
  { lang: 'en', subject: 'Physics', title: 'Gravity' },
  { lang: 'en', subject: 'Physics', title: 'Ohm' },
  { lang: 'en', subject: 'Physics', title: 'Speed of light' },
  { lang: 'en', subject: 'Physics', title: 'Kinetic energy' },
  { lang: 'en', subject: 'Physics', title: 'Thermodynamics' },
  { lang: 'en', subject: 'Physics', title: 'Magnetism' },
  { lang: 'en', subject: 'Physics', title: 'Sound' },
  // Chemistry
  { lang: 'en', subject: 'Chemistry', title: 'Periodic table' },
  { lang: 'en', subject: 'Chemistry', title: 'Atom' },
  { lang: 'en', subject: 'Chemistry', title: 'Molecule' },
  { lang: 'en', subject: 'Chemistry', title: 'PH' },
  { lang: 'en', subject: 'Chemistry', title: 'Chemical bond' },
  { lang: 'en', subject: 'Chemistry', title: 'States of matter' },
  { lang: 'en', subject: 'Chemistry', title: 'Water' },
  // Biology & Earth Science
  { lang: 'en', subject: 'Biology', title: 'Photosynthesis' },
  { lang: 'en', subject: 'Biology', title: 'Cell (biology)' },
  { lang: 'en', subject: 'Biology', title: 'DNA' },
  { lang: 'en', subject: 'Biology', title: 'Mitosis' },
  { lang: 'en', subject: 'Biology', title: 'Ecosystem' },
  { lang: 'en', subject: 'Biology', title: 'Respiratory system' },
  { lang: 'en', subject: 'Earth Science', title: 'Water cycle' },
  { lang: 'en', subject: 'Earth Science', title: 'Plate tectonics' },
  { lang: 'en', subject: 'Astronomy', title: 'Solar System' },
  // History & Geography
  { lang: 'en', subject: 'History', title: 'Renaissance' },
  { lang: 'en', subject: 'History', title: 'Industrial Revolution' },
  { lang: 'en', subject: 'History', title: 'Ancient Egypt' },
  { lang: 'en', subject: 'History', title: 'French Revolution' },
  { lang: 'en', subject: 'Geography', title: 'Continent' },
  { lang: 'en', subject: 'Geography', title: 'Equator' },
  // Computer Science
  { lang: 'en', subject: 'Computer Science', title: 'Algorithm' },
  { lang: 'en', subject: 'Computer Science', title: 'Binary number' },
  { lang: 'en', subject: 'Computer Science', title: 'Encryption' },
  { lang: 'en', subject: 'Computer Science', title: 'Data compression' },
  { lang: 'en', subject: 'Computer Science', title: 'HTTP' },
  // French curriculum summaries
  { lang: 'fr', subject: 'Français / Sciences', title: 'Théorème de Pythagore' },
  { lang: 'fr', subject: 'Français / Sciences', title: 'Photosynthèse' },
  { lang: 'fr', subject: 'Français / Sciences', title: 'Révolution française' },
  { lang: 'fr', subject: 'Français / Sciences', title: 'Tableau périodique des éléments' },
  { lang: 'fr', subject: 'Français / Sciences', title: 'Système solaire' },
  // Arabic curriculum summaries
  { lang: 'ar', subject: 'العلوم والرياضيات', title: 'مبرهنة فيثاغورس' },
  { lang: 'ar', subject: 'العلوم والرياضيات', title: 'التمثيل الضوئي' },
  { lang: 'ar', subject: 'العلوم والرياضيات', title: 'الجدول الدوري' },
  { lang: 'ar', subject: 'العلوم والرياضيات', title: 'المجموعة الشمسية' },
  { lang: 'ar', subject: 'العلوم والرياضيات', title: 'الخوارزمية' },
];

// Built-in core knowledge pack written automatically on boot so lookups always work even offline
const CORE_ENTRIES: Array<Omit<LookupEntry, 'id' | 'source' | 'updatedAt'>> = [
  {
    title: 'Pythagorean Theorem',
    subject: 'Math (8th)',
    language: 'en',
    content: 'In a right triangle, a² + b² = c², where a and b are the two shorter legs and c is the hypotenuse opposite the 90° angle. Example: legs 3 and 4 give √(9 + 16) = 5.',
    tags: ['math', 'geometry', 'triangle', 'hypotenuse', 'algebra'],
  },
  {
    title: 'Quadratic Formula',
    subject: 'Math (9th)',
    language: 'en',
    content: 'For ax² + bx + c = 0 (a ≠ 0), the solutions are x = (-b ± √(b² - 4ac)) / (2a). The discriminant Δ = b² - 4ac tells you how many real solutions exist: 2 if Δ > 0, 1 if Δ = 0, 0 if Δ < 0.',
    tags: ['math', 'algebra', 'quadratic', 'discriminant', 'equations'],
  },
  {
    title: 'Linear Equations & Slope',
    subject: 'Math (8th)',
    language: 'en',
    content: 'Slope-intercept form is y = mx + b. m = (y₂ - y₁) / (x₂ - x₁) is the slope (rise over run) and b is the y-intercept where the line crosses the y-axis.',
    tags: ['math', 'slope', 'linear', 'graph', 'intercept'],
  },
  {
    title: 'Exponents Rules',
    subject: 'Math (7th–9th)',
    language: 'en',
    content: 'Product: aᵐ·aⁿ = aᵐ⁺ⁿ. Quotient: aᵐ/aⁿ = aᵐ⁻ⁿ. Power of a power: (aᵐ)ⁿ = aᵐ·ⁿ. Zero exponent: a⁰ = 1 (a ≠ 0). Negative exponent: a⁻ⁿ = 1/aⁿ.',
    tags: ['math', 'exponents', 'powers', 'algebra'],
  },
  {
    title: 'Order of Operations (PEMDAS)',
    subject: 'Math (7th)',
    language: 'en',
    content: 'Evaluate expressions in order: Parentheses, Exponents, Multiplication and Division (left to right), Addition and Subtraction (left to right).',
    tags: ['math', 'pemdas', 'arithmetic', 'order'],
  },
  {
    title: 'Area & Volume Quick Sheet',
    subject: 'Math (7th–9th)',
    language: 'en',
    content: 'Triangle area = ½bh. Circle area = πr², circumference = 2πr. Rectangle = l·w. Cylinder volume = πr²h. Sphere volume = (4/3)πr³. Cone volume = ⅓πr²h.',
    tags: ['math', 'geometry', 'area', 'volume', 'circle', 'cylinder'],
  },
  {
    title: 'Newton’s Three Laws of Motion',
    subject: 'Physics (8th–9th)',
    language: 'en',
    content: '1st (Inertia): Objects stay at rest or in constant motion unless acted on by a net force. 2nd: F = m·a (force equals mass times acceleration). 3rd: Every action has an equal and opposite reaction.',
    tags: ['physics', 'newton', 'force', 'motion', 'acceleration', 'inertia'],
  },
  {
    title: 'Ohm’s Law & Electrical Power',
    subject: 'Physics (9th)',
    language: 'en',
    content: 'V = I·R where V is voltage (volts), I is current (amperes), and R is resistance (ohms). Electrical power is P = V·I (watts). Series resistors add (R₁ + R₂); parallel adds reciprocals (1/R₁ + 1/R₂).',
    tags: ['physics', 'electricity', 'ohm', 'voltage', 'current', 'resistance'],
  },
  {
    title: 'Speed, Density & Energy Formulas',
    subject: 'Physics (7th–9th)',
    language: 'en',
    content: 'Speed v = d/t. Density ρ = m/V. Kinetic energy KE = ½mv². Gravitational potential energy PE = mgh (g ≈ 9.81 m/s² on Earth). Work W = F·d.',
    tags: ['physics', 'speed', 'density', 'energy', 'kinetic', 'potential'],
  },
  {
    title: 'Photosynthesis & Cellular Respiration',
    subject: 'Biology (7th–9th)',
    language: 'en',
    content: 'Photosynthesis (chloroplasts): 6CO₂ + 6H₂O + light → C₆H₁₂O₆ + 6O₂. Cellular respiration (mitochondria) reverses this to release usable ATP energy from glucose and oxygen.',
    tags: ['biology', 'photosynthesis', 'respiration', 'plants', 'atp', 'chloroplast'],
  },
  {
    title: 'Animal vs Plant Cell Organelles',
    subject: 'Biology (7th)',
    language: 'en',
    content: 'Both have a nucleus (DNA control), cytoplasm, cell membrane, ribosomes (protein), and mitochondria (energy). Plant cells additionally have a rigid cell wall, chloroplasts, and a large central vacuole.',
    tags: ['biology', 'cell', 'organelles', 'plant', 'animal', 'mitochondria'],
  },
  {
    title: 'DNA & Base Pairing Rules',
    subject: 'Biology (9th)',
    language: 'en',
    content: 'DNA is a double helix made of nucleotides. Base pairs always match A–T (Adenine–Thymine) and C–G (Cytosine–Guanine). In RNA, Uracil (U) replaces Thymine.',
    tags: ['biology', 'dna', 'rna', 'genetics', 'bases'],
  },
  {
    title: 'Atomic Structure & Periodic Table Basics',
    subject: 'Chemistry (8th–9th)',
    language: 'en',
    content: 'Atomic number Z = number of protons (identifies the element). Mass number A = protons + neutrons. Neutral atoms have equal protons and electrons. Groups share outer valence electrons and similar reactivity.',
    tags: ['chemistry', 'atom', 'proton', 'electron', 'periodic', 'neutron'],
  },
  {
    title: 'pH Scale (Acids, Neutral, Bases)',
    subject: 'Chemistry (8th)',
    language: 'en',
    content: 'pH runs from 0 to 14. Below 7 is acidic (lemon juice ~2), 7 is neutral (pure water), above 7 is basic/alkaline (baking soda ~9, soap ~10). Each step is a 10× change in H⁺ concentration.',
    tags: ['chemistry', 'ph', 'acid', 'base', 'water'],
  },
  {
    title: 'States of Matter & Phase Changes',
    subject: 'Chemistry (7th)',
    language: 'en',
    content: 'Solid (fixed shape & volume), Liquid (fixed volume, flows), Gas (fills container). Melting (solid→liquid), freezing, evaporation/boiling (liquid→gas), condensation (gas→liquid), sublimation (solid→gas).',
    tags: ['chemistry', 'matter', 'solid', 'liquid', 'gas', 'evaporation'],
  },
  {
    title: 'English Grammar: Parts of Speech & Tenses',
    subject: 'English (7th–9th)',
    language: 'en',
    content: 'Main parts of speech: noun, pronoun, verb, adjective, adverb, preposition, conjunction, interjection. Common tenses: simple, continuous/progressive, perfect, and perfect continuous (past, present, future).',
    tags: ['english', 'grammar', 'tenses', 'verbs', 'nouns'],
  },
  {
    title: 'Le théorème de Pythagore (Résumé)',
    subject: 'Mathématiques (FR)',
    language: 'fr',
    content: 'Dans un triangle rectangle, le carré de l’hypoténuse est égal à la somme des carrés des deux autres côtés : a² + b² = c². Sa réciproque permet de prouver qu’un triangle est rectangle.',
    tags: ['maths', 'pythagore', 'triangle', 'géométrie', 'français'],
  },
  {
    title: 'Les lois de Newton (Résumé)',
    subject: 'Physique (FR)',
    language: 'fr',
    content: '1re loi (inertie) : sans force résultante, la vitesse reste constante. 2e loi : F = m × a. 3e loi (action-réaction) : toute force exercée entraîne une force opposée de même intensité.',
    tags: ['physique', 'newton', 'force', 'inertie', 'français'],
  },
  {
    title: 'La photosynthèse (Résumé)',
    subject: 'SVT (FR)',
    language: 'fr',
    content: 'Les plantes utilisent la lumière solaire, le CO₂ et l’eau dans les chloroplastes pour produire du glucose et rejeter du dioxygène (O₂) : 6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂.',
    tags: ['svt', 'biologie', 'photosynthèse', 'plantes', 'français'],
  },
  {
    title: 'الأعداد والأُسس — ملخص سريع',
    subject: 'الرياضيات (AR)',
    language: 'ar',
    content: 'عند ضرب قوى لها نفس الأساس نجمع الأسس: aᵐ × aⁿ = aᵐ⁺ⁿ. وعند القسمة نطرح الأسس: aᵐ / aⁿ = aᵐ⁻ⁿ. وأي عدد غير صفري مرفوع للأس صفر يساوي 1.',
    tags: ['رياضيات', 'أسس', 'جبر', 'عربي'],
  },
  {
    title: 'مبرهنة فيثاغورس (ملخص)',
    subject: 'الرياضيات (AR)',
    language: 'ar',
    content: 'في المثلث القائم الزاوية، مربع طول الوتر يساوي مجموع مربعي طولي الضلعين القائمين: a² + b² = c².',
    tags: ['رياضيات', 'فيثاغورس', 'هندسة', 'مثلث'],
  },
  {
    title: 'التمثيل الضوئي (ملخص)',
    subject: 'العلوم (AR)',
    language: 'ar',
    content: 'تقوم النباتات الخضراء بتحويل ثاني أكسيد الكربون والماء بوجود ضوء الشمس والكلوروفيل إلى جلوكوز وأكسجين: 6CO₂ + 6H₂O + ضوء → C₆H₁₂O₆ + 6O₂.',
    tags: ['علوم', 'أحياء', 'نباتات', 'تمثيل'],
  },
  {
    title: 'Cache Platform — Cimgr (.cimg) Format',
    subject: 'Cache Docs',
    language: 'en',
    content: 'Cimgr is Cache’s pure-JavaScript image compressor. It quantizes color channels slightly, groups repeating 24-bit RGB bytes into repeatables like 0x100251 = [(1,2),(551,545)], and reconstructs the bitmap on decode to save disk space.',
    tags: ['cache', 'cimgr', 'cimg', 'compression', 'images'],
  },
  {
    title: 'Cache Platform — Automatic ETE Tokenization',
    subject: 'Cache Docs',
    language: 'en',
    content: 'Every conversation holds a 128-character mixed ETE token. On every message read and send, the Cache API issues a single-use nonce and verifies the client’s HMAC-SHA256 signature computed from nonce, thread ID, timestamp, and payload SHA-256 hash.',
    tags: ['cache', 'ete', 'encryption', 'security', 'hmac'],
  },
  {
    title: 'Cache Platform — Discached Mode & Instants',
    subject: 'Cache Docs',
    language: 'en',
    content: 'Caches (Instants) are 720p photos or ≤60s video+audio clips sent in one tap. Discached Mode is an Android app feature for Bluetooth and restricted local Wi-Fi messaging when standard internet is unavailable, backing up when online.',
    tags: ['cache', 'discached', 'bluetooth', 'instants', 'caches', 'android'],
  },
  {
    title: 'Cache Platform — #handles & Admin Claim',
    subject: 'Cache Docs',
    language: 'en',
    content: 'Accounts use unique handles starting with # (e.g. #yasser). #me is reserved exclusively for the one-time admin verification flow on Sign In. Once claimed, only that account holds admin privileges and manages the server offline lookup table.',
    tags: ['cache', 'handle', 'admin', 'me', 'profile'],
  },
];

export class LookupTableService {
  private readonly baseDir: string;
  private readonly manifestPath: string;
  private readonly corePath: string;
  private readonly wikiPath: string;
  private readonly customPath: string;

  private entries: LookupEntry[] = [];
  private invertedIndex = new Map<string, Set<number>>();
  private manifest: LookupManifest;
  private syncInFlight: Promise<LookupManifest> | null = null;

  constructor(dataDir: string) {
    this.baseDir = path.resolve(dataDir, 'lookup-table');
    this.manifestPath = this.safePath('manifest.json');
    this.corePath = this.safePath('core-curriculum.jsonl');
    this.wikiPath = this.safePath('wikipedia-pack.jsonl');
    this.customPath = this.safePath('custom.jsonl');

    this.manifest = {
      version: 1,
      status: 'idle',
      lastSyncedAt: null,
      lastError: null,
      maxBytes: MAX_LOOKUP_BYTES,
      diskBytes: 0,
      entryCount: 0,
      packs: [],
    };
  }

  private safePath(fileName: string): string {
    const resolved = path.resolve(this.baseDir, fileName);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Unsafe lookup table path.');
    }
    return resolved;
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  private tokenize(text: string): string[] {
    const cleaned = text
      .toLowerCase()
      .normalize('NFKC')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    if (!cleaned) return [];
    const raw = cleaned.split(/\s+/);
    const out: string[] = [];
    for (const tok of raw) {
      if (tok.length >= 2) out.push(tok);
    }
    return Array.from(new Set(out));
  }

  private computeDirectoryBytes(): number {
    this.ensureDir();
    let total = 0;
    for (const name of fs.readdirSync(this.baseDir)) {
      const p = this.safePath(name);
      const stat = fs.statSync(p);
      if (stat.isFile()) total += stat.size;
    }
    return total;
  }

  private writeJsonlAtomic(targetPath: string, items: LookupEntry[]): number {
    this.ensureDir();
    const content = items.map((item) => JSON.stringify(item)).join('\n') + (items.length ? '\n' : '');
    const byteSize = Buffer.byteLength(content, 'utf8');

    // Enforce 1 GB total disk cap across data/lookup-table
    const existingOther = this.computeDirectoryBytes() - (fs.existsSync(targetPath) ? fs.statSync(targetPath).size : 0);
    if (existingOther + byteSize > MAX_LOOKUP_BYTES) {
      throw new Error('Offline lookup table reached the 1 GB maximum disk limit.');
    }

    const tmp = this.safePath(`${path.basename(targetPath)}.${Date.now()}.tmp`);
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, targetPath);
    return byteSize;
  }

  private readJsonl(targetPath: string): LookupEntry[] {
    if (!fs.existsSync(targetPath)) return [];
    const raw = fs.readFileSync(targetPath, 'utf8');
    const out: LookupEntry[] = [];
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed) as LookupEntry;
        if (obj && typeof obj.title === 'string' && typeof obj.content === 'string') {
          out.push(obj);
        }
      } catch {
        // Skip malformed line
      }
    }
    return out;
  }

  private rebuildIndex(): void {
    const core = this.readJsonl(this.corePath);
    const wiki = this.readJsonl(this.wikiPath);
    const custom = this.readJsonl(this.customPath);

    this.entries = [...custom, ...core, ...wiki];
    this.invertedIndex = new Map();

    this.entries.forEach((entry, idx) => {
      const tokens = this.tokenize(
        `${entry.title} ${entry.subject} ${entry.tags.join(' ')} ${entry.content}`
      );
      for (const tok of tokens) {
        let bucket = this.invertedIndex.get(tok);
        if (!bucket) {
          bucket = new Set<number>();
          this.invertedIndex.set(tok, bucket);
        }
        bucket.add(idx);
      }
    });

    const packs: LookupPackMeta[] = [];
    const addPack = (id: string, label: string, p: string, count: number) => {
      if (!fs.existsSync(p)) return;
      const stat = fs.statSync(p);
      packs.push({
        id,
        label,
        file: path.basename(p),
        entryCount: count,
        bytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
      });
    };

    addPack('core', 'Cache Core Curriculum & Docs', this.corePath, core.length);
    addPack('wikipedia', 'Offline Reference Summaries (EN/FR/AR)', this.wikiPath, wiki.length);
    addPack('custom', 'Admin Custom Entries', this.customPath, custom.length);

    this.manifest.packs = packs;
    this.manifest.entryCount = this.entries.length;
    this.manifest.diskBytes = this.computeDirectoryBytes();
    this.manifest.maxBytes = MAX_LOOKUP_BYTES;
    this.saveManifest();
  }

  private saveManifest(): void {
    this.ensureDir();
    const tmp = this.safePath(`manifest.${Date.now()}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(this.manifest, null, 2), 'utf8');
    fs.renameSync(tmp, this.manifestPath);
  }

  public init(): void {
    this.ensureDir();

    if (fs.existsSync(this.manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.manifestPath, 'utf8')) as Partial<LookupManifest>;
        if (parsed && typeof parsed === 'object') {
          this.manifest = {
            ...this.manifest,
            lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
            status: parsed.status === 'ready' || parsed.status === 'partial' ? parsed.status : 'idle',
          };
        }
      } catch {
        // Ignore stale manifest
      }
    }

    // Always ensure core built-in pack is written on boot
    const now = new Date().toISOString();
    const coreEntries: LookupEntry[] = CORE_ENTRIES.map((e, i) => ({
      id: `core-${i + 1}`,
      source: 'core',
      updatedAt: now,
      ...e,
    }));
    this.writeJsonlAtomic(this.corePath, coreEntries);
    this.rebuildIndex();

    // Auto-download supplemental Wikipedia offline pack in background if empty or >24h old
    const existingWiki = this.readJsonl(this.wikiPath);
    const staleMs = 24 * 60 * 60 * 1000;
    const isStale =
      !this.manifest.lastSyncedAt ||
      Date.now() - new Date(this.manifest.lastSyncedAt).getTime() > staleMs;

    if (existingWiki.length < 10 || isStale) {
      void this.syncPacks();
    }
  }

  private async fetchWikiSummary(
    lang: 'en' | 'fr' | 'ar',
    title: string,
    subject: string
  ): Promise<LookupEntry | null> {
    const host = `${lang}.wikipedia.org`;
    if (!ALLOWED_WIKI_HOSTS.has(host)) return null;

    const url = `https://${host}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'CacheStudentLookupSync/1.0 (+offline-lookup-table)',
          Accept: 'application/json',
        },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        title?: string;
        extract?: string;
        content_urls?: { desktop?: { page?: string } };
      };
      const extract = typeof data.extract === 'string' ? data.extract.trim() : '';
      if (!extract || extract.length < 30) return null;
      const pageUrl = data.content_urls?.desktop?.page;
      return {
        id: `wiki-${lang}-${crypto.createHash('sha1').update(title).digest('hex').slice(0, 10)}`,
        title: String(data.title || title).slice(0, 120),
        subject,
        language: lang,
        content: extract.slice(0, 1400),
        tags: this.tokenize(`${title} ${subject}`).slice(0, 8),
        source: 'wikipedia',
        ...(typeof pageUrl === 'string' && pageUrl.startsWith('https://') ? { url: pageUrl } : {}),
        updatedAt: new Date().toISOString(),
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  public syncPacks(): Promise<LookupManifest> {
    if (this.syncInFlight) return this.syncInFlight;

    this.manifest.status = 'syncing';
    this.manifest.lastError = null;
    this.saveManifest();

    this.syncInFlight = (async () => {
      try {
        const existingWiki = this.readJsonl(this.wikiPath);
        const byId = new Map<string, LookupEntry>(existingWiki.map((e) => [e.id, e]));
        let fetchedCount = 0;
        let failedCount = 0;

        // Fetch in small polite batches of 5 to avoid hammering Wikipedia
        for (let i = 0; i < AUTO_SYNC_TOPICS.length; i += 5) {
          if (this.computeDirectoryBytes() >= MAX_LOOKUP_BYTES - 5 * 1024 * 1024) {
            break; // Leave 5 MB headroom below 1 GB cap
          }
          const batch = AUTO_SYNC_TOPICS.slice(i, i + 5);
          const results = await Promise.all(
            batch.map((t) => this.fetchWikiSummary(t.lang, t.title, t.subject))
          );
          for (const item of results) {
            if (item) {
              byId.set(item.id, item);
              fetchedCount += 1;
            } else {
              failedCount += 1;
            }
          }
        }

        if (byId.size > 0) {
          this.writeJsonlAtomic(this.wikiPath, Array.from(byId.values()));
        }

        this.manifest.lastSyncedAt = new Date().toISOString();
        this.manifest.status =
          fetchedCount > 0 && failedCount === 0
            ? 'ready'
            : this.entries.length > 0 || fetchedCount > 0
              ? 'partial'
              : 'error';
        if (failedCount > 0 && fetchedCount === 0) {
          this.manifest.lastError = 'Network unreachable for remote packs — using local core lookup entries.';
        }
        this.rebuildIndex();
        return this.getStatus();
      } catch (err) {
        this.manifest.status = 'error';
        this.manifest.lastError = err instanceof Error ? err.message : 'Sync failed.';
        this.saveManifest();
        return this.getStatus();
      } finally {
        this.syncInFlight = null;
      }
    })();

    return this.syncInFlight;
  }

  public addCustomEntry(input: {
    title: string;
    subject: string;
    language?: 'en' | 'fr' | 'ar';
    content: string;
    tags?: string[];
  }): LookupEntry {
    const cleanTitle = input.title.trim().slice(0, 120);
    const cleanSubject = input.subject.trim().slice(0, 60) || 'Custom';
    const cleanContent = input.content.trim().slice(0, 2000);
    const lang: 'en' | 'fr' | 'ar' =
      input.language === 'fr' || input.language === 'ar' ? input.language : 'en';

    if (cleanTitle.length < 2 || cleanContent.length < 8) {
      throw new Error('Title and content are required for a lookup table entry.');
    }

    const custom = this.readJsonl(this.customPath);
    const entry: LookupEntry = {
      id: `custom-${crypto.randomBytes(6).toString('hex')}`,
      title: cleanTitle,
      subject: cleanSubject,
      language: lang,
      content: cleanContent,
      tags: Array.isArray(input.tags)
        ? input.tags
            .map((t) => String(t).trim().slice(0, 24))
            .filter(Boolean)
            .slice(0, 10)
        : this.tokenize(`${cleanTitle} ${cleanSubject}`).slice(0, 6),
      source: 'custom',
      updatedAt: new Date().toISOString(),
    };

    custom.unshift(entry);
    this.writeJsonlAtomic(this.customPath, custom);
    this.rebuildIndex();
    return entry;
  }

  public getStatus(): LookupManifest {
    return {
      ...this.manifest,
      diskBytes: this.computeDirectoryBytes(),
      entryCount: this.entries.length,
    };
  }

  public search(
    query: string,
    options?: { lang?: 'en' | 'fr' | 'ar'; limit?: number }
  ): {
    query: string;
    hits: LookupSearchHit[];
    totalEntries: number;
    durationMs: number;
    diskBytes: number;
    maxBytes: number;
  } {
    const t0 = performance.now();
    const limit = Math.min(10, Math.max(1, options?.limit ?? 4));
    const qTokens = this.tokenize(query);
    const qLower = query.toLowerCase().trim();

    const scores = new Map<number, number>();
    for (const tok of qTokens) {
      const exact = this.invertedIndex.get(tok);
      if (exact) {
        for (const idx of exact) {
          scores.set(idx, (scores.get(idx) ?? 0) + 3);
        }
      }
      // Lightweight prefix match for partial words (e.g. "pythag" -> "pythagorean")
      if (tok.length >= 4) {
        for (const [term, idxSet] of this.invertedIndex.entries()) {
          if (term !== tok && term.startsWith(tok)) {
            for (const idx of idxSet) {
              scores.set(idx, (scores.get(idx) ?? 0) + 1.5);
            }
          }
        }
      }
    }

    const hits: LookupSearchHit[] = [];
    for (const [idx, baseScore] of scores.entries()) {
      const entry = this.entries[idx];
      if (!entry) continue;
      let score = baseScore;
      const titleLower = entry.title.toLowerCase();
      if (qLower && titleLower.includes(qLower)) score += 6;
      if (options?.lang && entry.language === options.lang) score += 1.2;
      if (entry.source === 'custom') score += 0.8;
      hits.push({ ...entry, score: Math.round(score * 10) / 10 });
    }

    hits.sort((a, b) => b.score - a.score);

    return {
      query: query.trim(),
      hits: hits.slice(0, limit),
      totalEntries: this.entries.length,
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
      diskBytes: this.manifest.diskBytes,
      maxBytes: MAX_LOOKUP_BYTES,
    };
  }
}
