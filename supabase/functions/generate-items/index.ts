import {
  chooseBatchChunks,
  sha256,
  sourceForPrompt,
  stableItemId,
} from "../_shared/chunks.ts";
import { LIMITS } from "../_shared/config.ts";
import {
  type ContinuationState,
  generationParametersSchema,
  openContinuation,
  sealContinuation,
} from "../_shared/continuation.ts";
import {
  getOwnedMaterial,
  loadOwnedChunks,
  reserveUsage,
  saveGeneratedItems,
} from "../_shared/db.ts";
import { GeminiClient } from "../_shared/gemini.ts";
import {
  generateReviewedBatch,
  type RejectedItem,
  type ReviewedItem,
} from "../_shared/generation.ts";
import { coverageReport, normalizedQuote } from "../_shared/grounding.ts";
import {
  HttpError,
  jsonResponse,
  parseJson,
  serve,
  z,
} from "../_shared/http.ts";
import { itemTypeSchema, languageSchema } from "../_shared/types.ts";

export const requestSchema = z.object({
  material_id: z.string().uuid().optional(),
  subject: z.string().trim().min(1).max(120).optional(),
  type: itemTypeSchema.optional(),
  quantity: z.number().int().min(1).max(LIMITS.quantity).optional(),
  language: languageSchema.optional(),
  continuation: z.string().min(1).max(LIMITS.continuationCharacters).optional(),
}).strict();

