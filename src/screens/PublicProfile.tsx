import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { ProfileAvatar, ProfileBanner } from '../components/ProfileMenu';
import { DataNotice, StudyContent } from '../components/StudyContent';
import { copy, profileBorderNames, profileRankNames, profileText, useI18n, type Localized } from '../i18n';
import { badges, gamificationSubjects } from '../lib/gamification';
import { subjectName } from '../lib/study-data';
import { supabase } from '../lib/supabase';
import { Button, Dialog, Icon, PageHeading } from '../ui';
import type { CommunityNoteFull, CommunityProfileNote, PublicProfile as PublicProfileData } from '../../supabase/types';
import '../community.css';

const PAGE_SIZE = 12;
type ProfileState = {
  scope: string;
  page: number;
  profile: PublicProfileData | null;
  notes: CommunityProfileNote[];
  total: number;
  loading: boolean;
  error: Localized | null;
  notesError: boolean;
};

function errorCode(cause: unknown): string {
  return cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string'
    ? cause.message : '';
}

// This RPC is scalar jsonb, unlike the table-row note and appearance RPCs.
// Fail closed on a missing/malformed privacy flag and discard ghosted extras.
function visibleProfile(value: unknown): PublicProfileData {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('ghosted' in value)
    || value.ghosted !== false) return { ghosted: true };
  return value as PublicProfileData;
}

function metric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

function profileDate(value: string | undefined, language: 'id' | 'en'): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(language === 'id' ? 'id-ID' : 'en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(date) : null;
}

function ProfileNoteViewer({ noteId, onClose }: { noteId: string; onClose: () => void }) {
  const { t, local } = useI18n();
  const [note, setNote] = useState<CommunityNoteFull | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Localized | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setNote(null);
    setFailure(null);
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('get_community_note', { p_id: noteId })
          .abortSignal(controller.signal).single<CommunityNoteFull>();
        if (error || !data) throw error ?? new Error('note_not_available');
        if (!controller.signal.aborted) setNote(data);
      } catch (cause: unknown) {
        if (!controller.signal.aborted) setFailure(errorCode(cause) === 'note_not_available'
          ? profileText.unavailable : profileText.notesError);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [noteId, revision]);

  return <Dialog title={note?.title ?? t('Catatan bersama', 'Shared note')} onClose={onClose}>
    <div className="public-profile-note-viewer">
      {loading && <DataNotice>{t('Memuat catatan…', 'Loading note…')}</DataNotice>}
      {failure && <DataNotice error>{local(failure)}{' '}<Button type="button" onClick={() => setRevision((value) => value + 1)}>
        {t('Coba lagi', 'Try again')}</Button></DataNotice>}
      {note && <><span className="community-subject">{local(subjectName(note.subject))}</span>
        {/* Published content stays React-escaped; HTML is never interpreted. */}
        <StudyContent className="public-profile-note-body" text={note.body} /></>}
      <div className="dialog-actions"><Button type="button" onClick={onClose}>{t('Tutup catatan', 'Close note')}</Button></div>
    </div>
  </Dialog>;
}

