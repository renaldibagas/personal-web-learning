import { copy, type Localized } from './i18n';

export type Direction = 'kertas' | 'malam' | 'sinyal' | 'taman' | 'sorak' | 'kopi';
export type CheerfulDirection = 'taman' | 'sorak' | 'kopi';
export const isCheerful = (
  direction: Direction | null | undefined,
): direction is CheerfulDirection =>
  direction === 'taman' || direction === 'sorak' || direction === 'kopi';
export type Screen = 'dashboard' | 'study' | 'notes' | 'community' | 'settings';
export type SubjectId = 'math' | 'code' | 'security' | 'web';
export type SubjectFilter = SubjectId | 'all';
export type StudyTab = 'flashcards' | 'quiz';
export type Role = 'admin' | 'generator' | 'member';

export const directions: {
  id: Direction;
  letter: string;
  name: Localized;
  descriptor: Localized;
  description: Localized;
  detail: Localized;
}[] = [
  {
    id: 'kertas',
    letter: 'A',
    name: copy('Kertas', 'Paper'),
    descriptor: copy('Ruang di antara baris.', 'Room between the lines.'),
    description: copy(
      'Hangat, lapang, dan sedikit seperti buku kesayangan. Untuk pikiran yang butuh ruang.',
      'Warm, spacious, a little like a well-loved book. For a mind that needs breathing room.',
    ),
    detail: copy(
      'Editorial · kertas hangat · serif',
      'Editorial · warm paper · serif',
    ),
  },
  {
    id: 'malam',
    letter: 'B',
    name: copy('Malam', 'Night'),
    descriptor: copy('Tenang setelah ramai.', 'Quiet after the noise.'),
    description: copy(
      'Meja belajar selepas senja. Informasi rapat, cahaya secukupnya, perhatian tetap utuh.',
      'A desk after dusk. Compact information, just enough light, and space to concentrate.',
    ),
    detail: copy(
      'Fokus malam · arang · monospace',
      'Night focus · charcoal · monospace',
    ),
  },
  {
    id: 'sinyal',
    letter: 'C',
    name: copy('Sinyal', 'Signal'),
    descriptor: copy('Jelas langkah berikutnya.', 'A clear next step.'),
    description: copy(
      'Sistem yang rapi dan langsung terbaca. Satu tempat untuk melihat apa yang perlu dipelajari.',
      'A crisp, readable system. One place to see what deserves your attention next.',
    ),
    detail: copy(
      'Sistem modular · terang · grotesk',
      'Modular system · daylight · grotesque',
    ),
  },
  {
    id: 'taman',
    letter: 'D',
    name: copy('Taman', 'Garden'),
    descriptor: copy('Ada yang tumbuh hari ini.', 'Something grew today.'),
    description: copy(
      'Seperti merawat kebun kecil. Beri perhatian sedikit demi sedikit, lalu lihat pemahamanmu tumbuh.',
      'Like tending a little garden. A little care, a little time, and room for understanding to grow.',
    ),
    detail: copy('Botanis · lapang · serif', 'Botanical · airy · serif'),
  },
  {
    id: 'sorak',
    letter: 'E',
    name: copy('Sorak', 'Cheer'),
    descriptor: copy('Langkah kecil, layak dirayakan.', 'Small steps deserve a cheer.'),
    description: copy(
      'Warna berani dan semangat yang menular. Satu papan untuk mencoba, memahami, dan maju lagi.',
      'Bold colour and a little encouragement. A board for trying, understanding, and moving forward.',
    ),
    detail: copy('Ekspresif · kontras · grotesk', 'Expressive · contrast · grotesque'),
  },
  {
    id: 'kopi',
    letter: 'F',
    name: copy('Kopi', 'Coffee'),
    descriptor: copy('Singgah. Belajar. Nikmati.', 'Settle in. Learn. Savour.'),
    description: copy(
      'Meja sudut di kafe kesayangan. Pilih satu dari menu belajar, nikmati tanpa terburu-buru.',
      'A corner table at your favourite café. Choose something from the study menu and take your time.',
    ),
    detail: copy('Kafe belajar · hangat · serif', 'Study café · warm · serif'),
  },
];

