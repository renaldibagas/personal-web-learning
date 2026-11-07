import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isCheerful, type Direction } from '../data';
import { copy, useI18n, type Localized } from '../i18n';
import { Button, Dialog, Icon, MathBlock, PageHeading, SectionHeading } from '../ui';
import { ScreenStamp } from '../cheerful';
import { useAuth } from '../context/AuthContext';
import { DataNotice } from '../components/StudyContent';
import { StreakCounter, XPProgress } from '../components/Gamification';
import { supabase } from '../lib/supabase';
import { badges, gamificationSubjects, utcWeekStart } from '../lib/gamification';
import { readAll, subjectName, utcDate } from '../lib/study-data';
import type { CommunityCompileResult, CommunityNoteFull, CommunityNoteSummary, CommunityPublishResult, MaterialSubject, Profile, Tables } from '../../supabase/types';
import './phase6.css';
import '../community.css';

type BoardState = { scope: string; rows: Tables<'weekly_leaderboard'>[]; loading: boolean; error: boolean };
type PrivacyState = { userId: string | null; profile: Profile | null; loading: boolean; error: boolean };

const COMMUNITY_PAGE_SIZE = 12;
const COMMUNITY_TITLE_LIMIT = 120;
const COMMUNITY_CONTENT_LIMIT = 20_000;
const COMMUNITY_SELECTION_LIMIT = 12;

// This app localizes inline pairs rather than registering dictionary keys.
const communityText = {
  shelf: copy('Rak catatan bersama', 'The shared notes shelf'),
  intro: copy('Satu catatan kecil bisa membantu teman memahami. Jelajahi sesuai mata kuliah dan pekan belajarmu.',
    'A small note can help someone understand. Browse by subject and study week.'),
  write: copy('Bagikan catatan', 'Share a note'),
  all: copy('Semua', 'All'),
  subject: copy('Mata kuliah', 'Subject'),
  filter: copy('Filter catatan berdasarkan mata kuliah', 'Filter notes by subject'),
  week: copy('Pekan belajar', 'Study week'),
  allWeeks: copy('Semua pekan', 'All weeks'),
  weekHelp: copy('Pilih tanggal Senin. Jika dikosongkan, catatan masuk ke pekan ini (UTC).',
    'Choose a Monday. Leave this blank to use the current week (UTC).'),
  loading: copy('Memuat catatan bersama…', 'Loading shared notes…'),
  weeksError: copy('Daftar pekan belum dapat dimuat. Kamu masih bisa menjelajahi semua pekan.',
    'The week list could not be loaded. You can still browse all weeks.'),
  empty: copy('Belum ada catatan pada filter ini. Ruang untuk berbagi tetap terbuka, sesuai ritmemu.',
    'No notes match these filters yet. There is room to share whenever you are ready.'),
  retry: copy('Coba lagi', 'Try again'),
  previous: copy('Sebelumnya', 'Previous'),
  next: copy('Berikutnya', 'Next'),
  read: copy('Baca catatan', 'Read note'),
  back: copy('Kembali ke rak', 'Back to the shelf'),
  title: copy('Judul', 'Title'),
  content: copy('Isi catatan', 'Note content'),
  contentHelp: copy('Tulis dengan kata-katamu sendiri. Teks biasa dan rumus LaTeX dapat dibaca di rak.',
    'Use your own words. The shelf supports plain text and LaTeX formulas.'),
  tags: copy('Tag (opsional)', 'Tags (optional)'),
  tagsHelp: copy('Pisahkan dengan koma. Maksimal 8 tag, masing-masing 24 karakter; total 192 karakter.',
    'Separate with commas. Up to 8 tags, 24 characters each; 192 characters in total.'),
  privacy: copy('Catatan yang dibagikan, nama tampilan, dan avatarmu dapat dilihat teman di rak. Mode senyap hanya berlaku pada papan mingguan.',
    'Your shared note, display name, and avatar are visible to friends on the shelf. Ghost mode applies only to the leaderboard.'),
  publish: copy('Terbitkan catatan', 'Publish note'),
  cancel: copy('Batalkan', 'Cancel'),
  saving: copy('Menyimpan…', 'Saving…'),
  withdraw: copy('Tarik', 'Withdraw'),
  hide: copy('Sembunyikan', 'Hide'),
  withdrawConfirm: copy('Catatan akan disembunyikan dari rak. Lanjutkan?', 'Your note will be hidden from the shelf. Continue?'),
  hideConfirm: copy('Catatan akan disembunyikan untuk semua orang dan tidak dapat diterbitkan ulang oleh penulis. Lanjutkan?',
    'This note will be hidden for everyone and cannot be republished by its author. Continue?'),
  withdrawn: copy('Catatan ditarik dari rak. Catatan pribadimu tetap tersimpan.', 'Your note was withdrawn from the shelf. Your private note is still saved.'),
  hidden: copy('Catatan disembunyikan untuk semua orang.', 'The note is now hidden for everyone.'),
  compile: copy('Kompilasi', 'Compile'),
  compileTitle: copy('Judul materi (opsional)', 'Material title (optional)'),
  compileHelp: copy('Pilih hingga 12 catatan dari satu mata kuliah. Kompilasi membuat materi bersama; latihan dapat dibuat dari materi itu setelahnya.',
    'Select up to 12 notes from one subject. Compilation creates shared material; practice can be generated from it afterward.'),
  compileRestricted: copy('Admin dan pembuat materi dapat mengompilasi catatan menjadi materi bersama.',
    'Admins and generators can compile notes into shared material.'),
  clear: copy('Kosongkan pilihan', 'Clear selection'),
  compileSubmit: copy('Buat materi bersama', 'Create shared material'),
  signIn: copy('Sesi masukmu belum tersedia. Silakan kembali ke halaman masuk untuk berbagi catatan.',
    'Your sign-in session is unavailable. Please return to the sign-in page to share notes.'),
  removed: copy('Catatan ini telah disembunyikan oleh admin dan tidak dapat diterbitkan ulang.',
    'An admin has hidden this note. It cannot be republished.'),
  unavailable: copy('Catatan sudah tidak tersedia di rak. Perbarui rak, lalu pilih catatan lain.',
    'This note is no longer available on the shelf. Refresh the shelf and choose another note.'),
  failed: copy('Catatan belum dapat diproses. Periksa koneksimu, lalu coba lagi.',
    'The note could not be processed. Check your connection, then try again.'),
  titleError: copy('Gunakan judul sepanjang 1–120 karakter.', 'Use a title of 1–120 characters.'),
  contentError: copy('Isi catatan perlu memuat 1–20.000 karakter.', 'Note content must contain 1–20,000 characters.'),
  subjectError: copy('Pilih mata kuliah yang tersedia.', 'Choose an available subject.'),
  weekError: copy('Gunakan tanggal Senin mulai 1 Januari 2024, paling jauh 366 hari setelah Senin pekan ini (UTC).',
    'Use a Monday from 1 January 2024, no later than 366 days after the current Monday (UTC).'),
  tagsError: copy('Periksa tag: maksimal 8 tag unik, 24 karakter per tag, dan total 192 karakter.',
    'Check your tags: at most 8 unique tags, 24 characters per tag, and 192 characters in total.'),
  selectionError: copy('Pilih 1–12 catatan yang masih tersedia.', 'Select 1–12 notes that are still available.'),
  mixedError: copy('Pilih catatan dari satu mata kuliah untuk setiap kompilasi.', 'Choose notes from one subject for each compilation.'),
  sizeError: copy('Jumlah isi pilihan melebihi 150.000 karakter. Kurangi jumlah catatan, lalu coba lagi.',
    'The selected content exceeds 150,000 characters. Select fewer notes and try again.'),
  elevatedError: copy('Kompilasi hanya tersedia untuk admin dan pembuat materi.', 'Compilation is available only to admins and generators.'),
  adminError: copy('Hanya admin yang dapat menyembunyikan catatan untuk semua orang.', 'Only admins can hide notes for everyone.'),
} satisfies Record<string, Localized>;

