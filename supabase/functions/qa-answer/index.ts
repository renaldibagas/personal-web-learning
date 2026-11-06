import { chunkPages, sourceForPrompt } from "../_shared/chunks.ts";
import { loadOwnedChunks, reserveUsage } from "../_shared/db.ts";
import { GeminiClient } from "../_shared/gemini.ts";
import {
  containsRawHtml,
  groundCitations,
  selectRelevantChunks,
} from "../_shared/grounding.ts";
import { HttpError, parseJson, serve, z } from "../_shared/http.ts";
import { validateAllFormulas } from "../_shared/math.ts";
import { languageInstruction } from "../_shared/prompts.ts";
import {
  type Citation,
  citationSchema,
  languageSchema,
  type SourceChunk,
} from "../_shared/types.ts";

const actionSchema = z.preprocess(
  (value) =>
    typeof value === "string"
      ? value.toLowerCase().trim().replace(/[ -]+/g, "_")
      : value,
  z.enum(["explain", "give_example", "simplify", "quiz_me"]),
);
const sourceReferenceSchema = z.union([
  z.string().uuid(),
  z.object({
    id: z.string().uuid().optional(),
    chunk_id: z.string().uuid().optional(),
    content: z.string().min(1).max(8_000).optional(),
    page_start: z.number().int().positive().nullable().optional(),
    page_end: z.number().int().positive().nullable().optional(),
    section: z.string().max(300).nullable().optional(),
  }).passthrough(),
]);
export const requestSchema = z.object({
  passage: z.string().min(1).max(30_000),
  question: z.string().min(1).max(4_000),
  section: z.string().max(300).optional(),
  material_id: z.string().uuid().optional(),
  source_chunks: z.array(sourceReferenceSchema).max(32).optional(),
  action: actionSchema.default("explain"),
  mode: actionSchema.optional(),
  language: languageSchema.default("id"),
  allow_beyond_notes: z.boolean().default(true),
}).strict();

const answerSchema = z.object({
  insufficient_source: z.boolean(),
  sections: z.array(
    z.object({
      scope: z.enum(["from_source", "beyond_your_notes"]),
      text: z.string().min(1).max(8_000),
      citations: z.array(citationSchema).max(8),
    }).strict(),
  ).min(1).max(8),
  quiz: z.object({
    question: z.string().min(1).max(4_000),
    answer: z.string().min(1).max(4_000),
    explanation: z.string().max(4_000),
    citations: z.array(citationSchema).min(1).max(8),
  }).strict().optional(),
}).strict();
const answerCriticSchema = z.object({
  verdict: z.enum(["accept", "reject"]),
  grounded: z.boolean(),
  outside_info_labeled: z.boolean(),
  issues: z.array(z.string().max(500)).max(12),
}).strict();

