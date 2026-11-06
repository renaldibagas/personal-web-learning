import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { StorageApiError } from '@supabase/supabase-js';
import { subjects, type Material, type SubjectId } from '../data';
import { copy, useI18n, type Localized } from '../i18n';
import { getCurrentUser } from '../lib/auth';
import {
  callUploadProcess,
  EdgeFunctionError,
  getUploadFileInfo,
  type MaterialProcessingStatus,
  type UploadFileType,
} from '../lib/edge-functions';
import { supabase } from '../lib/supabase';
import { Button, Dialog, Icon } from '../ui';
import './UploadDialog.css';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ACCEPTED_FILES = '.pdf,.pptx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,.heic,.heif';

type UploadStatus = 'idle' | 'uploading' | MaterialProcessingStatus;
type UploadedFile = {
  path: string;
  filename: string;
  type: UploadFileType;
  userId: string;
};

const STATUS_COPY: Record<UploadStatus, Localized> = {
  idle: copy('Pilih berkas untuk mulai.', 'Choose a file to begin.'),
  uploading: copy('Mengunggah berkas…', 'Uploading your file…'),
  uploaded: copy('Berkas diunggah. Siap diproses.', 'File uploaded. Ready to process.'),
  processing: copy('Mengekstrak isi materi…', 'Extracting the material text…'),
  ready: copy('Materi siap. Periksa pratinjaunya.', 'Material ready. Review the preview.'),
  failed: copy('Materi belum siap.', 'Material is not ready.'),
};

function fileValidationError(file: File): Localized | null {
  if (!getUploadFileInfo(file.name)) {
    return copy(
      'Format berkas tidak didukung. Pilih PDF, PPTX, TXT, MD, PNG, JPEG, WebP, HEIC, atau HEIF.',
      'Unsupported file format. Choose PDF, PPTX, TXT, MD, PNG, JPEG, WebP, HEIC, or HEIF.',
    );
  }
  if (file.size === 0) {
    return copy('Berkas ini kosong. Pilih berkas yang berisi materi.', 'This file is empty. Choose a file containing study material.');
  }
  if (file.size > MAX_FILE_BYTES) {
    return copy('Ukuran berkas melebihi 15 MiB. Pilih berkas yang lebih kecil.', 'The file exceeds 15 MiB. Choose a smaller file.');
  }
  if (file.name.length > 240) {
    return copy('Nama berkas terlalu panjang. Persingkat namanya, lalu pilih lagi.', 'The filename is too long. Shorten it, then select the file again.');
  }
  return null;
}

function pipelineError(cause: unknown, stage: 'uploading' | 'processing'): Localized {
  const status = cause instanceof EdgeFunctionError || cause instanceof StorageApiError
    ? cause.status
    : undefined;
  const code = cause instanceof EdgeFunctionError
    ? cause.code
    : cause instanceof StorageApiError ? cause.statusCode : '';
  if (code === 'unauthorized' || status === 401 || status === 403) {
    return copy(
      'Masuk ke akunmu sebelum mengunggah atau memproses materi. Jika sesi berakhir, masuk lagi dan pilih ulang berkasnya.',
      'Sign in before uploading or processing material. If your session expired, sign in again and reselect the file.',
    );
  }
  if (stage === 'uploading' && (status === 409 || ['409', 'Duplicate', 'ResourceAlreadyExists'].includes(code))) {
    return copy(
      'Berkas dengan nama ini sudah ada. Ubah nama berkas, lalu pilih lagi agar materi lama tidak tertimpa.',
      'A file with this name already exists. Rename it and select it again to avoid overwriting earlier material.',
    );
  }
  if (code === 'daily_cap_exceeded' || status === 429) {
    return copy('Batas harian tercapai. Coba lagi setelah pukul 00.00 UTC.', 'Your daily limit has been reached. Try again after 00:00 UTC.');
  }
  if (code === 'file_too_large' || status === 413) {
    return copy(
      'Materi melampaui batas ukuran atau jumlah halaman. Pecah menjadi beberapa berkas yang lebih kecil, lalu pilih lagi.',
      'The material exceeds the size or page limit. Split it into smaller files, then select one again.',
    );
  }
  if (code === 'unsupported_file' || code === 'extraction_failed' || status === 415 || status === 422) {
    return copy(
      'Isi berkas belum dapat dibaca. Coba ekspor ulang ke PDF, PPTX, atau teks, lalu pilih berkasnya lagi.',
      'The file contents could not be read. Re-export to PDF, PPTX, or text, then select the file again.',
    );
  }
  if (status === 503) {
    return copy('Layanan pemrosesan belum tersedia. Coba lagi nanti.', 'The processing service is unavailable. Try again later.');
  }
  if (code === 'invalid_response') {
    return copy('Server belum mengembalikan materi yang siap. Coba proses lagi.', 'The server did not return a ready material. Try processing again.');
  }
  return stage === 'uploading'
    ? copy('Unggahan belum berhasil. Periksa koneksimu, lalu coba lagi.', 'The upload failed. Check your connection, then try again.')
    : copy('Pemrosesan belum berhasil. Berkas tetap tersimpan secara privat. Periksa koneksimu, lalu coba proses lagi.', 'Processing failed. Your file is still stored privately. Check your connection, then retry processing.');
}

