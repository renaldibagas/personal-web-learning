import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AdminFlaggedItem, AdminUsageSnapshot, AdminUser, ProfileRole, Tables } from '../../supabase/types';
import { useAuth } from '../context/AuthContext';
import { copy, useI18n, type Localized } from '../i18n';
import { supabase } from '../lib/supabase';
import { studyItem, subjectName, utcDate } from '../lib/study-data';
import { DataNotice, StudyContent } from '../components/StudyContent';
import { Button, Icon, MathBlock, PageHeading, Progress } from '../ui';
import './phase6.css';

type QueryResult<T> = { data: T | null; error: { message: string; code?: string } | null };
type Remote<T> = { scope: string; data: T | null; loading: boolean; error: boolean };
const PAGE_SIZE = 25;

// Every request is aborted when its scope changes or the role-gated content
// unmounts. Never show a previous account's/page's privileged data.
function useAdminQuery<T>(scope: string, reload: number, load: (signal: AbortSignal) => PromiseLike<QueryResult<T>>, onDenied: () => void): Remote<T> {
  const request = useRef(load);
  request.current = load;
  const denied = useRef(onDenied);
  denied.current = onDenied;
  const [state, setState] = useState<Remote<T>>({ scope: '', data: null, loading: true, error: false });
  useEffect(() => {
    const controller = new AbortController();
    const fetch = request.current;
    setState((previous) => ({ scope, data: previous.scope === scope ? previous.data : null, loading: true, error: false }));
    void (async () => {
      try {
        const result = await fetch(controller.signal);
        if (controller.signal.aborted) return;
        if (result.error || result.data === null) {
          if (result.error?.code === '42501') denied.current();
          throw result.error ?? new Error('No data returned.');
        }
        setState({ scope, data: result.data, loading: false, error: false });
      } catch {
        if (!controller.signal.aborted) setState({ scope, data: null, loading: false, error: true });
      }
    })();
    return () => controller.abort();
  }, [scope, reload]);
  return state.scope === scope ? state : { scope, data: null, loading: true, error: false };
}

function RemoteNotice({ state, onRetry }: { state: Pick<Remote<unknown>, 'loading' | 'error'>; onRetry: () => void }) {
  const { t } = useI18n();
  return <>{state.loading && <DataNotice>{t('Memuat data ruang…', 'Loading space data…')}</DataNotice>}
    {state.error && <DataNotice error>{t('Data belum dapat dimuat. Periksa koneksi, akses admin, dan pengaturan basis data fase 6.',
      'Data could not be loaded. Check your connection, admin access, and the Phase 6 database setup.')}<br />
      <Button onClick={onRetry}>{t('Coba lagi', 'Try again')}</Button></DataNotice>}</>;
}

function Pagination({ page, total, busy, onChange }: { page: number; total: number; busy: boolean; onChange: (page: number) => void }) {
  const { t, number } = useI18n();
  return <div className="phase6-pagination"><span>{t(`Halaman ${number(page + 1)} · ${number(total)} data`, `Page ${number(page + 1)} · ${number(total)} records`)}</span>
    <div><Button disabled={busy || page === 0} onClick={() => onChange(page - 1)}><Icon name="back" size={14} />{t('Sebelumnya', 'Previous')}</Button>
      <Button disabled={busy || (page + 1) * PAGE_SIZE >= total} onClick={() => onChange(page + 1)}>{t('Berikutnya', 'Next')}<Icon name="arrow" size={14} /></Button></div></div>;
}

function RoleOptions() {
  const { t } = useI18n();
  return <><option value="admin">Admin</option><option value="generator">Generator</option><option value="member">{t('Anggota', 'Member')}</option></>;
}

function validCap(value: string, maximum: number): boolean {
  return value.trim() !== '' && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= maximum;
}