export const cheerfulDirections = directions.filter(
  (direction): direction is (typeof directions)[number] & { id: CheerfulDirection } =>
    isCheerful(direction.id),
);

export const navigation: {
  id: Screen;
  label: Localized;
  shortLabel: Localized;
  icon: 'home' | 'cards' | 'book' | 'people' | 'settings';
  number: string;
}[] = [
  {
    id: 'dashboard',
    label: copy('Beranda', 'Overview'),
    shortLabel: copy('Beranda', 'Home'),
    icon: 'home',
    number: '01',
  },
  {
    id: 'study',
    label: copy('Latihan', 'Practice'),
    shortLabel: copy('Latihan', 'Practice'),
    icon: 'cards',
    number: '02',
  },
  {
    id: 'notes',
    label: copy('Catatan', 'Notes'),
    shortLabel: copy('Catatan', 'Notes'),
    icon: 'book',
    number: '03',
  },
  {
    id: 'community',
    label: copy('Papan & Admin', 'Board & Admin'),
    shortLabel: copy('Ruang', 'Group'),
    icon: 'people',
    number: '04',
  },
  {
    id: 'settings',
    label: copy('Pengaturan', 'Settings'),
    shortLabel: copy('Pengaturan', 'Settings'),
    icon: 'settings',
    number: '05',
  },
];

export const subjects: {
  id: SubjectId;
  name: Localized;
  topic: Localized;
  icon: 'math' | 'code' | 'shield' | 'web';
  cards: number;
  notes: number;
  coverage: number;
  short: string;
}[] = [
  {
    id: 'math',
    name: copy('Matematika', 'Mathematics'),
    topic: copy('Kalkulus II', 'Calculus II'),
    icon: 'math',
    cards: 24,
    notes: 2,
    coverage: 72,
    short: 'MAT',
  },
  {
    id: 'code',
    name: copy('Pemrograman', 'Programming'),
    topic: copy('Struktur data', 'Data structures'),
    icon: 'code',
    cards: 18,
    notes: 3,
    coverage: 54,
    short: 'PRG',
  },
  {
    id: 'security',
    name: copy('Keamanan Siber', 'Cybersecurity'),
    topic: copy('Kriptografi dasar', 'Cryptography basics'),
    icon: 'shield',
    cards: 16,
    notes: 2,
    coverage: 68,
    short: 'SEC',
  },
  {
    id: 'web',
    name: copy('Web Dev', 'Web Dev'),
    topic: copy('Tata letak & aksesibilitas', 'Layout & accessibility'),
    icon: 'web',
    cards: 12,
    notes: 1,
    coverage: 83,
    short: 'WEB',
  },
];

export const exams = [
  {
    id: 'calculus',
    subject: 'math' as const,
    name: copy('UTS Kalkulus II', 'Calculus II midterm'),
    date: copy('12 Nov · 09.00 WIB', '12 Nov · 09:00 WIB'),
    days: 7,
    coverage: 72,
    scope: copy('Turunan & integral', 'Derivatives & integrals'),
  },
  {
    id: 'structures',
    subject: 'code' as const,
    name: copy('UTS Struktur Data', 'Data Structures midterm'),
    date: copy('17 Nov · 13.00 WIB', '17 Nov · 13:00 WIB'),
    days: 12,
    coverage: 54,
    scope: copy('Larik, senarai & rekursi', 'Arrays, lists & recursion'),
  },
];

export type Material = {
  id: string;
  title: Localized;
  filename: string;
  subject: SubjectId;
  pages: number;
  opened: Localized;
  excerpt: Localized;
  type: string;
};