// Signing uses the authenticated SDK/RLS. XHR supplies real byte progress without
// changing the shared Supabase client's fetch implementation or exposing secrets.
function uploadWithProgress(
  signedUrl: string,
  file: File,
  mimeType: string,
  signal: AbortSignal,
  onProgress: (percentage: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Upload cancelled.', 'AbortError'));
      return;
    }
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const cleanup = () => signal.removeEventListener('abort', abort);
    request.open('PUT', signedUrl);
    request.setRequestHeader('Content-Type', mimeType);
    request.setRequestHeader('Cache-Control', 'max-age=3600');
    request.setRequestHeader('x-upsert', 'false');
    request.timeout = 120_000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0 && !signal.aborted) {
        onProgress(Math.min(100, Math.round(event.loaded / event.total * 100)));
      }
    };
    request.onload = () => {
      cleanup();
      if (request.status >= 200 && request.status < 300) {
        resolve();
      } else {
        let payload: unknown = null;
        try {
          payload = JSON.parse(request.responseText) as unknown;
        } catch {
          // Storage gateways can return plain text instead of a structured error.
        }
        const detail = typeof payload === 'object' && payload !== null
          ? payload as Record<string, unknown>
          : null;
        const code = typeof detail?.code === 'string'
          ? detail.code
          : typeof detail?.error === 'string' ? detail.error : 'storage_upload_failed';
        reject(new EdgeFunctionError(code, 'The Storage upload failed.', payload, request.status));
      }
    };
    request.onerror = request.ontimeout = () => {
      cleanup();
      reject(new EdgeFunctionError('network_error', 'The Storage upload could not complete.'));
    };
    request.onabort = () => {
      cleanup();
      reject(new DOMException('Upload cancelled.', 'AbortError'));
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      request.send(file);
    } catch (cause: unknown) {
      cleanup();
      reject(cause);
    }
  });
}

