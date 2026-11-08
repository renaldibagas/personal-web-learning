import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  isCheerful,
  type Direction,
  type SavedInsight,
} from '../data';
import { copy, useI18n, type Localized } from '../i18n';
import {
  Button,
  Dialog,
  Icon,
  PageHeading,
} from '../ui';
import { ScreenStamp } from '../cheerful';
import { useAuth } from '../context/AuthContext';
import { DataNotice, StudyContent } from '../components/StudyContent';
import { supabase } from '../lib/supabase';
import { readAll } from '../lib/study-data';
import { createNoteAttachmentDownloadUrl } from '../lib/storage-upload';
import { edgeErrorMessage, qaAnswer, type AnswerAction, type AnswerCitation, type QaAnswerRequest, type QaAnswerResult } from '../lib/edge-functions';
import NoteEditor, { type NoteEditorSaveDraft } from './NoteEditor';
import type { NoteAttachment, Tables } from '../../supabase/types';

type Props = {
  direction?: Direction;
  cheerful?: boolean;
  savedInsights?: SavedInsight[];
  onSaveInsight?: (insight: SavedInsight) => void;
  onRemoveInsight?: (key: string) => void;
  cheatSheetSaved?: boolean;
  onSaveCheatSheet?: () => void;
  notify: (message: Localized) => void;
  onStartStudy: () => void;
};