export const materials: Material[] = [
  {
    id: 'calculus-3',
    title: copy(
      'Turunan fungsi komposisi',
      'Derivatives of composite functions',
    ),
    filename: 'Kalkulus_II_Bab_3.pdf',
    subject: 'math',
    pages: 24,
    opened: copy('Hari ini, 16.20', 'Today, 16:20'),
    type: 'PDF',
    excerpt: copy(
      'Aturan rantai menghubungkan turunan fungsi luar dengan turunan fungsi dalam. Bab ini mencakup fungsi pangkat, trigonometri, serta tiga contoh pengerjaan bertahap.',
      'The chain rule connects the derivative of the outer function to that of the inner function. This chapter covers powers, trigonometric functions, and three worked examples.',
    ),
  },
  {
    id: 'structures-4',
    title: copy('Larik & transformasi data', 'Arrays & data transformations'),
    filename: 'Struktur_Data_Pekan_4.pdf',
    subject: 'code',
    pages: 18,
    opened: copy('Kemarin, 20.14', 'Yesterday, 20:14'),
    type: 'PDF',
    excerpt: copy(
      'Metode filter menghasilkan larik baru berisi elemen yang memenuhi predikat. Metode map mentransformasikan setiap elemen, sedangkan reduce menggabungkan elemen menjadi satu nilai.',
      'The filter method returns a new array of elements that satisfy a predicate. The map method transforms each element, while reduce combines elements into a single value.',
    ),
  },
  {
    id: 'crypto-2',
    title: copy(
      'Hash, enkripsi, dan kata sandi',
      'Hashing, encryption, and passwords',
    ),
    filename: 'Kriptografi_Pertemuan_2.pdf',
    subject: 'security',
    pages: 12,
    opened: copy('3 Nov, 14.05', '3 Nov, 14:05'),
    type: 'PDF',
    excerpt: copy(
      'Hash adalah pemetaan satu arah. Penyimpanan kata sandi memerlukan fungsi hash khusus kata sandi dan salt unik. Enkripsi dapat dibalik dengan kunci yang tepat.',
      'A hash is a one-way mapping. Password storage requires a dedicated password-hashing function and a unique salt. Encryption can be reversed with the correct key.',
    ),
  },
  {
    id: 'integrals-4',
    title: copy('Integral dengan substitusi', 'Integration by substitution'),
    filename: 'Kalkulus_II_Bab_4.pdf',
    subject: 'math',
    pages: 16,
    opened: copy('2 Nov, 10.30', '2 Nov, 10:30'),
    type: 'PDF',
    excerpt: copy(
      'Substitusi menyederhanakan integral melalui perubahan variabel. Pilih u, tentukan du, ubah seluruh integran ke variabel baru, lalu kembalikan hasil ke variabel semula.',
      'Substitution simplifies an integral with a change of variable. Choose u, determine du, rewrite the entire integrand in the new variable, then substitute back.',
    ),
  },
  {
    id: 'css-layout',
    title: copy('Model kotak & tata letak CSS', 'The box model & CSS layout'),
    filename: 'Web_Dev_Layout.md',
    subject: 'web',
    pages: 8,
    opened: copy('1 Nov, 19.40', '1 Nov, 19:40'),
    type: 'MD',
    excerpt: copy(
      'Dengan box-sizing: border-box, lebar elemen sudah mencakup konten, padding, dan border. Margin tetap berada di luar lebar tersebut. Grid dan Flexbox mengatur hubungan antarelemen.',
      'With box-sizing: border-box, an element’s width includes content, padding, and borders. Margins remain outside that width. Grid and Flexbox control relationships between elements.',
    ),
  },
];

export type Source = { materialId: string; page: number };
export type Flashcard = {
  id: string;
  subject: SubjectId;
  topic: Localized;
  question: Localized;
  formula?: string;
  code?: string;
  answer: Localized;
  answerFormula?: string;
  answerCode?: string;
  explanation: Localized;
  source: Source;
  lastSeen: number;
};

