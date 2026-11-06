import {
  createClient,
  type SupabaseClient,
} from "npm:@supabase/supabase-js@2.57.4";
import { z } from "npm:zod@3.24.4";
import { LIMITS } from "./config.ts";

export { z };

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export interface RequestContext {
  request: Request;
  db: SupabaseClient;
  userId: string;
  requestId: string;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};

export function jsonResponse(
  body: unknown,
  status = 200,
  requestId?: string,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      ...(requestId ? { "X-Request-Id": requestId } : {}),
      ...(status === 429
        ? { "Retry-After": secondsUntilTomorrow().toString() }
        : {}),
    },
  });
}

function secondsUntilTomorrow(): number {
  const now = new Date();
  const tomorrow = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
  );
  return Math.ceil((tomorrow - now.getTime()) / 1000);
}

export async function authenticate(
  request: Request,
): Promise<{ db: SupabaseClient; userId: string }> {
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)
    ?.[1];
  if (!token) {
    throw new HttpError(
      401,
      "unauthorized",
      "A Supabase access token is required.",
    );
  }

  // Supabase supplies these reserved secrets in the Edge runtime; no .env file is used.
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    throw new HttpError(
      503,
      "runtime_not_configured",
      "Supabase runtime credentials are unavailable.",
    );
  }
  const db = createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  // getUser verifies the token with Auth. Never trust a decoded JWT or a body user_id.
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) {
    throw new HttpError(
      401,
      "unauthorized",
      "The access token is invalid or expired.",
    );
  }
  return { db, userId: data.user.id };
}

export function serve(
  handler: (context: RequestContext) => Promise<unknown | Response>,
): void {
  Deno.serve(async (request) => {
    const requestId = crypto.randomUUID();
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    try {
      if (request.method !== "POST") {
        throw new HttpError(405, "method_not_allowed", "Use POST.");
      }
      const auth = await authenticate(request);
      const result = await handler({ request, ...auth, requestId });
      return result instanceof Response
        ? result
        : jsonResponse(result, 200, requestId);
    } catch (error) {
      if (error instanceof HttpError) {
        return jsonResponse(
          {
            error: {
              code: error.code,
              message: error.message,
              details: error.details,
            },
            request_id: requestId,
          },
          error.status,
          requestId,
        );
      }
      if (error instanceof z.ZodError) {
        return jsonResponse(
          {
            error: {
              code: "invalid_request",
              message: "The request failed validation.",
              details: error.issues.map(({ path, message }) => ({
                path,
                message,
              })),
            },
            request_id: requestId,
          },
          400,
          requestId,
        );
      }
      // Do not log model responses, passages, access tokens, database errors, or secrets.
      console.error(
        JSON.stringify({
          request_id: requestId,
          error: "unhandled_edge_error",
          name: error instanceof Error ? error.name : "unknown",
        }),
      );
      return jsonResponse(
        {
          error: {
            code: "internal_error",
            message: "The request could not be completed.",
          },
          request_id: requestId,
        },
        500,
        requestId,
      );
    }
  });
}

export async function readBody(
  request: Request,
  limit = LIMITS.requestBytes,
): Promise<Uint8Array> {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > limit) {
    throw new HttpError(413, "request_too_large", "The request is too large.");
  }
  if (!request.body) {
    throw new HttpError(400, "empty_request", "A request body is required.");
  }
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new HttpError(
          413,
          "request_too_large",
          "The request is too large.",
        );
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

export async function parseJson<T>(
  request: Request,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  limit = 1_000_000,
): Promise<T> {
  if (
    !request.headers.get("content-type")?.toLowerCase().includes(
      "application/json",
    )
  ) {
    throw new HttpError(
      415,
      "unsupported_content_type",
      "Use application/json.",
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await readBody(request, limit),
      ),
    );
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      400,
      "invalid_json",
      "The body must be valid UTF-8 JSON.",
    );
  }
  return schema.parse(value);
}