function UserEditor({ member, userId, busy, saving, onSave }: {
  member: AdminUser;
  userId: string;
  busy: boolean;
  saving: boolean;
  onSave: (member: AdminUser, role: ProfileRole, cap: number) => void;
}) {
  const { t, number } = useI18n();
  const [role, setRole] = useState(member.role);
  const [cap, setCap] = useState(String(member.daily_cap));
  const dirty = role !== member.role || Number(cap) !== member.daily_cap;
  return <tr className="phase6-user-row"><td><div className="phase6-user-label"><strong>{member.display_name} {member.id === userId && <small>{t('(kamu)', '(you)')}</small>}</strong>
    <small>{member.email || member.id}</small><small>{number(member.xp)} XP · {number(member.streak)} {t('hari beruntun tercatat', 'recorded streak days')}</small></div></td>
    <td><label className="phase6-field"><span className="sr-only">{t('Peran', 'Role')}: {member.display_name}</span>
      <select value={role} disabled={busy} onChange={(event) => setRole(event.target.value as ProfileRole)}><RoleOptions /></select></label></td>
    <td><label className="phase6-field"><span className="sr-only">{t('Batas slot latihan per hari', 'Daily practice-slot cap')}: {member.display_name}</span>
      <input type="number" min="0" max="500" step="1" inputMode="numeric" required value={cap} disabled={busy} onChange={(event) => setCap(event.target.value)} /></label></td>
    <td><Button variant="primary" disabled={busy || !dirty || !validCap(cap, 500)} onClick={() => onSave(member, role, Number(cap))}>
      {saving ? t('Menyimpan…', 'Saving…') : t('Simpan', 'Save')}<Icon name="check" size={14} /></Button></td></tr>;
}

function GlobalCapForm({ settings, busy, onSave }: { settings: Tables<'generation_settings'>; busy: boolean; onSave: (cap: number) => void }) {
  const { t } = useI18n();
  const [cap, setCap] = useState(String(settings.global_daily_cap));
  const save = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!busy && validCap(cap, 1000000)) onSave(Number(cap)); };
  return <form className="phase6-toolbar" onSubmit={save}><label className="phase6-field"><span>{t('Batas global slot latihan per hari', 'Global daily practice-slot cap')}</span>
    <input type="number" min="0" max="1000000" step="1" required value={cap} disabled={busy} onChange={(event) => setCap(event.target.value)} /></label>
    <Button type="submit" variant="primary" disabled={busy || !validCap(cap, 1000000) || Number(cap) === settings.global_daily_cap}>{t('Simpan batas global', 'Save global cap')}</Button>
  </form>;
}

function FlaggedItem({ row, busy, onDecide }: { row: AdminFlaggedItem; busy: boolean; onDecide: (item: AdminFlaggedItem, approve: boolean) => void }) {
  const { t, local } = useI18n();
  const item = studyItem(row);
  return <details className="phase6-moderation"><summary><StudyContent text={item.question} inline /></summary>
    <p className="phase6-help">{local(subjectName(row.subject))} · {row.material_title} · {row.material_filename}{row.source_page !== null && <> · {t('Halaman', 'Page')} {row.source_page}</>}</p>
    <p className="phase6-help">{row.provenance_label === 'from_source' ? t('Dari sumber', 'From source') : t('Hasil inferensi', 'Inferred')}</p>
    {item.options.length > 0 && <ol type="A">{item.options.map((option) => <li key={option.id}><StudyContent text={option.text} inline />
      {option.id === item.correctOption && <strong> — {t('jawaban benar', 'correct answer')}</strong>}</li>)}</ol>}
    <strong>{t('Jawaban', 'Answer')}</strong><StudyContent text={item.answer} />
    {item.explanation && <><strong>{t('Penjelasan', 'Explanation')}</strong><StudyContent text={item.explanation} /></>}
    {item.formulas.map((formula, index) => <MathBlock key={index} formula={formula} />)}
    {item.citations.map((citation, index) => <blockquote className="pipeline-citation" key={index}><StudyContent text={citation.quote} />
      {citation.page !== null && <span>{t('Halaman', 'Page')} {citation.page}</span>}</blockquote>)}
    {!item.valid && <DataNotice error>{t('Isi latihan belum lengkap. Hasil ini tidak dapat disetujui.', 'This practice item is incomplete and cannot be approved.')}</DataNotice>}
    <div className="phase6-actions"><Button variant="primary" disabled={busy || !item.valid} onClick={() => onDecide(row, true)}><Icon name="check" size={16} />{t('Setujui', 'Approve')}</Button>
      <Button disabled={busy} onClick={() => onDecide(row, false)}><Icon name="close" size={16} />{t('Tolak', 'Reject')}</Button></div>
  </details>;
}