function communityErrorCode(cause: unknown): string {
  return cause !== null && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string'
    ? cause.message.trim() : '';
}

function communityError(cause: unknown): Localized {
  switch (communityErrorCode(cause)) {
    case 'sign_in_required': return communityText.signIn;
    case 'note_removed_by_admin': return communityText.removed;
    case 'note_not_available':
    case 'note_unavailable': return communityText.unavailable;
    case 'invalid_title': return communityText.titleError;
    case 'empty_note': return communityText.contentError;
    case 'invalid_subject': return communityText.subjectError;
    case 'invalid_week_start': return communityText.weekError;
    case 'invalid_tags': return communityText.tagsError;
    case 'invalid_selection': return communityText.selectionError;
    case 'mixed_selection_subjects': return communityText.mixedError;
    case 'selection_too_large': return communityText.sizeError;
    case 'elevation_required': return communityText.elevatedError;
    case 'admin_required': return communityText.adminError;
    default: return communityText.failed;
  }
}

function communityWeekLabel(value: string, language: 'id' | 'en'): string {
  return new Intl.DateTimeFormat(language === 'id' ? 'id-ID' : 'en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));
}

function characterCount(value: string): number {
  // PostgreSQL length counts Unicode code points, not UTF-16 code units.
  return Array.from(value).length;
}

function communityAuthorName(note: Pick<CommunityNoteSummary, 'author_name' | 'author_id'>): Localized {
  return note.author_name?.trim() ? copy(note.author_name.trim(), note.author_name.trim())
    : copy(`Pelajar ${note.author_id.slice(0, 6).toUpperCase()}`, `Learner ${note.author_id.slice(0, 6).toUpperCase()}`);
}

function CommunityByline({ note, onOpenAuthor }: { note: Pick<CommunityNoteSummary, 'author_name' | 'author_id' | 'author_avatar'>; onOpenAuthor?: (userId: string) => void }) {
  const { t, local } = useI18n();
  const name = local(communityAuthorName(note));
  return <div className="community-byline">
    <span className="avatar avatar-small">{note.author_avatar
      ? <img src={note.author_avatar} alt={name} referrerPolicy="no-referrer" loading="lazy" />
      : <span aria-hidden="true">{name.slice(0, 2).toUpperCase()}</span>}</span>
    <span>{t('Oleh', 'By')}{' '}{onOpenAuthor
      ? <button type="button" className="community-author-link" aria-label={t(`Profil penulis ${name}`, `Author profile: ${name}`)} onClick={() => onOpenAuthor(note.author_id)}>{name}</button>
      : <strong>{name}</strong>}</span>
  </div>;
}

function CommunityTags({ tags }: { tags: string[] }) {
  const { t } = useI18n();
  return tags.length > 0 ? <ul className="community-tags" aria-label={t('Tag catatan', 'Note tags')}>
    {tags.map((tag) => <li key={tag}>{tag}</li>)}
  </ul> : null;
}

function CommunityNoteBody({ body }: { body: string }) {
  // Only math delimiters are interpreted. All other content stays React-escaped
  // plain text, including HTML, links, and Markdown notation.
  return <div className="community-note-body">{body.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/).map((paragraph, index) => {
    const parts: ReactNode[] = [];
    const tokens = /\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+?\$/g;
    let end = 0;
    for (const match of paragraph.matchAll(tokens)) {
      const start = match.index ?? 0;
      if (start > end) parts.push(paragraph.slice(end, start));
      const token = match[0];
      const display = token.startsWith('$$') || token.startsWith('\\[');
      const width = token.startsWith('$') && !display ? 1 : 2;
      parts.push(<MathBlock key={start} formula={token.slice(width, -width).trim()} inline={!display} />);
      end = start + token.length;
    }
    if (end < paragraph.length) parts.push(paragraph.slice(end));
    return <div className="community-paragraph" key={index}>{parts}</div>;
  })}</div>;
}

