import { LIMITS } from "./config.ts";
import { HttpError } from "./http.ts";
import type { ExtractedPage, SourceChunk } from "./types.ts";

export interface MaterialChunkInput {
  id: string;
  material_id: string;
  chunk_index: number;
  content: string;
  page_start: number | null;
  page_end: number | null;
  section: string | null;
  metadata: {
    char_start: number;
    char_end: number;
    extraction: ExtractedPage["extraction"];
    source_segment: number;
  };
}

export function chunkPages(
  pages: ExtractedPage[],
  materialId: string,
): MaterialChunkInput[] {
  const total = pages.reduce((sum, page) => sum + page.text.length, 0);
  if (total > LIMITS.extractedCharacters) {
    throw new HttpError(
      413,
      "material_too_large",
      "Split large materials before processing; text is never silently truncated.",
    );
  }
  const chunks: MaterialChunkInput[] = [];
  let sourceOffset = 0;
  let buffer = "";
  let bufferOffset = 0;
  let bufferPage: ExtractedPage | null = null;
  let segment = 0;
  const flush = () => {
    if (!bufferPage || !buffer.trim()) {
      buffer = "";
      return;
    }
    let start = 0;
    while (start < buffer.length) {
      let end = Math.min(start + LIMITS.chunkCharacters, buffer.length);
      if (end < buffer.length) {
        const boundary = Math.max(
          buffer.lastIndexOf("\n", end),
          buffer.lastIndexOf(". ", end),
          buffer.lastIndexOf(" ", end),
        );
        if (boundary > start + LIMITS.chunkCharacters * 0.6) end = boundary + 1;
      }
      const raw = buffer.slice(start, end);
      const trimStart = raw.length - raw.trimStart().length;
      const content = raw.trim();
      if (content) {
        chunks.push({
          id: crypto.randomUUID(),
          material_id: materialId,
          chunk_index: chunks.length,
          content,
          page_start: bufferPage.page,
          page_end: bufferPage.page,
          section: bufferPage.section,
          metadata: {
            char_start: bufferOffset + start + trimStart,
            char_end: bufferOffset + start + trimStart + content.length,
            extraction: bufferPage.extraction,
            source_segment: segment,
          },
        });
      }
      if (chunks.length > LIMITS.chunks) {
        throw new HttpError(
          413,
          "too_many_chunks",
          "Split the material into smaller uploads.",
        );
      }
      if (end === buffer.length) break;
      start = Math.max(start + 1, end - LIMITS.chunkOverlap);
    }
    buffer = "";
    segment++;
  };
  for (const page of pages) {
    if (
      bufferPage &&
      (page.page !== bufferPage.page || page.section !== bufferPage.section ||
        page.extraction !== bufferPage.extraction)
    ) flush();
    if (!buffer) {
      bufferOffset = sourceOffset;
      bufferPage = page;
    }
    buffer += (buffer ? "\n\n" : "") + page.text;
    sourceOffset += page.text.length + 2;
  }
  flush();
  if (!chunks.length) {
    throw new HttpError(
      422,
      "no_readable_text",
      "No readable text was extracted. Paste the relevant text instead.",
      { paste_text_required: true },
    );
  }
  return chunks;
}

export function sourceForPrompt(chunks: SourceChunk[]): string {
  return JSON.stringify(
    chunks.map(({ id, content, page_start, page_end, section }) => ({
      chunk_id: id,
      page_start,
      page_end,
      section,
      text: content,
    })),
  );
}

export function chooseBatchChunks(
  chunks: SourceChunk[],
  batchIndex: number,
  totalBatches: number,
): SourceChunk[] {
  const start =
    Math.floor(batchIndex * chunks.length / Math.max(1, totalBatches)) %
    chunks.length;
  const selected: SourceChunk[] = [];
  let size = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[(start + i) % chunks.length]!;
    if (size + chunk.content.length > LIMITS.contextCharacters) break;
    selected.push(chunk);
    size += chunk.content.length;
  }
  return selected;
}

export async function sha256(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === "string"
    ? new TextEncoder().encode(value)
    : value;
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", bytes as BufferSource),
  );
  return [...digest].map((part) => part.toString(16).padStart(2, "0")).join("");
}

export async function stableItemId(
  runId: string,
  position: number,
): Promise<string> {
  const hash = (await sha256(`${runId}:${position}`)).slice(0, 32).split("");
  hash[12] = "5";
  hash[16] = ((parseInt(hash[16]!, 16) & 3) | 8).toString(16);
  const value = hash.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${
    value.slice(16, 20)
  }-${value.slice(20)}`;
}
