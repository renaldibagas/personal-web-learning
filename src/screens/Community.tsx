import { useEffect, useRef, useState } from 'react';
import { isCheerful, type Direction } from '../data';
import { copy, useI18n, type Localized } from '../i18n';
import { Button, Icon, PageHeading, SectionHeading } from '../ui';
import { ScreenStamp } from '../cheerful';
import { useAuth } from '../context/AuthContext';
import { DataNotice } from '../components/StudyContent';
import { StreakCounter, XPProgress } from '../components/Gamification';
import { supabase } from '../lib/supabase';
import { gamificationSubjects, utcWeekStart } from '../lib/gamification';
import { readAll, subjectName, utcDate } from '../lib/study-data';
import type { MaterialSubject, Profile, Tables } from '../../supabase/types';
import './phase6.css';

type BoardState = { scope: string; rows: Tables<'weekly_leaderboard'>[]; loading: boolean; error: boolean };
type PrivacyState = { userId: string | null; profile: Profile | null; loading: boolean; error: boolean };

export default function Community({ direction, cheerful = false, notify, onOpenAdmin }: {
  direction?: Direction;
  cheerful?: boolean;
  notify: (message: Localized) => void;
  onOpenAdmin?: () => void;
}) {
  const { t, local, number, language } = useI18n();
  const { user, profile: authProfile, refreshProfile } = useAuth();
  const userId = user?.id ?? null;
  const [filter, setFilter] = useState<MaterialSubject | 'all'>('all');
  const [today, setToday] = useState(() => utcDate());
  const [reload, setReload] = useState(0);
  const [board, setBoard] = useState<BoardState>({ scope: '', rows: [], loading: true, error: false });
  const [privacy, setPrivacy] = useState<PrivacyState>({ userId: null, profile: null, loading: false, error: false });
  const [savingGhost, setSavingGhost] = useState(false);
  const [ghostError, setGhostError] = useState(false);
  const ghostRequest = useRef<AbortController | null>(null);
  const privacyRevision = useRef(0);
  const week = utcWeekStart(today);
  const scope = `${userId ?? 'public'}/${week}/${filter}`;
  const currentBoard = board.scope === scope ? board : null;
  const ownProfile = privacy.userId === userId ? privacy.profile : null;
  const ghost = ownProfile?.ghost_mode ?? false;
  // A successful opt-out hides the cached row immediately while the public
  // view refreshes. The view also excludes this user for everyone else.
  const rows = (currentBoard?.rows ?? []).filter((row) => !(row.id === userId && ghost));
  const dateFormat = new Intl.DateTimeFormat(language === 'id' ? 'id-ID' : 'en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
  const displayedWeek = rows[0]?.week_start ?? week;
  const sunday = new Date(`${displayedWeek}T00:00:00Z`);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  const weekLabel = `${dateFormat.format(new Date(`${displayedWeek}T00:00:00Z`))} – ${dateFormat.format(sunday)}`;

  useEffect(() => {
    const checkDate = () => setToday(utcDate());
    const refreshOnFocus = () => { checkDate(); setReload((version) => version + 1); };
    const timer = window.setInterval(checkDate, 60_000);
    window.addEventListener('focus', refreshOnFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refreshOnFocus); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setBoard((previous) => ({ scope, rows: previous.scope === scope ? previous.rows : [], loading: true, error: false }));
    // This public, read-only view supplies weekly XP on the server and lifetime
    // XP from profiles. No base-profile enumeration or browser XP calculation.
    void readAll<Tables<'weekly_leaderboard'>>((from, to) => supabase.from('weekly_leaderboard').select('*')
      .eq('subject', filter).order('weekly_xp', { ascending: false }).order('streak', { ascending: false })
      .order('cards_reviewed', { ascending: false }).order('id').range(from, to).abortSignal(controller.signal))
      .then((loaded) => { if (!controller.signal.aborted) setBoard({ scope, rows: loaded, loading: false, error: false }); })
      .catch(() => { if (!controller.signal.aborted) setBoard((previous) => previous.scope === scope ? { ...previous, loading: false, error: true } : previous); });
    return () => controller.abort();
  }, [scope, filter, reload]);

  useEffect(() => {
    if (!userId) { setPrivacy({ userId: null, profile: null, loading: false, error: false }); return; }
    const controller = new AbortController();
    const revision = privacyRevision.current;
    setPrivacy((previous) => ({ userId, profile: previous.userId === userId ? previous.profile : null, loading: true, error: false }));
    void (async () => {
      try {
        const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).abortSignal(controller.signal).maybeSingle();
        if (error || !data) throw error ?? new Error('Profile not found.');
        if (!controller.signal.aborted && privacyRevision.current === revision) setPrivacy({ userId, profile: data, loading: false, error: false });
      } catch {
        if (!controller.signal.aborted && privacyRevision.current === revision) setPrivacy((previous) => ({ ...previous, loading: false, error: true }));
      }
    })();
    return () => controller.abort();
  }, [userId, reload, authProfile?.updated_at]);

  useEffect(() => {
    setGhostError(false);
    setSavingGhost(false);
    return () => { ghostRequest.current?.abort(); ghostRequest.current = null; };
  }, [userId]);

  const toggleGhost = async () => {
    if (!userId || !ownProfile || privacy.loading || ghostRequest.current) return;
    const controller = new AbortController();
    ghostRequest.current = controller;
    setSavingGhost(true);
    setGhostError(false);
    try {
      const { data: saved, error } = await supabase.from('profiles').update({ ghost_mode: !ghost }).eq('id', userId)
        .select('ghost_mode').abortSignal(controller.signal).maybeSingle();
      if (error || !saved) throw error ?? new Error('The privacy setting was not saved.');
      if (controller.signal.aborted) return;
      // A read started before this save must not restore an older preference.
      privacyRevision.current += 1;
      setPrivacy((previous) => previous.userId === userId && previous.profile
        ? { ...previous, loading: false, error: false, profile: { ...previous.profile, ghost_mode: saved.ghost_mode } } : previous);
      refreshProfile();
      setReload((version) => version + 1);
      notify(saved.ghost_mode ? copy('Mode senyap aktif. Kamu tidak tampil di papan; XP dan lencana tetap tersimpan.',
        'Ghost mode is on. You are off the board; your XP and badges stay.')
        : copy('Mode senyap nonaktif. Pengulangan pekan ini dapat tampil di papan.', 'Ghost mode is off. Your reviews this week can appear on the board.'));
    } catch {
      if (!controller.signal.aborted) setGhostError(true);
    } finally {
      if (ghostRequest.current === controller) { ghostRequest.current = null; setSavingGhost(false); }
    }
  };

  return <div className="community-page community-live">
    {cheerful && isCheerful(direction) && <ScreenStamp direction={direction} screen="community" />}
    <PageHeading eyebrow={t('RUANG BERSAMA / PAPAN MINGGUAN', 'SHARED SPACE / WEEKLY BOARD')}
      title={t('Ada teman di perjalanan.', 'A little company along the way.')}
      description={t('Belajar bersama, tanpa harus saling mengejar.', 'Learn together, without chasing each other.')}
      action={<div className="pipeline-heading-actions">
        <Button onClick={() => setReload((version) => version + 1)}><Icon name="flip" size={16} />{t('Perbarui', 'Refresh')}</Button>
        {authProfile?.role === 'admin' && onOpenAdmin && <Button onClick={onOpenAdmin}><Icon name="shield" size={16} />{t('Kelola ruang', 'Manage the space')}</Button>}
      </div>} />
    <div className="community-grid">
      <section className="leaderboard-panel">
        <SectionHeading number="01" aside={<span className="small-label">{weekLabel}</span>}>{t('Ritme pekan ini', 'This week’s rhythm')}</SectionHeading>
        <div className="leaderboard-intro"><div><h3>{t('Setiap pengulangan ikut berarti.', 'Every review counts.')}</h3>
          <p>{t('XP mencatat usaha, bukan ukuran kemampuan. Papan memakai XP yang dicatat server pekan ini.',
            'XP reflects effort, not ability. The board uses XP recorded by the server this week.')}</p></div></div>
        <div className="subject-filters" role="group" aria-label={t('Filter papan berdasarkan mata kuliah', 'Filter the board by subject')}>
          <button type="button" className={filter === 'all' ? 'active' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>{t('Semua', 'All')}</button>
          {gamificationSubjects.map((subject) => <button type="button" key={subject} className={filter === subject ? 'active' : ''}
            aria-pressed={filter === subject} onClick={() => setFilter(subject)}>{local(subjectName(subject))}</button>)}
        </div>
        {(!currentBoard || currentBoard.loading) && <DataNotice>{t('Memuat papan mingguan…', 'Loading the weekly board…')}</DataNotice>}
        {currentBoard?.error && <DataNotice error>{t('Papan belum dapat dimuat. Periksa koneksi dan tampilan basis data fase 6.',
          'The board could not be loaded. Check your connection and the Phase 6 database view.')}<br />
          <Button onClick={() => setReload((version) => version + 1)}>{t('Coba lagi', 'Try again')}</Button></DataNotice>}
        <div className="phase6-table-wrap" tabIndex={0} role="region" aria-label={t('Papan mingguan, dapat digulir', 'Scrollable weekly board')}>
          <table className="leaderboard-table">
            <caption className="sr-only">{t('Papan mingguan, diurutkan berdasarkan XP pekan ini', 'Weekly board, ordered by this week’s XP')}: {filter === 'all' ? t('semua mata kuliah', 'all subjects') : local(subjectName(filter))}</caption>
            <thead><tr><th scope="col">#</th><th scope="col">{t('Teman belajar', 'Study friend')}</th>
              <th scope="col">{t('Hari beruntun', 'Streak')}</th><th scope="col">{t('Kartu diulang', 'Cards reviewed')}</th><th scope="col">{t('XP pekan ini', 'Weekly XP')}</th></tr></thead>
            <tbody>{rows.map((row, index) => {
              const label = row.id === userId
                ? t('Kamu', 'You')
                : row.display_name?.trim()
                  || t(`Pelajar ${row.id.slice(0, 6).toUpperCase()}`, `Learner ${row.id.slice(0, 6).toUpperCase()}`);
              const initials = label.replace(/\s+/g, ' ').trim().slice(0, 2).toUpperCase();
              return <tr key={row.id} className={row.id === userId ? 'is-you' : ''}>
                <td className="leader-rank">{number(index + 1)}</td>
                <td><div className="leader-name"><span className="avatar">{row.avatar_url ? <img src={row.avatar_url} alt="" /> : initials}</span><span>
                  <strong>{label}</strong>
                  <small>{t(`${number(row.reviews)} latihan diulang`, `${number(row.reviews)} practice reviews`)}</small>
                </span></div></td>
                <td className="phase6-number">{number(row.streak)} <small>{t('hari', 'days')}</small></td>
                <td className="phase6-number">{number(row.cards_reviewed)}</td>
                <td className="leader-xp"><strong>{number(row.weekly_xp)}</strong><small className="phase6-total-xp">{number(row.xp)} {t('XP total', 'total XP')}</small></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        {currentBoard && !currentBoard.loading && !currentBoard.error && rows.length === 0 && <div className="phase6-empty">
          <Icon name="leaf" size={26} /><p>{t('Belum ada pengulangan yang dibagikan untuk mata kuliah ini pekan ini. Ruang ini tetap terbuka, sesuai ritmemu.',
            'No shared reviews for this subject this week yet. This space is here whenever you are ready.')}</p>
        </div>}
        {currentBoard && !currentBoard.loading && !currentBoard.error && <div className="collective-stats"><div><strong>{number(rows.reduce((sum, row) => sum + row.weekly_xp, 0))}</strong>
          <span>{t('XP bersama pada filter ini', 'Shared XP in this filter')}</span></div><div><strong>{number(rows.reduce((sum, row) => sum + row.cards_reviewed, 0))}</strong>
          <span>{t('kartu diulang pekan ini', 'cards reviewed this week')}</span></div><Icon name="leaf" size={28} /></div>}
      </section>
      <aside className="community-private">
        <SectionHeading number="02">{t('Tetap sesuai ritmemu', 'Still at your own pace')}</SectionHeading>
        {ownProfile && <><StreakCounter profile={ownProfile} today={today} /><XPProgress xp={ownProfile.xp} /></>}
        {privacy.loading && !ownProfile && <DataNotice>{t('Memuat pengaturan privasimu…', 'Loading your privacy settings…')}</DataNotice>}
        {privacy.error && <DataNotice error>{t('Pengaturan privasi belum dapat dimuat.', 'Privacy settings could not be loaded.')}<br /><Button onClick={() => setReload((version) => version + 1)}>{t('Coba lagi', 'Try again')}</Button></DataNotice>}
        <div className="ghost-card"><div className="ghost-copy"><Icon name="ghost" size={22} /><div><strong>{t('Mode senyap', 'Ghost mode')}
          <span className="ghost-state">{!ownProfile ? t('Belum dimuat', 'Not loaded') : ghost ? t('Aktif', 'On') : t('Nonaktif', 'Off')}</span></strong>
          <p id="ghost-help">{t('Tidak tampil di papan sama sekali. XP, runtutan, dan lencana pribadimu tetap tersimpan.',
            'Stay off the board entirely. Your personal XP, streak, and badges are still saved.')}</p></div></div>
          <button type="button" className={`switch ${ghost ? 'switch-on' : ''}`} role="switch" aria-checked={ghost}
            aria-label={t('Mode senyap', 'Ghost mode')} aria-describedby="ghost-help" disabled={!ownProfile || privacy.loading || savingGhost}
            onClick={() => void toggleGhost()}><span /></button>
        </div>
        {savingGhost && <p className="phase6-help" role="status">{t('Menyimpan pilihan privasi…', 'Saving your privacy choice…')}</p>}
        {ghostError && <DataNotice error>{t('Pilihan privasi belum tersimpan. Pengaturan sebelumnya tetap berlaku. Coba lagi.',
          'Your privacy choice was not saved. Your previous setting still applies. Try again.')}</DataNotice>}
        <div className="phase6-note"><Icon name="clock" size={21} /><div><h3>{t('Pekan baru, ruang baru.', 'A new week, a fresh space.')}</h3>
          <p>{t('Papan dimulai lagi setiap Senin pukul 00.00 UTC (07.00 WIB). XP total dan lencana tidak direset.',
            'The board starts fresh every Monday at 00:00 UTC (07:00 WIB). Lifetime XP and badges never reset.')}</p></div></div>
      </aside>
    </div>
    <div className="community-footnote"><Icon name="shield" size={18} /><span>{t('Papan memakai kode pelajar, bukan email atau nama pribadi. Kemajuan kecil tetap layak dicatat.',
      'The board uses learner codes, never email addresses or personal names. Small steps are worth keeping track of.')}</span></div>
  </div>;
}