function CommunitySkeleton() {
  const { local } = useI18n();
  return <div className="community-loading" role="status">
    <span className="sr-only">{local(communityText.loading)}</span>
    <div className="community-shelf-grid" aria-hidden="true">{Array.from({ length: 4 }, (_, index) =>
      <div className="community-note-card community-skeleton" key={index}><span /><span /><span /><span /></div>)}</div>
  </div>;
}

type CommunityShelfState = {
  scope: string;
  page: number;
  rows: CommunityNoteSummary[];
  total: number;
  loading: boolean;
  error: Localized | null;
};

function CommunityNotes({ reload, notify, onOpenPublicProfile }: { reload: number; notify: (message: Localized) => void; onOpenPublicProfile?: (userId: string) => void }) {
  const { t, local, number, language } = useI18n();
  const { user, profile, refreshProfile } = useAuth();
  const userId = user?.id ?? null;
  const canCompile = profile?.role === 'admin' || profile?.role === 'generator';
  const [subject, setSubject] = useState<MaterialSubject | 'all'>('all');
  const [week, setWeek] = useState('');
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [shelf, setShelf] = useState<CommunityShelfState>({ scope: '', page: 0, rows: [], total: 0, loading: true, error: null });
  const [weeks, setWeeks] = useState<{ week_start: string; note_count: number }[]>([]);
  const [weeksLoading, setWeeksLoading] = useState(true);
  const [weeksError, setWeeksError] = useState(false);
  const [selected, setSelected] = useState<CommunityNoteSummary[]>([]);
  const [viewer, setViewer] = useState<CommunityNoteSummary | null>(null);
  const [composing, setComposing] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [confirmation, setConfirmation] = useState<{ note: CommunityNoteSummary; action: 'withdraw' | 'hide' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<Localized | null>(null);
  const [notice, setNotice] = useState<Localized | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const scope = `${userId ?? 'public'}/${subject}/${week}`;
  const currentShelf = shelf.scope === scope && shelf.page === page ? shelf : null;
  const rows = currentShelf?.rows ?? [];
  const loading = !currentShelf || currentShelf.loading;
  const selectionSubject = selected[0]?.subject;

  useEffect(() => () => mutation.current?.abort(), []);

  useEffect(() => {
    if (!canCompile) { setSelected([]); setCompiling(false); }
  }, [canCompile]);

  useEffect(() => {
    if (!userId) { setWeeksLoading(false); return; }
    const controller = new AbortController();
    setWeeksLoading(true);
    setWeeksError(false);
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('list_community_weeks').abortSignal(controller.signal);
        if (error) throw error;
        if (!controller.signal.aborted) setWeeks(data ?? []);
      } catch {
        if (!controller.signal.aborted) setWeeksError(true);
      } finally {
        if (!controller.signal.aborted) setWeeksLoading(false);
      }
    })();
    return () => controller.abort();
  }, [userId, reload, revision]);

  useEffect(() => {
    if (!userId) {
      setShelf({ scope, page, rows: [], total: 0, loading: false, error: communityText.signIn });
      return;
    }
    const controller = new AbortController();
    setShelf((previous) => ({ scope, page, rows: previous.scope === scope && previous.page === page ? previous.rows : [],
      total: previous.scope === scope ? previous.total : 0, loading: true, error: null }));
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('list_community_notes', {
          p_offset: page * COMMUNITY_PAGE_SIZE, p_limit: COMMUNITY_PAGE_SIZE, p_subject: subject,
          ...(week ? { p_week_start: week } : {}),
        }).abortSignal(controller.signal);
        if (error) throw error;
        if (controller.signal.aborted) return;
        const loaded = data ?? [];
        // Withdrawal/moderation can remove the last row on the current page.
        if (page > 0 && loaded.length === 0) { setPage(0); return; }
        setShelf({ scope, page, rows: loaded, total: loaded[0]?.total_count ?? 0, loading: false, error: null });
      } catch (cause: unknown) {
        if (!controller.signal.aborted) setShelf((previous) => previous.scope === scope && previous.page === page
          ? { ...previous, loading: false, error: communityError(cause) } : previous);
      }
    })();
    return () => controller.abort();
  }, [scope, subject, week, page, userId, reload, revision]);

  const changeFilter = (nextSubject: MaterialSubject | 'all', nextWeek: string) => {
    if (nextSubject === subject && nextWeek === week) return;
    setSubject(nextSubject);
    setWeek(nextWeek);
    setPage(0);
    setSelected([]);
    setActionError(null);
  };

  const toggleSelection = (note: CommunityNoteSummary) => {
    if (!canCompile || busy) return;
    setSelected((previous) => previous.some((entry) => entry.id === note.id)
      ? previous.filter((entry) => entry.id !== note.id)
      : previous.length < COMMUNITY_SELECTION_LIMIT && (!previous[0] || previous[0].subject === note.subject)
        ? [...previous, note] : previous);
  };

  const announce = (message: Localized) => { setNotice(message); notify(message); };
  const refreshShelf = () => setRevision((version) => version + 1);

  const moderate = async () => {
    if (!confirmation || mutation.current) return;
    if (!userId) { setActionError(communityText.signIn); return; }
    const { note, action } = confirmation;
    if (action === 'hide' && profile?.role !== 'admin') { setActionError(communityText.adminError); return; }
    if (action === 'withdraw' && note.author_id !== userId) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setActionError(null);
    try {
      if (action === 'withdraw') {
        // The shelf ID identifies the registry, but this RPC requires notes.id.
        // RLS permits this mapping read only for the current note's owner.
        const { data: source, error: sourceError } = await supabase.from('community_notes').select('note_id')
          .eq('id', note.id).eq('author_id', userId).abortSignal(controller.signal).maybeSingle();
        if (sourceError || !source) throw sourceError ?? new Error('note_not_available');
        if (controller.signal.aborted) return;
        const { data, error } = await supabase.rpc('unpublish_community_note', { p_note_id: source.note_id })
          .abortSignal(controller.signal).single<{ published: boolean }>();
        if (error || !data?.published) throw error ?? new Error('note_not_available');
      } else {
        const { data, error } = await supabase.rpc('admin_hide_community_note', { p_note_id: note.id })
          .abortSignal(controller.signal).single<{ hidden: boolean }>();
        if (error || !data?.hidden) throw error ?? new Error('note_not_available');
      }
      if (controller.signal.aborted) return;
      setSelected((previous) => previous.filter((entry) => entry.id !== note.id));
      setConfirmation(null);
      announce(action === 'withdraw' ? communityText.withdrawn : communityText.hidden);
      refreshShelf();
    } catch (cause: unknown) {
      if (!controller.signal.aborted) setActionError(communityError(cause));
    } finally {
      if (mutation.current === controller) {
        mutation.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  };

  return <section className="community-notes" aria-labelledby="community-shelf-title">
    <div className="community-shelf-heading"><div><h2 id="community-shelf-title">{local(communityText.shelf)}</h2>
      <p>{local(communityText.intro)}</p></div>
      {userId && <Button type="button" variant="primary" onClick={() => setComposing(true)}>
        <Icon name="plus" size={17} />{local(communityText.write)}</Button>}
    </div>
    {notice && <DataNotice>{local(notice)}</DataNotice>}
    <div className="community-shelf-toolbar">
      <div className="subject-filters" role="group" aria-label={local(communityText.filter)}>
        <button type="button" aria-pressed={subject === 'all'} className={subject === 'all' ? 'active' : ''}
          onClick={() => changeFilter('all', week)}>{local(communityText.all)}</button>
        {gamificationSubjects.map((value) => <button type="button" key={value} aria-pressed={subject === value}
          className={subject === value ? 'active' : ''} onClick={() => changeFilter(value, week)}>{local(subjectName(value))}</button>)}
      </div>
      <label className="community-field community-week-filter"><span>{local(communityText.week)}</span>
        <select value={week} disabled={weeksLoading} onChange={(event) => changeFilter(subject, event.target.value)}>
          <option value="">{local(communityText.allWeeks)}</option>
          {week && !weeks.some((entry) => entry.week_start === week) && <option value={week}>{communityWeekLabel(week, language)}</option>}
          {weeks.map((entry) => <option key={entry.week_start} value={entry.week_start}>
            {communityWeekLabel(entry.week_start, language)} · {number(entry.note_count)} {t('catatan', 'notes')}
          </option>)}
        </select>
      </label>
    </div>
    {weeksError && <DataNotice error>{local(communityText.weeksError)}{' '}
      <Button type="button" onClick={refreshShelf}>{local(communityText.retry)}</Button></DataNotice>}
    {canCompile ? <p className="community-help" id="community-selection-help">{local(communityText.compileHelp)}</p>
      : <p className="community-help">{local(communityText.compileRestricted)}</p>}
    {loading && rows.length === 0 && <CommunitySkeleton />}
    {loading && rows.length > 0 && <p className="community-help" role="status">{local(communityText.loading)}</p>}
    {currentShelf?.error && <DataNotice error>{local(currentShelf.error)}{' '}
      <Button type="button" onClick={refreshShelf}>{local(communityText.retry)}</Button></DataNotice>}
    {!loading && !currentShelf?.error && rows.length === 0 && <div className="community-empty">
      <Icon name="leaf" size={28} /><p>{local(communityText.empty)}</p></div>}
    <div className="community-shelf-grid" aria-busy={loading}>
      {rows.map((note) => {
        const checked = selected.some((entry) => entry.id === note.id);
        const selectionDisabled = !checked && (selected.length >= COMMUNITY_SELECTION_LIMIT || Boolean(selectionSubject && selectionSubject !== note.subject));
        return <article key={note.id} className={`community-note-card ${checked ? 'is-selected' : ''}`} onClick={(event) => {
          // Card text opens the viewer; controls retain their own actions.
          if (!(event.target as HTMLElement).closest('button, input, label') && !window.getSelection()?.toString()) setViewer(note);
        }}>
          <div className="community-card-meta"><span className="community-subject">{local(subjectName(note.subject))}</span>
            {canCompile && <label className="community-select-note">
              <input type="checkbox" checked={checked} disabled={busy || loading || selectionDisabled}
                aria-describedby="community-selection-help" onChange={() => toggleSelection(note)} />
              <span className="sr-only">{t('Pilih catatan', 'Select note')}: {note.title}</span>
            </label>}
          </div>
          <h3><button type="button" className="community-note-title" onClick={() => setViewer(note)}>{note.title}</button></h3>
          <CommunityTags tags={note.tags} />
          <p className="community-excerpt">{note.excerpt}</p>
          <CommunityByline note={note} onOpenAuthor={onOpenPublicProfile} />
          <div className="community-card-week"><Icon name="clock" size={14} />
            <span>{local(communityText.week)} · <time dateTime={note.week_start}>{communityWeekLabel(note.week_start, language)}</time></span></div>
          <div className="community-card-actions">
            <Button type="button" variant="ghost" onClick={() => setViewer(note)}>{local(communityText.read)}<Icon name="arrow" size={14} /></Button>
            <div>{note.author_id === userId && <Button type="button" variant="ghost" disabled={busy || loading} onClick={() => {
              setActionError(null); setConfirmation({ note, action: 'withdraw' });
            }}>{local(communityText.withdraw)}</Button>}
              {profile?.role === 'admin' && <Button type="button" variant="ghost" disabled={busy || loading} onClick={() => {
                setActionError(null); setConfirmation({ note, action: 'hide' });
              }}>{local(communityText.hide)}</Button>}</div>
          </div>
        </article>;
      })}
    </div>
    {currentShelf && currentShelf.total > 0 && <div className="phase6-pagination community-pagination">
      <span>{t(`Halaman ${number(page + 1)}`, `Page ${number(page + 1)}`)} / {number(Math.max(1, Math.ceil(currentShelf.total / COMMUNITY_PAGE_SIZE)))}
        {' · '}{number(currentShelf.total)} {t('catatan', 'notes')}</span>
      <div><Button type="button" disabled={loading || page === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>{local(communityText.previous)}</Button>
        <Button type="button" disabled={loading || (page + 1) * COMMUNITY_PAGE_SIZE >= currentShelf.total}
          onClick={() => setPage((value) => value + 1)}>{local(communityText.next)}</Button></div>
    </div>}
    {canCompile && selected.length > 0 && <div className="community-compile-bar">
      <span role="status">{number(selected.length)} / {number(COMMUNITY_SELECTION_LIMIT)} {t('catatan dipilih', 'notes selected')}
        {selectionSubject && <small>{local(subjectName(selectionSubject))}</small>}</span>
      <div><Button type="button" variant="ghost" onClick={() => setSelected([])}>{local(communityText.clear)}</Button>
        <Button type="button" variant="primary" onClick={() => setCompiling(true)}>
          {local(communityText.compile)} ({number(selected.length)})</Button></div>
    </div>}
    {viewer && <CommunityViewer note={viewer} onClose={() => setViewer(null)} onOpenProfile={onOpenPublicProfile} />}
    {composing && <CommunityComposer onClose={() => setComposing(false)} onPublished={(result) => {
      setComposing(false);
      const badgeNames = result.new_badges.map((id) => badges.find((badge) => badge.id === id)?.name ?? copy(id, id));
      announce(copy(`Catatan terbit. +${result.xp_awarded} XP${badgeNames.length ? ` · Lencana baru: ${badgeNames.map((name) => name.id).join(', ')}` : ''}`,
        `Note published. +${result.xp_awarded} XP${badgeNames.length ? ` · New badges: ${badgeNames.map((name) => name.en).join(', ')}` : ''}`));
      refreshProfile();
      refreshShelf();
    }} />}
    {confirmation && <Dialog title={local(confirmation.action === 'withdraw' ? communityText.withdraw : communityText.hide)}
      onClose={() => { if (!busy) setConfirmation(null); }}>
      <div className="community-confirm"><h3>{confirmation.note.title}</h3>
        <p>{local(confirmation.action === 'withdraw' ? communityText.withdrawConfirm : communityText.hideConfirm)}</p>
        {actionError && <DataNotice error>{local(actionError)}</DataNotice>}
        {busy && <p className="community-help" role="status">{local(communityText.saving)}</p>}
        <div className="dialog-actions"><Button type="button" disabled={busy} onClick={() => setConfirmation(null)}>{local(communityText.cancel)}</Button>
          <Button type="button" variant="primary" disabled={busy} onClick={() => void moderate()}>
            {local(confirmation.action === 'withdraw' ? communityText.withdraw : communityText.hide)}</Button></div>
      </div>
    </Dialog>}
    {compiling && <CommunityCompiler notes={selected} onClose={() => setCompiling(false)} onCompiled={(result) => {
      const awards = Array.isArray(result.awarded) ? result.awarded.flatMap((value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)
          || typeof value.author_id !== 'string' || typeof value.xp !== 'number') return [];
        const author = selected.find((note) => note.author_id === value.author_id);
        const name = author ? communityAuthorName(author) : copy('Penulis', 'Author');
        return [copy(`${name.id}: +${value.xp} XP`, `${name.en}: +${value.xp} XP`)];
      }) : [];
      announce(copy(`Materi “${result.material_title}” siap · ${result.chunk_count} bagian${awards.length ? ` · ${awards.map((award) => award.id).join('; ')}` : ''}`,
        `Material “${result.material_title}” is ready · ${result.chunk_count} chunks${awards.length ? ` · ${awards.map((award) => award.en).join('; ')}` : ''}`));
      setCompiling(false);
      setSelected([]);
      refreshProfile();
      refreshShelf();
    }} />}
  </section>;
}

