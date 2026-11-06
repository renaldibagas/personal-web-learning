import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.4";
import { DAILY_CAPS, type UsageKind } from "./config.ts";
import { HttpError } from "./http.ts";
import type { Material, SourceChunk } from "./types.ts";

export interface UsageReservation {
  allowed: boolean;
  used: number;
  limit: number;
  usage_date: string;
}

// The schema has five canonical subject values. Keep richer prompt subjects in JSON.
export function databaseSubject(subject: unknown): string {
  const value = typeof subject === "string"
    ? subject.toLowerCase().trim()
    : "other";
  if (/math|matematik|algebra|calculus|kalkulus|statisti/.test(value)) {
    return "math";
  }
  if (/cyber|security|keamanan/.test(value)) return "cybersecurity";
  if (/web|html|css/.test(value)) return "webdev";
  if (/program|coding|computer|komputer|informatik/.test(value)) {
    return "programming";
  }
  return "other";
}

export async function reserveUsage(
  db: SupabaseClient,
  userId: string,
  kind: UsageKind,
  units = 1,
): Promise<UsageReservation> {
  const { data, error } = await db.rpc("reserve_edge_usage", {
    p_user_id: userId,
    p_kind: kind,
    p_units: units,
    p_limit: DAILY_CAPS[kind],
  });
  // No read-then-write fallback: it would let concurrent requests exceed the cap.
  if (error || !data) {
    throw new HttpError(
      503,
      "usage_service_unavailable",
      "The atomic daily-usage service is unavailable. Apply the Edge Functions SQL contract.",
    );
  }
  const result = (Array.isArray(data) ? data[0] : data) as UsageReservation;
  if (!result || typeof result.allowed !== "boolean") {
    throw new HttpError(
      503,
      "usage_service_unavailable",
      "The daily-usage service returned an invalid response.",
    );
  }
  if (!result.allowed) {
    throw new HttpError(
      429,
      "daily_cap_exceeded",
      "Your daily limit has been reached. Limits reset at 00:00 UTC.",
      {
        kind,
        used: result.used,
        limit: result.limit,
        usage_date: result.usage_date,
      },
    );
  }
  return result;
}

export async function recordTokens(
  db: SupabaseClient,
  userId: string,
  inputTokens: number,
  outputTokens: number,
): Promise<void> {
  const { error } = await db.rpc("record_generation_tokens", {
    p_user_id: userId,
    p_input_tokens: Math.max(0, Math.floor(inputTokens)),
    p_output_tokens: Math.max(0, Math.floor(outputTokens)),
  });
  if (error) {
    throw new HttpError(
      503,
      "usage_service_unavailable",
      "Model token usage could not be recorded.",
    );
  }
}

export async function getOwnedMaterial(
  db: SupabaseClient,
  userId: string,
  materialId: string,
): Promise<Material> {
  const { data, error } = await db.from("materials").select("*").eq(
    "id",
    materialId,
  ).eq("user_id", userId).maybeSingle();
  if (error) {
    throw new HttpError(
      503,
      "database_unavailable",
      "The material could not be loaded.",
    );
  }
  if (!data) {
    throw new HttpError(
      404,
      "material_not_found",
      "The material was not found.",
    );
  }
  return data as Material;
}

export async function loadOwnedChunks(
  db: SupabaseClient,
  userId: string,
  materialId: string,
  ids?: string[],
): Promise<SourceChunk[]> {
  await getOwnedMaterial(db, userId, materialId);
  let query = db.from("chunks").select("*").eq("material_id", materialId).order(
    "created_at",
    { ascending: true },
  ).order("id", { ascending: true }).limit(601);
  if (ids?.length) query = query.in("id", ids);
  const { data, error } = await query;
  if (error) {
    throw new HttpError(
      503,
      "database_unavailable",
      "The source chunks could not be loaded.",
    );
  }
  if (!data?.length) {
    throw new HttpError(
      409,
      "material_not_processed",
      "Process the material before generating or asking questions.",
    );
  }
  if (ids && data.length !== new Set(ids).size) {
    throw new HttpError(
      400,
      "invalid_source_chunks",
      "Every source chunk must belong to this material.",
    );
  }
  if (data.length > 600) {
    throw new HttpError(
      413,
      "too_many_chunks",
      "Split this material before using AI.",
    );
  }
  return data.map((row, index) => {
    const provenance = (row.provenance && typeof row.provenance === "object"
      ? row.provenance
      : {}) as Record<string, unknown>;
    return {
      id: row.id as string,
      material_id: row.material_id as string,
      chunk_index: Number.isInteger(provenance.chunk_index)
        ? Number(provenance.chunk_index)
        : index,
      content: row.content as string,
      page_start: row.page_number as number | null,
      page_end: typeof provenance.page_end === "number"
        ? provenance.page_end
        : row.page_number as number | null,
      section: typeof provenance.section === "string"
        ? provenance.section
        : null,
      metadata: provenance.metadata as Record<string, unknown> | undefined,
    };
  }).sort((a, b) => a.chunk_index - b.chunk_index);
}

export async function findCachedMaterial(
  db: SupabaseClient,
  userId: string,
  hash: string,
): Promise<Material | null> {
  const { data, error } = await db.from("materials").select("*")
    .eq("user_id", userId).eq("metadata->>content_hash", hash)
    .eq("metadata->>extraction_version", "1").eq("status", "ready")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) {
    throw new HttpError(
      503,
      "database_unavailable",
      "The extraction cache could not be checked.",
    );
  }
  return data as Material | null;
}

export async function saveExtraction(
  db: SupabaseClient,
  userId: string,
  material: Record<string, unknown>,
  chunks: Record<string, unknown>[],
): Promise<Material> {
  // Material + chunks + ready status must commit atomically; never expose half an upload.
  const { data, error } = await db.rpc("save_material_extraction", {
    p_user_id: userId,
    p_material: {
      ...material,
      subject: databaseSubject(material.subject),
      metadata: {
        ...material.metadata as Record<string, unknown>,
        requested_subject: material.subject,
        storage_path: material.storage_path ?? null,
        source_url: material.source_url ?? null,
        mime_type: material.mime_type ?? null,
      },
    },
    p_chunks: chunks,
  });
  if (error?.message.includes("material_has_generated_items")) {
    throw new HttpError(
      409,
      "material_has_generated_items",
      "Upload changed sources as a new material so existing item citations stay intact.",
    );
  }
  if (error || !data) {
    throw new HttpError(
      503,
      "extraction_save_failed",
      "The extracted material could not be saved. Apply the Edge Functions SQL contract.",
    );
  }
  return (Array.isArray(data) ? data[0] : data) as Material;
}

export async function saveGeneratedItems(
  db: SupabaseClient,
  userId: string,
  materialId: string,
  items: Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  if (!items.length) return [];
  // The service-only RPC checks ownership again and always forces status=pending.
  const { data, error } = await db.rpc("save_generated_items", {
    p_user_id: userId,
    p_material_id: materialId,
    p_items: items.map((item) => ({
      ...item,
      requested_subject: item.subject,
      subject: databaseSubject(item.subject),
    })),
  });
  if (error?.message.includes("source_chunks_changed")) {
    throw new HttpError(
      409,
      "source_changed",
      "The source changed before saving. Start a new generation run.",
    );
  }
  if (error || !Array.isArray(data)) {
    throw new HttpError(
      503,
      "item_save_failed",
      "The reviewed items could not be saved. Apply the Edge Functions SQL contract.",
    );
  }
  return data as Record<string, unknown>[];
}
