import { useEffect, useRef, useState } from 'react';
import {
  isCheerful,
  subjects,
  type Direction,
  type Material,
  type SubjectFilter,
  type StudyTab,
  type CheerfulDirection,
} from '../data';
import { useI18n } from '../i18n';
import {
  Button,
  Icon,
  PageHeading,
  Progress,
  SectionHeading,
  StudySketch,
} from '../ui';
import { CafeStillLife, EnergyCheckIn, GardenSprig } from '../cheerful';
import { useAuth } from '../context/AuthContext';
import { DataNotice, MaterialPreview, StudyContent } from '../components/StudyContent';
import { BadgeGrid, StreakCounter, WeeklyReviewProgress, XPProgress } from '../components/Gamification';
import { supabase } from '../lib/supabase';
import {
  databaseSubject, daysBetween, materialColumns, readAll, studyItem, subjectIcon, subjectName, uiSubject, utcDate,
  type ReviewState, type StudyMaterial,
} from '../lib/study-data';
import type { GamificationSnapshot, MaterialSubject, Profile, Tables } from '../../supabase/types';

type Props = {
  direction: Direction;
  materials?: Material[];
  onStartStudy: (subject?: SubjectFilter, tab?: StudyTab) => void;
  onNotes: () => void;
  onUpload: () => void;
  onOpenMaterial?: (id: string) => void;
};

type DashboardData = {
  materials: StudyMaterial[];
  items: Tables<'items'>[];
  reviews: ReviewState[];
  exams: Tables<'exams'>[];
  profile: Profile | null;
  gamification: GamificationSnapshot | null;
};

function makeSummary(data: DashboardData, today: string) {
  const approved = data.items.filter((item) => item.status === 'approved');
  const practice = approved.filter((item) => (item.type === 'flashcard' || item.type === 'mcq') && studyItem(item).valid);
  const reviews = new Map(data.reviews.map((review) => [review.item_id, review]));
  const subjectIds: MaterialSubject[] = subjects.map((subject) => databaseSubject(subject.id)!);
  if (data.materials.some((material) => material.subject === 'other')) subjectIds.push('other');
  return {
    ...data,
    today,
    approved,
    practice,
    dueCount: practice.filter((item) => !reviews.has(item.id) || reviews.get(item.id)!.due <= today).length,
    reviewedCount: practice.filter((item) => reviews.get(item.id)?.last_reviewed).length,
    practiceCount: practice.length,
    pendingCount: data.items.filter((item) => item.status === 'pending').length,
    subjectStats: subjectIds.map((subject, index) => {
      const subjectItems = practice.filter((item) => item.subject === subject);
      const materials = data.materials.filter((material) => material.subject === subject);
      const reviewed = subjectItems.filter((item) => reviews.get(item.id)?.last_reviewed).length;
      return {
        subject, id: uiSubject(subject), name: subjectName(subject), icon: subjectIcon(subject),
        short: subjects[index]?.short ?? 'DLL', topic: materials[0]?.title,
        cards: subjectItems.filter((item) => item.type === 'flashcard').length,
        quizzes: subjectItems.filter((item) => item.type === 'mcq').length,
        materials: materials.length,
        coverage: subjectItems.length ? Math.round(reviewed / subjectItems.length * 100) : 0,
      };
    }),
  };
}

type DashboardSummary = ReturnType<typeof makeSummary>;

function DashboardBadges({ summary }: { summary: DashboardSummary }) {
  const { t, number } = useI18n();
  return <section className="game-dashboard-section" aria-label={t('Lencana belajarmu', 'Your learning badges')}>
    <SectionHeading number="04" aside={summary.gamification && <span className="small-label">
      {number(summary.gamification.weekly_xp)} {t('XP PEKAN INI', 'XP THIS WEEK')}
    </span>}>{t('Jejak kecilmu', 'Your small steps')}</SectionHeading>
    {summary.gamification ? <BadgeGrid earned={summary.gamification.badges} /> : <DataNotice error>
      {t('Kemajuan mingguan dan lencana belum dapat dimuat. Perbarui data atau periksa pengaturan basis data fase 6.',
        'Weekly progress and badges could not be loaded. Refresh or check the Phase 6 database setup.')}
    </DataNotice>}
  </section>;
}

