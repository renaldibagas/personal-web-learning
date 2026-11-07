// Shared, dependency-free Storage upload helpers used by both the study-material
// upload dialog and the private note attachment flow. Never invokes Edge
// Functions or the Gemini pipeline: raw note attachments are stored as-is and
// stay private unless a note is explicitly published.
import { StorageApiError } from '@supabase/supabase-js';
import { supabase } from './supabase.ts';

// Mirror the materials allow-list so note attachments stay within the set of
// formats the app already handles safely. No SVG/HTML/executable/macro-enabled
// files are accepted.
export const NOTE_ACCEPTED_FILES =
  '.pdf,.pptx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,.heic,.heif';

export const MAX_NOTE_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_NOTE_ATTACHMENTS = 25;
export const MAX_NOTE_ATTACHMENT_TOTAL_BYTES = 100 * 1024 * 1024;

export type NoteFileInfo = {
  extension: string;
  mimeType: string;
  category: 'image' | 'document' | 'other';
};

const EXTENSION_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
};

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'heic', 'heif']);
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'pptx', 'txt', 'md', 'markdown']);

export function getNoteFileInfo(fileName: string): NoteFileInfo | null {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) return null;
  const extension = fileName.slice(dot + 1).toLowerCase();
  if (!NOTE_ACCEPTED_FILES.split(',').includes(`.${extension}`)) return null;
  const mimeType = EXTENSION_TO_MIME[extension] ?? 'application/octet-stream';
  const category: NoteFileInfo['category'] =
    IMAGE_EXTENSIONS.has(extension) ? 'image' : DOCUMENT_EXTENSIONS.has(extension) ? 'document' : 'other';
  return { extension, mimeType, category };
}

export function noteFileValidationError(file: File): string | null {
  const info = getNoteFileInfo(file.name);
  if (!info) {
    return 'Unsupported file format. Choose PDF, PPTX, TXT, MD, PNG, JPEG, WebP, HEIC, or HEIF.';
  }
  if (file.size === 0) {
    return 'This file is empty. Choose a file containing notes or attachments.';
  }
  if (file.size > MAX_NOTE_FILE_BYTES) {
    return 'The file exceeds 15 MiB. Choose a smaller file.';
  }
  if (file.name.length > 240) {
    return 'The filename is too long. Shorten it, then select the file again.';
  }
  return null;
}

// Sanitize a filename for Storage while keeping it human-readable.
export function sanitizeStorageFilename(fileName: string): string {
  return fileName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 200) || 'lampiran';
}

type StorageErrorLike = { code?: string; status?: number; message?: string };

function asStorageError(cause: unknown): StorageErrorLike {
  if (cause instanceof StorageApiError) {
    return { code: cause.statusCode, status: cause.status, message: cause.message };
  }
  const obj = cause && typeof cause === 'object' ? (cause as Record<string, unknown>) : null;
  if (!obj) return {};
  return {
    code: typeof obj.code === 'string' ? obj.code : undefined,
    status: typeof obj.status === 'number' ? obj.status : undefined,
    message: typeof obj.message === 'string' ? obj.message : undefined,
  };
}

export function noteUploadErrorMessage(cause: unknown): string {
  const status = asStorageError(cause).status;
  const code = asStorageError(cause).code;
  if (code === 'unauthorized' || status === 401 || status === 403) {
    return 'Sign in before uploading attachments. If your session expired, sign in again and reselect the file.';
  }
  if (status === 409 || ['409', 'Duplicate', 'ResourceAlreadyExists'].includes(code ?? '')) {
    return 'A file with this name already exists. Rename it, then select it again.';
  }
  if (code === 'file_too_large' || status === 413) {
    return 'The file is too large. Choose a file under 15 MiB.';
  }
  if (status === 503) {
    return 'Storage is unavailable. Try again later.';
  }
  return 'The attachment upload failed. Check your connection, then try again.';
}

// Signing uses the authenticated SDK/RLS. XHR supplies real byte progress
// without changing the shared Supabase client's fetch implementation or
// exposing secrets.
export function uploadWithProgress(
  signedUrl: string,
  file: File,
  mimeType: string,
  signal: AbortSignal,
  onProgress: (percentage: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(Object.assign(new Error('Upload cancelled.'), { code: 'aborted', status: 409 }));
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
        const detail = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : null;
        const code = typeof detail?.code === 'string' ? detail.code : typeof detail?.error === 'string' ? detail.error : 'storage_upload_failed';
        const err = new Error('The Storage upload failed.') as Error & { code?: string; status?: number };
        err.code = code;
        err.status = request.status;
        reject(err);
      }
    };
    request.onerror = request.ontimeout = () => {
      cleanup();
      reject(Object.assign(new Error('The Storage upload could not complete.'), { code: 'network_error' }));
    };
    request.onabort = () => {
      cleanup();
      reject(Object.assign(new Error('Upload cancelled.'), { code: 'aborted', status: 409 }));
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

export type SignedUpload = { signedUrl: string; path: string; token: string };

export async function createSignedNoteUploadUrl(
  userId: string,
  noteId: string,
  attachmentId: string,
  fileName: string,
): Promise<SignedUpload> {
  const storageFilename = sanitizeStorageFilename(fileName);
  const path = `${userId}/${noteId}/${attachmentId}.${storageFilename}`;
  const { data, error } = await supabase.storage
    .from('note-attachments')
    .createSignedUploadUrl(path, { upsert: false });
  if (error) throw error;
  if (!data) throw new Error('Storage did not return an upload URL.');
  return { signedUrl: data.signedUrl, path, token: data.token ?? '' };
}

export async function createNoteAttachmentDownloadUrl(storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from('note-attachments')
    .createSignedUrl(storagePath, 60);
  if (error) throw error;
  if (!data?.signedUrl) throw new Error('Storage did not return a download URL.');
  return data.signedUrl;
}