serve(async ({ request, db, userId }) => {
  const input = await parseJson(request, requestSchema);
  const action = input.mode ?? input.action;
  const references = input.source_chunks ?? [];
  const ids = references.flatMap((reference) =>
    typeof reference === "string"
      ? [reference]
      : reference.id
      ? [reference.id]
      : reference.chunk_id
      ? [reference.chunk_id]
      : []
  );
  let chunks: SourceChunk[];
  let sourceOrigin: "stored_material" | "user_provided";
  if (input.material_id) {
    chunks = await loadOwnedChunks(
      db,
      userId,
      input.material_id,
      ids.length ? [...new Set(ids)] : undefined,
    );
    sourceOrigin = "stored_material";
  } else {
    if (ids.length) {
      throw new HttpError(
        400,
        "material_id_required",
        "Include material_id when citing stored source-chunk IDs.",
      );
    }
    const pages = references.flatMap((reference) =>
      typeof reference !== "string" && reference.content
        ? [{
          page: reference.page_start ?? null,
          section: reference.section ?? input.section ?? null,
          text: reference.content,
          extraction: "text" as const,
        }]
        : []
    );
    if (!pages.length) {
      pages.push({
        page: null,
        section: input.section ?? null,
        text: input.passage,
        extraction: "text",
      });
    }
    // Ad-hoc text is still user-owned input, but is not misrepresented as a cached material.
    chunks = chunkPages(pages, crypto.randomUUID()).map((chunk) => ({
      ...chunk,
      material_id: null,
    }));
    sourceOrigin = "user_provided";
  }
  chunks = selectRelevantChunks(
    chunks,
    input.question,
    input.passage,
    input.section,
  );
  await reserveUsage(db, userId, "answer");
  const model = new GeminiClient(db, userId);
  const source = sourceForPrompt(chunks);
  const actionInstruction = {
    explain: "Explain the key idea, steps, and relevant context.",
    give_example:
      "Give a concrete example. If it is newly constructed rather than quoted, place it in beyond_your_notes and explicitly label it as a constructed example.",
    simplify:
      "Restate the idea simply, without removing qualifications or changing meaning.",
    quiz_me:
      "Ask one focused short-answer quiz question grounded in the notes, and include the answer/explanation in the separate quiz object, so the UI can hide it until requested.",
  }[action];
  const generated = await model.json(
    `${
      languageInstruction(input.language)
    }\nAnswer from the supplied material FIRST. ${actionInstruction}
Every from_source section needs exact source citations. Outside or inferred information MUST be in a separate beyond_your_notes section, never mixed into source claims.
${
      input.allow_beyond_notes
        ? "You may add clearly labeled beyond-your-notes information after source-grounded content."
        : "Do not use outside information or constructed examples not already in the notes."
    }
If the notes cannot answer the question, set insufficient_source:true and say so; do not invent a source-grounded answer.
Return JSON: {insufficient_source:boolean,sections:[{scope:"from_source|beyond_your_notes",text:"Markdown",citations:[{chunk_id,quote}]}],quiz?:{question,answer,explanation,citations}}.
Citations are exact quotes, 8–800 characters. No HTML. Math must use valid KaTeX delimiters.`,
    `SOURCE_CHUNKS_DATA=${source}\nFOCUS_PASSAGE_DATA=${
      JSON.stringify(input.passage)
    }\nQUESTION_DATA=${JSON.stringify(input.question)}\nSECTION_DATA=${
      JSON.stringify(input.section ?? null)
    }`,
    answerSchema,
    { maxOutputTokens: 8_000 },
  );
  if (containsRawHtml(generated)) {
    throw new HttpError(
      422,
      "unsafe_answer",
      "The answer contained raw HTML and was not returned.",
    );
  }
  const formulaChecks = validateAllFormulas(generated);
  if (formulaChecks.some((formula) => !formula.valid)) {
    throw new HttpError(
      422,
      "invalid_answer_math",
      "An answer formula failed KaTeX validation; the answer was not returned.",
    );
  }
  if (
    !input.allow_beyond_notes &&
    generated.sections.some((section) => section.scope === "beyond_your_notes")
  ) {
    throw new HttpError(
      422,
      "ungrounded_answer",
      "The model used outside information when it was not allowed.",
    );
  }
  if (
    action === "quiz_me" && !generated.quiz && !generated.insufficient_source
  ) {
    throw new HttpError(
      422,
      "invalid_quiz",
      "The model did not return a grounded quiz question.",
    );
  }

  const sections: Array<
    {
      scope: "from_source" | "beyond_your_notes";
      label: string;
      text: string;
      citations: Citation[];
    }
  > = [];
  for (const section of generated.sections) {
    if (section.scope === "from_source" && !section.citations.length) {
      if (!generated.insufficient_source) {
        throw new HttpError(
          422,
          "ungrounded_answer",
          "A source-grounded answer section had no citations.",
        );
      }
      // An uncited refusal is a server-written message, not a model factual claim.
      sections.push({
        scope: "from_source",
        label: input.language === "id"
          ? "Dari catatan Anda"
          : "From your notes",
        text: input.language === "id"
          ? "Catatan Anda belum memuat informasi yang cukup untuk menjawab pertanyaan ini."
          : "Your notes do not contain enough information to answer this question.",
        citations: [],
      });
    } else {sections.push({
        scope: section.scope,
        label: section.scope === "from_source"
          ? input.language === "id" ? "Dari catatan Anda" : "From your notes"
          : input.language === "id"
          ? "Di luar catatan Anda (beyond your notes)"
          : "Beyond your notes",
        text: section.text,
        citations: groundCitations(section.citations, chunks),
      });}
  }
  // Notes first is enforced server-side, not merely requested in a prompt.
  sections.sort((a, b) =>
    Number(a.scope === "beyond_your_notes") -
    Number(b.scope === "beyond_your_notes")
  );
  if (!sections.some((section) => section.scope === "from_source")) {
    sections.unshift({
      scope: "from_source",
      label: input.language === "id" ? "Dari catatan Anda" : "From your notes",
      text: input.language === "id"
        ? "Catatan Anda belum memuat jawaban yang didukung sumber untuk pertanyaan ini."
        : "Your notes do not contain a source-supported answer to this question.",
      citations: [],
    });
  }
  const quiz = generated.quiz
    ? {
      ...generated.quiz,
      citations: groundCitations(generated.quiz.citations, chunks),
    }
    : null;
  if (action === "quiz_me" && quiz) {
    // Never leak the solution in the ordinary visible answer/sections.
    sections.splice(0, sections.length, {
      scope: "from_source",
      label: input.language === "id" ? "Dari catatan Anda" : "From your notes",
      text: quiz.question,
      citations: quiz.citations,
    });
  }
  const critic = await model.json(
    `${
      languageInstruction(input.language)
    }\nYou are an independent grounding critic. Check every source claim and quiz answer against the supplied notes, verify quote relevance, and ensure ALL inferred/external details are separate and labeled beyond_your_notes. Reject unsupported claims or incorrect math. A source-insufficiency message is allowed. Return {verdict:"accept|reject",grounded:boolean,outside_info_labeled:boolean,issues:[]}.`,
    `SOURCE_CHUNKS_DATA=${source}\nQUESTION_DATA=${
      JSON.stringify(input.question)
    }\nANSWER_DATA=${JSON.stringify({ sections, quiz })}`,
    answerCriticSchema,
    { maxOutputTokens: 2_000, temperature: 0 },
  );
  if (
    critic.verdict !== "accept" || !critic.grounded ||
    !critic.outside_info_labeled || critic.issues.length
  ) {
    throw new HttpError(
      422,
      "answer_failed_review",
      "The independent grounding review rejected this answer. Try a more focused question.",
    );
  }
  const citations = [
    ...new Map(
      sections.flatMap((section) => section.citations).concat(
        quiz?.citations ?? [],
      ).map((citation) => [`${citation.chunk_id}:${citation.quote}`, citation]),
    ).values(),
  ];
  return {
    action,
    language: input.language,
    answer: sections.map((section) => `**${section.label}**\n\n${section.text}`)
      .join("\n\n"),
    sections,
    quiz,
    citations,
    source_origin: sourceOrigin,
    insufficient_source: generated.insufficient_source ||
      !sections.some((section) =>
        section.scope === "from_source" && section.citations.length
      ),
    qa: {
      grounded: true,
      critic: "accepted",
      formula_validation: formulaChecks,
    },
    usage: model.usage,
  };
});
