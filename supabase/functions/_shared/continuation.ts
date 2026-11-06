import { LIMITS } from "./config.ts";
import { HttpError, z } from "./http.ts";
import { itemTypeSchema, languageSchema } from "./types.ts";

export const generationParametersSchema = z.object({
  material_id: z.string().uuid(),
  subject: z.string().trim().min(1).max(120),
  type: itemTypeSchema,
  quantity: z.number().int().min(1).max(LIMITS.quantity),
  language: languageSchema,
}).strict();

export const continuationStateSchema = z.object({
  version: z.literal(1),
  user_id: z.string().uuid(),
  run_id: z.string().uuid(),
  parameters: generationParametersSchema,
  source_hash: z.string().length(64),
  offset: z.number().int().min(0).max(LIMITS.quantity),
  saved_item_ids: z.array(z.string().uuid()).max(LIMITS.quantity),
  rejected_count: z.number().int().min(0).max(LIMITS.quantity),
  fingerprints: z.array(z.string().length(64)).max(LIMITS.quantity),
  cited: z.record(z.number().int().min(0).max(LIMITS.quantity)),
  topics: z.record(z.number().int().min(0).max(LIMITS.quantity)),
  expires_at: z.number().int().positive(),
}).strict();

export type ContinuationState = z.infer<typeof continuationStateSchema>;

function encode(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decode(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

async function signingKey(secret?: string): Promise<CryptoKey> {
  const key = secret ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) {
    throw new HttpError(
      503,
      "runtime_not_configured",
      "Continuation signing is unavailable.",
    );
  }
  return await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function sealContinuation(
  state: ContinuationState,
  secret?: string,
): Promise<string> {
  const payload = new TextEncoder().encode(
    JSON.stringify(continuationStateSchema.parse(state)),
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", await signingKey(secret), payload),
  );
  return `${encode(payload)}.${encode(signature)}`;
}

export async function openContinuation(
  token: string,
  userId: string,
  secret?: string,
): Promise<ContinuationState> {
  if (token.length > LIMITS.continuationCharacters) {
    throw new HttpError(
      400,
      "invalid_continuation",
      "The continuation token is too large.",
    );
  }
  try {
    const pieces = token.split(".");
    if (pieces.length !== 2) throw new Error("Malformed token.");
    const payload = decode(pieces[0]!);
    const signature = decode(pieces[1]!);
    if (
      signature.length !== 32 ||
      !await crypto.subtle.verify(
        "HMAC",
        await signingKey(secret),
        signature as BufferSource,
        payload as BufferSource,
      )
    ) throw new Error("Invalid signature.");
    const state = continuationStateSchema.parse(
      JSON.parse(new TextDecoder().decode(payload)),
    );
    if (
      state.user_id !== userId || state.expires_at < Date.now() ||
      state.offset > state.parameters.quantity
    ) throw new Error("Expired or mismatched token.");
    return state;
  } catch (error) {
    if (error instanceof HttpError && error.status === 503) throw error;
    throw new HttpError(
      400,
      "invalid_continuation",
      "The continuation token is invalid, expired, or belongs to another user.",
    );
  }
}