export default function PublicProfile({ userId, onBack }: { userId: string; onBack: () => void }) {
  const { user, profile: ownProfile } = useAuth();
  const { t, local, number, language } = useI18n();
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [viewer, setViewer] = useState<string | null>(null);
  const notesHeading = useRef<HTMLHeadingElement>(null);
  const focusNotes = useRef(false);
  const [state, setState] = useState<ProfileState>({ scope: '', page: 0, profile: null, notes: [], total: 0,
    loading: true, error: null, notesError: false });
  const scope = `${user?.id ?? 'signed-out'}/${userId}`;
  const current = state.scope === scope && state.page === page ? state : null;
  const loading = !current || current.loading;
  const profile = !loading && !current?.error ? current?.profile : null;
  const isOwn = user?.id === userId;

  useEffect(() => {
    if (loading || !focusNotes.current) return;
    focusNotes.current = false;
    notesHeading.current?.focus();
  }, [loading]);

  useEffect(() => {
    setPage(0);
    setViewer(null);
  }, [scope]);

  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const fresh: ProfileState = { scope, page, profile: null, notes: [], total: 0, loading: true, error: null, notesError: false };
    // Clear cached identity/notes while rechecking privacy, including on focus.
    setState(fresh);
    setViewer(null);
    void (async () => {
      try {
        if (!user) throw new Error('sign_in_required');
        // Invalid route IDs also use the exact same hidden view; no existence probe.
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
          if (!controller.signal.aborted) setState({ ...fresh, profile: { ghosted: true }, loading: false });
          return;
        }
        const { data, error } = await supabase.rpc('get_public_profile', { p_user_id: userId }).abortSignal(controller.signal);
        if (error) throw error;
        if (controller.signal.aborted) return;
        const loadedProfile = visibleProfile(data);
        if (loadedProfile.ghosted) {
          // Do not fetch notes for either missing or hidden profiles.
          setState({ ...fresh, profile: { ghosted: true }, loading: false });
          return;
        }
        try {
          const { data: notes, error: notesError } = await supabase.rpc('get_public_profile_notes', {
            p_user_id: userId, p_offset: page * PAGE_SIZE, p_limit: PAGE_SIZE,
          }).abortSignal(controller.signal);
          if (notesError) throw notesError;
          if (controller.signal.aborted) return;
          const rows = notes ?? [];
          if (page > 0 && rows.length === 0) { setPage(0); return; }
          setState({ ...fresh, profile: loadedProfile, notes: rows,
            total: metric(rows[0]?.total_count) ?? 0, loading: false });
        } catch (cause: unknown) {
          if (controller.signal.aborted) return;
          // Ghost mode may be enabled between the two calls. Erase all identity.
          if (errorCode(cause) === 'ghosted_profile') {
            setState({ ...fresh, profile: { ghosted: true }, loading: false });
          } else {
            setState({ ...fresh, profile: loadedProfile, loading: false, notesError: true });
          }
        }
      } catch (cause: unknown) {
        if (!controller.signal.aborted) setState({ ...fresh, loading: false,
          error: errorCode(cause) === 'sign_in_required' ? profileText.signIn : profileText.loadError });
      }
    })();
    return () => controller.abort();
  }, [scope, user?.id, userId, page, revision, ownProfile?.ghost_mode]);

  const name = typeof profile?.display_name === 'string' && profile.display_name.trim()
    ? profile.display_name.trim() : t('Teman belajar', 'Study friend');
  const border = profile?.border_style && Object.prototype.hasOwnProperty.call(profileBorderNames, profile.border_style) ? profile.border_style : 'none';
  const joined = profileDate(profile?.created_at, language);
  const level = metric(profile?.level);
  const rank = metric(profile?.rank_index);
  const earnedBadges = Array.isArray(profile?.badges) ? profile.badges.filter((value): value is string => typeof value === 'string') : [];
  const stats = [
    { label: copy('XP total', 'Lifetime XP'), value: metric(profile?.xp) },
    { label: copy('XP pekan ini', 'Weekly XP'), value: metric(profile?.weekly_xp) },
    { label: copy('Hari beruntun', 'Current streak'), value: profile?.streak_active === false ? 0 : metric(profile?.streak) },
    { label: copy('Runtutan terpanjang', 'Longest streak'), value: metric(profile?.longest_streak) },
    { label: copy('Latihan diulang', 'Practice reviews'), value: metric(profile?.total_reviews) },
    { label: copy('Catatan terbit', 'Published notes'), value: metric(profile?.published_note_count) },
  ];

  return <div className="public-profile-page">
    <PageHeading eyebrow={t('RUANG BERSAMA / PROFIL PUBLIK', 'SHARED SPACE / PUBLIC PROFILE')}
      title={local(profileText.title)} description={local(profileText.intro)}
      action={<div className="public-profile-heading-actions"><Button type="button" onClick={onBack}>
        <Icon name="back" size={16} />{local(profileText.back)}</Button>
        <Button type="button" disabled={loading} onClick={() => setRevision((value) => value + 1)}>
          <Icon name="flip" size={16} />{t('Perbarui', 'Refresh')}</Button></div>} />
    {loading && <div className="public-profile-loading" role="status"><span>{local(profileText.loading)}</span>
      <div className="public-profile-loading-banner" aria-hidden="true" /></div>}
    {current?.error && <DataNotice error>{local(current.error)}{' '}<Button type="button" onClick={() => setRevision((value) => value + 1)}>
      {t('Coba lagi', 'Try again')}</Button></DataNotice>}
    {profile?.ghosted && <section className="public-profile-hidden" aria-labelledby="public-profile-hidden-title">
      <Icon name="ghost" size={36} /><h2 id="public-profile-hidden-title">{local(profileText.hiddenTitle)}</h2>
      <p>{local(profileText.hidden)}</p><Button type="button" onClick={onBack}>{local(profileText.back)}</Button>
    </section>}
    {profile && !profile.ghosted && <>
      {isOwn && ownProfile?.ghost_mode && <DataNotice>{local(profileText.ownGhost)}</DataNotice>}
      <section className="public-profile-card" aria-labelledby="public-profile-name">
        <ProfileBanner userId={userId} kind={profile.banner_kind} gradient={profile.banner_gradient} imagePath={profile.banner_image_url} />
        <div className="public-profile-identity"><ProfileAvatar url={typeof profile.avatar_url === 'string' ? profile.avatar_url : null}
          name={name} className={`public-profile-avatar profile-border-${border}`} />
          <div><h2 id="public-profile-name">{name}</h2>
            <div className="public-profile-meta">
              {level !== null && <span>{t('Level', 'Level')} {number(level)}</span>}
              {rank !== null && profileRankNames[rank] && <span>{local(profileRankNames[rank])}</span>}
              {joined && <span>{t('Bergabung', 'Joined')} <time dateTime={profile.created_at}>{joined}</time></span>}
            </div>
            {typeof profile.bio === 'string' && profile.bio && <p className="public-profile-bio">{profile.bio}</p>}
          </div></div>
        <dl className="public-profile-stats">{stats.map((stat) => <div key={stat.label.en}><dt>{local(stat.label)}</dt>
          <dd>{stat.value === null ? '—' : number(stat.value)}</dd></div>)}</dl>
      </section>
      <div className="public-profile-details">
        <section className="public-profile-panel" aria-labelledby="public-profile-badges"><h2 id="public-profile-badges">{local(profileText.badges)}</h2>
          {earnedBadges.length > 0 ? <ul className="public-profile-badges">{Array.from(new Set(earnedBadges)).map((badgeId) => {
            const badge = badges.find((value) => value.id === badgeId);
            return <li key={badgeId}><Icon name="check" size={17} /><div><strong>{badge ? local(badge.name) : badgeId}</strong>
              {badge && <p>{local(badge.description)}</p>}</div></li>;
          })}</ul> : <p className="community-help">{local(profileText.noBadges)}</p>}
        </section>
        <section className="public-profile-panel" aria-labelledby="public-profile-mastery"><h2 id="public-profile-mastery">{local(profileText.mastery)}</h2>
          <dl className="public-profile-mastery">{gamificationSubjects.map((subject) => {
            const count = metric(profile.subject_mastery?.[subject]);
            return <div key={subject}><dt>{local(subjectName(subject))}</dt><dd>{count === null ? '—' : number(count)}</dd></div>;
          })}</dl>
        </section>
      </div>
      <section className="public-profile-notes" aria-labelledby="public-profile-notes-title">
        <div className="community-shelf-heading"><div><h2 id="public-profile-notes-title" ref={notesHeading} tabIndex={-1}>{local(profileText.notes)}</h2>
          {isOwn && <p>{local(profileText.ownNotes)}</p>}</div></div>
        {current?.notesError && <DataNotice error>{local(profileText.notesError)}{' '}
          <Button type="button" onClick={() => setRevision((value) => value + 1)}>{t('Coba lagi', 'Try again')}</Button></DataNotice>}
        {!current?.notesError && current?.notes.length === 0 && <div className="community-empty"><Icon name="book" size={28} />
          <p>{local(profileText.noNotes)}</p></div>}
        <div className="community-shelf-grid">{current?.notes.map((note) => <article className="community-note-card public-profile-note-card" key={note.id}>
          <div className="community-card-meta"><span className="community-subject">{local(subjectName(note.subject))}</span></div>
          <h3><button type="button" className="community-note-title" onClick={() => setViewer(note.id)}>{note.title}</button></h3>
          {note.tags.length > 0 && <ul className="community-tags" aria-label={t('Tag catatan', 'Note tags')}>
            {note.tags.map((tag) => <li key={tag}>{tag}</li>)}</ul>}
          <p className="community-excerpt">{note.excerpt}</p>
          <div className="community-card-week"><Icon name="clock" size={14} /><span>{t('Pekan belajar', 'Study week')} · {' '}
            <time dateTime={note.week_start}>{profileDate(note.week_start, language) ?? '—'}</time></span></div>
          <div className="community-card-actions"><Button type="button" variant="ghost" onClick={() => setViewer(note.id)}>
            {t('Baca catatan', 'Read note')}<Icon name="arrow" size={14} /></Button></div>
        </article>)}</div>
        {current && current.total > 0 && <div className="public-profile-pagination" aria-label={t('Halaman catatan', 'Notes pagination')}>
          <span role="status">{t(`Halaman ${number(page + 1)}`, `Page ${number(page + 1)}`)} / {number(Math.ceil(current.total / PAGE_SIZE))}
            {' · '}{number(current.total)} {t('catatan', 'notes')}</span>
          <div><Button type="button" disabled={loading || page === 0} onClick={() => { focusNotes.current = true; setPage((value) => Math.max(0, value - 1)); }}>
            {t('Sebelumnya', 'Previous')}</Button><Button type="button" disabled={loading || (page + 1) * PAGE_SIZE >= current.total}
              onClick={() => { focusNotes.current = true; setPage((value) => value + 1); }}>{t('Berikutnya', 'Next')}</Button></div>
        </div>}
      </section>
      {viewer && <ProfileNoteViewer key={viewer} noteId={viewer} onClose={() => setViewer(null)} />}
    </>}
  </div>;
}
