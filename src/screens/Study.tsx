import { useEffect, useRef, useState } from 'react';
import {
  subjects,
  isCheerful,
  type Direction,
  type SubjectFilter,
  type StudyTab,
} from '../data';
import { copy, useI18n, type Localized } from '../i18n';
import {
  Button,
  Icon,
  MathBlock,
  PageHeading,
  Progress,
  Tabs,
} from '../ui';
import { AnswerCelebration, ScreenStamp } from '../cheerful';
import { useAuth } from '../context/AuthContext';
import { DataNotice, MaterialPreview, MaterialSource, StudyContent } from '../components/StudyContent';
import { supabase } from '../lib/supabase';
import { edgeErrorMessage, generateItems, type GenerationResult } from '../lib/edge-functions';
import {
  databaseSubject,
  daysBetween,
  materialColumns,
  nextReview,
  readAll,
  studyItem,
  subjectIcon,
  subjectName,
  utcDate,
  type ReviewRating,
  type ReviewState,
  type StudyItem,
  type StudyMaterial,
} from '../lib/study-data';
import type { Tables } from '../../supabase/types';

type Props = {
  direction?: Direction;
  cheerful?: boolean;
  subject: SubjectFilter;
  onSubjectChange: (subject: SubjectFilter) => void;
  tab: StudyTab;
  onTabChange: (tab: StudyTab) => void;
  onOpenMaterial?: (id: string) => void;
  notify: (message: Localized) => void;
};

type SessionProps = {
  items: StudyItem[];
  material: StudyMaterial;
  reviews: Record<string, ReviewState>;
  dueOnly: boolean;
  disabled?: boolean;
  onReview: (item: StudyItem, rating: ReviewRating) => Promise<boolean>;
  onOpenMaterial: () => void;
  onRestart: () => void;
};

function EmptySession({ dueOnly, onRestart, disabled }: Pick<SessionProps, 'dueOnly' | 'onRestart' | 'disabled'>) {
  const { t } = useI18n();
  return <div className="pipeline-empty">
    <Icon name="cards" size={32} />
    <h2>{dueOnly ? t('Tidak ada latihan yang jatuh tempo.', 'No practice is due right now.')
      : t('Belum ada latihan yang disetujui.', 'No practice has been approved yet.')}</h2>
    <p>{dueOnly ? t('Nonaktifkan filter jatuh tempo untuk melihat latihan terjadwal, atau buat latihan baru.', 'Turn off the due-only filter to see scheduled practice, or generate new items.')
      : t('Buat latihan, lalu periksa dan setujui hasilnya sebelum belajar.', 'Generate practice, then review and approve it before studying.')}</p>
    <Button onClick={onRestart} disabled={disabled}>{t('Perbarui daftar', 'Refresh the list')}</Button>
  </div>;
}