serve(async ({ request, db, userId, requestId }) => {
  const input = await parseJson(request, requestSchema);
  let state: ContinuationState;
  if (input.continuation) {
    state = await openContinuation(input.continuation, userId);
    for (
      const key of [
        "material_id",
        "subject",
        "type",
        "quantity",
        "language",
      ] as const
    ) {
      if (input[key] !== undefined && input[key] !== state.parameters[key]) {
        throw new HttpError(
          400,
          "continuation_mismatch",
          "Do not change generation parameters while continuing a run.",
        );
      }
    }
  } else {
    const parameters = generationParametersSchema.parse({
      ...input,
      quantity: input.quantity ?? 10,
      language: input.language ?? "id",
    });
    state = {
      version: 1,
      user_id: userId,
      run_id: crypto.randomUUID(),
      parameters,
      source_hash: "",
      offset: 0,
      saved_item_ids: [],
      rejected_count: 0,
      fingerprints: [],
      cited: {},
      topics: Object.create(null),
      expires_at: Date.now() + 30 * 60_000,
    };
  }
  state.topics = Object.assign(Object.create(null), state.topics);
  await getOwnedMaterial(db, userId, state.parameters.material_id);
  const chunks = await loadOwnedChunks(
    db,
    userId,
    state.parameters.material_id,
  );
  const sourceHash = await sha256(sourceForPrompt(chunks));
  if (state.source_hash && state.source_hash !== sourceHash) {
    throw new HttpError(
      409,
      "source_changed",
      "The material changed during generation. Start a new run.",
    );
  }
  state.source_hash = sourceHash;

  const model = new GeminiClient(db, userId);
  const deadline = Date.now() + LIMITS.generationDeadlineMs;
  const savedThisRequest: Record<string, unknown>[] = [];
  const rejections: RejectedItem[] = [];
  let unitsReserved = 0;
  let stopError: HttpError | null = null;
  const totalBatches = Math.ceil(
    state.parameters.quantity / LIMITS.generationBatch,
  );

  while (
    state.offset < state.parameters.quantity && deadline - Date.now() >= 55_000
  ) {
    const group: Array<{ offset: number; quantity: number }> = [];
    let nextOffset = state.offset;
    for (
      let i = 0;
      i < LIMITS.generationConcurrency &&
      nextOffset < state.parameters.quantity;
      i++
    ) {
      const quantity = Math.min(
        LIMITS.generationBatch,
        state.parameters.quantity - nextOffset,
      );
      group.push({ offset: nextOffset, quantity });
      nextOffset += quantity;
    }
    let reservationError: HttpError | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await reserveUsage(db, userId, "generation", nextOffset - state.offset);
        unitsReserved += nextOffset - state.offset;
        break;
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        const details = error.details as
          | { used?: number; limit?: number }
          | undefined;
        const available =
          typeof details?.used === "number" && typeof details.limit === "number"
            ? Math.max(0, details.limit - details.used)
            : 0;
        if (
          attempt === 0 && error.status === 429 && available > 0 &&
          available < nextOffset - state.offset
        ) {
          // Use the last few permitted units instead of stranding quota below batch size.
          group.length = 0;
          nextOffset = state.offset;
          for (
            let i = 0;
            i < LIMITS.generationConcurrency &&
            nextOffset - state.offset < available &&
            nextOffset < state.parameters.quantity;
            i++
          ) {
            const quantity = Math.min(
              LIMITS.generationBatch,
              available - (nextOffset - state.offset),
              state.parameters.quantity - nextOffset,
            );
            group.push({ offset: nextOffset, quantity });
            nextOffset += quantity;
          }
          continue;
        }
        reservationError = error;
        break;
      }
    }
    if (reservationError) {
      stopError = reservationError;
      break;
    }

    const results = await Promise.allSettled(
      group.map((batch) =>
        generateReviewedBatch(
          model,
          state.parameters,
          chooseBatchChunks(
            chunks,
            Math.floor(batch.offset / LIMITS.generationBatch),
            totalBatches,
          ),
          batch.quantity,
          batch.offset,
          deadline,
        )
      ),
    );
    const candidates: ReviewedItem[] = [];
    const groupRejections: RejectedItem[] = [];
    let completedBatches = 0;
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled") {
        completedBatches++;
        candidates.push(...result.value.accepted);
        groupRejections.push(...result.value.rejected);
      } else {
        const error = result.reason instanceof HttpError
          ? result.reason
          : new HttpError(
            502,
            "batch_failed",
            "A generation batch failed; no unchecked output was saved.",
          );
        stopError ??= error;
        const batch = group[index]!;
        for (let i = 0; i < batch.quantity; i++) {
          groupRejections.push({
            position: batch.offset + i,
            reasons: [error.message],
          });
        }
      }
    }
    // If infrastructure failed across the whole group, allow a retry of these positions.
    // Attempts still count against the daily cap; retrying never grants free model calls.
    if (!completedBatches) break;

    const fingerprints = new Set(state.fingerprints);
    const records: Record<string, unknown>[] = [];
    const retained: Array<
      { reviewed: ReviewedItem; fingerprint: string; id: string }
    > = [];
    for (const reviewed of candidates.sort((a, b) => a.position - b.position)) {
      const question = reviewed.item.type === "flashcard"
        ? reviewed.item.content.front
        : reviewed.item.content.question;
      const fingerprint = await sha256(
        normalizedQuote(question).toLocaleLowerCase(),
      );
      if (fingerprints.has(fingerprint)) {
        groupRejections.push({
          position: reviewed.position,
          reasons: ["Duplicate question filtered out."],
        });
        continue;
      }
      fingerprints.add(fingerprint);
      const id = await stableItemId(state.run_id, reviewed.position);
      records.push({
        id,
        material_id: state.parameters.material_id,
        type: reviewed.item.type,
        subject: state.parameters.subject,
        language: state.parameters.language,
        topic: reviewed.item.topic,
        content: reviewed.item.content,
        latex: reviewed.item.latex,
        provenance: reviewed.item.provenance,
        citations: reviewed.citations,
        math_evidence: reviewed.item.math_evidence ?? null,
        qa_report: reviewed.qa,
        generation_run_id: state.run_id,
        batch_position: reviewed.position,
        status: "pending",
      });
      retained.push({ reviewed, fingerprint, id });
    }
    let savedGroup: Record<string, unknown>[];
    try {
      const saved = await saveGeneratedItems(
        db,
        userId,
        state.parameters.material_id,
        records,
      );
      if (saved.length !== records.length) {
        throw new HttpError(
          503,
          "item_save_failed",
          "The database did not confirm every saved item.",
        );
      }
      savedGroup = saved;
      savedThisRequest.push(...saved);
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      stopError = error;
      break; // Keep the old offset so stable IDs make a retry duplicate-safe.
    }
    for (const { reviewed, id } of retained) {
      if (!state.saved_item_ids.includes(id)) state.saved_item_ids.push(id);
      const persisted = savedGroup.find((record) => record.id === id)!;
      // On a replay, the DB may return the original item rather than the new draft.
      // Coverage and duplicate fingerprints must describe what was actually saved.
      state.fingerprints.push(
        await sha256(
          normalizedQuote(String(persisted.question)).toLocaleLowerCase(),
        ),
      );
      const persistedCitations = persisted.citations as Array<
        { chunk_id: string }
      >;
      for (
        const citationId of new Set(
          persistedCitations.map((citation) => citation.chunk_id),
        )
      ) state.cited[citationId] = (state.cited[citationId] ?? 0) + 1;
      const topic = typeof persisted.topic === "string"
        ? persisted.topic
        : reviewed.item.topic;
      state.topics[topic] = (state.topics[topic] ?? 0) + 1;
    }
    rejections.push(...groupRejections);
    state.rejected_count += groupRejections.length;
    state.offset = nextOffset;
    if (stopError) break;
  }

  const complete = state.offset >= state.parameters.quantity;
  const continuation = complete ? null : await sealContinuation(state);
  return jsonResponse(
    {
      request_id: requestId,
      generation_run_id: state.run_id,
      material_id: state.parameters.material_id,
      status: "pending",
      human_approval_required: true,
      items: savedThisRequest,
      requested_quantity: state.parameters.quantity,
      complete,
      remaining_quantity: state.parameters.quantity - state.offset,
      continuation,
      saved_item_ids: state.saved_item_ids,
      coverage_report: coverageReport(chunks, state.cited, state.topics),
      qa_report: {
        attempted_count: state.offset,
        accepted_count: state.saved_item_ids.length,
        rejected_count: state.rejected_count,
        rejections,
      },
      usage: {
        generation_units_reserved: unitsReserved,
        ...model.usage,
        reset_timezone: "UTC",
      },
      ...(stopError
        ? {
          error: {
            code: stopError.code,
            message: stopError.message,
            details: stopError.details,
          },
        }
        : {}),
      warnings: [
        "AI-reviewed items remain pending until a human approves them.",
        ...(!complete
          ? [
            "POST {continuation} to continue this same run; large requests are deliberately bounded to fit Edge runtime limits.",
          ]
          : []),
        ...(state.rejected_count
          ? [
            "Rejected/failed slots are reported, not silently replaced with unsupported content.",
          ]
          : []),
      ],
    },
    stopError && !savedThisRequest.length ? stopError.status : 200,
    requestId,
  );
});
