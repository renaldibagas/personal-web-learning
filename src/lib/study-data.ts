import type { MaterialSubject, Tables, TablesInsert } from '../../supabase/types';
import { subjects, type SubjectFilter } from '../data';
import { copy, type Localized } from '../i18n';
import type { IconName } from '../ui';

export const materialColumns = 'id,user_id,filename,title,subject,type,pages,opened,excerpt,is_shared,created_at';
export type StudyMaterial = Pick<Tables<'materials'>,
  'id' | 'user_id' | 'filename' | 'title' | 'subject' | 'type' | 'pages' | 'opened' | 'excerpt' | 'is_shared' | 'created_at'
>;
export type ReviewState = Tables<'review_state'>;
export type ReviewRating = 'again' | 'okay' | 'easy';
export type StudyItem = {
  id: string;
  subject: MaterialSubject;
  record: Tables<'items'>;
  topic: string;
  question: string;
  answer: string;
  explanation: string;
  options: { id: string; text: string; misconception: string | null }[];
  correctOption: string | null;
  formulas: string[];
  citations: { quote: string; page: number | null }[];
  valid: boolean;
};

const subjectMap = {
  math: 'math',
  code: 'programming',
  security: 'cybersecurity',
  web: 'webdev',
} as const;

export function databaseSubject(subject: SubjectFilter): MaterialSubject | null {
  return subject === 'all' ? null : subjectMap[subject];
}

export function uiSubject(subject: MaterialSubject): SubjectFilter {
  return subjects.find((item) => subjectMap[item.id] === subject)?.id ?? 'all';
}

export function subjectName(subject: MaterialSubject): Localized {
  return subjects.find((item) => subjectMap[item.id] === subject)?.name
    ?? copy('Lainnya', 'Other');
}

export function subjectIcon(subject: MaterialSubject): IconName {
  return subjects.find((item) => subjectMap[item.id] === subject)?.icon ?? 'book';
}

export function utcDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function nextReview(
  userId: string,
  itemId: string,
  current: ReviewState | undefined,
  rating: ReviewRating,
  now = new Date(),
): TablesInsert<'review_state'> & { interval: number; ease: number; due: string } {
  const previousInterval = current?.interval ?? 1;
  const previousRepetitions = current?.repetitions ?? 0;
  const ease = Math.max(1.3, (current?.ease ?? 2.5)
    + (rating === 'again' ? -0.2 : rating === 'easy' ? 0.15 : 0.05));
  const interval = rating === 'again' ? 1
    : rating === 'easy' ? Math.max(previousInterval + 1, Math.round(previousInterval * ease * 1.3), 4)
      : previousRepetitions === 0 ? (current ? previousInterval + 1 : 1)
        : previousRepetitions === 1 ? Math.max(6, previousInterval + 1)
          : Math.max(previousInterval + 1, Math.round(previousInterval * ease));
  const due = new Date(`${utcDate(now)}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + interval);

  return {
    user_id: userId,
    item_id: itemId,
    interval,
    ease,
    due: utcDate(due),
    repetitions: rating === 'again' ? 0 : previousRepetitions + 1,
    last_reviewed: utcDate(now),
  };
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function studyItem(record: Tables<'items'>): StudyItem {
  const qa = object(record.qa);
  const content = object(qa.content);
  const rawOptions = content.options ?? qa.options;
  const options = Array.isArray(rawOptions) ? rawOptions.map((value, index) => {
    const option = object(value);
    return {
      id: text(option.id, String.fromCharCode(65 + index)),
      text: text(option.text, text(value)),
      misconception: typeof option.misconception === 'string' ? option.misconception : null,
    };
  }) : [];
  const correctOption = text(content.correct_option, text(qa.correct_option))
    || options.find((option) => option.text === record.answer)?.id || null;
  const question = text(content.front, text(content.question, record.question));
  const answer = text(content.back, text(content.answer, record.answer));
  const citations = Array.isArray(qa.citations) ? qa.citations.map((value) => {
    const citation = object(value);
    return { quote: text(citation.quote), page: typeof citation.page_start === 'number' ? citation.page_start : null };
  }).filter((citation) => citation.quote) : [];

  return {
    id: record.id,
    subject: record.subject,
    record,
    topic: text(qa.topic, question),
    question,
    answer,
    explanation: text(content.explanation, text(qa.explanation)),
    options,
    correctOption,
    formulas: Array.isArray(qa.latex) ? qa.latex.filter((value): value is string => typeof value === 'string') : [],
    citations,
    valid: Boolean(question.trim() && answer.trim()) && (record.type !== 'mcq'
      || (options.length >= 2 && options.every((option) => option.text.trim())
        && new Set(options.map((option) => option.id)).size === options.length
        && options.some((option) => option.id === correctOption))),
  };
}

// Supabase's default page limit must not silently undercount a large study library.
export async function readAll<Row>(
  page: (from: number, to: number) => PromiseLike<{
    data: Row[] | null;
    error: { message: string } | null;
  }>,
): Promise<Row[]> {
  const result: Row[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) throw error;
    result.push(...(data ?? []));
    if (!data || data.length < pageSize) return result;
  }
}