export const flashcards: Flashcard[] = [
  {
    id: 'chain',
    subject: 'math',
    topic: copy('Aturan rantai', 'The chain rule'),
    question: copy(
      'Bagaimana menurunkan fungsi di dalam fungsi?',
      'How do you differentiate a function inside a function?',
    ),
    formula: '\\frac{d}{dx}\\,f(g(x)) = \\;?',
    answer: copy(
      'Fungsi luar, lalu fungsi dalam.',
      'The outer function, then the inner.',
    ),
    answerFormula: "\\frac{d}{dx}f(g(x)) = f'(g(x))\\cdot g'(x)",
    explanation: copy(
      'Turunkan fungsi luar dengan mempertahankan fungsi dalam, lalu kalikan dengan turunan fungsi dalam. Kedua langkah ini sama pentingnya.',
      'Differentiate the outer function while keeping the inner function intact, then multiply by the derivative of the inner function. Both steps matter.',
    ),
    source: { materialId: 'calculus-3', page: 8 },
    lastSeen: 3,
  },
  {
    id: 'filter',
    subject: 'code',
    topic: copy('Membaca larik', 'Reading arrays'),
    question: copy(
      'Nilai apa yang dicetak ke konsol?',
      'What is printed to the console?',
    ),
    code: 'const scores = [68, 82, 91];\nconst passed = scores.filter(score => score >= 75);\n\nconsole.log(passed);',
    answer: copy(
      'Dua nilai memenuhi syarat.',
      'Two values pass the condition.',
    ),
    answerCode: '[82, 91]',
    explanation: copy(
      'filter membuat larik baru dari elemen dengan nilai setidaknya 75. Larik scores tetap berisi tiga nilai semula.',
      'filter creates a new array containing the values that are at least 75. The scores array still contains its three original values.',
    ),
    source: { materialId: 'structures-4', page: 6 },
    lastSeen: 2,
  },
  {
    id: 'substitution',
    subject: 'math',
    topic: copy('Substitusi integral', 'Integration by substitution'),
    question: copy(
      'Substitusi apa yang membuat integral ini lebih sederhana?',
      'Which substitution makes this integral simpler?',
    ),
    formula: '\\int 2x\\cos(x^2)\\,dx',
    answer: copy(
      'Pilih u = x², sehingga du = 2x dx.',
      'Choose u = x², so du = 2x dx.',
    ),
    answerFormula: '\\int \\cos(u)\\,du = \\sin(x^2)+C',
    explanation: copy(
      'Faktor 2x dx tepat menjadi du. Setelah mengintegralkan cos(u), kembalikan u ke x² dan tambahkan konstanta integrasi.',
      'The factor 2x dx becomes du exactly. After integrating cos(u), replace u with x² and add the constant of integration.',
    ),
    source: { materialId: 'integrals-4', page: 5 },
    lastSeen: 3,
  },
  {
    id: 'hash',
    subject: 'security',
    topic: copy('Hash & enkripsi', 'Hashing & encryption'),
    question: copy(
      'Mengapa kata sandi disimpan sebagai hash, bukan teks terenkripsi?',
      'Why are passwords stored as hashes rather than encrypted text?',
    ),
    answer: copy(
      'Verifikasi tanpa mengembalikan kata sandi.',
      'Verify without recovering the password.',
    ),
    explanation: copy(
      'Hash satu arah memungkinkan pencocokan tanpa dekripsi. Gunakan fungsi khusus seperti Argon2id dengan salt unik; hash cepat seperti SHA-256 saja tidak cukup untuk kata sandi.',
      'A one-way hash allows comparison without decryption. Use a dedicated function such as Argon2id with a unique salt; a fast hash such as SHA-256 alone is not sufficient for passwords.',
    ),
    source: { materialId: 'crypto-2', page: 7 },
    lastSeen: 1,
  },
  {
    id: 'box-model',
    subject: 'web',
    topic: copy('Model kotak CSS', 'The CSS box model'),
    question: copy(
      'Apa yang termasuk dalam width saat memakai border-box?',
      'What does width include when using border-box?',
    ),
    code: '.study-note {\n  box-sizing: border-box;\n  width: 320px;\n  padding: 24px;\n  border: 1px solid;\n}',
    answer: copy(
      'Konten, padding, dan border.',
      'Content, padding, and borders.',
    ),
    answerFormula: '320 - 2(24) - 2(1) = 270\\,\\text{px}',
    explanation: copy(
      'Lebar konten menjadi 270 px. Margin tidak termasuk dalam width dan tetap menambah jarak di luar kotak.',
      'The content width is 270 px. Margins are not included in width and still add space outside the box.',
    ),
    source: { materialId: 'css-layout', page: 3 },
    lastSeen: 2,
  },
];