function CommunityViewer({ note, onClose, onOpenProfile }: { note: CommunityNoteSummary; onClose: () => void; onOpenProfile?: (userId: string) => void }) {
  const { local, language } = useI18n();
  const [full, setFull] = useState<CommunityNoteFull | null>(null);
  const [error, setError] = useState<Localized | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setFull(null);
    void (async () => {
      try {
        const { data, error: failure } = await supabase.rpc('get_community_note', { p_id: note.id })
          .abortSignal(controller.signal).single<CommunityNoteFull>();
        if (failure || !data) throw failure ?? new Error('note_not_available');
        if (!controller.signal.aborted) setFull(data);
      } catch (cause: unknown) {
        if (!controller.signal.aborted) setError(communityError(cause));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [note.id, revision]);

  const entry = full ?? note;
  return <Dialog title={entry.title} eyebrow={local(communityText.shelf)} onClose={onClose}>
    <div className="community-viewer">
      <div className="community-viewer-meta"><span className="community-subject">{local(subjectName(entry.subject))}</span>
        <span>{local(communityText.week)} · <time dateTime={entry.week_start}>{communityWeekLabel(entry.week_start, language)}</time></span></div>
      <CommunityByline note={entry} onOpenAuthor={onOpenProfile} /><CommunityTags tags={entry.tags} />
      {loading && <DataNotice>{local(communityText.loading)}</DataNotice>}
      {error && <DataNotice error>{local(error)}{' '}<Button type="button" onClick={() => setRevision((value) => value + 1)}>{local(communityText.retry)}</Button></DataNotice>}
      {full && <CommunityNoteBody body={full.body} />}
      <div className="dialog-actions"><Button type="button" onClick={onClose}><Icon name="back" size={16} />{local(communityText.back)}</Button></div>
    </div>
  </Dialog>;
}

type CommunityDraft = { title: string; content: string; subject: MaterialSubject; week: string; tags: string };
type CommunityDraftErrors = Partial<Record<keyof CommunityDraft, Localized>>;

function communityDraftErrors(draft: CommunityDraft): CommunityDraftErrors {
  const errors: CommunityDraftErrors = {};
  const titleLength = characterCount(draft.title.trim());
  const contentLength = characterCount(draft.content.trim());
  if (titleLength < 1 || titleLength > COMMUNITY_TITLE_LIMIT) errors.title = communityText.titleError;
  if (contentLength < 1 || contentLength > COMMUNITY_CONTENT_LIMIT) errors.content = communityText.contentError;
  if (!gamificationSubjects.includes(draft.subject)) errors.subject = communityText.subjectError;
  if (draft.week) {
    const date = new Date(`${draft.week}T00:00:00Z`);
    const latest = new Date(`${utcWeekStart(utcDate())}T00:00:00Z`);
    latest.setUTCDate(latest.getUTCDate() + 366);
    if (!Number.isFinite(date.getTime()) || utcDate(date) !== draft.week || date.getUTCDay() !== 1
      || draft.week < '2024-01-01' || date > latest) errors.week = communityText.weekError;
  }
  const tags = Array.from(new Set(draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean)));
  if (tags.length > 8 || tags.some((tag) => characterCount(tag) > 24)
    || tags.reduce((sum, tag) => sum + characterCount(tag), 0) > 192) errors.tags = communityText.tagsError;
  return errors;
}

function CommunityComposer({ onClose, onPublished }: {
  onClose: () => void;
  onPublished: (result: CommunityPublishResult) => void;
}) {
  const { local, number } = useI18n();
  const { user } = useAuth();
  const [draft, setDraft] = useState<CommunityDraft>(() => ({ title: '', content: '', subject: 'other', week: utcWeekStart(utcDate()), tags: '' }));
  const [errors, setErrors] = useState<CommunityDraftErrors>({});
  const [failure, setFailure] = useState<Localized | null>(null);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  const latestWeek = new Date(`${utcWeekStart(utcDate())}T00:00:00Z`);
  latestWeek.setUTCDate(latestWeek.getUTCDate() + 366);
  const contentLength = characterCount(draft.content);

  useEffect(() => () => request.current?.abort(), []);

  const update = <Key extends keyof CommunityDraft,>(key: Key, value: CommunityDraft[Key]) => {
    const next = { ...draft, [key]: value };
    setDraft(next);
    setErrors((previous) => ({ ...previous, [key]: communityDraftErrors(next)[key] }));
    setFailure(null);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (request.current) return;
    if (!user) { setFailure(communityText.signIn); return; }
    const invalid = communityDraftErrors(draft);
    setErrors(invalid);
    setFailure(null);
    if (Object.keys(invalid).length > 0) {
      const field = Object.keys(invalid)[0];
      document.getElementById(`community-draft-${field}`)?.focus();
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('create_community_note', {
        p_title: draft.title.trim(), p_content: draft.content.trim(), p_subject: draft.subject,
        ...(draft.week ? { p_week_start: draft.week } : {}),
        p_tags: Array.from(new Set(draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean))),
      }).abortSignal(controller.signal).single<CommunityPublishResult>();
      if (error || !data) throw error ?? new Error('note_not_available');
      if (!controller.signal.aborted) onPublished(data);
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      const fields: Record<string, keyof CommunityDraft> = {
        invalid_title: 'title', empty_note: 'content', invalid_subject: 'subject', invalid_week_start: 'week', invalid_tags: 'tags',
      };
      const field = fields[communityErrorCode(cause)];
      if (field) { setErrors({ [field]: communityError(cause) }); document.getElementById(`community-draft-${field}`)?.focus(); }
      else setFailure(communityError(cause));
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setSaving(false);
      }
    }
  };

  const fieldError = (field: keyof CommunityDraft) => errors[field]
    ? <span id={`community-draft-${field}-error`} className="community-field-error" role="alert">{local(errors[field])}</span> : null;

  return <Dialog title={local(communityText.write)} onClose={() => { if (!saving) onClose(); }}>
    <form className="community-form" onSubmit={(event) => void submit(event)} noValidate>
      <p className="community-help">{local(communityText.privacy)}</p>
      <fieldset disabled={saving}>
        <label className="community-field" htmlFor="community-draft-title"><span>{local(communityText.title)}</span>
          <input id="community-draft-title" value={draft.title} required aria-invalid={Boolean(errors.title)}
            aria-describedby={`community-title-count${errors.title ? ' community-draft-title-error' : ''}`} onChange={(event) => update('title', event.target.value)} />
          <span id="community-title-count" className={`community-char-count ${characterCount(draft.title) > COMMUNITY_TITLE_LIMIT ? 'is-over-limit' : ''}`}>
            {number(characterCount(draft.title))} / {number(COMMUNITY_TITLE_LIMIT)}</span>
          {fieldError('title')}</label>
        <label className="community-field" htmlFor="community-draft-content"><span>{local(communityText.content)}</span>
          <textarea id="community-draft-content" value={draft.content} rows={12} required aria-invalid={Boolean(errors.content)}
            aria-describedby={`community-content-help community-content-count${errors.content ? ' community-draft-content-error' : ''}`}
            onChange={(event) => update('content', event.target.value)} />
          <span id="community-content-count" className={`community-char-count ${contentLength > COMMUNITY_CONTENT_LIMIT ? 'is-over-limit' : ''}`}>
            {number(contentLength)} / {number(COMMUNITY_CONTENT_LIMIT)}</span>
          <span id="community-content-help" className="community-help">{local(communityText.contentHelp)}</span>{fieldError('content')}</label>
        <div className="community-form-row">
          <label className="community-field" htmlFor="community-draft-subject"><span>{local(communityText.subject)}</span>
            <select id="community-draft-subject" value={draft.subject} aria-invalid={Boolean(errors.subject)}
              aria-describedby={errors.subject ? 'community-draft-subject-error' : undefined}
              onChange={(event) => update('subject', event.target.value as MaterialSubject)}>
              {gamificationSubjects.map((subject) => <option key={subject} value={subject}>{local(subjectName(subject))}</option>)}
            </select>{fieldError('subject')}</label>
          <label className="community-field" htmlFor="community-draft-week"><span>{local(communityText.week)}</span>
            <input id="community-draft-week" type="date" min="2024-01-01" max={utcDate(latestWeek)} step={7} value={draft.week}
              aria-invalid={Boolean(errors.week)} aria-describedby={`community-week-help${errors.week ? ' community-draft-week-error' : ''}`}
              onChange={(event) => update('week', event.target.value)} />{fieldError('week')}</label>
        </div>
        <p id="community-week-help" className="community-help">{local(communityText.weekHelp)}</p>
        <label className="community-field" htmlFor="community-draft-tags"><span>{local(communityText.tags)}</span>
          <input id="community-draft-tags" value={draft.tags} aria-invalid={Boolean(errors.tags)}
            aria-describedby={`community-tags-help${errors.tags ? ' community-draft-tags-error' : ''}`} onChange={(event) => update('tags', event.target.value)} />
          <span id="community-tags-help" className="community-help">{local(communityText.tagsHelp)}</span>{fieldError('tags')}</label>
      </fieldset>
      {failure && <DataNotice error>{local(failure)}</DataNotice>}
      {saving && <p className="community-help" role="status">{local(communityText.saving)}</p>}
      <div className="dialog-actions"><Button type="button" disabled={saving} onClick={onClose}>{local(communityText.cancel)}</Button>
        <Button type="submit" variant="primary" disabled={saving || !user || characterCount(draft.content.trim()) > COMMUNITY_CONTENT_LIMIT
          || characterCount(draft.title.trim()) > COMMUNITY_TITLE_LIMIT}>{local(communityText.publish)}</Button></div>
    </form>
  </Dialog>;
}

