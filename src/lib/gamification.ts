import type { ItemDifficulty, ItemType, MaterialSubject, Profile } from '../../supabase/types';
import type { Localized } from '../i18n';

export const gamificationSubjects: readonly MaterialSubject[] = [
  'math', 'programming', 'cybersecurity', 'webdev', 'other',
];
export const SUBJECT_MASTERY_TARGET = 20;
export const WEEKLY_REVIEW_TARGET = 20;

function nonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

// Mirrors the server reward rule. This is a preview/helper, never a profile write.
export function calculateXP(itemType: ItemType, difficulty: ItemDifficulty): number {
  const base: Record<ItemType, number> = {
    flashcard: 10, mcq: 15, math_explanation: 20, code_explanation: 20,
  };
  const bonus: Record<ItemDifficulty, number> = { recall: 0, apply: 5, trap: 10 };
  return base[itemType] + bonus[difficulty];
}

export function levelFromXP(xp: number): number {
  return Math.floor(Math.sqrt(nonNegative(xp) / 100)) + 1;
}

export function levelProgress(xp: number) {
  const total = nonNegative(xp);
  const level = levelFromXP(total);
  const start = 100 * (level - 1) ** 2;
  const next = 100 * level ** 2;
  return { level, total, start, next, remaining: next - total, percent: (total - start) / (next - start) * 100 };
}

function dateNumber(value: string | null): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value
    ? parsed / 86_400_000 : null;
}

// Dates use UTC, matching review rewards and generation quotas in Supabase.
// The optional third argument supplies the stored streak; no client writes follow.
export function updateStreak(lastActivityDate: string | null, today: string, currentStreak = 0): number {
  const current = nonNegative(currentStreak);
  const now = dateNumber(today);
  if (now === null) return current;
  const previous = dateNumber(lastActivityDate);
  if (previous === null) return 1;
  if (previous >= now) return Math.max(1, current);
  return now - previous === 1 ? current + 1 : 1;
}

export function activeStreak(profile: Pick<Profile, 'streak' | 'last_activity'>, today: string): number {
  const now = dateNumber(today);
  const previous = dateNumber(profile.last_activity);
  return now !== null && previous !== null && now - previous >= 0 && now - previous <= 1
    ? nonNegative(profile.streak) : 0;
}

export function utcWeekStart(date: string): string {
  const parsed = dateNumber(date);
  if (parsed === null) throw new RangeError('Expected a valid YYYY-MM-DD date.');
  const monday = new Date(parsed * 86_400_000);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  return monday.toISOString().slice(0, 10);
}

export type Badge = {
  id: string;
  name: Localized;
  description: Localized;
  kind: 'review' | 'streak' | 'xp' | 'mastery';
  target: number;
  subject?: MaterialSubject;
};

export const badges: readonly Badge[] = [
  { id: 'first_review', name: { id: 'Langkah pertama', en: 'A first step' },
    description: { id: 'Satu latihan sudah diulang. Awal kecil yang berarti.', en: 'One practice item reviewed. A small, meaningful beginning.' }, kind: 'review', target: 1 },
  { id: 'streak_3', name: { id: 'Ritme kecil', en: 'A little rhythm' },
    description: { id: 'Pernah belajar tiga hari beruntun.', en: 'Studied for three consecutive days.' }, kind: 'streak', target: 3 },
  { id: 'streak_7', name: { id: 'Satu pekan tumbuh', en: 'A week of growth' },
    description: { id: 'Pernah belajar tujuh hari beruntun. Jeda tetap boleh.', en: 'Studied for seven consecutive days. Rest is still welcome.' }, kind: 'streak', target: 7 },
  { id: 'streak_30', name: { id: 'Jejak yang panjang', en: 'A longer journey' },
    description: { id: 'Pernah belajar 30 hari beruntun, sesuai ritmemu.', en: 'Studied for 30 consecutive days, at your own pace.' }, kind: 'streak', target: 30 },
  { id: 'xp_100', name: { id: 'Benih pemahaman', en: 'Seeds of understanding' },
    description: { id: '100 XP dari latihan yang tercatat.', en: '100 XP from recorded practice.' }, kind: 'xp', target: 100 },
  { id: 'xp_500', name: { id: 'Makin berakar', en: 'Taking root' },
    description: { id: '500 XP terkumpul, sedikit demi sedikit.', en: '500 XP collected, little by little.' }, kind: 'xp', target: 500 },
  { id: 'xp_1000', name: { id: 'Ruang yang tumbuh', en: 'Room to grow' },
    description: { id: '1.000 XP sebagai jejak perjalananmu.', en: '1,000 XP marking your journey.' }, kind: 'xp', target: 1000 },
  { id: 'xp_5000', name: { id: 'Banyak langkah kecil', en: 'Many small steps' },
    description: { id: '5.000 XP. Usahamu layak dirayakan.', en: '5,000 XP. Your effort deserves a little celebration.' }, kind: 'xp', target: 5000 },
  ...([
    ['math', 'Akar matematika', 'Mathematical roots'],
    ['programming', 'Alur pemrograman', 'Programming patterns'],
    ['cybersecurity', 'Paham keamanan', 'Security understanding'],
    ['webdev', 'Merangkai web', 'Building the web'],
    ['other', 'Penjelajah ilmu', 'Exploring ideas'],
  ] as const).map(([subject, id, en]): Badge => ({
    id: `mastery_${subject}`, name: { id, en }, kind: 'mastery', subject, target: SUBJECT_MASTERY_TARGET,
    description: {
      id: '20 latihan berbeda pernah dipahami dalam setidaknya tiga pengulangan berhasil.',
      en: '20 different practice items understood over at least three successful reviews.',
    },
  })),
];

export type GamificationStats = {
  totalReviews: number;
  longestStreak?: number;
  subjectMastery: Partial<Record<MaterialSubject, number>>;
  earnedBadges?: readonly string[];
};

// Returns only new eligible badges. Persisted awards come from the review RPC,
// so pauses, weekly resets, and switching devices never remove earned badges.
export function checkBadges(profile: Pick<Profile, 'xp' | 'streak'>, stats: GamificationStats): Badge[] {
  const earned = new Set(stats.earnedBadges ?? []);
  return badges.filter((badge) => {
    if (earned.has(badge.id)) return false;
    const value = badge.kind === 'xp' ? profile.xp
      : badge.kind === 'streak' ? Math.max(profile.streak, stats.longestStreak ?? 0)
        : badge.kind === 'review' ? stats.totalReviews : stats.subjectMastery[badge.subject!] ?? 0;
    return nonNegative(value) >= badge.target;
  });
}
