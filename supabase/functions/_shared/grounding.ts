import { HttpError } from "./http.ts";
import type { Citation, GeneratedItem, SourceChunk } from "./types.ts";

export function normalizedQuote(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

export function groundCitations(
  inputs: Array<{ chunk_id: string; quote: string }>,
  chunks: SourceChunk[],
): Citation[] {
  const sources = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  return inputs.map((citation) => {
    const chunk = sources.get(citation.chunk_id);
    if (
      !chunk ||
      !normalizedQuote(chunk.content).includes(normalizedQuote(citation.quote))
    ) {
      throw new HttpError(
        422,
        "ungrounded_citation",
        "A citation did not match an exact quote in the supplied source chunks.",
      );
    }
    // Page and section labels come from server-loaded provenance, not model output.
    return {
      ...citation,
      material_id: chunk.material_id,
      page_start: chunk.page_start,
      page_end: chunk.page_end,
      section: chunk.section,
    };
  });
}

export function validateMcq(item: GeneratedItem): string[] {
  if (item.type !== "mcq") return [];
  const issues: string[] = [];
  const options = item.content.options;
  if (new Set(options.map((option) => option.id)).size !== 4) {
    issues.push("MCQ option IDs must be unique A–D.");
  }
  if (
    new Set(
      options.map((option) => normalizedQuote(option.text).toLocaleLowerCase()),
    ).size !== 4
  ) issues.push("MCQ options must have distinct text.");
  const correct = options.find((option) =>
    option.id === item.content.correct_option
  );
  if (!correct || correct.misconception !== null) {
    issues.push("Exactly one correct option must have a null misconception.");
  }
  const distractors = options.filter((option) =>
    option.id !== item.content.correct_option
  );
  const generic =
    /^(?:wrong(?: answer)?|incorrect(?: answer)?|distractor|random|none|not correct|jawaban salah|salah)$/i;
  if (
    distractors.some((option) =>
      !option.misconception || generic.test(option.misconception.trim())
    )
  ) {
    issues.push(
      "Each distractor must name a specific misconception, not just say 'wrong'.",
    );
  }
  if (
    new Set(
      distractors.map((option) =>
        option.misconception?.trim().toLocaleLowerCase()
      ),
    ).size !== 3
  ) {
    issues.push(
      "Distractors must target three different named misconceptions.",
    );
  }
  return issues;
}

export function containsRawHtml(value: unknown): boolean {
  if (typeof value === "string") {
    return /<\/?(?:script|iframe|object|embed|style|img|a|div|span|p|svg|math|table|input|form)\b[^>]*>/i
      .test(value);
  }
  if (Array.isArray(value)) return value.some(containsRawHtml);
  if (value && typeof value === "object") {
    return Object.values(value).some(containsRawHtml);
  }
  return false;
}

export function coverageReport(
  chunks: SourceChunk[],
  cited: Record<string, number>,
  topics: Record<string, number>,
) {
  const represented = chunks.filter((chunk) => (cited[chunk.id] ?? 0) > 0);
  return {
    method: "cited_chunk_coverage",
    total_source_chunks: chunks.length,
    represented_source_chunks: represented.length,
    coverage_percent: chunks.length
      ? Math.round(1000 * represented.length / chunks.length) / 10
      : 0,
    topics,
    chunks: chunks.map((chunk) => ({
      chunk_id: chunk.id,
      page_start: chunk.page_start,
      page_end: chunk.page_end,
      section: chunk.section,
      item_count: cited[chunk.id] ?? 0,
    })),
    uncovered_chunk_ids: chunks.filter((chunk) => !(cited[chunk.id] ?? 0)).map((
      chunk,
    ) => chunk.id),
    limitation:
      "Citation coverage measures represented chunks, not proof of complete conceptual or syllabus coverage.",
  };
}

export function selectRelevantChunks(
  chunks: SourceChunk[],
  question: string,
  passage: string,
  section?: string,
): SourceChunk[] {
  const words = [
    ...new Set(
      `${question} ${passage.slice(0, 1500)}`.toLocaleLowerCase().match(
        /[\p{L}\p{N}]{3,}/gu,
      ) ?? [],
    ),
  ].slice(0, 150);
  const ranked = chunks.map((chunk, index) => {
    const text = chunk.content.toLocaleLowerCase();
    const score = words.reduce((sum, word) =>
      sum + (text.includes(word) ? 1 : 0), 0) +
      (section && chunk.section === section ? 30 : 0);
    return { chunk, index, score };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  const selected: SourceChunk[] = [];
  let length = 0;
  for (const { chunk } of ranked) {
    if (length + chunk.content.length > 45_000) continue;
    selected.push(chunk);
    length += chunk.content.length;
    if (selected.length === 24) break;
  }
  return selected.sort((a, b) => a.chunk_index - b.chunk_index);
}