function CommunityCompiler({ notes, onClose, onCompiled }: {
  notes: CommunityNoteSummary[];
  onClose: () => void;
  onCompiled: (result: CommunityCompileResult) => void;
}) {
  const { t, local, number } = useI18n();
  const { user, profile } = useAuth();
  const [title, setTitle] = useState('');
  const [titleError, setTitleError] = useState(false);
  const [failure, setFailure] = useState<Localized | null>(null);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  const canCompile = Boolean(user && (profile?.role === 'admin' || profile?.role === 'generator'));

  useEffect(() => () => request.current?.abort(), []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (request.current) return;
    setFailure(null);
    setTitleError(false);
    if (!canCompile) { setFailure(communityText.elevatedError); return; }
    if (characterCount(title.trim()) > COMMUNITY_TITLE_LIMIT) { setTitleError(true); return; }
    if (notes.length < 1 || notes.length > COMMUNITY_SELECTION_LIMIT) { setFailure(communityText.selectionError); return; }
    if (notes.some((note) => note.subject !== notes[0].subject)) { setFailure(communityText.mixedError); return; }
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    try {
      // SQL's p_title has no DEFAULT, despite optionality in the client types.
      // Keep the input optional by supplying a calm localized fallback title.
      const { data, error } = await supabase.rpc('compile_community_notes', {
        p_note_ids: notes.map((note) => note.id),
        p_title: title.trim() || t(`Seleksi komunitas ${utcDate()}`, `Community selection ${utcDate()}`),
      }).abortSignal(controller.signal).single<CommunityCompileResult>();
      if (error || !data) throw error ?? new Error('note_unavailable');
      if (!controller.signal.aborted) onCompiled(data);
    } catch (cause: unknown) {
      if (!controller.signal.aborted) {
        if (communityErrorCode(cause) === 'invalid_title') setTitleError(true);
        else setFailure(communityError(cause));
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setSaving(false);
      }
    }
  };

  return <Dialog title={`${local(communityText.compile)} (${number(notes.length)})`} onClose={() => { if (!saving) onClose(); }}>
    <form className="community-form" noValidate onSubmit={(event) => void submit(event)}>
      <p className="community-help">{local(communityText.compileHelp)}</p>
      <ul className="community-compile-list">{notes.map((note) => <li key={note.id}>{note.title}</li>)}</ul>
      <label className="community-field" htmlFor="community-compile-title"><span>{local(communityText.compileTitle)}</span>
        <input id="community-compile-title" value={title} disabled={saving} aria-invalid={titleError}
          aria-describedby={`community-compile-title-count${titleError ? ' community-compile-title-error' : ''}`}
          onChange={(event) => { setTitle(event.target.value); setTitleError(characterCount(event.target.value.trim()) > COMMUNITY_TITLE_LIMIT); }} />
        <span id="community-compile-title-count" className={`community-char-count ${characterCount(title) > COMMUNITY_TITLE_LIMIT ? 'is-over-limit' : ''}`}>
          {number(characterCount(title))} / {number(COMMUNITY_TITLE_LIMIT)}</span>
        {titleError && <span id="community-compile-title-error" className="community-field-error" role="alert">{local(communityText.titleError)}</span>}
      </label>
      {failure && <DataNotice error>{local(failure)}</DataNotice>}
      {saving && <p className="community-help" role="status">{local(communityText.saving)}</p>}
      <div className="dialog-actions"><Button type="button" disabled={saving} onClick={onClose}>{local(communityText.cancel)}</Button>
        <Button type="submit" variant="primary" disabled={saving || !canCompile || characterCount(title.trim()) > COMMUNITY_TITLE_LIMIT}>
          {local(communityText.compileSubmit)}</Button></div>
    </form>
  </Dialog>;
}