function RecentItems({ summary, onStartStudy }: {
  summary: DashboardSummary;
  onStartStudy: Props['onStartStudy'];
}) {
  const { t, local } = useI18n();
  return <section className="pipeline-recent" aria-labelledby="recent-items-title">
    <h2 id="recent-items-title">{t('Latihan terbaru', 'Recent practice')}</h2>
    {summary.practice.length === 0 && <p className="muted">{t('Latihan yang sudah kamu setujui akan muncul di sini.', 'Practice you approve will appear here.')}</p>}
    <div className="pipeline-recent-list">{summary.practice.slice(0, 5).map((item) => <button key={item.id} className="pipeline-recent-item"
      onClick={() => onStartStudy(uiSubject(item.subject), item.type === 'mcq' ? 'quiz' : 'flashcards')}>
      <Icon name={item.type === 'mcq' ? 'check' : 'cards'} size={20} />
      <span><StudyContent text={item.question} inline /><small>{local(subjectName(item.subject))} · {summary.materials.find((material) => material.id === item.material_id)?.title}</small></span>
      <Icon name="arrow" size={16} />
    </button>)}</div>
  </section>;
}

export default function Dashboard({
  direction,
  materials: externalMaterials,
  onStartStudy,
  onNotes,
  onUpload,
}: Props) {
  const { t, local, number, language } = useI18n();
  const { user, profile: authProfile, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  // An upload changes the app shell's list; use only its IDs as a refresh signal,
  // never its cached/demo rows as the user's dashboard data.
  const materialUpdateSignal = (externalMaterials ?? []).map((material) => material.id).join(',');
  const userRef = useRef(userId);
  userRef.current = userId;
  const openRequests = useRef(new Set<AbortController>());
  const [showAllMaterials, setShowAllMaterials] = useState(false);
  const [reload, setReload] = useState(0);
  const [preview, setPreview] = useState<StudyMaterial | null>(null);
  const [openError, setOpenError] = useState(false);
  const [today, setToday] = useState(() => utcDate());
  const [state, setState] = useState<{ userId: string | null; data: DashboardData | null; loading: boolean; error: boolean }>({ userId: null, data: null, loading: false, error: false });
  const data = state.userId === userId ? state.data : null;
  const locale = language === 'id' ? 'id-ID' : 'en-GB';
  const dateLabel = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${today}T00:00:00Z`));
  const displayName = authProfile?.display_name?.trim().split(/\s+/)[0]
    || (typeof user?.user_metadata.full_name === 'string' ? user.user_metadata.full_name.split(' ')[0] : '')
    || user?.email?.split('@')[0]
    || t('teman belajar', 'study friend');
  const weekdays = t('S S R K J S M', 'M T W T F S S').split(' ');
  const fullDays = t(
    'Senin,Selasa,Rabu,Kamis,Jumat,Sabtu,Minggu',
    'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday',
  ).split(',');

  useEffect(() => {
    const timer = window.setInterval(() => setToday(utcDate()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setPreview(null);
    setOpenError(false);
    setShowAllMaterials(false);
    return () => {
      for (const controller of openRequests.current) controller.abort();
      openRequests.current.clear();
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setState({ userId: null, data: null, loading: false, error: false });
      return;
    }
    const controller = new AbortController();
    setState((previous) => ({ userId, data: previous.userId === userId ? previous.data : null, loading: true, error: false }));
    void (async () => {
      try {
        const [materials, items, reviews, exams, profile, gamification] = await Promise.all([
          readAll<StudyMaterial>((from, to) => supabase.from('materials').select(materialColumns).eq('user_id', userId)
            .order('opened', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).order('id')
            .range(from, to).abortSignal(controller.signal)),
          readAll<Tables<'items'>>((from, to) => supabase.from('items').select('*, materials!inner(user_id)')
            .eq('materials.user_id', userId).in('status', ['approved', 'pending'])
            .order('created_at', { ascending: false }).order('id').range(from, to).abortSignal(controller.signal)),
          readAll<ReviewState>((from, to) => supabase.from('review_state').select('*').eq('user_id', userId)
            .order('id').range(from, to).abortSignal(controller.signal)),
          readAll<Tables<'exams'>>((from, to) => supabase.from('exams').select('*').eq('user_id', userId).gte('date', today)
            .order('date').order('id').range(from, to).abortSignal(controller.signal)),
          supabase.from('profiles').select('*').eq('id', userId).abortSignal(controller.signal).maybeSingle(),
          supabase.rpc('get_gamification').abortSignal(controller.signal),
        ]);
        if (profile.error || !profile.data) throw profile.error ?? new Error('Profile not found.');
        if (controller.signal.aborted) return;
        setState({ userId, data: { materials, items, reviews, exams, profile: profile.data,
          gamification: gamification.error ? null : gamification.data }, loading: false, error: false });
      } catch {
        if (!controller.signal.aborted) setState((previous) => ({ ...previous, loading: false, error: true }));
      }
    })();
    return () => controller.abort();
  }, [userId, reload, today, materialUpdateSignal, authProfile?.updated_at]);

  const refresh = () => {
    setOpenError(false);
    setReload((version) => version + 1);
  };
  if (!userId || !data) {
    return <div className="dashboard">
      <PageHeading eyebrow={dateLabel} title={t('Meja belajarmu.', 'Your study desk.')}
        description={t('Materi, latihan, dan jadwal ujian di satu tempat.', 'Materials, practice, and exam schedules in one place.')} />
      <DataNotice error={Boolean(userId && state.userId === userId && state.error)}>
        {!userId ? authLoading ? t('Memuat sesi masuk…', 'Loading your session…') : t('Masuk untuk melihat meja belajarmu.', 'Sign in to see your study desk.')
          : state.userId === userId && state.error ? t('Beranda belum dapat dimuat. Periksa koneksi dan skema basis data.', 'The dashboard could not be loaded. Check your connection and database schema.')
            : t('Memuat meja belajarmu…', 'Loading your study desk…')}
        {userId && state.error && <><br /><Button onClick={refresh}>{t('Coba lagi', 'Try again')}</Button></>}
      </DataNotice>
    </div>;
  }

  const summary = makeSummary(data, today);
  const { materials, exams } = summary;
  const completedDay = (index: number) => {
    const monday = new Date(`${today}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7 + index);
    const date = utcDate(monday);
    return summary.gamification ? summary.gamification.review_days.includes(date)
      : summary.profile?.last_activity === date;
  };
  const openMaterial = (id: string) => {
    const material = materials.find((candidate) => candidate.id === id);
    if (!material) return;
    setPreview(material);
    setOpenError(false);
    const opened = new Date().toISOString();
    const controller = new AbortController();
    openRequests.current.add(controller);
    void (async () => {
      try {
        const { data: saved, error } = await supabase.from('materials').update({ opened }).eq('id', id).eq('user_id', userId)
          .select('id').abortSignal(controller.signal).maybeSingle();
        if (error || !saved) throw error ?? new Error('The material was not found.');
        if (controller.signal.aborted || userRef.current !== userId) return;
        setState((previous) => previous.userId === userId && previous.data
          ? { ...previous, data: { ...previous.data, materials: previous.data.materials.map((row) => row.id === id ? { ...row, opened } : row) } } : previous);
      } catch {
        if (!controller.signal.aborted && userRef.current === userId) setOpenError(true);
      } finally {
        openRequests.current.delete(controller);
      }
    })();
  };
  const status = <>
    {state.loading && <DataNotice>{t('Memperbarui beranda…', 'Refreshing the dashboard…')}</DataNotice>}
    {(state.error || openError) && <DataNotice error>{t('Sebagian data belum dapat diperbarui. Coba lagi.', 'Some data could not be refreshed. Try again.')}<br /><Button onClick={refresh}>{t('Coba lagi', 'Try again')}</Button></DataNotice>}
  </>;
  const previewDialog = preview?.user_id === userId && <MaterialPreview material={preview} onClose={() => setPreview(null)}
    onStudy={() => { setPreview(null); onStartStudy(uiSubject(preview.subject)); }} />;

  if (isCheerful(direction)) {
    return <>{status}<ConnectedCheerfulDashboard
        direction={direction}
        summary={summary}
        displayName={displayName}
        dateLabel={dateLabel}
        completedDay={completedDay}
        onRefresh={refresh}
        onStartStudy={onStartStudy}
        onNotes={onNotes}
        onUpload={onUpload}
        onOpenMaterial={openMaterial}
      /><DashboardBadges summary={summary} /><RecentItems summary={summary} onStartStudy={onStartStudy} />{previewDialog}</>;
  }

  return (
    <div className="dashboard">
      <PageHeading
        eyebrow={dateLabel}
        title={
          direction === 'malam'
            ? t(`Selamat malam, ${displayName}.`, `Good evening, ${displayName}.`)
            : t(`Selamat datang, ${displayName}.`, `Welcome, ${displayName}.`)
        }
        description={t(
          'Sedikit hari ini. Lebih paham besok.',
          'A little today. A little clearer tomorrow.',
        )}
        action={
          <div className="pipeline-heading-actions"><Button onClick={refresh}><Icon name="flip" size={16} />{t('Perbarui', 'Refresh')}</Button><Button onClick={onUpload}>
            <Icon name="plus" size={17} />
            {t('Tambah materi', 'Add material')}
          </Button></div>
        }
      />

      {status}

      <div className="dashboard-grid">
        <section className="focus-card" aria-labelledby="focus-title">
          <div className="focus-card-top">
            <span className="eyebrow">
              <span className="status-dot" />
              {t('LANJUTKAN DARI SINI', 'PICK UP FROM HERE')}
            </span>
            <span className="focus-duration">
              <Icon name="clock" size={14} />
              {t('Sesuai ritmemu', 'At your own pace')}
            </span>
          </div>
          <div className="focus-card-body">
            <div className="focus-copy">
              <span className="focus-subject">
                {materials[0] ? local(subjectName(materials[0].subject)) : t('RUANG BELAJAR PRIBADI', 'YOUR PERSONAL STUDY SPACE')}
              </span>
              <h2 id="focus-title">
                {t('Satu langkah lagi', 'One more step')}
                <br />
                <em>{t('untuk lebih paham.', 'towards understanding.')}</em>
              </h2>
              <p>
                {t(
                  `${number(summary.dueCount)} latihan baru atau jatuh tempo. Mulai dari satu, sisanya menyusul.`,
                  `${number(summary.dueCount)} new or due practice items. Start with one. The rest can follow.`,
                )}
              </p>
              <Button variant="primary" onClick={() => onStartStudy()}>
                {t('Mulai sesi singkat', 'Start a short session')}
                <Icon name="arrow" size={18} />
              </Button>
            </div>
            <div className="focus-art">
              <StudySketch />
              <span>
                {t(
                  'Pahami polanya, bukan hafalannya.',
                  'Find the pattern. Make it yours.',
                )}
              </span>
            </div>
          </div>
          <div className="focus-card-bottom">
            <span>
              <span className="little-stack">
                <i />
                <i />
                <i />
              </span>
              {t(`${number(summary.practiceCount)} latihan disetujui`, `${number(summary.practiceCount)} approved practice items`)}
            </span>
            <button className="text-button" onClick={onNotes}>
              {t('Buka catatan dulu', 'Read the notes first')}
              <Icon name="arrowUp" size={14} />
            </button>
          </div>
        </section>

        <section className="rhythm-card" aria-labelledby="rhythm-title">
          <div className="rhythm-header">
            <h2 className="eyebrow" id="rhythm-title">
              {t('RUNTUTAN BELAJAR', 'YOUR STUDY STREAK')}
            </h2>
            <Icon name="leaf" size={20} />
          </div>
          <StreakCounter profile={{ streak: summary.profile?.streak ?? 0, last_activity: summary.profile?.last_activity ?? null }} today={today} />
          <div className="rhythm-days">
            {weekdays.map((day, index) => (
              <div
                key={index}
                className={completedDay(index) ? 'day-complete' : 'day-future'}
                aria-label={`${fullDays[index]} — ${completedDay(index) ? t('selesai', 'complete') : t('belum tercatat', 'not recorded')}`}
              >
                <span>{day}</span>
                <i>{completedDay(index) ? <Icon name="check" size={11} /> : <span />}</i>
              </div>
            ))}
          </div>
          <XPProgress xp={summary.profile?.xp ?? 0} />
          {summary.gamification && <WeeklyReviewProgress reviews={summary.gamification.weekly_reviews} activeDays={summary.gamification.review_days.length} />}
          <div className="quiet-badge">
            <Icon name="bookmark" size={17} />
            <span>
              {t('Riwayat latihan', 'Practice history')}
              <small>
                {t(
                  `${number(summary.reviewedCount)} latihan pernah diulang`,
                  `${number(summary.reviewedCount)} practice items reviewed`,
                )}
              </small>
            </span>
          </div>
        </section>

        <section className="exam-section">
          <SectionHeading
            number="01"
            aside={
              <span className="small-label">
                {t('SESUAI KALENDERMU', 'FROM YOUR CALENDAR')}
              </span>
            }
          >
            {t('Ujian di depan', 'On the horizon')}
          </SectionHeading>
          <div className="exam-list">
            {exams.length === 0 && <p className="muted">{t('Belum ada ujian mendatang.', 'No upcoming exams yet.')}</p>}
            {exams.map((exam) => (
              <button
                className="exam-card"
                key={exam.id}
                onClick={() =>
                  onStartStudy(uiSubject(exam.subject))
                }
              >
                <div className="exam-card-main">
                  <div className="exam-date">
                    <span>{String(daysBetween(today, exam.date)).padStart(2, '0')}</span>
                    <small>{exam.date === today ? t('hari ini', 'today') : t('hari lagi', 'days left')}</small>
                  </div>
                  <div className="exam-details">
                    <span className="small-label">{new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${exam.date}T00:00:00Z`))}</span>
                    <h3>{t('Ujian', 'Exam')}: {local(subjectName(exam.subject))}</h3>
                    <p>{exam.coverage || t('Cakupan belum ditentukan.', 'Scope has not been specified.')}</p>
                  </div>
                  <Icon className="exam-arrow" name="arrowUp" size={18} />
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="subjects-section">
          <SectionHeading
            number="02"
            aside={
              <span className="small-label">
                {t(`${summary.subjectStats.length} MATA KULIAH`, `${summary.subjectStats.length} SUBJECTS`)}
              </span>
            }
          >
            {t('Meja belajarmu', 'Your study desk')}
          </SectionHeading>
          <div className="subject-grid">
            {summary.subjectStats.map((subject, index) => (
              <button
                className={`subject-card subject-${subject.id}`}
                key={subject.subject}
                onClick={() => onStartStudy(subject.id)}
              >
                <div className="subject-top">
                  <span className="subject-icon">
                    <Icon name={subject.icon} size={22} />
                  </span>
                  <span className="subject-index">
                    0{index + 1} / {subject.short}
                  </span>
                  <Icon className="subject-arrow" name="arrowUp" size={16} />
                </div>
                <h3>{local(subject.name)}</h3>
                <p>{subject.topic || t('Belum ada materi', 'No materials yet')}</p>
                <div className="subject-bottom">
                  <span>
                    <strong>{subject.cards}</strong> {t('kartu', 'cards')}{' '}
                    <span className="middle-dot">·</span> {subject.materials}{' '}
                    {t('materi', 'materials')}
                  </span>
                  <span className="subject-percentage" title={t('Latihan pernah diulang', 'Practice reviewed')}>
                    {subject.coverage}
                    <small>%</small>
                  </span>
                </div>
                <Progress
                  value={subject.coverage}
                  label={`${local(subject.name)}: ${t('latihan pernah diulang', 'practice reviewed')}`}
                />
              </button>
            ))}
          </div>
        </section>

        <section className="materials-section">
          <SectionHeading
            number="03"
            aside={
              <button
                className="text-button"
                onClick={() => setShowAllMaterials((previous) => !previous)}
                aria-expanded={showAllMaterials}
              >
                {showAllMaterials
                  ? t('Tampilkan sedikit', 'Show less')
                  : t('Lihat semua', 'View all')}
                <Icon name={showAllMaterials ? 'back' : 'arrow'} size={14} />
              </button>
            }
          >
            {t('Materimu', 'Your materials')}
          </SectionHeading>
          <div className="material-list">
            {materials.length === 0 && <p className="muted">{t('Belum ada materi. Tambahkan bahan kuliah pertamamu.', 'No materials yet. Add your first course material.')}</p>}
            {materials
              .slice(0, showAllMaterials ? materials.length : 3)
              .map((material) => (
                <button
                  className="material-row"
                  key={material.id}
                  onClick={() => openMaterial(material.id)}
                >
                  <div className="material-file-icon">
                    <Icon name="file" size={23} />
                    <span>{material.type.toUpperCase()}</span>
                  </div>
                  <div className="material-row-name">
                    <h3>{material.title}</h3>
                    <p>
                      {local(subjectName(material.subject))}{' '}
                      <span>·</span>{' '}
                      {material.pages > 0
                        ? `${material.pages} ${t('halaman', 'pages')}`
                        : t('Tanpa nomor halaman', 'Unpaginated')}
                    </p>
                  </div>
                  <span className="material-opened">
                    {new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(material.opened ?? material.created_at))}
                  </span>
                  <Icon name="chevron" size={16} />
                </button>
              ))}
          </div>
        </section>

        <aside className="coverage-note">
          <span className="coverage-icon">
            <Icon name="info" size={19} />
          </span>
          <div>
            <h2>
              {t('Persetujuan ada di tanganmu.', 'Approval is in your hands.')}
            </h2>
            <p>
              {t(
                `${number(summary.pendingCount)} latihan menunggu pemeriksaan. Hasil AI tidak masuk ke sesi sebelum kamu menyetujuinya.`,
                `${number(summary.pendingCount)} practice items await review. AI output never enters a session before you approve it.`,
              )}
            </p>
          </div>
          <button className="text-button" onClick={() => onStartStudy()}>
            {t('Periksa latihan', 'Review practice')}
            <Icon name="arrow" size={15} />
          </button>
        </aside>
      </div>
      <DashboardBadges summary={summary} />
      <RecentItems summary={summary} onStartStudy={onStartStudy} />
      {previewDialog}
    </div>
  );
}

// Keep the existing daybook theme classes and artwork, but supply owned live data.
function ConnectedCheerfulDashboard({
  direction, summary, displayName, dateLabel, completedDay, onRefresh,
  onStartStudy, onNotes, onUpload, onOpenMaterial,
}: {
  direction: CheerfulDirection;
  summary: DashboardSummary;
  displayName: string;
  dateLabel: string;
  completedDay: (index: number) => boolean;
  onRefresh: () => void;
  onStartStudy: Props['onStartStudy'];
  onNotes: Props['onNotes'];
  onUpload: Props['onUpload'];
  onOpenMaterial: NonNullable<Props['onOpenMaterial']>;
}) {
  const { t, local, number, language } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const garden = direction === 'taman';
  const rally = direction === 'sorak';
  const locale = language === 'id' ? 'id-ID' : 'en-GB';
  const weekdays = t('S S R K J S M', 'M T W T F S S').split(' ');
  const fullDays = t('Senin,Selasa,Rabu,Kamis,Jumat,Sabtu,Minggu', 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday').split(',');
  return <div className="daybook">
    <header className="daybook-heading">
      <div className="daybook-heading-copy">
        <div className="daybook-date"><span className="daybook-date-mark" aria-hidden="true" />{dateLabel}</div>
        <h1>{garden ? t('Selamat tumbuh,', 'Room to grow,') : rally ? t('Ayo, satu langkah lagi.', 'Let’s take one more step.') : t('Duduk dulu,', 'Settle in,')}{!rally && <> <em>{displayName}.</em></>}</h1>
        <p>{t('Sedikit hari ini. Lebih paham besok.', 'A little today. A little clearer tomorrow.')}</p>
      </div>
      <Button onClick={onUpload}><Icon name="plus" size={17} />{t('Tambah materi', 'Add material')}</Button>
    </header>
    <div className="daybook-grid">
      <section className="daybook-session" aria-labelledby="daybook-session-title">
        <div className="session-label-row"><span className="daybook-label">{garden ? t('SEMAI PEMAHAMAN', 'PLANT AN IDEA') : rally ? t('MULAI DARI SINI', 'START RIGHT HERE') : t('SAJIAN HARI INI', 'TODAY’S SPECIAL')}</span><span className="session-ticket">{number(summary.dueCount)} {t('latihan', 'items')}</span></div>
        <div className="session-composition">
          <div className="session-wording">
            <span className="session-subject">{t('DARI MATERIMU SENDIRI', 'FROM YOUR OWN MATERIALS')}</span>
            <h2 id="daybook-session-title">{t('Satu latihan.', 'One practice item.')}<br /><em>{t('Sedikit lebih paham.', 'A little clearer.')}</em></h2>
            <p>{t(`${number(summary.dueCount)} latihan baru atau jatuh tempo. Mulai dari satu, lalu lanjutkan sesuai ritmemu.`, `${number(summary.dueCount)} new or due practice items. Start with one and continue at your own pace.`)}</p>
            <div className="session-actions"><Button variant="primary" onClick={() => onStartStudy()}>{t('Mulai sesi singkat', 'Start a short session')}<Icon name="arrow" size={18} /></Button></div>
          </div>
          {garden ? <div className="session-seed-packet" aria-hidden="true"><span>{t('BENIH PENGETAHUAN', 'SEEDS OF KNOWLEDGE')}</span><GardenSprig /><b>{number(summary.dueCount)}</b><span>{t('SIAP DIULANG', 'READY TO REVIEW')}</span></div>
            : rally ? <div className="session-big-eight" aria-hidden="true"><span>{number(Math.min(summary.dueCount, 99))}</span><small>{t('LATIHAN SIAP DICOBA', 'PRACTICE READY TO TRY')}</small><i className="rally-asterisk" /></div>
              : <div className="session-cafe-art"><CafeStillLife /><span>{t('Disajikan sesuai ritmemu.', 'Served at your pace.')}</span></div>}
        </div>
        <div className="session-foot"><span><Icon name="cards" size={15} />{number(summary.practiceCount)} {t('latihan disetujui', 'approved items')}</span><button className="text-button" onClick={onNotes}>{t('Baca catatan dulu', 'Read the notes first')}<Icon name="arrowUp" size={14} /></button></div>
      </section>
      <EnergyCheckIn />
      <section className="daybook-rhythm" aria-labelledby="daybook-rhythm-title">
        <div className="rhythm-label-row"><h2 className="daybook-label" id="daybook-rhythm-title">{t('RUNTUTAN BELAJAR', 'YOUR STUDY STREAK')}</h2><Icon name={rally ? 'arrowUp' : 'leaf'} size={20} /></div>
        <StreakCounter profile={{ streak: summary.profile?.streak ?? 0, last_activity: summary.profile?.last_activity ?? null }} today={summary.today} />
        <div className="daybook-week">{weekdays.map((day, index) => <div key={index} className={completedDay(index) ? 'is-tended' : ''} aria-label={`${fullDays[index]} — ${completedDay(index) ? t('selesai', 'complete') : t('belum tercatat', 'not recorded')}`}><span>{day}</span><i>{completedDay(index) && <Icon name="check" size={12} />}</i></div>)}</div>
        <XPProgress xp={summary.profile?.xp ?? 0} />
        {summary.gamification && <WeeklyReviewProgress reviews={summary.gamification.weekly_reviews} activeDays={summary.gamification.review_days.length} />}
        <div className="daybook-earned"><span className="earned-seal"><Icon name="bookmark" size={16} />{t('Riwayat', 'History')}</span><span>{number(summary.reviewedCount)} {t('latihan pernah diulang', 'items reviewed')}</span></div>
      </section>
      <section className="daybook-subjects" aria-labelledby="daybook-subjects-title">
        <div className="daybook-section-heading"><div><span className="daybook-label">{t('MEJA BELAJARMU', 'YOUR STUDY DESK')}</span><h2 id="daybook-subjects-title">{t('Mau mulai dari mana?', 'Where shall we start?')}</h2></div><span className="daybook-count">{String(summary.subjectStats.length).padStart(2, '0')}</span></div>
        <div className="daybook-subject-grid">{summary.subjectStats.map((subject, index) => <button className={`daybook-subject seed-${index + 1}`} key={subject.subject} onClick={() => onStartStudy(subject.id)}>
          <span className="daybook-subject-top"><span className="subject-seed-number">{String(index + 1).padStart(2, '0')}</span><Icon name={subject.icon} size={24} /><Icon name="arrowUp" className="seed-arrow" size={17} /></span>
          <span className="daybook-subject-name"><strong>{local(subject.name)}</strong><span>{subject.topic || t('Belum ada materi', 'No materials yet')}</span></span>
          <span className="daybook-subject-meta"><span><b>{subject.cards}</b> {t('kartu', 'cards')}<small> · {subject.quizzes} {t('soal', 'questions')} · {subject.materials} {t('materi', 'materials')}</small></span><span className="daybook-subject-coverage" title={t('Latihan pernah diulang', 'Practice reviewed')}>{subject.coverage}<small>%</small></span></span>
          <Progress value={subject.coverage} label={`${local(subject.name)}: ${t('latihan pernah diulang', 'practice reviewed')}`} />
        </button>)}</div>
      </section>
      <section className="daybook-exams" aria-labelledby="daybook-exams-title">
        <div className="daybook-section-heading"><div><span className="daybook-label">{t('DI KALENDER', 'ON THE CALENDAR')}</span><h2 id="daybook-exams-title">{t('Sebentar lagi', 'Coming up')}</h2></div><Icon name="clock" size={20} /></div>
        <div className="daybook-exam-list">{summary.exams.length === 0 && <p className="muted">{t('Belum ada ujian mendatang.', 'No upcoming exams yet.')}</p>}
          {summary.exams.map((exam) => <button className="daybook-exam" key={exam.id} onClick={() => onStartStudy(uiSubject(exam.subject))}>
            <span className="daybook-exam-days"><strong>{String(daysBetween(summary.today, exam.date)).padStart(2, '0')}</strong><span>{exam.date === summary.today ? t('hari ini', 'today') : t('hari lagi', 'days left')}</span></span>
            <span className="daybook-exam-copy"><span>{new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${exam.date}T00:00:00Z`))}</span><strong>{t('Ujian', 'Exam')}: {local(subjectName(exam.subject))}</strong><span>{exam.coverage || t('Cakupan belum ditentukan.', 'Scope has not been specified.')}</span></span><Icon name="arrowUp" size={17} />
          </button>)}
        </div>
      </section>
      <section className="daybook-materials" aria-labelledby="daybook-materials-title">
        <div className="daybook-section-heading"><div><span className="daybook-label">{t('DARI BAHAN KULIAHMU', 'FROM YOUR COURSE MATERIALS')}</span><h2 id="daybook-materials-title">{t('Materimu', 'Your materials')}</h2></div><button className="text-button" onClick={() => setShowAll((previous) => !previous)} aria-expanded={showAll}>{showAll ? t('Lebih sedikit', 'Show less') : t('Lihat semua', 'View all')}<Icon name={showAll ? 'back' : 'arrow'} size={14} /></button></div>
        <div className="daybook-material-list">{summary.materials.length === 0 && <p className="muted">{t('Tambahkan bahan kuliah pertamamu.', 'Add your first course material.')}</p>}
          {summary.materials.slice(0, showAll ? summary.materials.length : 3).map((material) => <button className="daybook-material" key={material.id} onClick={() => onOpenMaterial(material.id)}>
            <span className="daybook-file-type"><Icon name="file" size={21} /><span>{material.type.toUpperCase()}</span></span>
            <span className="daybook-file-name"><strong>{material.title}</strong><span>{local(subjectName(material.subject))} · {material.pages > 0 ? `${material.pages} ${t('halaman', 'pages')}` : t('Tanpa nomor halaman', 'Unpaginated')}</span></span>
            <span className="daybook-file-time">{new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(material.opened ?? material.created_at))}</span><Icon name="arrowUp" size={17} />
          </button>)}
        </div>
      </section>
      <aside className="daybook-fill"><span className="daybook-fill-mark"><Icon name="check" size={20} /></span><div><h2>{t('Periksa sebelum belajar.', 'Review before studying.')}</h2><p>{number(summary.pendingCount)} {t('latihan menunggu persetujuanmu.', 'practice items await your approval.')}</p></div><button className="text-button" onClick={onRefresh}>{t('Perbarui data', 'Refresh data')}<Icon name="flip" size={15} /></button></aside>
    </div>
  </div>;
}
