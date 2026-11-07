// Reusable note editor for private create/edit and community publishing.
// Supports plain text plus file attachments: file picker, drag-and-drop and
// pasted screenshots, per-file preview/removal, upload progress, and download.
// Uploads go to the private `note-attachments` bucket and stay private unless
// the note is explicitly published.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { copy, useI18n, type Localized } from '../i18n';
import {
  Button,
  Icon,
  Progress,
} from '../ui';
import {
  createSignedNoteUploadUrl,
  getNoteFileInfo,
  MAX_NOTE_ATTACHMENTS,
  MAX_NOTE_ATTACHMENT_TOTAL_BYTES,
  MAX_NOTE_FILE_BYTES,
  noteFileValidationError,
  noteUploadErrorMessage,
  type NoteFileInfo,
  uploadWithProgress,
} from '../lib/storage-upload';
import type { MaterialSubject, NoteAttachment } from '../../supabase/types';

export type NoteAttachmentDraft = {
  id: string;
  file: File | null;
  info: NoteFileInfo;
  previewUrl: string | null;
  status: 'idle' | 'uploading' | 'uploaded' | 'error';
  progress: number | null;
  error: Localized | null;
  storagePath: string | null;
  originalFilename: string;
  byteSize: number;
};

export type NoteEditorSaveDraft = {
  title: string;
  content: string;
  subject: MaterialSubject;
  attachments: Array<{
    storagePath: string;
    filename: string;
    mimeType: string;
    byteSize: number;
  }>;
};

type NoteEditorProps = {
  userId: string;
  note?: { id: string; title: string; content: string; subject: MaterialSubject } | null;
  attachments?: NoteAttachment[] | null;
  onSave: (draft: NoteEditorSaveDraft) => void | Promise<void>;
  onClose: () => void;
  busy?: boolean;
};

