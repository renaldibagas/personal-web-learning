// This module is imported only by Edge Functions, never by the Vite application.
// Configure the credential in Supabase Edge secrets; never store it in source.
export function getGeminiApiKey(): string {
  return Deno.env.get("GEMINI_API_KEY")?.trim() ?? "";
}

export const GEMINI_MODEL = "gemini-2.5-flash";
export const GEMINI_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta";

export const LIMITS = {
  requestBytes: 22 * 1024 * 1024,
  fileBytes: 15 * 1024 * 1024,
  extractedCharacters: 800_000,
  documentPages: 200,
  scannedPages: 16,
  chunks: 600,
  chunkCharacters: 2_400,
  chunkOverlap: 240,
  quantity: 500,
  generationBatch: 10,
  generationConcurrency: 3,
  contextCharacters: 45_000,
  modelTimeoutMs: 45_000,
  generationDeadlineMs: 110_000,
  continuationCharacters: 600_000,
  formulaCharacters: 4_000,
  formulas: 160,
} as const;

// The database RPC is service-role-only and accepts these server-chosen caps.
// Requests/units are consumed before work begins, including failed model attempts.
export const DAILY_CAPS = {
  generation: 500,
  upload: 25,
  answer: 100,
  math: 100,
  model_call: 200,
} as const;

export type UsageKind = keyof typeof DAILY_CAPS;