export type QuizQuestion = {
  id: string;
  subject: SubjectId;
  question: Localized;
  formula?: string;
  options: { text?: Localized; formula?: string }[];
  correct: number;
  explanation: Localized;
  working?: string;
  source: Source;
};

export const quizQuestions: QuizQuestion[] = [
  {
    id: 'derivative',
    subject: 'math',
    question: copy(
      'Manakah turunan pertama yang tepat?',
      'Which is the correct first derivative?',
    ),
    formula: 'y=(3x^2+1)^4',
    options: [
      { formula: '4(3x^2+1)^3' },
      { formula: '24x(3x^2+1)^3' },
      { formula: '12x(3x^2+1)^4' },
      { formula: '24x(3x^2+1)^4' },
    ],
    correct: 1,
    explanation: copy(
      'Turunan fungsi luar adalah 4(3x² + 1)³. Turunan bagian dalam, 3x² + 1, adalah 6x. Kalikan keduanya; pangkat fungsi luar turun satu.',
      'The outer derivative is 4(3x² + 1)³. The derivative of the inner expression, 3x² + 1, is 6x. Multiply them; the outer power decreases by one.',
    ),
    working: "y' = 4(3x^2+1)^3\\cdot 6x = 24x(3x^2+1)^3",
    source: { materialId: 'calculus-3', page: 9 },
  },
  {
    id: 'immutable-filter',
    subject: 'code',
    question: copy(
      'Apa yang terjadi pada larik asal setelah Array.filter() dipanggil?',
      'What happens to the original array when Array.filter() is called?',
    ),
    options: [
      {
        text: copy(
          'Elemen yang tidak cocok dihapus dari larik asal.',
          'Non-matching elements are removed from the original array.',
        ),
      },
      {
        text: copy(
          'Larik asal diurutkan berdasarkan predikat.',
          'The original array is sorted by the predicate.',
        ),
      },
      {
        text: copy(
          'Larik asal tetap; hasilnya berupa larik baru.',
          'The original is unchanged; the result is a new array.',
        ),
      },
      {
        text: copy(
          'Semua elemen diubah menjadi nilai boolean.',
          'All elements are converted to boolean values.',
        ),
      },
    ],
    correct: 2,
    explanation: copy(
      'filter bersifat nonmutatif: metode ini membangun larik baru dari elemen yang lolos predikat. Objek di dalamnya masih dapat merujuk ke objek yang sama karena salinannya bersifat dangkal.',
      'filter is non-mutating: it builds a new array from elements that pass the predicate. Objects inside may still reference the same objects because the copy is shallow.',
    ),
    source: { materialId: 'structures-4', page: 6 },
  },
  {
    id: 'unique-salt',
    subject: 'security',
    question: copy(
      'Apa tujuan salt unik pada hash kata sandi?',
      'What is the purpose of a unique salt in password hashing?',
    ),
    options: [
      {
        text: copy(
          'Memungkinkan kata sandi didekripsi.',
          'Allowing the password to be decrypted.',
        ),
      },
      {
        text: copy(
          'Membuat kata sandi yang sama menghasilkan hash berbeda.',
          'Making identical passwords produce different hashes.',
        ),
      },
      {
        text: copy(
          'Mengurangi panjang kata sandi.',
          'Reducing the length of the password.',
        ),
      },
      {
        text: copy(
          'Menggantikan fungsi hash khusus kata sandi.',
          'Replacing a dedicated password-hashing function.',
        ),
      },
    ],
    correct: 1,
    explanation: copy(
      'Salt unik mencegah kata sandi identik menghasilkan hash yang identik dan menghambat penggunaan tabel prakomputasi. Salt disimpan bersama hash dan tetap harus dipadukan dengan fungsi hash khusus kata sandi.',
      'A unique salt prevents identical passwords from producing identical hashes and defeats reuse of precomputed tables. The salt is stored alongside the hash and must still be paired with a dedicated password-hashing function.',
    ),
    source: { materialId: 'crypto-2', page: 8 },
  },
  {
    id: 'border-box',
    subject: 'web',
    question: copy(
      'Lebar elemen 320 px, padding 24 px, border 1 px, dan border-box. Berapa lebar kontennya?',
      'An element has a width of 320 px, 24 px padding, a 1 px border, and border-box. How wide is its content?',
    ),
    options: [
      { text: copy('320 px', '320 px') },
      { text: copy('368 px', '368 px') },
      { text: copy('272 px', '272 px') },
      { text: copy('270 px', '270 px') },
    ],
    correct: 3,
    explanation: copy(
      'Kurangi padding kiri dan kanan (48 px) serta border kiri dan kanan (2 px) dari 320 px. Hasilnya 270 px. Margin tidak dihitung di dalam width.',
      'Subtract the left and right padding (48 px) and borders (2 px) from 320 px. The result is 270 px. Margins are not part of width.',
    ),
    source: { materialId: 'css-layout', page: 3 },
  },
];