type Note = Tables<'notes'> & { sections: Tables<'note_sections'>[]; attachments: NoteAttachment[] };
type Clarification = Tables<'clarifications'>;
type NoteSelection = { noteId: string; sectionId: string | null; title: string; passage: string };

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${Math.round(bytes / (1024 * 1024) * 100) / 100} MiB`;
}

function Citations({ citations }: { citations: AnswerCitation[] }) {
  const { t } = useI18n();
  return <>{citations.map((citation, index) => <blockquote className="pipeline-citation" key={`${citation.chunk_id}-${index}`}>
    <StudyContent text={citation.quote} />
    <span>{citation.section || t('Bagian catatan yang dipilih', 'Selected note passage')}
      {citation.page_start != null && ` · ${t('halaman', 'page')} ${citation.page_start}${citation.page_end && citation.page_end !== citation.page_start ? `–${citation.page_end}` : ''}`}</span>
  </blockquote>)}</>;
}

function NoteAssistant({ selection, userId, onClose, insights, onSaved, notify }: {
  selection: NoteSelection;
  userId: string;
  onClose: () => void;
  insights: Clarification[];
  onSaved: (insight: Clarification) => void;
  notify: Props['notify'];
}) {
  const { t, local, language } = useI18n();
  const [passage, setPassage] = useState(selection.passage);
  const [question, setQuestion] = useState(t('Jelaskan maksud bagian ini dan langkah pentingnya.', 'Explain this passage and its important steps.'));
  const [action, setAction] = useState<AnswerAction>('explain');
  const [allowBeyondNotes, setAllowBeyondNotes] = useState(false);
  const [answer, setAnswer] = useState<{ request: QaAnswerRequest; result: QaAnswerResult } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Localized | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [showQuizAnswer, setShowQuizAnswer] = useState(false);
  const requestController = useRef<AbortController | null>(null);
  const saveController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const savedAnswer = answer && answer.result.quiz
    ? `${answer.result.answer}\n\n**${answer.request.language === 'id' ? 'Jawaban' : 'Answer'}**\n\n${answer.result.quiz.answer}\n\n**${answer.request.language === 'id' ? 'Penjelasan' : 'Explanation'}**\n\n${answer.result.quiz.explanation}`
    : answer?.result.answer;
  const saved = savedId !== null || Boolean(answer && insights.some((insight) => insight.note_id === selection.noteId
    && insight.passage === answer.request.passage && insight.question === answer.request.question && insight.answer === savedAnswer));
  const validPassage = passage.trim().length > 0 && passage.length <= 30_000;
  const validQuestion = question.trim().length > 0 && question.length <= 4_000;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestController.current?.abort();
      saveController.current?.abort();
    };
  }, [userId, selection.noteId]);

  const ask = async (event: FormEvent) => {
    event.preventDefault();
    if (!validPassage || !validQuestion || requestController.current || saveController.current) return;
    const controller = new AbortController();
    requestController.current = controller;
    const request: QaAnswerRequest = {
      passage: passage.trim(), question: question.trim(), section: selection.title.slice(0, 300),
      action, language, allow_beyond_notes: allowBeyondNotes,
      // Notes have no material_id in this schema. The endpoint explicitly supports
      // user-provided note passages; note-section UUIDs are not source-chunk UUIDs.
    };
    setBusy(true);
    setError(null);
    setAnswer(null);
    setSavedId(null);
    setShowQuizAnswer(false);
    try {
      const result = await qaAnswer(request, controller.signal);
      if (mounted.current && !controller.signal.aborted) setAnswer({ request, result });
    } catch (cause: unknown) {
      if (mounted.current && !controller.signal.aborted) setError(edgeErrorMessage(cause));
    } finally {
      if (requestController.current === controller) requestController.current = null;
      if (mounted.current) setBusy(false);
    }
  };

  const save = async () => {
    if (!answer || !savedAnswer || saved || answer.result.insufficient_source || (answer.result.quiz && !showQuizAnswer) || saveController.current || requestController.current) return;
    const controller = new AbortController();
    saveController.current = controller;
    setSaving(true);
    setError(null);
    try {
      const { data, error: saveError } = await supabase.from('clarifications').insert({
        user_id: userId, note_id: selection.noteId, passage: answer.request.passage,
        question: answer.request.question, answer: savedAnswer,
      }).select('*').abortSignal(controller.signal).single();
      if (saveError) throw saveError;
      if (!mounted.current || controller.signal.aborted) return;
      setSavedId(data.id);
      onSaved(data);
      notify(copy('Penjelasan tersimpan di catatanmu.', 'The explanation was saved to your notes.'));
    } catch {
      if (mounted.current && !controller.signal.aborted) setError(copy('Penjelasan belum tersimpan. Coba simpan sekali lagi.', 'The explanation was not saved. Try saving it again.'));
    } finally {
      if (saveController.current === controller) saveController.current = null;
      if (mounted.current) setSaving(false);
    }
  };

  return <Dialog title={t('Tanya catatan', 'Ask your notes')} eyebrow={t('BERPIJAK PADA CATATANMU', 'GROUNDED IN YOUR NOTES')} onClose={onClose} drawer>
    <div className="assistant-body">
      <div className="selected-passage"><span className="small-label">{t('BAGIAN YANG KAMU PILIH', 'YOUR SELECTED PASSAGE')}</span>
        <blockquote><StudyContent text={selection.passage} /></blockquote>
        <span className="source-chip"><Icon name="book" size={14} /><span>{selection.title}</span></span>
      </div>
      <form className="pipeline-assistant-form" onSubmit={(event) => void ask(event)} aria-busy={busy}>
        <label className="pipeline-field"><span>{t('Bagian yang ingin dibahas', 'Passage to discuss')}</span>
          <textarea value={passage} onChange={(event) => setPassage(event.target.value)} disabled={busy || saving} rows={4} required />
        </label>
        {!validPassage && <DataNotice error>{t('Pilih teks antara 1 dan 30.000 karakter. Untuk catatan panjang, pilih bagian yang lebih singkat.', 'Choose text between 1 and 30,000 characters. For long notes, select a shorter passage.')}</DataNotice>}
        <label className="pipeline-field"><span>{t('Pertanyaanmu', 'Your question')}</span>
          <textarea value={question} onChange={(event) => setQuestion(event.target.value)} disabled={busy || saving} maxLength={4000} rows={3} required />
        </label>
        <label className="pipeline-field"><span>{t('Jenis bantuan', 'Help type')}</span>
          <select value={action} onChange={(event) => setAction(event.target.value as AnswerAction)} disabled={busy || saving}>
            <option value="explain">{t('Jelaskan alasannya', 'Explain the why')}</option>
            <option value="give_example">{t('Berikan contoh', 'Give an example')}</option>
            <option value="simplify">{t('Sederhanakan', 'Simplify')}</option>
            <option value="quiz_me">{t('Uji pemahamanku', 'Quiz me')}</option>
          </select>
        </label>
        <label className="pipeline-checkbox"><input type="checkbox" checked={allowBeyondNotes} onChange={(event) => setAllowBeyondNotes(event.target.checked)} disabled={busy || saving} />{t('Izinkan informasi tambahan yang diberi label', 'Allow clearly labeled additional information')}</label>
        <Button type="submit" variant="primary" disabled={busy || saving || !validPassage || !validQuestion}><Icon name="question" size={16} />{busy ? t('Menelusuri catatan…', 'Exploring your notes…') : t('Tanya catatan', 'Ask your notes')}</Button>
      </form>
      {error && <DataNotice error>{local(error)}</DataNotice>}
      {answer && <div className="assistant-answer" role="status">
        <p className="small-label">{t('PERTANYAAN YANG DIJAWAB', 'ANSWERED QUESTION')}</p><StudyContent text={answer.request.question} />
        {answer.result.insufficient_source && <DataNotice>{t('Catatan yang dipilih belum memuat sumber yang cukup untuk menjawab pertanyaan ini.', 'The selected notes do not contain enough source information to answer this question.')}</DataNotice>}
        {answer.result.sections.map((section, index) => <section className={`pipeline-assistant-scope ${section.scope === 'beyond_your_notes' ? 'pipeline-assistant-scope-beyond' : ''}`} key={index}>
          <h3>{section.scope === 'from_source' ? t('Dari catatanmu', 'From your notes') : t('Di luar catatanmu', 'Beyond your notes')}</h3>
          <StudyContent text={section.text} /><Citations citations={section.citations} />
        </section>)}
        {answer.result.quiz && <div className="pipeline-assistant-scope">
          <Button onClick={() => setShowQuizAnswer((shown) => !shown)}>{showQuizAnswer ? t('Sembunyikan jawaban', 'Hide the answer') : t('Lihat jawaban', 'Reveal the answer')}</Button>
          {showQuizAnswer && <><StudyContent text={answer.result.quiz.answer} /><StudyContent text={answer.result.quiz.explanation} /></>}
        </div>}
      </div>}
    </div>
    <div className="assistant-footer">
      <Button variant="primary" disabled={!answer || saved || busy || saving || Boolean(answer?.result.insufficient_source) || Boolean(answer?.result.quiz && !showQuizAnswer)} onClick={() => void save()}>
        <Icon name={saved ? 'check' : 'bookmark'} size={17} />{saved ? t('Tersimpan di catatan', 'Saved to your notes') : saving ? t('Menyimpan…', 'Saving…') : t('Simpan ke catatan', 'Save to notes')}
      </Button>
      <p>{t('Jawaban menggunakan bagian catatan yang kamu pilih, bukan sumber materi yang belum ditautkan.', 'Answers use the note passage you selected, not an unlinked course material.')}</p>
    </div>
  </Dialog>;
}

function SavedInsights({ insights, deletingId, onRemove }: {
  insights: Clarification[];
  deletingId: string | null;
  onRemove: (insight: Clarification) => Promise<void>;
}) {
  const { t } = useI18n();
  if (insights.length === 0) return null;
  return <section className="saved-insights" id="saved-insights">
    <div className="note-section-title"><Icon name="bookmark" size={19} /><h2>{t('Pemahaman yang kamu simpan', 'Insights you’ve kept')}</h2></div>
    {insights.map((insight) => <div className="saved-insight" key={insight.id}>
      <div className="saved-insight-title"><h3><StudyContent text={insight.question} inline /></h3>
        <button className="icon-button" disabled={deletingId !== null} onClick={() => void onRemove(insight)} aria-label={`${t('Hapus penjelasan', 'Remove explanation')}: ${insight.question}`}><Icon name="trash" size={17} /></button>
      </div>
      <blockquote className="pipeline-saved-passage"><StudyContent text={insight.passage} /></blockquote>
      <StudyContent text={insight.answer || t('Jawaban belum tersimpan.', 'No answer has been saved yet.')} />
      {insight.note_id === null && <small className="muted">{t('Penjelasan tanpa catatan tertaut.', 'An insight without a linked note.')}</small>}
      {deletingId === insight.id && <p role="status">{t('Menghapus…', 'Removing…')}</p>}
    </div>)}
  </section>;
}

export default function Notes({ direction, cheerful = false, notify, onStartStudy }: Props) {
  const { t, local, language, number } = useI18n();
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const userRef = useRef(userId);
  userRef.current = userId;
  const [state, setState] = useState<{ userId: string | null; notes: Note[]; insights: Clarification[]; loading: boolean; error: boolean }>({ userId: null, notes: [], insights: [], loading: false, error: false });
  const [reload, setReload] = useState(0);
  const [selectedNoteId, setSelectedNoteId] = useState('');
  const [askSelection, setAskSelection] = useState<NoteSelection | null>(null);
  const [activeSection, setActiveSection] = useState('note-intro');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deleteController = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState<Localized | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | null>(null);
  const [editorNoteId, setEditorNoteId] = useState<string | null>(null);
  const [editorAttachments, setEditorAttachments] = useState<NoteAttachment[] | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const notes = state.userId === userId ? state.notes : [];
  const insights = state.userId === userId ? state.insights : [];
  const editingNote = editorMode === 'edit' ? notes.find((n) => n.id === editorNoteId) ?? null : null;
  const note = notes.find((candidate) => candidate.id === selectedNoteId) ?? notes[0];
  const noteInsights = insights.filter((insight) => insight.note_id === note?.id || insight.note_id === null);
  const passage = note?.content.trim() || note?.sections.find((section) => section.content.trim())?.content || '';
  const minutes = note ? Math.max(1, Math.ceil([note.content, ...note.sections.map((section) => section.content)].join(' ').trim().split(/\s+/).length / 200)) : 0;
  const loading = authLoading || Boolean(userId && (state.userId !== userId || state.loading));

  useEffect(() => {
    if (!userId) {
      setState({ userId: null, notes: [], insights: [], loading: false, error: false });
      return;
    }
    const controller = new AbortController();
    setState((previous) => ({ userId, notes: previous.userId === userId ? previous.notes : [], insights: previous.userId === userId ? previous.insights : [], loading: true, error: false }));
    void Promise.all([
      readAll<Tables<'notes'>>((from, to) => supabase.from('notes').select('*').eq('user_id', userId)
        .order('updated_at', { ascending: false }).order('id').range(from, to).abortSignal(controller.signal)),
      readAll<Tables<'note_sections'>>((from, to) => supabase.from('note_sections').select('*, notes!inner(user_id)').eq('notes.user_id', userId)
        .order('note_id').order('order_index').order('id').range(from, to).abortSignal(controller.signal)),
      readAll<Clarification>((from, to) => supabase.from('clarifications').select('*').eq('user_id', userId)
        .order('created_at', { ascending: false }).order('id').range(from, to).abortSignal(controller.signal)),
      readAll<NoteAttachment>((from, to) => supabase.from('note_attachments').select('*').eq('user_id', userId)
        .order('created_at', { ascending: false }).range(from, to).abortSignal(controller.signal)),
    ]).then(([rows, sections, saved, attachments]) => {
      if (controller.signal.aborted) return;
      const attachmentsByNote = new Map<string, NoteAttachment[]>();
      for (const attachment of attachments) {
        const list = attachmentsByNote.get(attachment.note_id) ?? [];
        list.push(attachment);
        attachmentsByNote.set(attachment.note_id, list);
      }
      setState({ userId, notes: rows.map((row) => ({ ...row, sections: sections.filter((section) => section.note_id === row.id), attachments: attachmentsByNote.get(row.id) ?? [] })), insights: saved, loading: false, error: false });
    }).catch(() => {
      if (!controller.signal.aborted) setState((previous) => ({ ...previous, loading: false, error: true }));
    });
    return () => controller.abort();
  }, [userId, reload]);

  useEffect(() => {
    setAskSelection(null);
    setActiveSection('note-intro');
    setNotice(null);
  }, [userId, note?.id]);

  useEffect(() => {
    setDeletingId(null);
    return () => {
      deleteController.current?.abort();
      deleteController.current = null;
    };
  }, [userId]);

  const ask = (section?: Tables<'note_sections'>) => {
    if (!note) return;
    const document = window.document.querySelector('.note-document');
    const selection = window.getSelection();
    const selectedText = selection?.anchorNode && document?.contains(selection.anchorNode) ? selection.toString().trim() : '';
    setAskSelection({ noteId: note.id, sectionId: section?.id ?? null,
      title: section?.title || note.title, passage: selectedText || section?.content || passage });
  };

  const removeInsight = async (insight: Clarification) => {
    if (!userId || insight.user_id !== userId || deleteController.current) return;
    const controller = new AbortController();
    deleteController.current = controller;
    setDeletingId(insight.id);
    try {
      const { data: removed, error } = await supabase.from('clarifications').delete().eq('id', insight.id).eq('user_id', userId)
        .select('id').abortSignal(controller.signal).maybeSingle();
      if (error || !removed) throw error ?? new Error('The insight was not found.');
      if (controller.signal.aborted || userRef.current !== userId) return;
      setState((previous) => previous.userId === userId ? { ...previous, insights: previous.insights.filter((candidate) => candidate.id !== insight.id) } : previous);
      setNotice(null);
      notify(copy('Penjelasan dihapus dari catatan tersimpan.', 'The explanation was removed from saved notes.'));
    } catch {
      if (!controller.signal.aborted && userRef.current === userId) setNotice(copy('Penjelasan belum dapat dihapus. Coba lagi.', 'The explanation could not be removed. Try again.'));
    } finally {
      if (deleteController.current === controller) deleteController.current = null;
      if (userRef.current === userId) setDeletingId(null);
    }
  };

  const openCreateNote = () => {
    if (!userId) return;
    setEditorNoteId(crypto.randomUUID());
    setEditorAttachments([]);
    setEditorMode('create');
    setEditorOpen(true);
  };

  const openEditNote = (noteItem: Note | null) => {
    if (!userId || !noteItem) return;
    setEditorNoteId(noteItem.id);
    setEditorAttachments(noteItem.attachments ?? []);
    setEditorMode('edit');
    setEditorOpen(true);
  };

  const saveNoteEditor = async (draft: NoteEditorSaveDraft) => {
    if (!userId || !editorNoteId) return;
    setSavingNote(true);
    setNotice(null);
    try {
      const { error } = await supabase.rpc('save_note', {
        p_id: editorNoteId,
        p_title: draft.title,
        p_content: draft.content,
        p_subject: draft.subject,
        p_publish: false,
        p_attachments: draft.attachments.map((attachment) => ({
          storage_path: attachment.storagePath,
          filename: attachment.filename,
          mime_type: attachment.mimeType,
          byte_size: attachment.byteSize,
        })),
      });
      if (error) throw error;
      setSavingNote(false);
      setEditorOpen(false);
      setEditorMode(null);
      setEditorNoteId(null);
      setEditorAttachments(null);
      setReload((version) => version + 1);
      notify(copy(editorMode === 'create' ? 'Catatan disimpan.' : 'Catatan diperbarui.', editorMode === 'create' ? 'Note saved.' : 'Note updated.'));
    } catch {
      setSavingNote(false);
      setNotice(copy('Catatan belum dapat disimpan. Periksa koneksimu, lalu coba lagi.', 'The note could not be saved. Check your connection, then try again.'));
    }
  };

  const downloadAttachment = async (storagePath: string, filename: string) => {
    if (!userId) return;
    try {
      const url = await createNoteAttachmentDownloadUrl(storagePath);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      setNotice(copy('Lampiran belum dapat diunduh. Coba lagi.', 'The attachment could not be downloaded. Try again.'));
    }
  };

  return <div className="notes-page">
    {cheerful && isCheerful(direction) && <ScreenStamp direction={direction} screen="notes" />}
    <PageHeading eyebrow={t('CATATAN / RUANG PEMAHAMANMU', 'NOTES / YOUR SPACE FOR UNDERSTANDING')}
      title={note?.title || t('Catatan belajarmu.', 'Your study notes.')}
      description={t('Baca catatanmu, telusuri bagian yang belum jelas, lalu simpan pemahaman baru.', 'Read your notes, explore unclear passages, and save new insights.')}
      action={<div className="pipeline-heading-actions"><Button onClick={() => setReload((version) => version + 1)} disabled={loading}><Icon name="flip" size={16} />{t('Perbarui', 'Refresh')}</Button>
        <Button onClick={openCreateNote} disabled={!userId || loading}><Icon name="plus" size={17} />{t('Buat catatan baru', 'New note')}</Button>
        <Button onClick={() => ask()} disabled={!userId || !passage}><Icon name="question" size={17} />{t('Tanya catatan', 'Ask your notes')}</Button></div>} />
    {!userId ? <DataNotice>{loading ? t('Memuat sesi masuk…', 'Loading your session…') : t('Masuk untuk membaca catatan dan penjelasan tersimpan.', 'Sign in to read your notes and saved explanations.')}</DataNotice> : <>
      {loading && <DataNotice>{t('Memuat catatanmu…', 'Loading your notes…')}</DataNotice>}
      {state.userId === userId && state.error && <DataNotice error>{t('Catatan belum dapat dimuat. Periksa koneksi dan skema basis data.', 'Notes could not be loaded. Check your connection and database schema.')}<br /><Button onClick={() => setReload((version) => version + 1)}>{t('Coba lagi', 'Try again')}</Button></DataNotice>}
      {notice && <DataNotice error>{local(notice)}</DataNotice>}
      <label className="pipeline-field pipeline-note-selector"><span>{t('Pilih catatan', 'Choose a note')}</span>
        <select value={note?.id ?? ''} disabled={notes.length === 0} onChange={(event) => setSelectedNoteId(event.target.value)}>
          {notes.length === 0 && <option value="">{t('Belum ada catatan', 'No notes yet')}</option>}
          {notes.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
        </select>
      </label>
      {!loading && !state.error && !note && <DataNotice>{t('Belum ada catatan tersimpan. Catatan dan bagian-bagiannya akan muncul di sini setelah dibuat.', 'No notes are saved yet. Notes and their sections will appear here once created.')}</DataNotice>}
      {note ? <>
        <div className="notes-meta-strip">
          <span><Icon name="book" size={15} />{number(note.sections.length)} {t('bagian catatan', 'note sections')}</span>
          <span><Icon name="clock" size={15} />{t(`Sekitar ${minutes} menit baca`, `About a ${minutes}-minute read`)}</span>
          <span>{t('Diperbarui', 'Updated')} {new Intl.DateTimeFormat(language === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(note.updated_at))}</span>
          {userId && <button className="text-button" onClick={() => openEditNote(note)} disabled={!userId || savingNote}>{savingNote ? t('Menyimpan…', 'Saving…') : t('Ubah catatan', 'Edit note')}</button>}
        </div>
        <div className="notes-layout">
          <aside className="note-sidebar">
            <nav className="note-toc" aria-label={t('Daftar isi catatan', 'Note contents')}>
              <span className="eyebrow">{t('DI HALAMAN INI', 'ON THIS PAGE')}</span>
              {note.content.trim() && <a href="#note-intro" className={activeSection === 'note-intro' ? 'active' : ''} onClick={() => setActiveSection('note-intro')}><span>00</span>{t('Catatan utama', 'Main note')}</a>}
              {note.sections.map((section, index) => <a key={section.id} href={`#note-section-${section.id}`} className={activeSection === section.id ? 'active' : ''} onClick={() => setActiveSection(section.id)}><span>{String(index + 1).padStart(2, '0')}</span>{section.title}</a>)}
              {noteInsights.length > 0 && <a href="#saved-insights" onClick={() => setActiveSection('saved-insights')}><span><Icon name="bookmark" size={13} /></span>{t('Pemahaman tersimpan', 'Saved insights')}</a>}
            </nav>
            <div className="note-sidebar-hint"><Icon name="question" size={23} /><h3>{t('Ada yang belum jelas?', 'Something unclear?')}</h3><p>{t('Pilih teks atau gunakan tombol pada bagian catatan untuk menelusuri penjelasannya.', 'Select text or use a note section’s button to explore its explanation.')}</p>
              <button className="text-button" onClick={() => ask()} disabled={!passage}>{t('Tanya catatan', 'Ask your notes')}<Icon name="arrow" size={14} /></button>
            </div>
          </aside>
          <article className="note-document" key={note.id}>
            {note.content.trim() && <section className="note-intro" id="note-intro"><span className="note-kicker">{t('CATATAN UTAMA', 'MAIN NOTE')}</span><StudyContent text={note.content} />
              <button className="text-button" onClick={() => ask()}>{t('Tanya bagian ini', 'Ask about this passage')}<Icon name="question" size={15} /></button>
            </section>}
            {note.sections.map((section, index) => <section className="note-section" id={`note-section-${section.id}`} key={section.id}>
              <div className="note-section-title"><span>{String(index + 1).padStart(2, '0')}</span><h2>{section.title}</h2></div>
              <StudyContent text={section.content} />
              <button className="text-button" onClick={() => ask(section)} disabled={!section.content.trim()} aria-label={`${t('Tanya tentang', 'Ask about')}: ${section.title}`}>{t('Tanya bagian ini', 'Ask about this passage')}<Icon name="question" size={15} /></button>
            </section>)}
            {note.attachments.length > 0 && <section className="note-attachments">
              <h3><Icon name="image" size={15} />{t('Lampiran', 'Attachments')}</h3>
              <ul className="note-attachment-list">
                {note.attachments.map((attachment) => (
                  <li key={attachment.id} className="note-attachment-item">
                    <span className="muted">{attachment.mime_type.split('/')[0] === 'image' ? t('Gambar', 'Image') : t('Dokumen', 'Document')}</span>
                    <button className="text-button" onClick={() => void downloadAttachment(attachment.storage_path, attachment.filename)} aria-label={`${t('Unduh', 'Download')}: ${attachment.filename}`}>
                      {attachment.filename}
                    </button>
                    <span className="note-attachment-size">{`(${formatFileSize(attachment.byte_size)})`}</span>
                  </li>
                ))}
              </ul>
            </section>}
            {!passage && <DataNotice>{t('Catatan ini belum memiliki isi.', 'This note has no content yet.')}</DataNotice>}
            <SavedInsights insights={noteInsights} deletingId={deletingId} onRemove={removeInsight} />
            <footer className="note-end"><span className="note-end-mark">∴</span><p>{t('Sudah terbaca. Sekarang coba ingat tanpa melihat.', 'You’ve read it. Now try recalling it without looking.')}</p><Button variant="primary" onClick={onStartStudy}>{t('Latih pemahamanmu', 'Practice what you’ve learned')}<Icon name="arrow" size={17} /></Button></footer>
          </article>
        </div>
      </> : <SavedInsights insights={noteInsights} deletingId={deletingId} onRemove={removeInsight} />}
      {askSelection && note && askSelection.noteId === note.id && <NoteAssistant key={`${userId}/${askSelection.noteId}/${askSelection.sectionId ?? 'intro'}`}
        selection={askSelection} userId={userId} insights={insights} onClose={() => setAskSelection(null)} notify={notify}
        onSaved={(insight) => setState((previous) => previous.userId === userId ? { ...previous, insights: [insight, ...previous.insights] } : previous)} />}
      {editorOpen && <Dialog
        title={editorMode === 'create' ? t('Buat catatan baru', 'Create new note') : t('Ubah catatan', 'Edit note')}
        eyebrow={t('CATATAN DAN LAMPIRAN', 'NOTES AND ATTACHMENTS')}
        onClose={() => {
          setEditorOpen(false);
          setEditorMode(null);
          setEditorNoteId(null);
          setEditorAttachments(null);
        }}
      >
        <NoteEditor
          userId={userId}
          note={editorMode === 'create'
            ? { id: editorNoteId ?? '', title: '', content: '', subject: 'other' }
            : editorMode === 'edit' && editingNote
              ? { id: editingNote.id, title: editingNote.title, content: editingNote.content, subject: editingNote.subject }
              : null}
          attachments={editorAttachments}
          onSave={saveNoteEditor}
          onClose={() => {
            setEditorOpen(false);
            setEditorMode(null);
            setEditorNoteId(null);
            setEditorAttachments(null);
          }}
          busy={savingNote}
        />
      </Dialog>}
    </>}
  </div>;
}
