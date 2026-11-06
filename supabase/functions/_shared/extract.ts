import { unzipSync } from "npm:fflate@0.8.2";
import { XMLParser } from "npm:fast-xml-parser@4.5.3";
import { extractText, getDocumentProxy } from "npm:unpdf@1.3.2";
import * as CFB from "npm:cfb@1.2.2";
import { Readability } from "npm:@mozilla/readability@0.6.0";
import { DOMParser } from "npm:linkedom@0.18.12";
import { LIMITS } from "./config.ts";
import { type GeminiClient, toBase64 } from "./gemini.ts";
import { HttpError, z } from "./http.ts";
import type { ExtractedPage } from "./types.ts";

export const ocrResponseSchema = z.object({
  pages: z.array(
    z.object({
      page: z.number().int().positive(),
      section: z.string().max(300).nullable(),
      text: z.string().max(60_000),
    }).strict(),
  ).min(1).max(LIMITS.documentPages),
}).strict();

export function normalizeText(text: string): string {
  return text.replaceAll("\0", "").replace(/\r\n?/g, "\n").normalize("NFC")
    .trim();
}

export function extractPlainText(
  text: string,
  markdown = false,
): ExtractedPage[] {
  const normalized = normalizeText(text);
  const hasPages = normalized.includes("\f");
  const pages: ExtractedPage[] = [];
  let section: string | null = null;
  let block: string[] = [];
  let page = hasPages ? 1 : null;
  let inFence = false;
  const flush = () => {
    const content = block.join("\n").trim();
    if (content) {
      pages.push({ page, section, text: content, extraction: "text" });
    }
    block = [];
  };
  for (const pageText of normalized.split("\f")) {
    for (const line of pageText.split("\n")) {
      if (markdown && /^\s*(```|~~~)/.test(line)) inFence = !inFence;
      const heading = markdown && !inFence
        ? line.match(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/)?.[1]
        : undefined;
      if (heading) {
        flush();
        section = heading;
      }
      block.push(line);
    }
    flush();
    if (page !== null) page++;
  }
  return pages;
}

export async function ocrDocument(
  bytes: Uint8Array,
  mime: string,
  model: GeminiClient,
  pageNumbers?: number[],
): Promise<ExtractedPage[]> {
  const result = await model.json(
    "You are a careful OCR transcription engine. Transcribe visible source text only; do not answer questions, fill gaps, invent headings, or repair mathematical answers. Preserve paragraph structure and mathematical notation. Mark unreadable text [illegible]. Return JSON only.",
    `Transcribe ${
      pageNumbers
        ? `ONLY these physical PDF pages: ${pageNumbers.join(", ")}`
        : "the attached document/image"
    }.
Use physical page numbers (starting at 1), not the printed page labels. Return {"pages":[{"page":1,"section":null,"text":"exact transcription"}]}.
For an image, return page 1. A section must be a visible heading or null. Preserve equations as valid KaTeX inside \\( \\). Include blank requested pages with empty text rather than omitting them.`,
    ocrResponseSchema,
    {
      inlineData: { mimeType: mime, data: toBase64(bytes) },
      maxOutputTokens: 16_000,
      temperature: 0,
    },
  );
  const seen = new Set<number>();
  for (const page of result.pages) {
    if (
      seen.has(page.page) ||
      (pageNumbers && !pageNumbers.includes(page.page)) ||
      (!pageNumbers && mime.startsWith("image/") && page.page !== 1)
    ) {
      throw new HttpError(
        502,
        "invalid_ocr_provenance",
        "OCR returned invalid or duplicate physical page numbers.",
      );
    }
    seen.add(page.page);
  }
  if (pageNumbers && pageNumbers.some((number) => !seen.has(number))) {
    throw new HttpError(
      502,
      "incomplete_ocr",
      "OCR omitted a requested page; the extraction was not cached.",
    );
  }
  return result.pages.map((page) => ({
    page: page.page,
    section: page.section,
    text: normalizeText(page.text),
    extraction: "ocr",
  }));
}

async function extractPdf(
  bytes: Uint8Array,
  model: GeminiClient,
): Promise<ExtractedPage[]> {
  const pdf = await getDocumentProxy(bytes, {
    maxImageSize: 16_777_216,
    isEvalSupported: false,
    useSystemFonts: false,
  });
  try {
    if (pdf.numPages > LIMITS.documentPages) {
      throw new HttpError(
        413,
        "too_many_pages",
        `Split PDFs larger than ${LIMITS.documentPages} pages.`,
      );
    }
    const result = await extractText(pdf, { mergePages: false });
    const texts = Array.isArray(result.text) ? result.text : [result.text];
    const pages: ExtractedPage[] = texts.map((text, index) => ({
      page: index + 1,
      section: null,
      text: normalizeText(text),
      extraction: "text",
    }));
    const scannedPages = pages.filter((page) =>
      page.text.replace(/\s/g, "").length < 12
    ).map((page) => page.page!);
    if (scannedPages.length > LIMITS.scannedPages) {
      throw new HttpError(
        413,
        "too_many_scanned_pages",
        `Split documents with more than ${LIMITS.scannedPages} scanned/blank pages before uploading.`,
      );
    }
    // OCR in bounded groups avoids silently truncating a whole scanned PDF.
    for (let i = 0; i < scannedPages.length; i += 8) {
      const group = scannedPages.slice(i, i + 8);
      const ocr = await ocrDocument(bytes, "application/pdf", model, group);
      for (const page of ocr) pages[page.page! - 1] = page;
    }
    return pages;
  } finally {
    await pdf.destroy();
  }
}

type XmlNode = Record<string, unknown>;
const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: false,
  processEntities: true,
  ignoreDeclaration: true,
});

function parseXml(bytes: Uint8Array): XmlNode[] {
  const xml = new TextDecoder().decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new HttpError(
      422,
      "unsafe_document",
      "XML document type declarations are not supported.",
    );
  }
  return xmlParser.parse(xml) as XmlNode[];
}

function children(value: unknown): XmlNode[] {
  return Array.isArray(value) ? value as XmlNode[] : [];
}

function findElements(nodes: XmlNode[], name: string): XmlNode[] {
  const found: XmlNode[] = [];
  for (const node of nodes) {
    for (const [key, value] of Object.entries(node)) {
      if (key === name) found.push(node);
      if (key !== ":@") found.push(...findElements(children(value), name));
    }
  }
  return found;
}

function xmlText(nodes: XmlNode[]): string {
  let text = "";
  for (const node of nodes) {
    for (const [key, value] of Object.entries(node)) {
      if (key === "#text") text += String(value);
      else if (key === "tab") text += "\t";
      else if (
        key === "lastRenderedPageBreak" ||
        (key === "br" &&
          (node[":@"] as Record<string, unknown> | undefined)?.["@_type"] ===
            "page")
      ) text += "\f";
      else if (key === "br") text += "\n";
      else if (key !== ":@") text += xmlText(children(value));
    }
  }
  return text;
}

function unzipSelected(
  bytes: Uint8Array,
  include: (name: string) => boolean,
): Record<string, Uint8Array> {
  let entries = 0;
  let expandedSize = 0;
  return unzipSync(bytes, {
    filter: (entry) => {
      if (++entries > 10_000) {
        throw new HttpError(
          413,
          "archive_too_large",
          "The document contains too many archive entries.",
        );
      }
      if (!include(entry.name)) return false;
      expandedSize += entry.originalSize;
      if (entry.originalSize > 8_000_000 || expandedSize > 24_000_000) {
        throw new HttpError(
          413,
          "archive_too_large",
          "The expanded document is too large.",
        );
      }
      return true;
    },
  });
}

function extractDocx(bytes: Uint8Array): ExtractedPage[] {
  const files = unzipSelected(bytes, (name) => name === "word/document.xml");
  const document = files["word/document.xml"];
  if (!document) {
    throw new HttpError(
      422,
      "invalid_docx",
      "The DOCX file has no main document.",
    );
  }
  const tree = parseXml(document);
  const paragraphs = findElements(tree, "p");
  const hasPageBreaks = /lastRenderedPageBreak|type=["']page["']/.test(
    new TextDecoder().decode(document),
  );
  let page: number | null = hasPageBreaks ? 1 : null;
  let section: string | null = null;
  const output: ExtractedPage[] = [];
  for (const paragraph of paragraphs) {
    const nodes = children(paragraph.p);
    const text = xmlText(nodes);
    const style = findElements(nodes, "pStyle")[0]?.[":@"] as
      | Record<string, unknown>
      | undefined;
    if (
      /^(?:Heading\s*\d+|Title|Subtitle)$/i.test(String(style?.["@_val"] ?? ""))
    ) section = text.trim().slice(0, 300) || null;
    for (const [index, fragment] of text.split("\f").entries()) {
      if (index > 0 && page !== null) page++;
      if (fragment.trim()) {
        output.push({
          page,
          section,
          text: normalizeText(fragment),
          extraction: "text",
        });
      }
    }
  }
  return output;
}

function extractPptx(bytes: Uint8Array): ExtractedPage[] {
  const files = unzipSelected(
    bytes,
    (name) =>
      /^ppt\/slides\/slide\d+\.xml$/.test(name) ||
      name === "ppt/presentation.xml" ||
      name === "ppt/_rels/presentation.xml.rels",
  );
  const presentation = files["ppt/presentation.xml"];
  const relationships = files["ppt/_rels/presentation.xml.rels"];
  if (!presentation || !relationships) {
    throw new HttpError(
      422,
      "invalid_pptx",
      "The presentation is missing its slide-order relationships.",
    );
  }
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    removeNSPrefix: false,
    parseTagValue: false,
  });
  const decodeXml = (data: Uint8Array) => {
    const xml = new TextDecoder().decode(data);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
      throw new HttpError(
        422,
        "unsafe_document",
        "XML document type declarations are not supported.",
      );
    }
    return parser.parse(xml) as XmlNode[];
  };
  const relationMap = new Map(
    findElements(decodeXml(relationships), "Relationship").map((node) => {
      const attrs = node[":@"] as Record<string, unknown>;
      return [String(attrs["@_Id"]), String(attrs["@_Target"])] as const;
    }),
  );
  // slideN.xml names are NOT presentation order after a user reorders slides.
  const slides = findElements(decodeXml(presentation), "p:sldId").map(
    (node) => {
      const attrs = node[":@"] as Record<string, unknown>;
      const target = relationMap.get(String(attrs["@_r:id"]));
      const path = target
        ? new URL(target, "https://archive.invalid/ppt/").pathname.slice(1)
        : "";
      if (!/^ppt\/slides\/slide\d+\.xml$/.test(path) || !files[path]) {
        throw new HttpError(
          422,
          "invalid_pptx",
          "A slide relationship is missing or invalid.",
        );
      }
      return path;
    },
  );
  if (!slides.length) {
    throw new HttpError(422, "invalid_pptx", "The PPTX file has no slides.");
  }
  if (slides.length > LIMITS.documentPages) {
    throw new HttpError(
      413,
      "too_many_pages",
      "Split large presentations before uploading.",
    );
  }
  return slides.map((name, index) => {
    const tree = parseXml(files[name]!);
    const paragraphs = findElements(tree, "p").map((node) =>
      xmlText(children(node.p)).trim()
    ).filter(Boolean);
    return {
      page: index + 1,
      section: paragraphs[0]?.slice(0, 300) ?? `Slide ${index + 1}`,
      text: paragraphs.join("\n"),
      extraction: "text",
    };
  });
}

// Legacy .ppt is an OLE compound file. Read text atoms, not arbitrary printable bytes.
function extractLegacyPpt(bytes: Uint8Array): ExtractedPage[] {
  const compound = CFB.read(bytes, { type: "array" });
  const stream = CFB.find(compound, "PowerPoint Document");
  if (!stream?.content) {
    throw new HttpError(
      422,
      "invalid_ppt",
      "The PPT file has no PowerPoint document stream.",
    );
  }
  const data = new Uint8Array(stream.content);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const collected: Array<{ page: number; texts: string[] }> = [];
  let current: { page: number; texts: string[] } | null = null;
  let records = 0;
  const walk = (
    start: number,
    end: number,
    depth: number,
    slideList = false,
  ) => {
    if (depth > 24) {
      throw new HttpError(
        422,
        "invalid_ppt",
        "The presentation record nesting is invalid.",
      );
    }
    let offset = start;
    while (offset + 8 <= end) {
      if (++records > 100_000) {
        throw new HttpError(
          413,
          "document_too_complex",
          "The presentation is too complex.",
        );
      }
      const versionInstance = view.getUint16(offset, true);
      const type = view.getUint16(offset + 2, true);
      const length = view.getUint32(offset + 4, true);
      const contentStart = offset + 8;
      const next = contentStart + length;
      if (next > end || next <= offset) {
        throw new HttpError(
          422,
          "invalid_ppt",
          "A presentation record is truncated.",
        );
      }
      const isContainer = (versionInstance & 15) === 15;
      const instance = versionInstance >> 4;
      if (type === 4080 && instance !== 0) {
        offset = next;
        continue;
      } // exclude master/notes slide lists
      if (type === 1011 && slideList) {
        current = { page: collected.length + 1, texts: [] };
        collected.push(current);
      }
      if (isContainer) {
        walk(contentStart, next, depth + 1, slideList || type === 4080);
      } else if (slideList && current && (type === 4000 || type === 4008)) {
        const text = new TextDecoder(
          type === 4000 ? "utf-16le" : "windows-1252",
        ).decode(data.subarray(contentStart, next));
        if (normalizeText(text)) current.texts.push(normalizeText(text));
      }
      offset = next;
    }
  };
  walk(0, data.length, 0);
  if (!collected.some((slide) => slide.texts.length)) {
    throw new HttpError(
      422,
      "ppt_text_unavailable",
      "This legacy PPT has no readable slide text. Export it as PDF/PPTX or paste its text.",
      { paste_text_required: true },
    );
  }
  if (collected.length > LIMITS.documentPages) {
    throw new HttpError(
      413,
      "too_many_pages",
      "Split large presentations before uploading.",
    );
  }
  return collected.map((slide) => ({
    page: slide.page,
    section: slide.texts[0]?.slice(0, 300) ?? `Slide ${slide.page}`,
    text: slide.texts.join("\n"),
    extraction: "text",
  }));
}

export function detectMime(
  bytes: Uint8Array,
  filename: string,
  suppliedMime = "",
): string {
  const extension = filename.toLowerCase().split(".").pop();
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 12));
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (bytes[0] === 0x89 && head.slice(1, 4) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") {
    return "image/webp";
  }
  if (head.startsWith("PK") && extension === "docx") {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (head.startsWith("PK") && extension === "pptx") {
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && extension === "ppt") {
    return "application/vnd.ms-powerpoint";
  }
  if (["txt", "md", "markdown"].includes(extension ?? "")) {
    return extension === "txt" ? "text/plain" : "text/markdown";
  }
  if (suppliedMime === "image/heic" || suppliedMime === "image/heif") {
    return suppliedMime;
  }
  throw new HttpError(
    415,
    "unsupported_file",
    "Use PDF, DOCX, PPT/PPTX, TXT, Markdown, PNG, JPEG, WebP, HEIC, or HEIF. Export other formats or paste the text.",
    { paste_text_required: true },
  );
}

export async function extractFile(
  bytes: Uint8Array,
  filename: string,
  suppliedMime: string,
  model: GeminiClient,
): Promise<{ pages: ExtractedPage[]; mime: string }> {
  if (!bytes.length) {
    throw new HttpError(400, "empty_file", "The uploaded file is empty.");
  }
  if (bytes.length > LIMITS.fileBytes) {
    throw new HttpError(
      413,
      "file_too_large",
      "Files must be 15 MiB or smaller.",
    );
  }
  const mime = detectMime(bytes, filename, suppliedMime);
  let pages: ExtractedPage[];
  try {
    if (mime === "application/pdf") pages = await extractPdf(bytes, model);
    else if (mime.startsWith("image/")) {
      pages = await ocrDocument(bytes, mime, model);
    } else if (mime.includes("wordprocessingml")) pages = extractDocx(bytes);
    else if (mime.includes("presentationml")) pages = extractPptx(bytes);
    else if (mime === "application/vnd.ms-powerpoint") {
      pages = extractLegacyPpt(bytes);
    } else {pages = extractPlainText(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        mime === "text/markdown",
      );}
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      422,
      "extraction_failed",
      "The file could not be read. Try exporting it to PDF/PPTX or paste its text.",
      { paste_text_required: true },
    );
  }
  return { pages, mime };
}

export function isPublicIp(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip.includes(":")) {
    return /^2[0-9a-f]{3}:/.test(ip) && !/^2001:0?db8:/.test(ip) &&
      !ip.startsWith("2001:0:") && !ip.startsWith("2001:0000:") &&
      !ip.startsWith("2001::") && !ip.startsWith("2002:");
  }
  const octets = ip.split(".").map(Number);
  if (
    octets.length !== 4 ||
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) return false;
  const [a, b, c] = octets as [number, number, number, number];
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0)) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}

export async function validatePublicUrl(input: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new HttpError(400, "invalid_url", "The link is not a valid URL.");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(
    /\.$/,
    "",
  );
  if (
    url.protocol !== "https:" || (url.port && url.port !== "443") ||
    url.username || url.password ||
    host === "localhost" || host.endsWith(".localhost") ||
    host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".")
  ) {
    throw new HttpError(
      400,
      "unsafe_url",
      "Only public HTTPS links on port 443 are allowed.",
    );
  }
  const literal = /^[\d.]+$/.test(host) || host.includes(":");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const addresses = literal ? [host] : await Promise.race([
    Promise.allSettled([
      Deno.resolveDns(host, "A"),
      Deno.resolveDns(host, "AAAA"),
    ])
      .then((results) =>
        results.flatMap((result) =>
          result.status === "fulfilled" ? result.value : []
        )
      ),
    new Promise<string[]>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new HttpError(
              422,
              "dns_timeout",
              "The link could not be resolved. Paste its text instead.",
            ),
          ),
        4_000,
      );
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
  if (!addresses.length || addresses.some((address) => !isPublicIp(address))) {
    throw new HttpError(
      400,
      "unsafe_url",
      "The link must resolve only to public IP addresses.",
    );
  }
  url.hash = "";
  return url;
}

async function readRemoteText(response: Response): Promise<string> {
  if (Number(response.headers.get("content-length") ?? 0) > 2_000_000) {
    throw new HttpError(
      413,
      "link_too_large",
      "Paste the relevant text instead of fetching this large page.",
    );
  }
  if (!response.body) {
    throw new HttpError(422, "empty_link", "The page has no content.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 2_000_000) {
        await reader.cancel();
        throw new HttpError(
          413,
          "link_too_large",
          "Paste the relevant text instead of fetching this large page.",
        );
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

export async function extractLink(
  input: string,
): Promise<{ title: string; pages: ExtractedPage[]; url: string }> {
  let url = await validatePublicUrl(input);
  let response: Response | null = null;
  for (let redirects = 0; redirects <= 4; redirects++) {
    response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
      headers: {
        Accept: "text/html, text/plain, text/markdown",
        "User-Agent": "LazyStudyMaterialImporter/1.0",
      },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || redirects === 4) {
        throw new HttpError(
          422,
          "link_redirect_failed",
          "The link has too many redirects. Paste its text instead.",
        );
      }
      url = await validatePublicUrl(new URL(location, url).toString());
      continue;
    }
    break;
  }
  if (!response?.ok) {
    await response?.body?.cancel();
    throw new HttpError(
      422,
      "link_fetch_failed",
      "The page could not be fetched. Paste its text instead.",
    );
  }
  const type = response.headers.get("content-type")?.split(";")[0]
    ?.toLowerCase();
  if (
    !type ||
    !["text/html", "application/xhtml+xml", "text/plain", "text/markdown"]
      .includes(type)
  ) {
    await response.body?.cancel();
    throw new HttpError(
      415,
      "unsupported_link",
      "Upload the linked file directly, or paste its text.",
    );
  }
  const html = await readRemoteText(response);
  if (type === "text/plain" || type === "text/markdown") {
    return {
      title: url.hostname,
      pages: extractPlainText(html, type === "text/markdown"),
      url: url.toString(),
    };
  }
  const document = new DOMParser().parseFromString(html, "text/html");
  for (
    const node of document.querySelectorAll(
      "script, style, iframe, form, noscript",
    )
  ) node.remove();
  const article = new Readability(document as unknown as Document, {
    charThreshold: 100,
  }).parse();
  if (!article?.textContent || article.textContent.trim().length < 40) {
    throw new HttpError(
      422,
      "link_text_unavailable",
      "This page may require sign-in or JavaScript. Paste the relevant text instead.",
    );
  }
  const clean = new DOMParser().parseFromString(
    article.content ?? "",
    "text/html",
  );
  const pages: ExtractedPage[] = [];
  let section: string | null = article.title?.slice(0, 300) || null;
  const walk = (element: Element) => {
    const tag = element.tagName.toLowerCase();
    const text = normalizeText(element.textContent ?? "");
    if (/^h[1-6]$/.test(tag)) {
      section = text.slice(0, 300);
      if (text) {
        pages.push({ page: null, section, text, extraction: "readability" });
      }
    } else if (["p", "li", "pre", "td", "th"].includes(tag)) {
      if (text) {
        pages.push({ page: null, section, text, extraction: "readability" });
      }
    } else for (const child of element.children) walk(child);
  };
  walk(clean.documentElement as unknown as Element);
  if (!pages.length) {
    pages.push({
      page: null,
      section,
      text: normalizeText(article.textContent),
      extraction: "readability",
    });
  }
  return {
    title: (article.title || url.hostname).slice(0, 240),
    pages,
    url: url.toString(),
  };
}
