import { FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';
import type { Json, MaterialType, Tables } from '../../supabase/types.ts';
import { copy, type Language, type Localized } from '../i18n.tsx';
import { supabase } from './supabase.ts';

export type EdgeError = {
  code: string;
  message: string;
  details?: unknown;
};

export class EdgeFunctionError extends Error {
  public readonly code: string;
  public readonly payload: unknown;
  public readonly status?: number;
  constructor(code: string, message: string, payload: unknown = null, status?: number) {
    super(message);
    this.name = 'EdgeFunctionError';
    this.code = code;
    this.payload = payload;
    this.status = status;
  }
}

export type GenerateItemsRequest = {
  material_id: string;
  subject: string;
  type: 'flashcard' | 'mcq' | 'math_explanation';
  quantity: number;
  language: Language;
} | { continuation: string };

export type GenerationResult = {
  material_id: string;
  generation_run_id: string;
  items: Tables<'items'>[];
  complete: boolean;
  continuation: string | null;
  requested_quantity: number;
  remaining_quantity: number;
  saved_item_ids: string[];
  human_approval_required: true;
  qa_report: {
    attempted_count: number;
    accepted_count: number;
    rejected_count: number;
  };
  coverage_report?: { coverage_percent?: number };
  error?: EdgeError;
};

export type AnswerAction = 'explain' | 'give_example' | 'simplify' | 'quiz_me';
export type AnswerCitation = {
  chunk_id: string;
  quote: string;
  material_id: string | null;
  page_start: number | null;
  page_end: number | null;
  section: string | null;
};

export type QaAnswerRequest = {
  passage: string;
  question: string;
  section?: string;
  material_id?: string;
  source_chunks?: (string | {
    content: string;
    section?: string;
    page_start?: number | null;
  })[];
  action: AnswerAction;
  language: Language;
  allow_beyond_notes: boolean;
};

export type QaAnswerResult = {
  answer: string;
  sections: {
    scope: 'from_source' | 'beyond_your_notes';
    label: string;
    text: string;
    citations: AnswerCitation[];
  }[];
  citations: AnswerCitation[];
  quiz: {
    question: string;
    answer: string;
    explanation: string;
    citations: AnswerCitation[];
  } | null;
  source_origin: 'stored_material' | 'user_provided';
  insufficient_source: boolean;
};

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

async function invoke<Result>(
  name: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Result> {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session) {
    throw new EdgeFunctionError('unauthorized', 'Sign in before using this function.');
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const { data, error } = await supabase.functions.invoke<Result>(name, {
    method: 'POST',
    body,
    headers: { Authorization: `Bearer ${session.access_token}` },
    signal,
    timeout: 120_000,
  });
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (!error && data !== null && data !== undefined) return data;

  let payload: unknown = data;
  let status: number | undefined;
  if (error instanceof FunctionsHttpError || error instanceof FunctionsRelayError) {
    status = (error.context as Response).status;
    try {
      payload = await error.context.clone().json();
    } catch {
      // Gateways can return non-JSON failures; never display their HTML in the UI.
    }
  }
  const detail = object(object(payload).error);
  throw new EdgeFunctionError(
    typeof detail.code === 'string' ? detail.code : status === 401 ? 'unauthorized' : 'function_unavailable',
    typeof detail.message === 'string' ? detail.message : 'The function could not be reached.',
    payload,
    status,
  );
}

function isGenerationResult(value: unknown): value is GenerationResult {
  const result = object(value);
  return typeof result.material_id === 'string'
    && typeof result.complete === 'boolean'
    && (result.continuation === null || typeof result.continuation === 'string')
    && Array.isArray(result.saved_item_ids)
    && Array.isArray(result.items)
    && typeof result.remaining_quantity === 'number'
    && typeof object(result.qa_report).accepted_count === 'number';
}

export async function generateItems(
  request: GenerateItemsRequest,
  signal?: AbortSignal,
): Promise<GenerationResult> {
  let result: unknown;
  try {
    result = await invoke<GenerationResult>('generate-items', request, signal);
  } catch (cause: unknown) {
    // A bounded run can return a continuation even with a non-2xx status.
    // Preserve it so retrying does not start a new run or lose partial saves.
    if (cause instanceof EdgeFunctionError && isGenerationResult(cause.payload)) {
      result = cause.payload;
    } else {
      throw cause;
    }
  }
  if (!isGenerationResult(result)) {
    throw new EdgeFunctionError('invalid_response', 'Invalid generation response.');
  }
  return result;
}

export async function qaAnswer(
  request: QaAnswerRequest,
  signal?: AbortSignal,
): Promise<QaAnswerResult> {
  const result = await invoke<QaAnswerResult>('qa-answer', request, signal);
  if (typeof result?.answer !== 'string' || !Array.isArray(result.sections)
    || result.sections.some((section) => typeof section.text !== 'string'
      || !Array.isArray(section.citations))) {
    throw new EdgeFunctionError('invalid_response', 'Invalid answer response.');
  }
  return result;
}

export type UploadFileType = Exclude<MaterialType, 'link'>;
export type MaterialProcessingStatus = 'uploaded' | 'processing' | 'ready' | 'failed';
export type GeneratedItemType = 'flashcard' | 'mcq' | 'math_explanation';
export type EdgeFunctionOptions = { signal?: AbortSignal };

export type SourceChunk = {
  id: string;
  material_id: string | null;
  chunk_index: number;
  content: string;
  page_start: number | null;
  page_end: number | null;
  section: string | null;
  metadata?: Record<string, Json | undefined>;
};

// The Edge Functions support SQL adds these fields to the base material schema.
export type ProcessedMaterial = Omit<Tables<'materials'>, 'type'> & {
  type: MaterialType | 'docx' | 'ppt';
  status: MaterialProcessingStatus;
  extracted_text: string | null;
  metadata: Record<string, Json | undefined>;
};

export type UploadProcessResponse = {
  material: ProcessedMaterial;
  chunks: SourceChunk[];
  cache_hit: boolean;
  warning?: string | null;
  warnings: string[];
  usage: { calls: number; input_tokens: number; output_tokens: number };
};

export type QaSourceChunk = {
  id?: string;
  chunk_id?: string;
  material_id?: string | null;
  content?: string;
  page_start?: number | null;
  page_end?: number | null;
  section?: string | null;
};

export type QaAnswerOptions = EdgeFunctionOptions & {
  materialId?: string;
  language?: Language;
  action?: AnswerAction;
  allowBeyondNotes?: boolean;
};

type FormulaCheck = { formula: string; valid: boolean; error?: string };

export type ValidateMathResponse = {
  valid: boolean | null;
  status: 'valid' | 'invalid' | 'inconclusive';
  katex_valid: boolean;
  formula_checks: (FormulaCheck & { corrected_formula: string | null })[];
  corrected_formula: string | null;
  corrections: {
    original_formula: string;
    corrected_formula: string;
    reason: string;
    validation: FormulaCheck;
  }[];
  corrected_answer: string | null;
  math: {
    independent_verdict: 'valid' | 'invalid' | 'inconclusive';
    independent_solution: string | null;
    reason: string;
    original_equations_preserved: boolean;
    proposed_validation: Record<string, Json>;
    independent_validation: Record<string, Json> | null;
  };
  validation_level: 'independent_llm_and_real_numeric_checks' | 'syntax_or_inconclusive_math';
  limitation: string;
  usage: { calls: number; input_tokens: number; output_tokens: number };
};

const FILE_FORMATS: Record<string, { type: UploadFileType; mimeType: string }> = {
  pdf: { type: 'pdf', mimeType: 'application/pdf' },
  pptx: {
    type: 'pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
  txt: { type: 'txt', mimeType: 'text/plain' },
  md: { type: 'md', mimeType: 'text/markdown' },
  markdown: { type: 'md', mimeType: 'text/markdown' },
  png: { type: 'image', mimeType: 'image/png' },
  jpg: { type: 'image', mimeType: 'image/jpeg' },
  jpeg: { type: 'image', mimeType: 'image/jpeg' },
  webp: { type: 'image', mimeType: 'image/webp' },
  heic: { type: 'image', mimeType: 'image/heic' },
  heif: { type: 'image', mimeType: 'image/heif' },
};

export function getUploadFileInfo(filename: string) {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  return Object.prototype.hasOwnProperty.call(FILE_FORMATS, extension)
    ? FILE_FORMATS[extension]
    : null;
}

function edgeSubject(subject: string): string {
  // UI subject IDs differ from the canonical database/prompt subject names.
  const aliases: Record<string, string> = {
    code: 'programming', security: 'cybersecurity', web: 'webdev',
  };
  const value = subject.trim();
  return Object.prototype.hasOwnProperty.call(aliases, value.toLowerCase())
    ? aliases[value.toLowerCase()]
    : value;
}

export async function callUploadProcess(
  storagePath: string,
  subject: string,
  type: UploadFileType,
  options: EdgeFunctionOptions & { filename?: string } = {},
): Promise<UploadProcessResponse> {
  const filename = options.filename ?? storagePath.split('/').pop() ?? '';
  const fileInfo = getUploadFileInfo(filename);
  if (!fileInfo || fileInfo.type !== type) {
    throw new EdgeFunctionError('unsupported_file', 'The filename and file type must describe a supported file.', null, 415);
  }
  // upload-process uses a strict schema: file type is supplied as mime_type, not type.
  return invoke<UploadProcessResponse>('upload-process', {
    storage_path: storagePath,
    filename,
    mime_type: fileInfo.mimeType,
    subject: edgeSubject(subject),
    title: filename.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim() || filename,
  }, options.signal);
}

export function callGenerateItems(
  materialId: string,
  subject: string,
  type: GeneratedItemType,
  quantity: number,
  language: Language,
  options: EdgeFunctionOptions & { continuation?: string } = {},
): Promise<GenerationResult> {
  return generateItems(options.continuation
    ? { continuation: options.continuation }
    : { material_id: materialId, subject: edgeSubject(subject), type, quantity, language }, options.signal);
}

export async function callQaAnswer(
  passage: string,
  question: string,
  section: string,
  sourceChunks: readonly (string | QaSourceChunk)[],
  options: QaAnswerOptions = {},
): Promise<QaAnswerResult> {
  const materialIds = new Set(sourceChunks.flatMap((chunk) =>
    typeof chunk !== 'string' && chunk.material_id ? [chunk.material_id] : [],
  ));
  const materialId = options.materialId ?? [...materialIds][0];
  if (materialIds.size > 1 || (materialId && [...materialIds].some((id) => id !== materialId))) {
    throw new EdgeFunctionError('invalid_source_chunks', 'All source chunks must belong to the same material.');
  }
  const references = sourceChunks.map((chunk) => {
    if (typeof chunk === 'string') return chunk;
    const id = chunk.id ?? chunk.chunk_id;
    if (chunk.material_id !== null && id) return id;
    if (!chunk.content) {
      throw new EdgeFunctionError('invalid_source_chunks', 'A source chunk needs content or a stored chunk ID.');
    }
    // Ad-hoc content must not impersonate a stored source chunk.
    return { content: chunk.content, section: chunk.section ?? undefined, page_start: chunk.page_start };
  });
  if (!materialId && references.some((chunk) => typeof chunk === 'string')) {
    throw new EdgeFunctionError('material_id_required', 'Pass source chunks with material_id, or supply options.materialId for stored chunk IDs.');
  }
  return qaAnswer({
    passage,
    question,
    section,
    source_chunks: references,
    ...(materialId ? { material_id: materialId } : {}),
    language: options.language ?? 'id',
    action: options.action ?? 'explain',
    allow_beyond_notes: options.allowBeyondNotes ?? true,
  }, options.signal);
}

export function callValidateMath(
  formula: string,
  options: EdgeFunctionOptions & { language?: Language } = {},
): Promise<ValidateMathResponse> {
  return invoke<ValidateMathResponse>('validate-math', {
    formula,
    language: options.language ?? 'id',
  }, options.signal);
}

export function edgeErrorMessage(cause: unknown): Localized {
  const code = cause instanceof EdgeFunctionError
    ? cause.code
    : typeof object(cause).code === 'string' ? object(cause).code : '';
  switch (code) {
    case 'unauthorized':
    case 'invalid_token':
      return copy('Sesi masukmu berakhir. Masuk kembali untuk melanjutkan.', 'Your session has ended. Sign in again to continue.');
    case 'daily_cap_exceeded':
      return copy('Batas harian tercapai. Coba lagi setelah pukul 00.00 UTC.', 'Your daily limit has been reached. Try again after 00:00 UTC.');
    case 'material_not_processed':
      return copy('Materi belum diproses. Selesaikan pemrosesan materi terlebih dahulu.', 'This material has not been processed. Finish processing it first.');
    case 'source_changed':
    case 'continuation_expired':
    case 'invalid_continuation':
      return copy('Proses ini tidak dapat dilanjutkan. Mulai pembuatan latihan yang baru.', 'This run cannot be continued. Start a new generation run.');
    case 'answer_failed_review':
    case 'ungrounded_answer':
      return copy('Jawaban belum lolos pemeriksaan sumber. Coba pertanyaan yang lebih spesifik.', 'The answer did not pass its source review. Try a more focused question.');
    case 'usage_service_unavailable':
    case 'item_save_failed':
      return copy('Layanan belum siap. Pastikan skema pendukung Edge Functions sudah diterapkan.', 'The service is not ready. Make sure the Edge Functions support schema has been applied.');
    default:
      return copy('Permintaan belum berhasil. Periksa koneksimu, lalu coba lagi.', 'The request was unsuccessful. Check your connection, then try again.');
  }
}