export default function Community({ direction, cheerful = false, notify, onOpenAdmin, onOpenPublicProfile }: {
  direction?: Direction;
  cheerful?: boolean;
  notify: (message: Localized) => void;
  onOpenAdmin?: () => void;
  onOpenPublicProfile?: (userId: string) => void;
}) {
  const { t, local, number, language } = useI18n();
  const { user, profile: authProfile, refreshProfile } = useAuth();
  const userId = user?.id ?? null;
  const [tab, setTab] = useState<'leaderboard' | 'notes'>('leaderboard');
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
    <div className="community-tabs" role="group" aria-label={t('Tampilan ruang bersama', 'Shared space view')}>
      <button type="button" aria-pressed={tab === 'leaderboard'} className={tab === 'leaderboard' ? 'active' : ''}
        onClick={() => setTab('leaderboard')}><Icon name="people" size={17} />{t('Papan mingguan', 'Leaderboard')}</button>
      <button type="button" aria-pressed={tab === 'notes'} className={tab === 'notes' ? 'active' : ''}
        onClick={() => setTab('notes')}><Icon name="book" size={17} />{t('Catatan komunitas', 'Community notes')}</button>
    </div>
    <div hidden={tab !== 'leaderboard'}>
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
                : t(`Pelajar ${row.display_name?.trim() || row.id.slice(0, 8).toUpperCase()}`,
                  `Learner ${row.display_name?.trim() || row.id.slice(0, 8).toUpperCase()}`);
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
    </div>
    {tab === 'notes' && <CommunityNotes key={userId ?? 'public'} reload={reload} notify={notify} onOpenPublicProfile={onOpenPublicProfile} />}
  </div>;
}
