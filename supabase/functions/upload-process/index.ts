import { chunkPages, sha256 } from "../_shared/chunks.ts";
import { LIMITS } from "../_shared/config.ts";
import {
  findCachedMaterial,
  getOwnedMaterial,
  loadOwnedChunks,
  reserveUsage,
  saveExtraction,
} from "../_shared/db.ts";
import {
  extractFile,
  extractLink,
  extractPlainText,
  normalizeText,
} from "../_shared/extract.ts";
import { GeminiClient } from "../_shared/gemini.ts";
import { HttpError, readBody, serve, z } from "../_shared/http.ts";
import type { ExtractedPage } from "../_shared/types.ts";

const requestSchema = z.object({
  material_id: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(240).optional(),
  subject: z.string().trim().min(1).max(120).default("General"),
  source_url: z.string().url().max(2_000).optional(),
  text: z.string().min(1).max(LIMITS.extractedCharacters).optional(),
  markdown: z.boolean().default(false),
  storage_path: z.string().min(1).max(1_000).optional(),
  file_base64: z.string().max(21_000_000).optional(),
  filename: z.string().min(1).max(240).optional(),
  mime_type: z.string().max(160).optional(),
}).strict().superRefine((value, context) => {
  const sources = [
    value.storage_path,
    value.file_base64,
    value.source_url,
    !value.source_url && value.text,
  ].filter(Boolean);
  if (sources.length !== 1) {
    context.addIssue({
      code: "custom",
      message:
        "Supply exactly one file, storage_path, source_url, or text (text may accompany a link as fallback).",
    });
  }
  if ((value.storage_path || value.file_base64) && !value.filename) {
    context.addIssue({
      code: "custom",
      path: ["filename"],
      message: "A filename is required for file extraction.",
    });
  }
});

async function readInput(
  request: Request,
): Promise<{ input: z.infer<typeof requestSchema>; file?: Uint8Array }> {
  const bytes = await readBody(request);
  const type = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (type.startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await new Response(bytes as BodyInit, {
        headers: { "Content-Type": request.headers.get("content-type")! },
      }).formData();
    } catch {
      throw new HttpError(
        400,
        "invalid_multipart",
        "The upload must be valid multipart form data.",
      );
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new HttpError(
        400,
        "missing_file",
        "The multipart form must contain a file field.",
      );
    }
    if (file.size > LIMITS.fileBytes) {
      throw new HttpError(
        413,
        "file_too_large",
        "Files must be 15 MiB or smaller.",
      );
    }
    const metadata: Record<string, unknown> = {
      file_base64: "multipart-file",
      filename: file.name,
      mime_type: file.type,
      ...Object.fromEntries(
        ["material_id", "title", "subject"].flatMap((key) =>
          typeof form.get(key) === "string" && form.get(key)
            ? [[key, form.get(key)]]
            : []
        ),
      ),
    };
    return {
      input: requestSchema.parse(metadata),
      file: new Uint8Array(await file.arrayBuffer()),
    };
  }
  if (!type.includes("application/json")) {
    throw new HttpError(
      415,
      "unsupported_content_type",
      "Use application/json or multipart/form-data.",
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new HttpError(
      400,
      "invalid_json",
      "The body must be valid UTF-8 JSON.",
    );
  }
  return { input: requestSchema.parse(value) };
}