export type Member = {
  id: string;
  name: string;
  initials: string;
  role: Role;
  cap: number;
  used: number;
  sessions: number;
  xp: Record<SubjectId, number>;
};

export const members: Member[] = [
  {
    id: 'arga',
    name: 'Arga Putra',
    initials: 'AP',
    role: 'generator',
    cap: 10,
    used: 6,
    sessions: 9,
    xp: { math: 180, code: 160, security: 100, web: 80 },
  },
  {
    id: 'nadia',
    name: 'Nadia Rahma',
    initials: 'NR',
    role: 'admin',
    cap: 15,
    used: 4,
    sessions: 8,
    xp: { math: 200, code: 120, security: 80, web: 60 },
  },
  {
    id: 'nisa',
    name: 'Nisa Aulia',
    initials: 'NA',
    role: 'generator',
    cap: 10,
    used: 8,
    sessions: 7,
    xp: { math: 100, code: 80, security: 140, web: 100 },
  },
  {
    id: 'dimas',
    name: 'Dimas Pratama',
    initials: 'DP',
    role: 'member',
    cap: 5,
    used: 2,
    sessions: 6,
    xp: { math: 60, code: 160, security: 60, web: 80 },
  },
  {
    id: 'rani',
    name: 'Rani Maharani',
    initials: 'RM',
    role: 'member',
    cap: 5,
    used: 1,
    sessions: 5,
    xp: { math: 100, code: 60, security: 80, web: 60 },
  },
];

export type NoteTopic = 'chain' | 'substitution';
export type AnswerVariant = 'why' | 'example' | 'mistake';
export type SavedInsight = { topic: NoteTopic; variant: AnswerVariant };
export const insightKey = ({ topic, variant }: SavedInsight) =>
  `${topic}-${variant}`;

export const noteAnswers: Record<
  NoteTopic,
  {
    passage: Localized;
    source: Source;
    answers: Record<
      AnswerVariant,
      { question: Localized; answer: Localized; formula?: string }
    >;
  }