const SUBJECTS: { id: string; label: Localized }[] = [
  { id: 'math', label: copy('Matematika', 'Math') },
  { id: 'programming', label: copy('Pemrograman', 'Programming') },
  { id: 'cybersecurity', label: copy('Keamanan Siber', 'Cybersecurity') },
  { id: 'webdev', label: copy('Pengembangan Web', 'Web Development') },
  { id: 'other', label: copy('Lainnya', 'Other') },
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${Math.round(bytes / (1024 * 1024) * 100) / 100} MiB`;
}

function DataNotice({ children, error = false }: { children: React.ReactNode; error?: boolean }) {
  return <div className={`pipeline-notice ${error ? 'pipeline-notice-error' : ''}`} role={error ? 'alert' : 'status'}>
    <Icon name="info" size={18} /><div>{children}</div>
  </div>;
}

export default function NoteEditor({
  userId,
  note,
  attachments,
  onSave,
  onClose,
  busy = false,
}: NoteEditorProps) {
  const { t, local } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const [title, setTitle] = useState(note?.title ?? '');
  const [content, setContent] = useState(note?.content ?? '');
  const [subject, setSubject] = useState(note?.subject ?? 'other');
  const [drafts, setDrafts] = useState<NoteAttachmentDraft[]>(() =>
    (attachments ?? []).map((attachment) => ({
      id: attachment.id,
      file: null,
      info: {
        extension: attachment.filename.split('.').pop() ?? '',
        mimeType: attachment.mime_type,
        category: 'document',
      },
      previewUrl: null,
      status: 'uploaded',
      progress: 100,
      error: null,
      storagePath: attachment.storage_path,
      originalFilename: attachment.filename,
      byteSize: attachment.byte_size,
    }))
  );
  const [dropActive, setDropActive] = useState(false);
  const pasteRef = useRef<HTMLDivElement>(null);

  const totalSize = useMemo(
    () => drafts.reduce((sum, d) => sum + d.byteSize, 0),
    [drafts]
  );
  const editing = note != null;

  useEffect(() => {
    const el = pasteRef.current;
    if (!el) return;
    el.addEventListener('paste', handlePaste);
    return () => el.removeEventListener('paste', handlePaste);
  }, []);

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    setDropActive(true);
  };
  const handleDragLeave = (event: React.DragEvent) => {
    event.preventDefault();
    setDropActive(false);
  };
  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDropActive(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    void addFiles(files);
  };

  const handlePaste = (event: ClipboardEvent) => {
    const items = Array.from(event.clipboardData?.items ?? []);
    const files = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file != null);
    if (files.length) {
      event.preventDefault();
      void addFiles(files);
    }
  };

  const addFiles = (files: File[]) => {
    if (busyRef.current) return;
    const next: NoteAttachmentDraft[] = [];
    for (const file of files) {
      if (drafts.length + next.length >= MAX_NOTE_ATTACHMENTS) break;
      const validationError = noteFileValidationError(file);
      const info = getNoteFileInfo(file.name);
      next.push({
        id: crypto.randomUUID(),
        file,
        info: info ?? { extension: '', mimeType: 'application/octet-stream', category: 'other' },
        previewUrl: info?.category === 'image' ? URL.createObjectURL(file) : null,
        status: validationError ? 'error' : 'idle',
        progress: null,
        error: validationError ? copy(validationError, validationError) : null,
        storagePath: null,
        originalFilename: file.name,
        byteSize: file.size,
      });
    }
    setDrafts((previous) => [...previous, ...next]);
  };

  const removeAttachment = (id: string) => {
    setDrafts((previous) => {
      const removed = previous.find((d) => d.id === id);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return previous.filter((d) => d.id !== id);
    });
  };

  const retryAttachment = (id: string) => {
    setDrafts((previous) =>
      previous.map((d) =>
        d.id === id ? { ...d, status: 'idle', error: null, progress: null } : d
      )
    );
  };

  const uploadPending = useCallback(async () => {
    const pending = drafts.filter((d) => d.file && d.status === 'idle' && !d.storagePath);
    if (pending.length === 0) return;
    const noteId = note?.id ?? crypto.randomUUID();
    for (const draft of pending) {
      if (!draft.file) continue;
      setDrafts((previous) =>
        previous.map((d) =>
          d.id === draft.id ? { ...d, status: 'uploading', progress: 0, error: null } : d
        )
      );
      const controller = new AbortController();
      try {
        const { signedUrl, path } = await createSignedNoteUploadUrl(
          userId,
          noteId,
          draft.id,
          draft.file.name
        );
        if (controller.signal.aborted) return;
        await uploadWithProgress(
          signedUrl,
          draft.file,
          draft.info.mimeType,
          controller.signal,
          (percentage) =>
            setDrafts((previous) =>
              previous.map((d) =>
                d.id === draft.id ? { ...d, progress: percentage } : d
              )
            )
        );
        if (controller.signal.aborted) return;
        setDrafts((previous) =>
          previous.map((d) =>
            d.id === draft.id
              ? {
                  ...d,
                  status: 'uploaded',
                  progress: 100,
                  storagePath: path,
                  error: null,
                }
              : d
          )
        );
      } catch (cause: unknown) {
        if (controller.signal.aborted) return;
        setDrafts((previous) =>
          previous.map((d) =>
            d.id === draft.id
              ? {
                  ...d,
                  status: 'error',
                  progress: null,
                  error: copy(noteUploadErrorMessage(cause), noteUploadErrorMessage(cause)),
                }
              : d
          )
        );
      }
    }
  }, [drafts, userId, note?.id]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busyRef.current) return;
    if (drafts.some((d) => d.status === 'error')) return;
    const pendingUnuploaded = drafts.some(
      (d) => d.file && d.status !== 'uploaded' && d.status !== 'error'
    );
    if (pendingUnuploaded) {
      void uploadPending().then(() => {
        const stillPending = drafts.some(
          (d) => d.file && d.status !== 'uploaded' && d.status !== 'error'
        );
        if (!stillPending) commit();
      });
      return;
    }
    commit();
  };

  const commit = () => {
    const attachmentsDraft = drafts.map((d) => ({
      storagePath: d.storagePath ?? '',
      filename: d.file ? d.file.name : (d.originalFilename ?? d.storagePath?.split('/').pop() ?? d.id),
      mimeType: d.file ? d.info.mimeType : d.info.mimeType,
      byteSize: d.byteSize,
    }));
    const draft: NoteEditorSaveDraft = {
      title: title.trim(),
      content: content.trim(),
      subject,
      attachments: attachmentsDraft.filter((a) => a.storagePath),
    };
    void onSave(draft);
  };

  const validTitle = title.trim().length > 0 && title.trim().length <= 120;
  const validContent = content.length <= 100000;
  const withinCount = drafts.length <= MAX_NOTE_ATTACHMENTS;
  const withinTotal = totalSize <= MAX_NOTE_ATTACHMENT_TOTAL_BYTES;
  const canSave =
    validTitle && validContent && withinCount && withinTotal && !drafts.some((d) => d.status === 'error');

  return (
    <form onSubmit={handleSubmit} className="note-editor" aria-busy={busy || busyRef.current}>
        <div className="note-editor-paste-target" ref={pasteRef} tabIndex={-1} />
        <label className="pipeline-field">
          <span>{t('Judul catatan', 'Note title')}</span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={120}
            disabled={busy || busyRef.current}
            aria-label={t('Judul catatan', 'Note title')}
            required
          />
          {!validTitle && title.trim() && (
            <DataNotice error>{t('Judul harus antara 1 dan 120 karakter.', 'Title must be between 1 and 120 characters.')}</DataNotice>
          )}
        </label>

        <label className="pipeline-field">
          <span>{t('Mata pelajaran', 'Subject')}</span>
          <select
            value={subject}
            disabled={busy || busyRef.current}
            onChange={(event) => setSubject(event.target.value as MaterialSubject)}
          >
            {SUBJECTS.map((item) => (
              <option key={item.id} value={item.id}>{local(item.label)}</option>
            ))}
          </select>
        </label>

        <label className="pipeline-field note-editor-content-field">
          <span>{t('Isi catatan', 'Note content')}</span>
          <textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            maxLength={100000}
            rows={10}
            disabled={busy || busyRef.current}
            aria-label={t('Isi catatan', 'Note content')}
          />
          {!validContent && (
            <DataNotice error>{t('Isi terlalu panjang (maksimal 100.000 karakter).', 'Content is too long (maximum 100,000 characters).')}</DataNotice>
          )}
          <p className="form-hint">
            {t('Kosongkan isi jika catatan hanya berisi lampiran.', 'Leave content empty if the note only contains attachments.')}
          </p>
        </label>

        <fieldset className="note-editor-attachments" aria-label={t('Lampiran', 'Attachments')}>
          <legend>
            <Icon name="image" size={17} />
            <span>{t('Lampiran (screenshot, gambar, PDF, dan lain-lain)', 'Attachments (screenshots, images, PDF, etc.)')}</span>
            <span className="muted">({drafts.length}/{MAX_NOTE_ATTACHMENTS}, {formatFileSize(totalSize)} / 50 MiB)</span>
          </legend>
          <div
            className="note-editor-drop-zone"
            aria-disabled={busy || busyRef.current}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <div className="drop-actions">
              <button
                type="button"
                className="text-button"
                disabled={busy || busyRef.current || drafts.length >= MAX_NOTE_ATTACHMENTS}
                onClick={(event) => {
                  event.preventDefault();
                  fileInput.current?.click();
                }}
              >
                <Icon name="upload" size={18} />
                {drafts.length >= MAX_NOTE_ATTACHMENTS
                  ? t('Batas lampiran tercapai', 'Attachment limit reached')
                  : t('Pilih berkas', 'Choose files')}
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept=".pdf,.pptx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,.heic,.heif"
                hidden
                disabled={busy || busyRef.current || drafts.length >= MAX_NOTE_ATTACHMENTS}
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  void addFiles(files);
                }}
              />
              <p className="form-hint">
                {t('Seret berkas ke sini, tempel tangkapan layar, atau pilih berkas. Maksimal 15 MiB per berkas, 25 lampiran per catatan.', 'Drag files here, paste screenshots, or choose files. Max 15 MiB per file, 25 attachments per note.')}
              </p>
            </div>
          </div>

          <div className="note-editor-attachment-list">
            {drafts.length === 0 && <p className="muted">{t('Belum ada lampiran.', 'No attachments yet.')}</p>}
            {drafts.map((draft) => (
              <div key={draft.id} className={`note-editor-attachment ${draft.status}`}>
                <div className="note-editor-attachment-preview">
                  {draft.info.category === 'image' && draft.previewUrl ? (
                    <img src={draft.previewUrl} alt={draft.file?.name ?? ''} className="attachment-image" />
                  ) : (
                    <div className="attachment-icon">
                      <Icon name={draft.info.category === 'image' ? 'image' : 'file'} size={26} />
                    </div>
                  )}
                </div>
                <div className="note-editor-attachment-meta">
                  <div className="note-editor-attachment-name" title={draft.file?.name ?? draft.storagePath?.split('/').pop() ?? draft.id}>
                    {draft.file?.name ?? draft.storagePath?.split('/').pop() ?? draft.id}
                  </div>
                  <div className="note-editor-attachment-size">
                    {formatFileSize(draft.byteSize)} ·
                    {draft.info.category === 'image' ? t('Gambar', 'Image') : t('Dokumen', 'Document')}
                  </div>
                </div>
                <div className="note-editor-attachment-status">
                  {draft.status === 'uploading' && draft.progress != null && (
                    <>
                      <Progress value={draft.progress} label={t('Mengunggah', 'Uploading')} className="note-editor-progress" />
                      <span className="muted">{draft.progress}%</span>
                    </>
                  )}
                  {draft.status === 'error' && draft.error && <span className="error-chip">{local(draft.error)}</span>}
                  {draft.status === 'error' && (
                    <button type="button" className="text-button" onClick={() => retryAttachment(draft.id)}>
                      {t('Coba lagi', 'Retry')}
                    </button>
                  )}
                </div>
                <button type="button" className="icon-button" aria-label={t('Hapus lampiran', 'Remove attachment')} onClick={() => removeAttachment(draft.id)}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            ))}
          </div>

          {!withinCount && <DataNotice error>{t('Maksimal 25 lampiran per catatan.', 'Maximum 25 attachments per note.')}</DataNotice>}
          {!withinTotal && <DataNotice error>{t('Total lampiran melebihi 100 MiB.', 'Total attachments exceed 100 MiB.')}</DataNotice>}
        </fieldset>

        <div className="dialog-actions">
          <Button type="button" onClick={onClose}>
            {busy || busyRef.current ? t('Menunggu…', 'Waiting…') : t('Batal', 'Cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!canSave || busy || busyRef.current}
          >
            <Icon name={busy || busyRef.current ? 'clock' : 'check'} size={17} />
            {busy || busyRef.current ? t('Menyimpan…', 'Saving…') : editing ? t('Simpan perubahan', 'Save changes') : t('Simpan catatan', 'Save note')}
          </Button>
        </div>
      </form>
  );
}