export default function UploadDialog({
  onClose,
  onAdd,
  onContinue,
}: {
  onClose: () => void;
  onAdd: (material: Material) => void;
  onContinue: (material: Material, destination: 'notes' | 'study') => void;
}) {
  const { t, local, number } = useI18n();
  const hintId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [subject, setSubject] = useState<SubjectId>('math');
  const [status, setStatus] = useState<UploadStatus>('idle');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadedFile, setUploadedFile] = useState<UploadedFile | null>(null);
  const [readyMaterial, setReadyMaterial] = useState<Material | null>(null);
  const [error, setError] = useState<Localized | null>(null);
  const operationRef = useRef<AbortController | null>(null);
  const busy = status === 'uploading' || status === 'processing';

  useEffect(() => () => operationRef.current?.abort(), []);

  const close = () => {
    operationRef.current?.abort();
    onClose();
  };

  const uploadFile = async (selectedFile: File) => {
    if (operationRef.current) return;
    setFile(selectedFile);
    setUploadedFile(null);
    setReadyMaterial(null);
    setUploadProgress(null);
    setError(null);
    const validationError = fileValidationError(selectedFile);
    if (validationError) {
      setStatus('failed');
      setError(validationError);
      return;
    }

    const controller = new AbortController();
    operationRef.current = controller;
    setStatus('uploading');
    try {
      const { data, error: authError } = await getCurrentUser();
      if (controller.signal.aborted) return;
      if (authError || !data.user) {
        throw new EdgeFunctionError('unauthorized', 'Sign in to upload material.', null, 401);
      }
      const fileInfo = getUploadFileInfo(selectedFile.name)!;
      // Keep one filename segment; normalize unsafe URL/path characters for Storage.
      const storageFilename = selectedFile.name.normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9._ -]/g, '_')
        .trim();
      const path = `${data.user.id}/${storageFilename}`;
      const { data: signedUpload, error: signingError } = await supabase.storage
        .from('materials')
        .createSignedUploadUrl(path, { upsert: false });
      if (controller.signal.aborted) return;
      if (signingError) throw signingError;
      if (!signedUpload) {
        throw new EdgeFunctionError('storage_upload_failed', 'Storage did not return an upload URL.');
      }
      setUploadProgress(0);
      await uploadWithProgress(
        signedUpload.signedUrl,
        selectedFile,
        fileInfo.mimeType,
        controller.signal,
        setUploadProgress,
      );
      if (controller.signal.aborted) return;
      setUploadedFile({ path, filename: selectedFile.name, type: fileInfo.type, userId: data.user.id });
      setUploadProgress(100);
      setStatus('uploaded');
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      setError(pipelineError(cause, 'uploading'));
      setStatus('failed');
    } finally {
      if (operationRef.current === controller) operationRef.current = null;
    }
  };

  const processFile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (operationRef.current || readyMaterial) return;
    if (!uploadedFile) {
      if (file && !fileValidationError(file)) await uploadFile(file);
      return;
    }

    const controller = new AbortController();
    operationRef.current = controller;
    setError(null);
    setStatus('processing');
    try {
      const { data, error: authError } = await getCurrentUser();
      if (controller.signal.aborted) return;
      if (authError || data.user?.id !== uploadedFile.userId) {
        throw new EdgeFunctionError('unauthorized', 'The upload belongs to a different or expired session.', null, 401);
      }
      const result = await callUploadProcess(uploadedFile.path, subject, uploadedFile.type, {
        filename: uploadedFile.filename,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const material = result.material;
      if (!material || material.status !== 'ready' || typeof material.extracted_text !== 'string'
        || !material.extracted_text.trim() || !material.id || material.user_id !== uploadedFile.userId) {
        throw new EdgeFunctionError('invalid_response', 'The server did not return a ready material.');
      }
      // Do not publish a result into a newly signed-in account after a long request.
      const { data: sessionData } = await supabase.auth.getSession();
      if (controller.signal.aborted) return;
      if (sessionData.session?.user.id !== uploadedFile.userId) {
        throw new EdgeFunctionError('unauthorized', 'The sign-in session changed during processing.', null, 401);
      }
      const subjectIds: Record<string, SubjectId> = {
        math: 'math', programming: 'code', cybersecurity: 'security', webdev: 'web',
      };
      const preview = material.extracted_text.slice(0, 500);
      const localMaterial: Material = {
        id: material.id,
        filename: material.filename,
        title: copy(material.title, material.title),
        subject: subjectIds[material.subject] ?? subject,
        pages: material.pages,
        type: material.type.toUpperCase(),
        opened: copy('Baru ditambahkan', 'Just added'),
        excerpt: copy(preview, preview),
      };
      setReadyMaterial(localMaterial);
      setStatus('ready');
      onAdd(localMaterial);
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      setError(pipelineError(cause, 'processing'));
      setStatus('failed');
    } finally {
      if (operationRef.current === controller) operationRef.current = null;
    }
  };

  const steps = [
    { label: t('Diunggah', 'Uploaded'), complete: !!uploadedFile, active: status === 'uploading' },
    { label: t('Diproses', 'Processing'), complete: status === 'ready', active: status === 'processing' },
    { label: t('Siap', 'Ready'), complete: status === 'ready', active: status === 'ready' },
  ];
  const canSubmit = !busy && !readyMaterial && (!!uploadedFile || (status === 'failed' && !!file && !fileValidationError(file)));
  const submitLabel = status === 'uploading'
    ? t('Mengunggah…', 'Uploading…')
    : status === 'processing'
      ? t('Memproses…', 'Processing…')
      : status === 'failed' && !uploadedFile
        ? t('Coba unggah lagi', 'Retry upload')
        : status === 'failed'
          ? t('Coba proses lagi', 'Retry processing')
          : t('Proses materi', 'Process material');

  return (
    <Dialog
      title={t('Taruh bahan belajarmu di sini.', 'Bring your study materials.')}
      eyebrow={t('TAMBAH MATERI', 'ADD MATERIAL')}
      onClose={close}
    >
      <form onSubmit={(event) => void processFile(event)} className="upload-form upload-pipeline" aria-busy={busy}>
        <p className="muted">
          {t('Pilih berkas untuk mengunggahnya. Setelah itu, pilih mata kuliah dan proses materinya.', 'Select a file to upload it. Then choose its subject and process the material.')}
        </p>
        <label className={`upload-zone ${file ? 'has-file' : ''}`} aria-disabled={busy}>
          <Icon name={file ? 'file' : 'upload'} size={28} />
          <strong>{file ? file.name : t('Pilih berkas dari perangkat', 'Choose a file from your device')}</strong>
          <span>PDF, PPTX, TXT, MD · PNG, JPEG, WebP, HEIC, HEIF</span>
          {file && <span>{file.size < 1024 * 1024
            ? `${number(Math.ceil(file.size / 1024))} KiB`
            : `${number(Math.round(file.size / (1024 * 1024) * 100) / 100)} MiB`}</span>}
          <input
            type="file"
            accept={ACCEPTED_FILES}
            disabled={busy}
            aria-describedby={hintId}
            aria-label={t('Pilih berkas materi', 'Choose a study material file')}
            onChange={(event) => {
              const selectedFile = event.target.files?.[0];
              event.target.value = '';
              if (selectedFile) void uploadFile(selectedFile);
            }}
          />
        </label>
        <label className="field-label">
          {t('Mata kuliah', 'Subject')}
          <select value={subject} disabled={busy || !!readyMaterial} onChange={(event) => setSubject(event.target.value as SubjectId)}>
            {subjects.map((item) => <option key={item.id} value={item.id}>{local(item.name)}</option>)}
          </select>
        </label>
        <p className="form-hint" id={hintId}>
          <Icon name="info" size={15} />
          {status === 'processing'
            ? t('Berkas sudah tersimpan secara privat. Jika panel ditutup, pemrosesan di server mungkin tetap berjalan.', 'Your file is stored privately. If you close this panel, server processing may continue.')
            : t('Berkas disimpan secara privat di akunmu. Batas ukuran berkas: 15 MiB.', 'Files are stored privately in your account. File size limit: 15 MiB.')}
        </p>
        {status !== 'idle' && (
          <div className="upload-pipeline-feedback">
            <ol className="upload-pipeline-steps" aria-label={t('Tahapan pemrosesan materi', 'Material processing stages')}>
              {steps.map((step, index) => (
                <li key={index} className={step.complete ? 'is-complete' : step.active ? 'is-active' : ''} aria-current={step.active ? 'step' : undefined}>
                  <span className="upload-step-number" aria-hidden="true">{step.complete ? <Icon name="check" size={14} /> : index + 1}</span>
                  <span>{step.label}</span>
                </li>
              ))}
            </ol>
            <p className="upload-pipeline-status" role="status" aria-live="polite" aria-atomic="true">
              <Icon name={status === 'ready' ? 'check' : status === 'failed' ? 'info' : 'clock'} size={16} />
              {local(STATUS_COPY[status])}
            </p>
            {(status === 'uploading' || status === 'uploaded' || status === 'processing') && (
              <div className="upload-pipeline-progress">
                <div>
                  <span>{status === 'processing' ? t('Ekstraksi teks', 'Text extraction') : t('Unggahan berkas', 'File upload')}</span>
                  <span>{status === 'processing'
                    ? t('Sedang diproses…', 'Processing…')
                    : uploadProgress === null ? t('Menyiapkan…', 'Preparing…') : `${number(uploadProgress)}%`}</span>
                </div>
                <progress
                  max={100}
                  value={status === 'processing' ? undefined : uploadProgress ?? undefined}
                  aria-label={status === 'processing' ? t('Pemrosesan materi', 'Material processing') : t('Progres unggahan', 'Upload progress')}
                />
              </div>
            )}
          </div>
        )}
        {error && <p className="upload-pipeline-error" role="alert"><Icon name="info" size={17} /><span>{local(error)}</span></p>}
        {readyMaterial && (
          <section className="upload-extracted-preview" aria-label={t('Pratinjau hasil ekstraksi', 'Extraction preview')}>
            <h3>{t('Sekilas isi materi', 'Inside this material')}</h3>
            <p className="muted">{t('500 karakter pertama dari teks yang diekstrak.', 'The first 500 characters of the extracted text.')}</p>
            <p className="upload-extracted-text">{local(readyMaterial.excerpt)}</p>
            <p className="form-hint">{t('Periksa hasil ekstraksi dengan berkas asli, terutama jika materi berupa gambar atau PDF hasil pemindaian.', 'Check the extraction against the original file, especially for images or scanned PDFs.')}</p>
          </section>
        )}
        <div className="dialog-actions">
          {readyMaterial ? (
            <>
              <Button type="button" onClick={() => onContinue(readyMaterial, 'notes')}><Icon name="book" size={17} />{t('Buka catatan', 'Open notes')}</Button>
              <Button type="button" variant="primary" onClick={() => onContinue(readyMaterial, 'study')}>{t('Mulai latihan', 'Start studying')}<Icon name="arrow" size={17} /></Button>
            </>
          ) : (
            <>
              <Button type="button" onClick={close}>{status === 'uploading' ? t('Batalkan', 'Cancel') : t('Tutup panel', 'Close panel')}</Button>
              <Button type="submit" variant="primary" disabled={!canSubmit}>{submitLabel}<Icon name={busy ? 'clock' : 'arrow'} size={17} /></Button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}