> = {
  chain: {
    passage: copy(
      'Turunkan fungsi luar, pertahankan fungsi dalam, lalu kalikan dengan turunan fungsi dalam.',
      'Differentiate the outer function, keep the inner function, then multiply by the inner derivative.',
    ),
    source: { materialId: 'calculus-3', page: 8 },
    answers: {
      why: {
        question: copy(
          'Mengapa turunan bagian dalam ikut dikalikan?',
          'Why do we multiply by the inner derivative?',
        ),
        answer: copy(
          'Berdasarkan materimu, perubahan pada x terlebih dahulu mengubah g(x), kemudian perubahan g(x) mengubah f. Turunan kedua tahap perlu dikalikan untuk menghitung laju perubahan keseluruhan. Pada (3x² + 1)⁴, faktor 6x berasal dari tahap pertama ini.',
          'Based on your materials, a change in x first changes g(x), and the change in g(x) then changes f. The derivatives of both stages are multiplied to give the overall rate of change. In (3x² + 1)⁴, the factor 6x comes from that first stage.',
        ),
        formula: '\\frac{dy}{dx}=\\frac{dy}{du}\\cdot\\frac{du}{dx}',
      },
      example: {
        question: copy(
          'Tunjukkan satu contoh yang lebih sederhana.',
          'Show me a simpler example.',
        ),
        answer: copy(
          'Berdasarkan pola pada materi halaman 8, ambil y = (2x + 1)³. Fungsi luar memiliki turunan 3(2x + 1)², sedangkan fungsi dalam memiliki turunan 2. Maka hasilnya 6(2x + 1)².',
          'Following the pattern on page 8 of your material, take y = (2x + 1)³. The outer derivative is 3(2x + 1)², and the inner derivative is 2. Their product is 6(2x + 1)².',
        ),
        formula: "y'=3(2x+1)^2\\cdot 2=6(2x+1)^2",
      },
      mistake: {
        question: copy(
          'Langkah apa yang sering terlewat?',
          'Which step is easy to miss?',
        ),
        answer: copy(
          'Berdasarkan contoh pada materimu, berhenti setelah menurunkan fungsi luar menghasilkan jawaban yang belum lengkap. Tandai fungsi dalam terlebih dahulu, hitung turunannya secara terpisah, lalu periksa apakah faktor tersebut sudah dikalikan.',
          'In the worked example from your material, stopping after the outer derivative leaves the answer incomplete. Identify the inner function first, differentiate it separately, and check that you have multiplied by that factor.',
        ),
        formula: "(3x^2+1)'=6x",
      },
    },
  },
  substitution: {
    passage: copy(
      'Ubah seluruh integran ke variabel baru, termasuk bagian diferensialnya.',
      'Rewrite the entire integrand in the new variable, including the differential.',
    ),
    source: { materialId: 'integrals-4', page: 5 },
    answers: {
      why: {
        question: copy(
          'Mengapa dx juga harus ikut diganti?',
          'Why must dx be replaced too?',
        ),
        answer: copy(
          'Berdasarkan materimu, substitusi adalah perubahan variabel yang mencakup fungsi dan ukuran perubahannya. Jika u = x², maka du = 2x dx. Faktor 2x dx diganti bersama-sama menjadi du agar integral sepenuhnya berada dalam variabel u.',
          'Based on your materials, substitution changes both the function and its differential. If u = x², then du = 2x dx. The whole factor 2x dx becomes du so that the integral is written entirely in terms of u.',
        ),
        formula: '\\int 2x\\cos(x^2)\\,dx=\\int\\cos(u)\\,du',
      },
      example: {
        question: copy(
          'Tunjukkan satu contoh dengan pola yang sama.',
          'Show me another example with the same pattern.',
        ),
        answer: copy(
          'Mengikuti pola substitusi dalam materimu, untuk integral 3x² cos(x³) dx, pilih u = x³. Karena du = 3x² dx, integral menjadi cos(u) du. Hasil akhirnya sin(x³) + C.',
          'Following the substitution pattern in your material, for the integral of 3x² cos(x³) dx, choose u = x³. Since du = 3x² dx, the integral becomes cos(u) du. The result is sin(x³) + C.',
        ),
        formula: '\\int 3x^2\\cos(x^3)\\,dx=\\sin(x^3)+C',
      },
      mistake: {
        question: copy(
          'Apa yang perlu diperiksa setelah substitusi?',
          'What should I check after substituting?',
        ),
        answer: copy(
          'Berdasarkan langkah-langkah pada materimu, pastikan tidak ada campuran x dan u dalam satu integral. Setelah selesai mengintegralkan, kembalikan u ke fungsi asalnya dan tambahkan C untuk integral tak tentu.',
          'Following the steps in your material, make sure x and u are not mixed in the same integral. After integrating, substitute the original expression back for u and add C for an indefinite integral.',
        ),
        formula: '\\sin(u)+C\\;\\longrightarrow\\;\\sin(x^2)+C',
      },
    },
  },
};