function adminActionError(cause: unknown): Localized {
  const message = cause && typeof cause === 'object' && 'message' in cause ? String(cause.message) : '';
  const code = cause && typeof cause === 'object' && 'code' in cause ? String(cause.code) : '';
  if (message.includes('last_admin_required')) return copy('Ruang ini perlu setidaknya satu admin. Tetapkan admin lain sebelum mengubah peran ini.',
    'This space needs at least one admin. Assign another admin before changing this role.');
  if (message.includes('moderation_conflict')) return copy('Latihan sudah ditinjau di sesi lain. Perbarui daftar sebelum melanjutkan.',
    'This item was reviewed in another session. Refresh the list before continuing.');
  if (code === '23505') return copy('Undangan untuk email ini masih menunggu. Periksa daftar undangan.', 'An invitation for this email is already pending. Check the invitation list.');
  if (code === '42501') return copy('Akses admin sudah berubah. Muat ulang profilmu sebelum melanjutkan.', 'Your admin access has changed. Reload your profile before continuing.');
  return copy('Perubahan belum tersimpan. Periksa koneksi dan pengaturan basis data, lalu coba lagi.', 'Changes were not saved. Check your connection and database setup, then try again.');
}

function AdminContent({ userId, notify, refreshProfile }: { userId: string; notify: (message: Localized) => void; refreshProfile: () => void }) {
  const { t, local, number, language } = useI18n();
  const [reload, setReload] = useState(0);
  const [today, setToday] = useState(() => utcDate());
  const [date, setDate] = useState(today);
  const previousToday = useRef(today);
  const [userPage, setUserPage] = useState(0);
  const [usagePage, setUsagePage] = useState(0);
  const [flaggedPage, setFlaggedPage] = useState(0);
  const [invitePage, setInvitePage] = useState(0);
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<ProfileRole>('member');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<Localized | null>(null);
  const action = useRef<AbortController | null>(null);
  const busy = busyKey !== null;
  const refresh = () => setReload((version) => version + 1);

  const users = useAdminQuery<AdminUser[]>(`${userId}/users/${search}/${userPage}`, reload,
    (signal) => supabase.rpc('admin_list_users', { p_offset: userPage * PAGE_SIZE, p_limit: PAGE_SIZE, p_search: search }).abortSignal(signal), refreshProfile);
  const settings = useAdminQuery<Tables<'generation_settings'>>(`${userId}/settings`, reload,
    (signal) => supabase.from('generation_settings').select('*').eq('id', true).abortSignal(signal).single(), refreshProfile);
  const usage = useAdminQuery<AdminUsageSnapshot>(`${userId}/usage/${date}/${usagePage}`, reload,
    (signal) => supabase.rpc('admin_usage_dashboard', { p_date: date, p_offset: usagePage * PAGE_SIZE, p_limit: PAGE_SIZE }).abortSignal(signal), refreshProfile);
  const flagged = useAdminQuery<AdminFlaggedItem[]>(`${userId}/flagged/${flaggedPage}`, reload,
    (signal) => supabase.rpc('admin_flagged_items', { p_offset: flaggedPage * PAGE_SIZE, p_limit: PAGE_SIZE }).abortSignal(signal), refreshProfile);
  const invites = useAdminQuery<{ rows: Tables<'invites'>[]; total: number }>(`${userId}/invites/${invitePage}`, reload,
    async (signal) => {
      const result = await supabase.from('invites').select('*', { count: 'exact' }).eq('accepted', false)
        .order('created_at', { ascending: false }).order('id').range(invitePage * PAGE_SIZE, (invitePage + 1) * PAGE_SIZE - 1).abortSignal(signal);
      return { data: result.error ? null : { rows: result.data ?? [], total: result.count ?? 0 }, error: result.error };
    }, refreshProfile);

  useEffect(() => {
    const focus = () => { setToday(utcDate()); setReload((version) => version + 1); };
    const timer = window.setInterval(() => setToday(utcDate()), 60_000);
    window.addEventListener('focus', focus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', focus); action.current?.abort(); };
  }, [refreshProfile]);

  useEffect(() => {
    if (date === previousToday.current && today !== previousToday.current) { setDate(today); setUsagePage(0); }
    previousToday.current = today;
  }, [today, date]);

  async function mutate<Result>(key: string, request: (signal: AbortSignal) => PromiseLike<QueryResult<Result>>, message: Localized): Promise<Result | null> {
    if (action.current) return null;
    const controller = new AbortController();
    action.current = controller;
    setBusyKey(key);
    setNotice(null);
    try {
      const result = await request(controller.signal);
      if (result.error || result.data === null) throw result.error ?? new Error('The record was not returned.');
      if (controller.signal.aborted) return null;
      notify(message);
      refresh();
      return result.data;
    } catch (cause: unknown) {
      if (!controller.signal.aborted) {
        setNotice(adminActionError(cause));
        if (cause && typeof cause === 'object' && 'code' in cause && cause.code === '42501') refreshProfile();
      }
      return null;
    } finally {
      if (action.current === controller) { action.current = null; if (!controller.signal.aborted) setBusyKey(null); }
    }
  }

  const saveUser = async (member: AdminUser, role: ProfileRole, cap: number) => {
    const saved = await mutate(`user/${member.id}`, (signal) => supabase.rpc('admin_update_user', {
      p_user_id: member.id, p_role: role, p_daily_cap: cap,
    }).abortSignal(signal), copy('Peran dan batas harian pengguna tersimpan di server.', 'The user’s role and daily cap were saved on the server.'));
    if (saved && member.id === userId) refreshProfile();
  };

  const moderate = async (item: AdminFlaggedItem, approve: boolean) => {
    if (approve && !studyItem(item).valid) return;
    const saved = await mutate(`item/${item.id}`, (signal) => supabase.rpc('admin_moderate_item', {
      p_item_id: item.id, p_approve: approve,
    }).abortSignal(signal), approve ? copy('Latihan disetujui. Privasi sumber tetap seperti sebelumnya.', 'Practice approved. Source privacy is unchanged.')
      : copy('Latihan ditolak dan tetap tidak masuk ke sesi belajar.', 'Practice rejected and kept out of study sessions.'));
    if (saved) setFlaggedPage(0);
  };

  const createInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = inviteEmail.trim().toLowerCase();
    if (!email || busy) return;
    const saved = await mutate('invite/new', (signal) => supabase.from('invites').insert({
      email, role: inviteRole, invited_by: userId,
    }).select('*').abortSignal(signal).single(), copy('Undangan akses dibuat. Kamu dapat membagikan tautan pendaftaran kepada temanmu.',
      'Access invitation created. You can share the signup link with your friend.'));
    if (saved) { setInviteEmail(''); setInviteRole('member'); setInvitePage(0); }
  };

  const cancelInvite = async (invite: Tables<'invites'>) => {
    const saved = await mutate(`invite/${invite.id}`, (signal) => supabase.from('invites').delete().eq('id', invite.id).eq('accepted', false)
      .select('id').abortSignal(signal).maybeSingle(), copy('Undangan yang belum diterima dibatalkan.', 'The pending invitation was cancelled.'));
    if (saved) setInvitePage(0);
  };

  const applySearch = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setSearch(searchDraft.trim()); setUserPage(0); };
  const tableRegion = (label: string, children: ReactNode) => <div className="phase6-table-wrap" tabIndex={0} role="region" aria-label={label}>{children}</div>;
  const cap = settings.data?.global_daily_cap;
  const dateFormat = new Intl.DateTimeFormat(language === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

  return <div className="admin-page">
    <PageHeading eyebrow={t('ADMIN / KELOLA RUANG', 'ADMIN / MANAGE THE SPACE')} title={t('Beri ruang yang pas.', 'Give everyone enough room.')}
      description={t('Atur akses, jaga penggunaan, dan periksa latihan dengan tenang.', 'Manage access, keep usage in view, and review practice calmly.')}
      action={<Button disabled={busy} onClick={refresh}><Icon name="flip" size={16} />{t('Perbarui', 'Refresh')}</Button>} />
    {notice && <DataNotice error>{local(notice)}</DataNotice>}
    {busy && <p className="phase6-help" role="status">{t('Menyimpan perubahan di server…', 'Saving changes on the server…')}</p>}

    <section className="phase6-panel" aria-labelledby="admin-users-title"><h2 id="admin-users-title">{t('Peran dan batas pribadi', 'Roles and individual caps')}</h2>
      <div className="phase6-role-legend"><div><strong>Admin</strong><p>{t('Mengelola akses, batas penggunaan, undangan, dan moderasi.', 'Manages access, usage limits, invitations, and moderation.')}</p></div>
        <div><strong>Generator</strong><p>{t('Menyusun latihan tanpa antrean, sesuai batas pribadi dan global.', 'Generates practice without a queue, within individual and global caps.')}</p></div>
        <div><strong>{t('Anggota', 'Member')}</strong><p>{t('Belajar dan membuat latihan sesuai batas harian yang diberikan.', 'Studies and generates practice within the assigned daily cap.')}</p></div></div>
      <p className="phase6-help">{t('Simpan perubahan setiap pengguna. Batas 0–500 slot latihan per hari; 0 menjeda pembuatan, bukan kegiatan belajar.',
        'Save changes for each user. Caps range from 0–500 practice slots per day; 0 pauses generation, not studying.')}</p>
      <form className="phase6-toolbar" onSubmit={applySearch}><label className="phase6-field phase6-field-grow"><span>{t('Cari nama atau email', 'Search name or email')}</span>
        <input type="search" maxLength={200} value={searchDraft} disabled={busy} onChange={(event) => setSearchDraft(event.target.value)} /></label><Button type="submit" disabled={busy}>{t('Cari', 'Search')}</Button></form>
      <RemoteNotice state={users} onRetry={refresh} />
      {users.data && tableRegion(t('Daftar pengguna, dapat digulir', 'Scrollable user list'), <table className="phase6-table"><caption className="sr-only">{t('Pengguna, peran, dan batas pembuatan harian', 'Users, roles, and daily generation caps')}</caption>
        <thead><tr><th scope="col">{t('Pengguna', 'User')}</th><th scope="col">{t('Peran', 'Role')}</th><th scope="col">{t('Slot / hari', 'Slots / day')}</th><th scope="col">{t('Perubahan', 'Changes')}</th></tr></thead>
        <tbody>{users.data.map((member) => <UserEditor key={`${member.id}/${member.role}/${member.daily_cap}`} member={member} userId={userId} busy={busy || users.loading}
          saving={busyKey === `user/${member.id}`} onSave={(row, role, dailyCap) => void saveUser(row, role, dailyCap)} />)}</tbody></table>)}
      {users.data?.length === 0 && !users.loading && <p className="phase6-help">{t('Tidak ada pengguna yang cocok.', 'No users match your search.')}</p>}
      <Pagination page={userPage} total={users.data?.[0]?.total_count ?? 0} busy={busy || users.loading} onChange={setUserPage} />
    </section>

    <section className="phase6-panel" aria-labelledby="admin-usage-title"><h2 id="admin-usage-title">{t('Penggunaan dan batas global', 'Usage and the global cap')}</h2>
      <p className="phase6-help">{t('Slot dicadangkan sebelum pembuatan, termasuk percobaan yang gagal. Batas direset pukul 00.00 UTC (07.00 WIB).',
        'Slots are reserved before generation, including failed attempts. Caps reset at 00:00 UTC (07:00 WIB).')}</p>
      <RemoteNotice state={settings} onRetry={refresh} />
      {settings.data && <GlobalCapForm key={settings.data.updated_at} settings={settings.data} busy={busy || settings.loading} onSave={(next) => void mutate('global-cap',
        (signal) => supabase.rpc('admin_update_global_cap', { p_cap: next }).abortSignal(signal), copy('Batas global tersimpan dan langsung berlaku untuk pembuatan berikutnya.',
          'The global cap was saved and applies to subsequent generation requests.'))} />}
      <label className="phase6-field"><span>{t('Tanggal penggunaan (UTC)', 'Usage date (UTC)')}</span><input type="date" value={date} max={today} disabled={busy}
        onChange={(event) => { if (event.target.value && event.target.value <= today) { setDate(event.target.value); setUsagePage(0); } }} /></label>
      <RemoteNotice state={usage} onRetry={refresh} />
      {usage.data && <><div className="phase6-summary"><div><span>{t('Slot latihan dipakai', 'Practice slots used')}</span><strong>{number(usage.data.total_count)}</strong></div>
        <div><span>{t('Pengguna aktif', 'Active users')}</span><strong>{number(usage.data.total_users)}</strong></div>
        <div><span>{t('Token masukan', 'Input tokens')}</span><strong>{number(usage.data.input_tokens)}</strong></div>
        <div><span>{t('Token keluaran', 'Output tokens')}</span><strong>{number(usage.data.output_tokens)}</strong></div></div>
        {cap !== undefined && <div className="phase6-budget"><p className="phase6-help">{t('Batas global aktif saat ini', 'Current global cap')}: {number(cap)} {t('slot / hari', 'slots / day')}{cap === 0 && <> · {t('Pembuatan dijeda', 'Generation paused')}</>}</p>
          <Progress value={cap > 0 ? usage.data.total_count / cap * 100 : usage.data.total_count > 0 ? 100 : 0} label={t('Penggunaan dibandingkan batas global aktif', 'Usage compared with the current global cap')} /></div>}
        {tableRegion(t('Penggunaan per pengguna, dapat digulir', 'Scrollable per-user usage'), <table className="phase6-table"><caption className="sr-only">{t('Penggunaan pembuatan per pengguna', 'Generation usage by user')} · {date}</caption>
          <thead><tr><th scope="col">{t('Pengguna', 'User')}</th><th scope="col">{t('Peran', 'Role')}</th><th scope="col" className="phase6-number">{t('Slot dipakai', 'Slots used')}</th>
            <th scope="col" className="phase6-number">{t('Batas saat ini', 'Current cap')}</th><th scope="col" className="phase6-number">{t('Token masuk / keluar', 'Tokens in / out')}</th></tr></thead>
          <tbody>{usage.data.users.map((row) => <tr key={row.user_id}><td><div className="phase6-user-label"><strong>{row.display_name}</strong><small>{row.email}</small></div></td>
            <td>{row.role === 'member' ? t('Anggota', 'Member') : row.role === 'admin' ? 'Admin' : 'Generator'}</td><td className="phase6-number">{number(row.count)}</td>
            <td className="phase6-number">{number(row.daily_cap)}</td><td className="phase6-number">{number(row.input_tokens)} / {number(row.output_tokens)}</td></tr>)}</tbody></table>)}
        {usage.data.users.length === 0 && !usage.loading && <p className="phase6-help">{t('Belum ada penggunaan pada tanggal ini.', 'No usage on this date.')}</p>}
      </>}
      <Pagination page={usagePage} total={usage.data?.total_users ?? 0} busy={busy || usage.loading} onChange={setUsagePage} />
    </section>

    <section className="phase6-panel" aria-labelledby="admin-moderation-title"><h2 id="admin-moderation-title">{t('Latihan yang ditandai', 'Flagged practice')}</h2>
      <p className="phase6-help">{t('Periksa isi dan kutipan sebelum menyetujui. Keputusan disimpan; persetujuan tidak membagikan sumber pribadi.',
        'Review content and citations before approving. Decisions are recorded; approval does not share private sources.')}</p>
      <RemoteNotice state={flagged} onRetry={refresh} />
      {flagged.data?.map((row) => <FlaggedItem key={row.id} row={row} busy={busy || flagged.loading} onDecide={(item, approve) => void moderate(item, approve)} />)}
      {flagged.data?.length === 0 && !flagged.loading && <p className="phase6-help">{t('Tidak ada latihan yang menunggu moderasi.', 'No practice is waiting for moderation.')}</p>}
      <Pagination page={flaggedPage} total={flagged.data?.[0]?.total_count ?? 0} busy={busy || flagged.loading} onChange={setFlaggedPage} />
    </section>

    <section className="phase6-panel" aria-labelledby="admin-invites-title"><h2 id="admin-invites-title">{t('Undangan akses', 'Access invitations')}</h2>
      <p className="phase6-help">{t('Undangan ini tidak mengirim email otomatis. Bagikan tautan pendaftaran; akun anggota dengan email terverifikasi menerima peran saat masuk berikutnya.',
        'Invitations do not send email automatically. Share the signup link; verified member accounts receive the invited role on their next sign-in.')}</p>
      <form className="phase6-toolbar phase6-invite-form" onSubmit={(event) => void createInvite(event)}><label className="phase6-field phase6-field-grow"><span>{t('Email teman belajar', 'Study friend’s email')}</span>
        <input type="email" required maxLength={254} value={inviteEmail} disabled={busy} onChange={(event) => setInviteEmail(event.target.value)} /></label>
        <label className="phase6-field"><span>{t('Peran undangan', 'Invited role')}</span><select value={inviteRole} disabled={busy} onChange={(event) => setInviteRole(event.target.value as ProfileRole)}><RoleOptions /></select></label>
        <Button type="submit" variant="primary" disabled={busy || !inviteEmail.trim()}><Icon name="plus" size={16} />{t('Buat undangan', 'Create invitation')}</Button></form>
      <RemoteNotice state={invites} onRetry={refresh} />
      {invites.data && tableRegion(t('Undangan tertunda, dapat digulir', 'Scrollable pending invitations'), <table className="phase6-table"><caption className="sr-only">{t('Undangan yang belum diterima', 'Pending invitations')}</caption>
        <thead><tr><th scope="col">Email</th><th scope="col">{t('Peran', 'Role')}</th><th scope="col">{t('Dibuat', 'Created')}</th><th scope="col">{t('Tindakan', 'Action')}</th></tr></thead>
        <tbody>{invites.data.rows.map((invite) => <tr key={invite.id}><td>{invite.email}</td><td>{invite.role === 'member' ? t('Anggota', 'Member') : invite.role === 'admin' ? 'Admin' : 'Generator'}</td>
          <td>{dateFormat.format(new Date(invite.created_at))}</td><td><Button disabled={busy || invites.loading} onClick={() => void cancelInvite(invite)}><Icon name="close" size={14} />{t('Batalkan', 'Cancel')}</Button></td></tr>)}</tbody></table>)}
      {invites.data?.rows.length === 0 && !invites.loading && <p className="phase6-help">{t('Tidak ada undangan yang menunggu.', 'No pending invitations.')}</p>}
      <Pagination page={invitePage} total={invites.data?.total ?? 0} busy={busy || invites.loading} onChange={setInvitePage} />
    </section>
  </div>;
}

export default function Admin({ notify }: { notify: (message: Localized) => void }) {
  const { t } = useI18n();
  const { user, profile, loading, refreshProfile } = useAuth();
  if (loading && !profile) return <DataNotice>{t('Memeriksa akses admin…', 'Checking admin access…')}</DataNotice>;
  if (!user || profile?.role !== 'admin') return <div className="admin-page"><PageHeading eyebrow="ADMIN" title={t('Ruang ini khusus admin.', 'This space is for admins only.')}
    description={t('Latihan dan papan mingguan tetap tersedia sesuai peranmu.', 'Practice and the weekly board remain available to your role.')} />
    <DataNotice>{t('Akses admin diperlukan. Peran diperiksa kembali oleh server pada setiap tindakan.', 'Admin access is required. The server checks the role again for every action.')}</DataNotice></div>;
  return <AdminContent key={user.id} userId={user.id} notify={notify} refreshProfile={refreshProfile} />;
}