serve(async ({ request, db, userId }) => {
  const { input, file: uploadedBytes } = await readInput(request);
  const existingMaterial = input.material_id
    ? await getOwnedMaterial(db, userId, input.material_id)
    : null;
  await reserveUsage(db, userId, "upload");
  const model = new GeminiClient(db, userId);
  let bytes = uploadedBytes;
  let pages: ExtractedPage[];
  let mime = "text/plain";
  let title = input.title ?? input.filename ?? "Study material";
  let sourceUrl = input.source_url ?? null;
  let warning: string | null = null;

  if (input.storage_path) {
    // The private materials bucket uses <auth.uid()>/<filename>. No arbitrary bucket or signed URL is accepted.
    const parts = input.storage_path.split("/");
    if (
      parts[0] !== userId || parts.some((part) =>
        !part || part === "." || part === ".."
      ) || input.storage_path.includes("\\") ||
      input.storage_path.includes("\0")
    ) {
      throw new HttpError(
        403,
        "storage_forbidden",
        "The storage object must be in your own user folder.",
      );
    }
    const { data: objects, error: listError } = await db.storage.from(
      "materials",
    ).list(parts.slice(0, -1).join("/"), { search: parts.at(-1), limit: 100 });
    const object = objects?.find((candidate) =>
      candidate.name === parts.at(-1)
    );
    if (listError || !object) {
      throw new HttpError(
        404,
        "file_not_found",
        "The uploaded object was not found.",
      );
    }
    if (Number(object.metadata?.size ?? 0) > LIMITS.fileBytes) {
      throw new HttpError(
        413,
        "file_too_large",
        "Files must be 15 MiB or smaller.",
      );
    }
    const { data, error } = await db.storage.from("materials").download(
      input.storage_path,
    );
    if (error || !data) {
      throw new HttpError(
        404,
        "file_not_found",
        "The uploaded object could not be downloaded.",
      );
    }
    if (data.size > LIMITS.fileBytes) {
      throw new HttpError(
        413,
        "file_too_large",
        "Files must be 15 MiB or smaller.",
      );
    }
    bytes = new Uint8Array(await data.arrayBuffer());
  } else if (input.file_base64 && !bytes) {
    try {
      bytes = Uint8Array.from(
        atob(input.file_base64),
        (char) => char.charCodeAt(0),
      );
    } catch {
      throw new HttpError(
        400,
        "invalid_base64",
        "file_base64 must be raw base64 without a data URL prefix.",
      );
    }
  }

  // A content-addressed cache is scoped to the authenticated user; never cross-share notes.
  let contentHash = bytes
    ? await sha256(
      `${input.filename?.toLowerCase().split(".").pop()}:${await sha256(
        bytes,
      )}`,
    )
    : null;
  const lookupCache = async (hash: string) =>
    existingMaterial
      ? existingMaterial.status === "ready" &&
          existingMaterial.metadata?.content_hash === hash &&
          existingMaterial.metadata?.extraction_version === "1"
        ? existingMaterial
        : null
      : await findCachedMaterial(db, userId, hash);
  if (contentHash) {
    const cached = await lookupCache(contentHash);
    if (cached) {
      return {
        material: cached,
        chunks: await loadOwnedChunks(db, userId, cached.id),
        cache_hit: true,
        warnings: cached.metadata?.extraction_warnings ?? [],
        usage: model.usage,
      };
    }
  }

  if (bytes) {
    const extracted = await extractFile(
      bytes,
      input.filename!,
      input.mime_type ?? "",
      model,
    );
    pages = extracted.pages;
    mime = extracted.mime;
  } else if (input.source_url) {
    try {
      const extracted = await extractLink(input.source_url);
      pages = extracted.pages;
      title = input.title ?? extracted.title;
      sourceUrl = extracted.url;
      mime = "text/html";
    } catch (error) {
      if (
        error instanceof HttpError &&
        ["unsafe_url", "invalid_url"].includes(error.code)
      ) throw error;
      if (!input.text) {
        throw new HttpError(
          422,
          "paste_text_required",
          "The link could not be read. Paste its text and submit the same link again.",
          { paste_text_required: true, source_url: input.source_url },
        );
      }
      pages = extractPlainText(input.text, input.markdown);
      mime = input.markdown ? "text/markdown" : "text/plain";
      warning =
        "The link could not be fetched; this extraction uses your pasted text, not a verified copy of the remote page.";
    }
  } else {
    pages = extractPlainText(input.text!, input.markdown);
    mime = input.markdown ? "text/markdown" : "text/plain";
  }
  const extractedText = pages.map((page) => normalizeText(page.text)).join(
    "\n\n",
  );
  contentHash ??= await sha256(
    JSON.stringify({
      text: extractedText,
      source_url: sourceUrl,
      markdown: input.markdown,
      pages: pages.map(({ page, section, extraction }) => ({
        page,
        section,
        extraction,
      })),
    }),
  );
  {
    const cached = await lookupCache(contentHash);
    if (cached) {
      return {
        material: cached,
        chunks: await loadOwnedChunks(db, userId, cached.id),
        cache_hit: true,
        warnings: cached.metadata?.extraction_warnings ?? [],
        usage: model.usage,
      };
    }
  }
  const materialId = input.material_id ?? crypto.randomUUID();
  const chunks = chunkPages(pages, materialId);
  const numberedPages = [
    ...new Set(
      pages.map((page) => page.page).filter((page): page is number =>
        page !== null
      ),
    ),
  ];
  const warnings = [
    ...(warning ? [warning] : []),
    ...(mime.includes("wordprocessingml")
      ? [
        "DOCX extraction covers main-document paragraphs; export embedded images, headers, or footnotes to PDF/images if they are needed for grounding.",
      ]
      : []),
    ...(mime.includes("presentation") ||
        mime === "application/vnd.ms-powerpoint"
      ? [
        "Only slide text is extracted from Office presentations; export embedded diagrams or image-only slides to PDF/images for OCR.",
      ]
      : []),
    ...(pages.some((page) => page.extraction === "ocr")
      ? [
        "OCR transcription may contain errors and must be checked against the original pages.",
      ]
      : []),
  ];
  const metadata = {
    content_hash: contentHash,
    extraction_version: "1",
    source_url: sourceUrl,
    mime_type: mime,
    page_count: numberedPages.length || null,
    section_count: new Set(
      pages.map((page) => page.section).filter(Boolean),
    ).size,
    page_numbering:
      mime.includes("presentation") || mime === "application/vnd.ms-powerpoint"
        ? "slide_order"
        : mime === "application/pdf" || mime.startsWith("image/")
        ? "physical_pages"
        : numberedPages.length
        ? "explicit_page_breaks"
        : "unpaginated",
    ocr_used: pages.some((page) => page.extraction === "ocr"),
    extraction_warning: warning,
    extraction_warnings: warnings,
    provenance_note:
      "PDF/image/slide page numbers are physical positions. DOCX page numbers exist only when saved page breaks are present; text/links use sections and offsets.",
  };
  const material = await saveExtraction(db, userId, {
    id: materialId,
    title,
    subject: input.subject,
    source_url: sourceUrl,
    storage_path: input.storage_path ?? null,
    filename: input.filename ?? sourceUrl ??
      (input.markdown ? "pasted-notes.md" : "pasted-notes.txt"),
    type: sourceUrl
      ? "link"
      : mime === "application/pdf"
      ? "pdf"
      : mime.includes("wordprocessingml")
      ? "docx"
      : mime.includes("presentationml")
      ? "pptx"
      : mime === "application/vnd.ms-powerpoint"
      ? "ppt"
      : mime.startsWith("image/")
      ? "image"
      : mime === "text/markdown"
      ? "md"
      : "txt",
    mime_type: mime,
    extracted_text: extractedText,
    status: "ready",
    metadata,
  }, chunks.map((chunk) => ({ ...chunk })));
  return {
    material,
    chunks,
    cache_hit: false,
    warning,
    warnings,
    usage: model.usage,
  };
});