function FlashcardSession({
  items,
  material,
  reviews,
  dueOnly,
  onReview,
  onOpenMaterial,
  onRestart,
  disabled = false,
}: SessionProps) {
  const { t, local, language } = useI18n();
  // Keep the session stable when a successful review moves a card's due date.
  const [cards] = useState(() => items.filter((item) => !dueOnly || !reviews[item.id] || reviews[item.id].due <= utcDate()));
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reviewed, setReviewed] = useState<string[]>([]);
  const [complete, setComplete] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const card = cards[index];

  if (!card) return <EmptySession dueOnly={dueOnly} onRestart={onRestart} disabled={disabled} />;
  const lastReviewed = reviews[card.id]?.last_reviewed;
  const due = reviews[card.id]?.due;
  const intervalLabel = (rating: ReviewRating) => {
    const interval = nextReview('', card.id, reviews[card.id], rating).interval;
    return t(`${interval} hari`, `${interval} ${interval === 1 ? 'day' : 'days'}`);
  };

  const goTo = (next: number) => {
    setIndex((next + cards.length) % cards.length);
    setFlipped(false);
  };
  const rate = async (rating: ReviewRating) => {
    if (disabled || savingRef.current || reviewed.includes(card.id)) return;
    savingRef.current = true;
    setSaving(true);
    const saved = await onReview(card, rating);
    savingRef.current = false;
    setSaving(false);
    if (!saved) return;
    const nextReviewed = [...new Set([...reviewed, card.id])];
    setReviewed(nextReviewed);
    if (nextReviewed.length === cards.length) {
      setComplete(true);
      return;
    }
    let next = (index + 1) % cards.length;
    while (nextReviewed.includes(cards[next].id))
      next = (next + 1) % cards.length;
    goTo(next);
  };

  return (
    <div className="study-layout">
      <div className="study-main">
        <div className="session-topline">
          <span className="small-label">
            {t(
              'SESI SINGKAT / PENGULANGAN BERJARAK',
              'SHORT SESSION / SPACED REPETITION',
            )}
          </span>
          <span>
            {reviewed.length} / {cards.length} {t('diulang', 'reviewed')}
          </span>
        </div>
        <Progress
          value={(reviewed.length / cards.length) * 100}
          label={t('Kemajuan sesi flashcard', 'Flashcard session progress')}
          className="session-progress"
        />
        {complete ? (
          <div className="session-summary">
            <span className="summary-icon">
              <Icon name="leaf" size={32} />
            </span>
            <div className="eyebrow">
              {t('SESI SELESAI', 'SESSION COMPLETE')}
            </div>
            <h2>{t('Cukup untuk sekarang.', 'Enough for now.')}</h2>
            <p>
              {t(
                `${cards.length} kartu sudah kamu ulang. Beri ingatanmu waktu untuk mengendap.`,
                `You’ve reviewed ${cards.length} ${cards.length === 1 ? 'card' : 'cards'}. Give your memory a little time to settle.`,
              )}
            </p>
            <div className="summary-stat">
              <strong>{String(cards.length).padStart(2, '0')}</strong>
              <span>
                {t(
                  'kartu dipelajari',
                  cards.length === 1 ? 'card reviewed' : 'cards reviewed',
                )}
              </span>
            </div>
            <Button onClick={onRestart} disabled={disabled}>
              <Icon name="flip" size={16} />
              {t('Perbarui jadwal', 'Refresh the schedule')}
            </Button>
          </div>
        ) : (
          <>
            <div className="flashcard-meta">
              <span className="subject-tag">
                <Icon name={subjectIcon(card.subject)} size={15} />
                {local(subjectName(card.subject))}
              </span>
              <span className="small-label">
                {String(index + 1).padStart(2, '0')}{' '}
                <span className="muted">
                  / {String(cards.length).padStart(2, '0')}
                </span>
              </span>
            </div>
            <button
              className={`flashcard ${flipped ? 'is-flipped' : ''}`}
              onClick={() => setFlipped((previous) => !previous)}
              disabled={saving}
              aria-pressed={flipped}
              aria-describedby="flip-instruction"
            >
              <div className="flashcard-inner" key={`${card.id}-${flipped}`}>
                <div className="flashcard-eyebrow">
                  <span className="small-label">
                    {flipped
                      ? t('SISI B / PEMAHAMAN', 'SIDE B / UNDERSTANDING')
                      : t('SISI A / PERTANYAAN', 'SIDE A / QUESTION')}
                  </span>
                  <span className="flashcard-topic">{card.topic}</span>
                </div>
                <div className="flashcard-content">
                  <StudyContent text={flipped ? card.answer : card.question} className="pipeline-card-title" />
                  {flipped && card.explanation && <StudyContent text={card.explanation} className="flashcard-explanation" />}
                </div>
                <span className="flip-hint" id="flip-instruction">
                  <Icon name="flip" size={16} />
                  {flipped
                    ? t(
                        'Klik untuk melihat pertanyaan',
                        'Click to see the question',
                      )
                    : t(
                        'Pikirkan dulu, lalu klik untuk membalik',
                        'Think it through, then click to flip',
                      )}
                </span>
              </div>
            </button>
            <div className="flashcard-source">
              <MaterialSource material={material} page={card.record.source_page} onOpen={onOpenMaterial} />
              <span>
                <Icon name="clock" size={13} />
                {lastReviewed ? t(`Terakhir diulang ${daysBetween(lastReviewed, utcDate())} hari lalu`, `Last reviewed ${daysBetween(lastReviewed, utcDate())} days ago`)
                  : t('Belum pernah diulang', 'Not reviewed yet')}
              </span>
            </div>
            {due && <p className="small-label">{t('Jadwal berikutnya', 'Next review')}: <time dateTime={due}>{new Intl.DateTimeFormat(language === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${due}T00:00:00Z`))}</time></p>}
            <div
              className={`review-controls ${flipped ? 'review-controls-ready' : ''}`}
            >
              {flipped ? (
                <>
                  <p className="review-question">
                    {t(
                      'Seberapa jelas sekarang?',
                      'How clear does it feel now?',
                    )}
                  </p>
                  <div className="rating-buttons">
                    <button disabled={disabled || saving || reviewed.includes(card.id)} onClick={() => void rate('again')}>
                      <span>{t('Ulangi lagi', 'Try again')}</span>
                      <small>{t('Besok', 'Tomorrow')}</small>
                    </button>
                    <button disabled={disabled || saving || reviewed.includes(card.id)} onClick={() => void rate('okay')}>
                      <span>{t('Mulai paham', 'Getting there')}</span>
                      <small>{intervalLabel('okay')}</small>
                    </button>
                    <button
                      className="rating-easy"
                      disabled={disabled || saving || reviewed.includes(card.id)}
                      onClick={() => void rate('easy')}
                    >
                      <span>{t('Sudah paham', 'Feels clear')}</span>
                      <small>{intervalLabel('easy')}</small>
                      <Icon name="check" size={16} />
                    </button>
                  </div>
                </>
              ) : (
                <p className="review-placeholder">
                  <Icon name="info" size={15} />
                  {t(
                    'Tidak perlu buru-buru. Coba jawab dengan bahasamu sendiri.',
                    'Take your time. Try answering in your own words.',
                  )}
                </p>
              )}
            </div>
            <div className="card-navigation">
              <Button
                variant="ghost"
                onClick={() => goTo(index - 1)}
                disabled={saving || cards.length < 2}
              >
                <Icon name="back" size={16} />
                {t('Sebelumnya', 'Previous')}
              </Button>
              <span className="small-label">
                {t('SATU KARTU, SATU LANGKAH', 'ONE CARD, ONE STEP')}
              </span>
              <Button
                variant="ghost"
                onClick={() => goTo(index + 1)}
                disabled={saving || cards.length < 2}
              >
                {t('Kartu berikutnya', 'Next card')}
                <Icon name="arrow" size={16} />
              </Button>
            </div>
          </>
        )}
      </div>
      <aside className="study-aside">
        <div className="study-aside-heading">
          <span className="eyebrow">{t('DI SESI INI', 'IN THIS SESSION')}</span>
          <span>{String(cards.length).padStart(2, '0')}</span>
        </div>
        <div className="session-card-list">
          {cards.map((item, cardIndex) => (
            <button
              key={item.id}
              disabled={saving}
              onClick={() => {
                setComplete(false);
                goTo(cardIndex);
              }}
              className={index === cardIndex && !complete ? 'current' : ''}
              aria-current={
                index === cardIndex && !complete ? 'step' : undefined
              }
            >
              <span
                className={`session-card-number ${reviewed.includes(item.id) ? 'is-reviewed' : ''}`}
              >
                {reviewed.includes(item.id) ? (
                  <Icon name="check" size={13} />
                ) : (
                  String(cardIndex + 1).padStart(2, '0')
                )}
              </span>
              <span>
                {item.topic}
                <small>
                  {local(subjectName(item.subject))}
                </small>
              </span>
              {index === cardIndex && !complete && (
                <span className="current-dot" />
              )}
            </button>
          ))}
        </div>
        <div className="study-margin-note">
          <Icon name="leaf" size={22} />
          <h3>
            {t(
              'Lupa itu bagian dari belajar.',
              'Forgetting is part of learning.',
            )}
          </h3>
          <p>
            {t(
              'Kartu yang terasa sulit akan kembali lebih cepat. Yang sudah jelas diberi jarak lebih panjang.',
              'Tricky cards come back sooner. Familiar ones get a little more space.',
            )}
          </p>
          <span className="margin-note-rule" />
        </div>
        <div className="study-session-foot">
          <Icon name="clock" size={15} />
          <span>
            {t(
              'Jadwal tersimpan sesuai jawabanmu.',
              'Your schedule is saved based on your answers.',
            )}
          </span>
        </div>
      </aside>
    </div>
  );
}

function QuizSession({
  items,
  material,
  reviews,
  dueOnly,
  onReview,
  onOpenMaterial,
  onRestart,
  cheerful = false,
  disabled = false,
}: SessionProps & { cheerful?: boolean }) {
  const { t, local } = useI18n();
  const [questions] = useState(() => items.filter((item) => !dueOnly || !reviews[item.id] || reviews[item.id].due <= utcDate()));
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [finished, setFinished] = useState(false);
  const [celebratedQuestion, setCelebratedQuestion] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const question = questions[index];
  if (!question) return <EmptySession dueOnly={dueOnly} onRestart={onRestart} disabled={disabled} />;
  const selected = answers[question.id];
  const answered = selected !== undefined;
  const correct = selected === question.correctOption;
  const score = questions.filter(
    (item) => answers[item.id] === item.correctOption,
  ).length;

  const answerQuestion = async (optionId: string) => {
    if (disabled || answered || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const isCorrect = optionId === question.correctOption;
    const saved = await onReview(question, isCorrect ? 'okay' : 'again');
    savingRef.current = false;
    setSaving(false);
    if (!saved) return;
    setAnswers((previous) => ({ ...previous, [question.id]: optionId }));
    if (cheerful && isCorrect) setCelebratedQuestion(question.id);
  };

  return (
    <div className="study-layout quiz-layout">
      <div className="study-main">
        <div className="session-topline">
          <span className="small-label">
            {t(
              'PILIHAN GANDA / PAHAMI ALASANNYA',
              'MULTIPLE CHOICE / UNDERSTAND THE WHY',
            )}
          </span>
          <span>
            {Object.keys(answers).length} / {questions.length}{' '}
            {t('dijawab', 'answered')}
          </span>
        </div>
        <Progress
          value={(Object.keys(answers).length / questions.length) * 100}
          label={t('Kemajuan kuis', 'Quiz progress')}
          className="session-progress"
        />
        {finished ? (
          <div className="session-summary">
            <span className="summary-icon">
              <Icon name="book" size={32} />
            </span>
            <div className="eyebrow">
              {t('SATU SESI LEBIH PAHAM', 'ONE SESSION CLEARER')}
            </div>
            <h2>
              {score === questions.length
                ? t('Alurnya sudah kamu pahami.', 'You’ve got the reasoning.')
                : t(
                    'Sekarang tahu yang perlu diulang.',
                    'Now you know what to revisit.',
                  )}
            </h2>
            <div className="summary-stat">
              <strong>
                {score}
                <small>/{questions.length}</small>
              </strong>
              <span>{t('jawaban tepat', 'correct answers')}</span>
            </div>
            <p>
              {t(
                'Penjelasan tiap soal tetap bisa kamu pelajari lagi.',
                'You can revisit the explanation for every question.',
              )}
            </p>
            <Button onClick={onRestart} disabled={disabled}>
              <Icon name="flip" size={16} />
              {t('Perbarui jadwal', 'Refresh the schedule')}
            </Button>
          </div>
        ) : (
          <>
            <section className="quiz-question">
              <div className="quiz-question-meta">
                <span className="subject-tag">
                  <Icon name={subjectIcon(question.subject)} size={15} />
                  {local(subjectName(question.subject))}
                </span>
                <span className="small-label">
                  {t('SOAL', 'QUESTION')} {String(index + 1).padStart(2, '0')}
                </span>
              </div>
              <StudyContent text={question.question} className="pipeline-card-title" />
              <fieldset className="quiz-options">
                <legend className="sr-only">
                  {t('Pilih satu jawaban', 'Choose one answer')}
                </legend>
                {question.options.map((option, optionIndex) => (
                  <button
                    type="button"
                    className={`quiz-option ${answered && option.id === question.correctOption ? 'option-correct' : ''} ${answered && option.id === selected && !correct ? 'option-incorrect' : ''} ${answered && option.id !== selected && option.id !== question.correctOption ? 'option-muted' : ''}`}
                    aria-pressed={selected === option.id}
                    disabled={disabled || answered || saving}
                    key={option.id}
                    onClick={() => void answerQuestion(option.id)}
                  >
                    <span className="option-letter">
                      {option.id}
                    </span>
                    <span className="option-content">
                      <StudyContent text={option.text} inline />
                    </span>
                    {answered && option.id === question.correctOption && (
                      <Icon name="check" size={18} />
                    )}
                    {answered && option.id === selected && !correct && (
                      <Icon name="close" size={18} />
                    )}
                    <span className="sr-only">
                      {answered && option.id === question.correctOption
                        ? t('Jawaban benar', 'Correct answer')
                        : answered && option.id === selected
                          ? t(
                              'Jawabanmu belum tepat',
                              'Your answer is not quite right',
                            )
                          : ''}
                    </span>
                  </button>
                ))}
              </fieldset>
            </section>
            {answered ? (
              <div
                className={`quiz-feedback ${correct ? 'feedback-correct' : 'feedback-revisit'}`}
                role="status"
              >
                {cheerful && correct && celebratedQuestion === question.id && (
                  <AnswerCelebration key={question.id} />
                )}
                <div className="feedback-heading">
                  <Icon name={correct ? 'check' : 'info'} size={20} />
                  <h3>
                    {correct
                      ? t(
                          'Tepat. Alurnya sudah benar.',
                          'That’s right. The reasoning fits.',
                        )
                      : t(
                          'Mari telusuri sekali lagi.',
                          'Let’s follow the reasoning again.',
                        )}
                  </h3>
                </div>
                <StudyContent text={question.explanation || question.answer} />
                {!correct && question.options.find((option) => option.id === selected)?.misconception && <StudyContent text={question.options.find((option) => option.id === selected)!.misconception!} />}
                <MaterialSource material={material} page={question.record.source_page} onOpen={onOpenMaterial} />
                <div className="quiz-next">
                  <Button
                    variant="primary"
                    onClick={() => {
                      if (index + 1 === questions.length) setFinished(true);
                      else setIndex(index + 1);
                    }}
                  >
                    {index + 1 === questions.length
                      ? t('Lihat hasil sesi', 'See session results')
                      : t('Soal berikutnya', 'Next question')}
                    <Icon name="arrow" size={17} />
                  </Button>
                </div>
              </div>
            ) : (
              <p className="quiz-prompt">
                <Icon name="info" size={15} />
                {saving ? t('Menyimpan jawaban dan jadwal pengulangan…', 'Saving your answer and review schedule…')
                  : t('Pilih satu jawaban. Kita bahas alasannya setelah itu.', 'Choose an answer. We’ll work through the reason together.')}
              </p>
            )}
          </>
        )}
      </div>
      <aside className="study-aside">
        <div className="study-aside-heading">
          <span className="eyebrow">
            {t('BUKAN SEKADAR NILAI', 'MORE THAN A SCORE')}
          </span>
          <Icon name="book" size={20} />
        </div>
        <div className="quiz-guide">
          <h3>
            {t('Coba dulu. Pahami setelahnya.', 'Try first. Then understand.')}
          </h3>
          <p>
            {t(
              'Setiap jawaban punya penjelasan dan rujukan ke bahan kuliahmu.',
              'Every answer comes with an explanation and a reference to your course material.',
            )}
          </p>
          <ol>
            <li>
              <span>01</span>
              {t('Baca pertanyaannya utuh.', 'Read the whole question.')}
            </li>
            <li>
              <span>02</span>
              {t('Tentukan alasanmu sendiri.', 'Find your own reasoning.')}
            </li>
            <li>
              <span>03</span>
              {t(
                'Cocokkan dengan penjelasan.',
                'Compare it with the explanation.',
              )}
            </li>
          </ol>
        </div>
        <div className="quiz-tally">
          <span className="small-label">{t('SEJAUH INI', 'SO FAR')}</span>
          <strong>
            {score}
            <small> / {Object.keys(answers).length}</small>
          </strong>
          <span>{t('jawaban tepat', 'correct answers')}</span>
          <Progress
            value={
              Object.keys(answers).length
                ? (score / Object.keys(answers).length) * 100
                : 0
            }
            label={t('Proporsi jawaban tepat', 'Proportion of correct answers')}
          />
        </div>
        <div className="study-margin-note">
          <p>
            {t(
              'Salah di sini memberi petunjuk untuk belajar berikutnya.',
              'A wrong answer here is a useful clue for what comes next.',
            )}
          </p>
        </div>
      </aside>
    </div>
  );
}

function PendingItems({ items, material, busyId, disabled, onModerate, onOpenMaterial }: {
  items: StudyItem[];
  material: StudyMaterial;
  busyId: string | null;
  disabled: boolean;
  onModerate: (item: StudyItem, approve: boolean) => Promise<void>;
  onOpenMaterial: () => void;
}) {
  const { t, number } = useI18n();
  return <section className="pipeline-pending" aria-labelledby="pending-title">
    <h2 id="pending-title">{t('Periksa sebelum belajar', 'Review before studying')} ({number(items.length)})</h2>
    <p className="muted">{t('Hasil AI tetap menunggu persetujuanmu. Latihan yang ditolak ditandai dan tidak masuk ke sesi belajar.', 'AI output awaits your approval. Rejected practice is flagged and never enters a study session.')}</p>
    {items.length === 0 && <p className="muted">{t('Tidak ada latihan yang menunggu persetujuan.', 'No practice is awaiting approval.')}</p>}
    {items.map((item) => <details className="pipeline-pending-item" key={item.id}>
      <summary><StudyContent text={item.question} inline /></summary>
      <p className="small-label">{item.record.type === 'mcq' ? t('PILIHAN GANDA', 'MULTIPLE CHOICE')
        : item.record.type === 'flashcard' ? t('KARTU INGATAN', 'FLASHCARD') : t('PENJELASAN', 'EXPLANATION')}
        {' · '}{item.record.provenance_label === 'from_source' ? t('Dari sumber', 'From source') : t('Hasil inferensi', 'Inferred')}</p>
      {item.options.length > 0 && <ol type="A">{item.options.map((option) => <li key={option.id}>
        <StudyContent text={option.text} inline />{option.id === item.correctOption && <strong> — {t('jawaban benar', 'correct answer')}</strong>}
      </li>)}</ol>}
      <strong>{t('Jawaban', 'Answer')}</strong><StudyContent text={item.answer} />
      {item.explanation && <><strong>{t('Penjelasan', 'Explanation')}</strong><StudyContent text={item.explanation} /></>}
      {item.formulas.map((formula, index) => <MathBlock key={index} formula={formula} />)}
      {item.citations.map((citation, index) => <blockquote className="pipeline-citation" key={index}>
        <StudyContent text={citation.quote} />{citation.page != null && <span>{t('Halaman', 'Page')} {citation.page}</span>}
      </blockquote>)}
      <MaterialSource material={material} page={item.record.source_page} onOpen={onOpenMaterial} />
      {!item.valid && <DataNotice error>{t('Isi latihan belum lengkap. Tolak hasil ini dan buat ulang.', 'This item is incomplete. Reject it and generate a replacement.')}</DataNotice>}
      <div className="pipeline-pending-actions">
        <Button variant="primary" disabled={disabled || busyId !== null || !item.valid} onClick={() => void onModerate(item, true)}><Icon name="check" size={16} />{t('Setujui', 'Approve')}</Button>
        <Button disabled={disabled || busyId !== null} onClick={() => void onModerate(item, false)}><Icon name="close" size={16} />{t('Tolak', 'Reject')}</Button>
        {busyId === item.id && <span role="status">{t('Menyimpan…', 'Saving…')}</span>}
      </div>
    </details>)}
  </section>;
}

type StudyData = {
  scope: string;
  approved: StudyItem[];
  pending: StudyItem[];
  reviews: Record<string, ReviewState>;
  loading: boolean;
  error: boolean;
};

export default function Study({
  direction,
  cheerful = false,
  subject,
  onSubjectChange,
  tab,
  onTabChange,
  notify,
}: Props) {
  const { t, local, language, number } = useI18n();
  const { user, loading: authLoading, refreshProfile } = useAuth();
  const userId = user?.id ?? null;
  const [library, setLibrary] = useState<{ userId: string | null; materials: StudyMaterial[]; loading: boolean; error: boolean }>({ userId: null, materials: [], loading: false, error: false });
  const [selectedMaterialId, setSelectedMaterialId] = useState('');
  const [reload, setReload] = useState(0);
  const [sessionRound, setSessionRound] = useState(0);
  const [dueOnly, setDueOnly] = useState(true);
  const [quantity, setQuantity] = useState('10');
  const [notice, setNotice] = useState<Localized | null>(null);
  const [preview, setPreview] = useState<StudyMaterial | null>(null);
  const [moderatingId, setModeratingId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const moderationLock = useRef(false);
  const reviewLocks = useRef(new Set<string>());
  const actions = useRef(new Set<AbortController>());
  const generationController = useRef<AbortController | null>(null);
  const [generation, setGeneration] = useState<{ scope: string; busy: boolean; result: GenerationResult | null }>({ scope: '', busy: false, result: null });
  const materials = library.userId === userId ? library.materials : [];
  const filteredMaterials = materials.filter((item) => subject === 'all' || item.subject === databaseSubject(subject));
  const material = filteredMaterials.find((item) => item.id === selectedMaterialId) ?? filteredMaterials[0];
  const scope = `${userId ?? ''}/${material?.id ?? ''}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [data, setData] = useState<StudyData>({ scope: '', approved: [], pending: [], reviews: {}, loading: false, error: false });
  const scopedData = data.scope === scope ? data : null;
  const busy = generation.scope === scope && generation.busy;
  const actionBusy = busy || moderatingId !== null || reviewingId !== null;
  const generationResult = generation.scope === scope ? generation.result : null;
  const quantityNumber = Number(quantity);
  const validQuantity = Number.isInteger(quantityNumber) && quantityNumber >= 1 && quantityNumber <= 500;

  useEffect(() => {
    if (!userId) {
      setLibrary({ userId: null, materials: [], loading: false, error: false });
      return;
    }
    const controller = new AbortController();
    setLibrary((previous) => ({ userId, materials: previous.userId === userId ? previous.materials : [], loading: true, error: false }));
    void readAll<StudyMaterial>((from, to) => supabase.from('materials').select(materialColumns).eq('user_id', userId)
      .order('created_at', { ascending: false }).order('id').range(from, to).abortSignal(controller.signal))
      .then((rows) => { if (!controller.signal.aborted) setLibrary({ userId, materials: rows, loading: false, error: false }); })
      .catch(() => { if (!controller.signal.aborted) setLibrary({ userId, materials: [], loading: false, error: true }); });
    return () => controller.abort();
  }, [userId, reload]);

  useEffect(() => {
    const controller = new AbortController();
    const materialId = material?.id;
    setData((previous) => previous.scope === scope
      ? { ...previous, loading: Boolean(userId && materialId), error: false }
      : { scope, approved: [], pending: [], reviews: {}, loading: Boolean(userId && materialId), error: false });
    if (!userId || !materialId) return () => controller.abort();
    const loadItems = (status: 'approved' | 'pending') => readAll<Tables<'items'>>((from, to) => supabase.from('items')
      .select('*, materials!inner(user_id)').eq('materials.user_id', userId).eq('material_id', materialId).eq('status', status)
      .order('created_at').order('id').range(from, to).abortSignal(controller.signal));
    void Promise.all([
      loadItems('approved'),
      loadItems('pending'),
      readAll<ReviewState>((from, to) => supabase.from('review_state')
        .select('*, items!inner(material_id, status, materials!inner(user_id))').eq('user_id', userId)
        .eq('items.material_id', materialId).eq('items.status', 'approved').eq('items.materials.user_id', userId)
        .order('due').order('id').range(from, to).abortSignal(controller.signal)),
    ]).then(([approved, pending, reviews]) => {
      if (controller.signal.aborted) return;
      setData({ scope, approved: approved.map(studyItem), pending: pending.map(studyItem),
        reviews: Object.fromEntries(reviews.map((review) => [review.item_id, review])), loading: false, error: false });
    }).catch(() => {
      if (!controller.signal.aborted) setData({ scope, approved: [], pending: [], reviews: {}, loading: false, error: true });
    });
    return () => controller.abort();
  }, [userId, material?.id, scope, reload]);

  useEffect(() => {
    setNotice(null);
    setPreview(null);
    setModeratingId(null);
    setReviewingId(null);
    moderationLock.current = false;
    setGeneration({ scope, busy: false, result: null });
    return () => {
      generationController.current?.abort();
      generationController.current = null;
      for (const controller of actions.current) controller.abort();
      actions.current.clear();
    };
  }, [scope]);

  const restart = () => {
    if (actionBusy) return;
    setSessionRound((round) => round + 1);
    setReload((version) => version + 1);
  };

  const review = async (item: StudyItem, rating: ReviewRating): Promise<boolean> => {
    if (!userId || !material || item.record.material_id !== material.id || item.record.status !== 'approved' || reviewLocks.current.size > 0 || moderationLock.current || generationController.current) return false;
    const actionScope = scope;
    const controller = new AbortController();
    actions.current.add(controller);
    reviewLocks.current.add(item.id);
    setReviewingId(item.id);
    try {
      // The server atomically saves the schedule, awards XP once per item/day,
      // updates the streak, and records badges. No browser-calculated XP writes.
      const { data: reward, error } = await supabase.rpc('record_review', { p_item_id: item.id, p_rating: rating })
        .abortSignal(controller.signal);
      if (error || !reward) throw error ?? new Error('The review reward was not returned.');
      if (controller.signal.aborted || scopeRef.current !== actionScope) return false;
      const saved = reward.review;
      setData((previous) => previous.scope === actionScope ? { ...previous, reviews: { ...previous.reviews, [item.id]: saved } } : previous);
      setNotice(null);
      refreshProfile();
      const xpNote = reward.xp_awarded > 0 ? ` +${reward.xp_awarded} XP.` : '';
      notify(copy(`Jadwal tersimpan.${xpNote} Latihan kembali dalam ${saved.interval} hari.`,
        `Schedule saved.${xpNote} This item returns in ${saved.interval} ${saved.interval === 1 ? 'day' : 'days'}.`));
      return true;
    } catch {
      if (!controller.signal.aborted && scopeRef.current === actionScope) {
        const message = copy('Jadwal belum tersimpan. Coba jawab atau nilai kartu ini sekali lagi.', 'The schedule was not saved. Try answering or rating this item again.');
        setNotice(message);
        notify(message);
      }
      return false;
    } finally {
      reviewLocks.current.delete(item.id);
      actions.current.delete(controller);
      if (scopeRef.current === actionScope) setReviewingId(null);
    }
  };

  const moderate = async (item: StudyItem, approve: boolean) => {
    if (!userId || !material || moderationLock.current || reviewLocks.current.size > 0 || generationController.current || item.record.material_id !== material.id || (approve && !item.valid)) return;
    const actionScope = scope;
    const controller = new AbortController();
    actions.current.add(controller);
    moderationLock.current = true;
    setModeratingId(item.id);
    try {
      const { data: saved, error } = await supabase.from('items').update({ status: approve ? 'approved' : 'flagged' })
        .eq('id', item.id).eq('material_id', material.id).eq('status', 'pending')
        .select('*').abortSignal(controller.signal).maybeSingle();
      if (error || !saved) throw error ?? new Error('The item was changed in another session.');
      if (controller.signal.aborted || scopeRef.current !== actionScope) return;
      setData((previous) => previous.scope === actionScope ? { ...previous,
        pending: previous.pending.filter((candidate) => candidate.id !== item.id),
        approved: approve ? [...previous.approved, studyItem(saved)] : previous.approved,
      } : previous);
      setNotice(null);
      notify(approve ? copy('Latihan disetujui dan siap dipelajari.', 'Practice approved and ready to study.')
        : copy('Latihan ditolak dan tidak akan muncul dalam sesi belajar.', 'Practice rejected and excluded from study sessions.'));
    } catch {
      if (!controller.signal.aborted && scopeRef.current === actionScope) {
        setNotice(copy('Persetujuan belum tersimpan. Perbarui daftar, lalu coba lagi.', 'The approval decision was not saved. Refresh the list, then try again.'));
      }
    } finally {
      actions.current.delete(controller);
      if (scopeRef.current === actionScope) {
        moderationLock.current = false;
        setModeratingId(null);
      }
    }
  };

  const generate = async (continuation?: string) => {
    if (!userId || !material || generationController.current || moderationLock.current || reviewLocks.current.size > 0 || (!continuation && !validQuantity)) return;
    const controller = new AbortController();
    generationController.current = controller;
    const actionScope = scope;
    setGeneration((previous) => ({ scope: actionScope, busy: true, result: continuation && previous.scope === actionScope ? previous.result : null }));
    setNotice(null);
    try {
      const result = await generateItems(continuation ? { continuation } : {
        material_id: material.id, subject: material.subject, type: tab === 'flashcards' ? 'flashcard' : 'mcq', quantity: quantityNumber, language,
      }, controller.signal);
      if (controller.signal.aborted || scopeRef.current !== actionScope) return;
      if (result.material_id !== material.id) throw new Error('The generation response did not match the selected material.');
      setGeneration({ scope: actionScope, busy: false, result });
      if (result.error) setNotice(edgeErrorMessage(result.error));
      else notify(copy(`${result.saved_item_ids.length} latihan tersimpan dan menunggu persetujuan.`, `${result.saved_item_ids.length} practice items saved and awaiting approval.`));
    } catch (cause: unknown) {
      if (!controller.signal.aborted && scopeRef.current === actionScope) {
        setNotice(edgeErrorMessage(cause));
      }
    } finally {
      if (generationController.current === controller) generationController.current = null;
      if (!controller.signal.aborted && scopeRef.current === actionScope) {
        setGeneration((previous) => ({ ...previous, busy: false }));
        // A network failure can happen after the server has saved a partial batch.
        setReload((version) => version + 1);
      }
    }
  };

  const approved = scopedData?.approved.filter((item) => item.valid) ?? [];
  const sessionKey = `${scope}/${sessionRound}/${dueOnly}/${approved.map((item) => item.id).join(',')}`;
  const loading = authLoading || (userId !== null && (library.userId !== userId || library.loading));
  const openSource = () => { if (material) setPreview(material); };

  return <div className="study-page">
    {cheerful && isCheerful(direction) && <ScreenStamp direction={direction} screen="study" />}
    <PageHeading eyebrow={t('LATIHAN / SEDIKIT, TETAPI TERATUR', 'PRACTICE / LITTLE AND OFTEN')}
      title={t('Pahami, lalu ingat.', 'Understand. Then remember.')}
      description={t('Belajar dari materimu sendiri. Hanya latihan yang kamu setujui masuk ke sesi.', 'Study from your own materials. Only practice you approve enters a session.')}
      action={<Button onClick={restart} disabled={actionBusy}><Icon name="flip" size={16} />{t('Perbarui', 'Refresh')}</Button>} />
    {!userId ? <DataNotice>{loading ? t('Memuat sesi masuk…', 'Loading your session…') : t('Masuk untuk membuka materi dan jadwal belajarmu.', 'Sign in to open your materials and study schedule.')}</DataNotice> : <>
      <div className="study-toolbar">
        <Tabs id="study-tabs" label={t('Jenis latihan', 'Practice type')} tabs={[
          { id: 'flashcards' as const, label: t('Kartu ingatan', 'Flashcards'), icon: 'cards' },
          { id: 'quiz' as const, label: t('Pilihan ganda', 'Multiple choice'), icon: 'check' },
        ]} value={tab} onChange={(next) => { if (!reviewingId && !moderatingId) onTabChange(next); }} />
        <label className="subject-select"><span>{t('Mata kuliah', 'Subject')}</span>
          <select value={subject} disabled={actionBusy} onChange={(event) => onSubjectChange(event.target.value as SubjectFilter)}>
            <option value="all">{t('Semua mata kuliah', 'All subjects')}</option>
            {subjects.map((item) => <option key={item.id} value={item.id}>{local(item.name)}</option>)}
          </select>
        </label>
      </div>
      <div className="pipeline-controls">
        <label className="pipeline-field"><span>{t('Materi', 'Material')}</span>
          <select value={material?.id ?? ''} disabled={actionBusy || materials.length === 0} onChange={(event) => setSelectedMaterialId(event.target.value)}>
            {filteredMaterials.length === 0 && <option value="">{t('Belum ada materi', 'No materials yet')}</option>}
            {filteredMaterials.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <label className="pipeline-field pipeline-field-quantity"><span>{t('Jumlah latihan', 'Practice quantity')}</span>
          <input type="number" min="1" max="500" step="1" value={quantity} disabled={actionBusy || Boolean(generationResult?.continuation)} onChange={(event) => setQuantity(event.target.value)} />
        </label>
        <Button variant="primary" disabled={actionBusy || loading || scopedData?.loading || !material || !validQuantity || Boolean(generationResult?.continuation)} onClick={() => void generate()}>
          <Icon name="plus" size={16} />{busy ? t('Membuat latihan…', 'Generating practice…') : t('Buat latihan', 'Generate practice')}
        </Button>
        <label className="pipeline-checkbox"><input type="checkbox" checked={dueOnly} disabled={actionBusy} onChange={(event) => setDueOnly(event.target.checked)} />{t('Hanya yang jatuh tempo', 'Due items only')}</label>
      </div>
      {!validQuantity && <DataNotice error>{t('Pilih jumlah bulat antara 1 dan 500.', 'Choose a whole-number quantity from 1 to 500.')}</DataNotice>}
      {(loading || scopedData?.loading) && <DataNotice>{t('Memuat materi dan jadwal pengulangan…', 'Loading materials and review schedules…')}</DataNotice>}
      {(library.userId === userId && library.error) || scopedData?.error ? <DataNotice error>
        {t('Data belajar belum dapat dimuat. Periksa koneksi dan skema basis data.', 'Study data could not be loaded. Check your connection and database schema.')}<br />
        <Button onClick={restart}>{t('Coba lagi', 'Try again')}</Button>
      </DataNotice> : null}
      {!loading && !library.error && !material && <DataNotice>{t('Tambahkan materi melalui beranda untuk mulai membuat latihan.', 'Add material from the dashboard to start generating practice.')}</DataNotice>}
      {notice && <DataNotice error>{local(notice)}</DataNotice>}
      {generationResult && <DataNotice>
        {t(`${number(generationResult.saved_item_ids.length)} latihan tersimpan; ${number(generationResult.qa_report.rejected_count)} hasil tidak lolos pemeriksaan otomatis.`, `${number(generationResult.saved_item_ids.length)} items saved; ${number(generationResult.qa_report.rejected_count)} outputs did not pass automated checks.`)}
        {generationResult.coverage_report?.coverage_percent !== undefined && <p>{t('Cakupan kutipan sumber', 'Source-chunk citation coverage')}: {number(generationResult.coverage_report.coverage_percent)}%</p>}
        {!generationResult.complete && <p>{t(`${number(generationResult.remaining_quantity)} posisi latihan belum diproses.`, `${number(generationResult.remaining_quantity)} item slots have not been processed yet.`)}</p>}
        {generationResult.continuation && <div className="pipeline-pending-actions">
          <Button disabled={actionBusy || scopedData?.loading} onClick={() => void generate(generationResult.continuation!)}>{t('Lanjutkan pembuatan', 'Continue generation')}</Button>
          <Button variant="ghost" disabled={actionBusy} onClick={() => setGeneration({ scope, busy: false, result: null })}>{t('Mulai proses baru', 'Start a new run')}</Button>
        </div>}
      </DataNotice>}
      {material && scopedData && !scopedData.error && !scopedData.loading && <>
        {scopedData.approved.some((item) => !item.valid) && <DataNotice error>{t('Ada latihan tersimpan yang isinya belum lengkap. Latihan tersebut tidak ditampilkan dalam sesi.', 'Some stored practice items are incomplete and are excluded from sessions.')}</DataNotice>}
        <div id="study-tabs-panel" role="tabpanel" aria-labelledby={`study-tabs-${tab}`} aria-busy={scopedData.loading}>
          <div hidden={tab !== 'flashcards'}><FlashcardSession key={`cards/${sessionKey}`} items={approved.filter((item) => item.record.type === 'flashcard')}
            material={material} reviews={scopedData.reviews} dueOnly={dueOnly} disabled={actionBusy} onReview={review} onOpenMaterial={openSource} onRestart={restart} /></div>
          <div hidden={tab !== 'quiz'}><QuizSession key={`quiz/${sessionKey}`} items={approved.filter((item) => item.record.type === 'mcq')}
            material={material} reviews={scopedData.reviews} dueOnly={dueOnly} disabled={actionBusy} onReview={review} onOpenMaterial={openSource} onRestart={restart} cheerful={cheerful && isCheerful(direction)} /></div>
        </div>
        <PendingItems items={scopedData.pending} material={material} busyId={moderatingId} disabled={actionBusy} onModerate={moderate} onOpenMaterial={openSource} />
      </>}
    </>}
    {preview && userId && preview.user_id === userId && <MaterialPreview material={preview} onClose={() => setPreview(null)} />}
  </div>;
}
