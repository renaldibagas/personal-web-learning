import { deepEqual, equal, ok, rejects, throws } from "node:assert/strict";
import { strToU8, zipSync } from "npm:fflate@0.8.2";
import * as CFB from "npm:cfb@1.2.2";
import { chunkPages } from "./chunks.ts";
import {
  type ContinuationState,
  openContinuation,
  sealContinuation,
} from "./continuation.ts";
import { databaseSubject } from "./db.ts";
import {
  detectMime,
  extractFile,
  extractLink,
  extractPlainText,
  isPublicIp,
  ocrDocument,
} from "./extract.ts";
import { GeminiClient } from "./gemini.ts";
import { HttpError, z } from "./http.ts";
import { generateReviewedBatch } from "./generation.ts";
import { coverageReport, groundCitations, validateMcq } from "./grounding.ts";
import {
  evaluateNumeric,
  validateAllFormulas,
  validateEquation,
  validateFormula,
  verifyMathEvidence,
} from "./math.ts";
import {
  equationSchema,
  type GeneratedItem,
  generatedItemSchema,
  mathEvidenceSchema,
  type SourceChunk,
} from "./types.ts";

const materialId = "11111111-1111-4111-8111-111111111111";
const chunkId = "22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";
const source: SourceChunk = {
  id: chunkId,
  material_id: materialId,
  chunk_index: 0,
  content:
    "The correct answer is four. Solve x + 2 = 4 by subtracting 2 from both sides.",
  page_start: 3,
  page_end: 3,
  section: "Algebra",
};
const citation = { chunk_id: chunkId, quote: "The correct answer is four." };

function stubModel(responses: unknown[]): GeminiClient {
  let call = 0;
  return {
    json: (
      _system: string,
      _prompt: string,
      schema: { parse: (value: unknown) => unknown },
    ) => {
      if (call >= responses.length) {
        throw new Error("Unexpected extra model call.");
      }
      return Promise.resolve(schema.parse(responses[call++]));
    },
  } as unknown as GeminiClient;
}

Deno.test("missing model credentials fail before quota reservation or network work", async () => {
  const previous = Deno.env.get("GEMINI_API_KEY");
  let reservations = 0;
  const db = {
    rpc: () => {
      reservations += 1;
      throw new Error("A missing credential must not consume quota.");
    },
  } as unknown as ConstructorParameters<typeof GeminiClient>[0];
  try {
    for (const value of [null, "   "]) {
      if (value === null) Deno.env.delete("GEMINI_API_KEY");
      else Deno.env.set("GEMINI_API_KEY", value);
      await rejects(
        () =>
          new GeminiClient(db, userId).json(
            "test",
            "test",
            z.object({ value: z.string() }),
          ),
        (error: unknown) =>
          error instanceof HttpError && error.status === 503 &&
          error.code === "model_not_configured",
      );
    }
    equal(reservations, 0);
  } finally {
    if (previous === undefined) Deno.env.delete("GEMINI_API_KEY");
    else Deno.env.set("GEMINI_API_KEY", previous);
  }
});

Deno.test("KaTeX syntax validation rejects malformed and unsafe formulas", () => {
  equal(validateFormula("\\frac{1}{2} + x^2").valid, true);
  equal(validateFormula("\\frac{1}{").valid, false);
  equal(validateFormula("\\href{javascript:alert(1)}{x}").valid, false);
  equal(validateFormula("\\gdef\\x{a}\\x").valid, false);
  equal(validateFormula("\\notARealCommand{x}").valid, false);
});

Deno.test("all Markdown math delimiters and explicit formulas are checked", () => {
  const checks = validateAllFormulas({
    front: "Use \\(x^2\\) and $$\\frac{1}{2}$$.",
    back: "$x+1$",
    steps: [{ formula: "\\sqrt{4}" }],
    latex: ["x^2"],
  });
  equal(checks.length, 4);
  ok(checks.every((check) => check.valid));
  equal(validateAllFormulas({ text: "An unfinished \\(x+2" })[0]?.valid, false);
  equal(validateAllFormulas({ text: "An unfinished $$x+2" })[0]?.valid, false);
  equal(validateAllFormulas({ text: "Price: \\$5 or $5 today." }).length, 0);
});

Deno.test("numeric parser has correct arithmetic, powers, functions, and implicit multiplication", () => {
  equal(evaluateNumeric("2 + 3 * 4"), 14);
  equal(evaluateNumeric("-2^2"), -4);
  equal(evaluateNumeric("2^3^2"), 512);
  equal(evaluateNumeric("2x + 2(x+1)", { x: 3 }), 14);
  equal(evaluateNumeric("sqrt(16) + sin(pi/2)"), 5);
  equal(evaluateNumeric("pow(2, 3) + max(2, 4)"), 12);
  equal(evaluateNumeric("1e3 / 2"), 500);
});

Deno.test("numeric parser rejects code, assignments, inherited functions, undefined values, and infinity", () => {
  for (
    const expression of [
      "Deno.env.get('KEY')",
      "x=2",
      "constructor(2)",
      "process.exit(1)",
      "1/0",
      "sqrt(-1)",
      "x+1",
      "sin(1,2)",
      "2;",
    ]
  ) throws(() => evaluateNumeric(expression));
});

Deno.test("original equations are re-solved and all proposed roots are substituted back", () => {
  const valid = validateEquation(
    equationSchema.parse({
      lhs: "x^2 - 5*x + 6",
      rhs: "0",
      variable: "x",
      solutions: [2, 3],
    }),
  );
  equal(valid.valid, true);
  equal(valid.re_solve.method, "independent_linear_or_quadratic_solve");
  equal(valid.re_solve.all_real_roots_provided, true);
  const wrong = validateEquation(
    equationSchema.parse({
      lhs: "x+2",
      rhs: "4",
      variable: "x",
      solutions: [3],
    }),
  );
  equal(wrong.valid, false);
  equal(wrong.substitutions[0]?.residual, 1);
  equal(
    validateEquation(
      equationSchema.parse({
        lhs: "x^2",
        rhs: "4",
        variable: "x",
        solutions: [2],
      }),
    ).valid,
    false,
  );
  equal(
    validateEquation(
      equationSchema.parse({
        lhs: "2*x+a",
        rhs: "0",
        variable: "x",
        variables: { a: 4 },
        solutions: [-2],
      }),
    ).valid,
    true,
  );
});

Deno.test("bounded non-polynomial solving never claims a completeness proof", () => {
  const result = validateEquation(
    equationSchema.parse({
      lhs: "x^3",
      rhs: "8",
      variable: "x",
      solutions: [2],
      domain: [-5, 5],
    }),
  );
  equal(result.valid, true);
  equal(result.re_solve.all_real_roots_provided, null);
  ok(result.re_solve.method.includes("not_a_completeness_proof"));
  equal(
    verifyMathEvidence(
      mathEvidenceSchema.parse({ equations: [], numeric_checks: [] }),
    ).valid,
    false,
  );
  equal(
    verifyMathEvidence(
      mathEvidenceSchema.parse({
        numeric_checks: [{ expression: "2+2", expected: 5 }],
      }),
    ).valid,
    false,
  );
});

Deno.test("chunk boundaries retain physical page, section, and exact source offsets", () => {
  const pages = [
    {
      page: 1,
      section: "First",
      text: "one two three ".repeat(300).trim(),
      extraction: "text" as const,
    },
    {
      page: 2,
      section: "Second",
      text: "Different section and page.",
      extraction: "text" as const,
    },
  ];
  const chunks = chunkPages(pages, materialId);
  const text = pages.map((page) => page.text).join("\n\n");
  ok(chunks.length >= 3);
  for (const chunk of chunks) {
    equal(
      chunk.content,
      text.slice(chunk.metadata.char_start, chunk.metadata.char_end),
    );
    equal(chunk.page_start, chunk.page_end);
    ok(chunk.content.length <= 2400);
  }
  equal(chunks.at(-1)?.section, "Second");
  equal(chunks.at(-1)?.page_start, 2);
});

Deno.test("Markdown sections do not invent physical pages", () => {
  const pages = extractPlainText(
    "# First\nA paragraph.\n# Second\nAnother paragraph.",
    true,
  );
  deepEqual(pages.map((page) => page.section), ["First", "Second"]);
  ok(pages.every((page) => page.page === null));
});

Deno.test("grounding requires exact source quotes and derives page/section from the source", () => {
  const citations = groundCitations([{
    ...citation,
    quote: "The correct\nanswer is four.",
  }], [source]);
  equal(citations[0]?.page_start, 3);
  equal(citations[0]?.section, "Algebra");
  throws(() =>
    groundCitations([{ ...citation, quote: "The answer is secretly five." }], [
      source,
    ])
  );
  throws(() =>
    groundCitations([{ ...citation, chunk_id: crypto.randomUUID() }], [source])
  );
  equal(
    coverageReport([source], { [chunkId]: 2 }, { Algebra: 2 }).coverage_percent,
    100,
  );
});

function mcq(): GeneratedItem {
  return generatedItemSchema.parse({
    type: "mcq",
    topic: "Recall",
    provenance: "from_source",
    citations: [citation],
    latex: [],
    content: {
      question: "What is the stated answer?",
      correct_option: "A",
      explanation: "The source explicitly says four.",
      options: [
        { id: "A", text: "Four", misconception: null },
        { id: "B", text: "Five", misconception: "Adding an extra unit" },
        { id: "C", text: "Three", misconception: "Off-by-one subtraction" },
        {
          id: "D",
          text: "Eight",
          misconception: "Confusing doubling with recall",
        },
      ],
    },
  });
}

Deno.test("MCQ distractors must be distinct named misconceptions", () => {
  const item = mcq();
  equal(validateMcq(item).length, 0);
  if (item.type !== "mcq") throw new Error("Bad fixture.");
  item.content.options[1]!.misconception = "wrong answer";
  ok(validateMcq(item).length > 0);
  item.content.options[1]!.id = "A";
  ok(validateMcq(item).some((issue) => issue.includes("unique")));
});

Deno.test("generation requires an independent critic pass before accepting an item", async () => {
  const result = await generateReviewedBatch(
    stubModel([
      { items: [mcq()] },
      {
        reviews: [{ index: 0, verdict: "accept", grounded: true, issues: [] }],
      },
    ]),
    { type: "mcq", subject: "other", language: "en" },
    [source],
    1,
    0,
    Date.now() + 60_000,
  );
  equal(result.accepted.length, 1);
  equal(result.accepted[0]?.qa.human_approval_required, true);
  equal(result.accepted[0]?.citations[0]?.page_start, 3);
});

Deno.test("a critic edit is reviewed again, not automatically accepted", async () => {
  const item = mcq();
  const result = await generateReviewedBatch(
    stubModel([
      { items: [item] },
      {
        reviews: [{
          index: 0,
          verdict: "revise",
          grounded: true,
          issues: ["Improve clarity."],
          corrected_item: item,
        }],
      },
      {
        reviews: [{
          index: 0,
          verdict: "reject",
          grounded: false,
          issues: ["Still unsupported."],
        }],
      },
    ]),
    { type: "mcq", subject: "other", language: "en" },
    [source],
    1,
    0,
    Date.now() + 60_000,
  );
  equal(result.accepted.length, 0);
  equal(result.rejected.length, 1);
});

Deno.test("generation rejects over-quantity responses rather than exceeding a reservation", async () => {
  await rejects(() =>
    generateReviewedBatch(
      stubModel([{ items: [mcq(), mcq()] }]),
      { type: "mcq", subject: "other", language: "en" },
      [source],
      1,
      0,
      Date.now() + 60_000,
    )
  );
});

Deno.test("math generation rejects a critic that changes the original equation", async () => {
  const item = generatedItemSchema.parse({
    type: "math_explanation",
    topic: "Linear equations",
    provenance: "inferred",
    citations: [citation],
    latex: ["x+2=4"],
    math_evidence: {
      equations: [{ lhs: "x+2", rhs: "4", variable: "x", solutions: [2] }],
    },
    content: {
      question: "Solve \\(x+2=4\\).",
      answer: "\\(x=2\\)",
      steps: [{ explanation: "Subtract two.", formula: "x=2" }],
      assumptions: [],
    },
  });
  const result = await generateReviewedBatch(
    stubModel([
      { items: [item] },
      {
        reviews: [{
          index: 0,
          verdict: "accept",
          grounded: true,
          issues: [],
          math_verification: {
            verdict: "valid",
            independent_solution: "x=2",
            evidence: {
              equations: [{
                lhs: "x+1",
                rhs: "3",
                variable: "x",
                solutions: [2],
              }],
            },
          },
        }],
      },
    ]),
    { type: "math_explanation", subject: "math", language: "en" },
    [source],
    1,
    0,
    Date.now() + 60_000,
  );
  equal(result.accepted.length, 0);
  ok(
    result.rejected[0]?.reasons.some((reason) =>
      reason.includes("original equation")
    ),
  );
});

Deno.test("DOCX extraction preserves headings and saved page breaks", async () => {
  const bytes = zipSync({
    "word/document.xml": strToU8(
      '<w:document xmlns:w="urn:test"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Overview</w:t></w:r></w:p><w:p><w:r><w:t>Page one.</w:t><w:br w:type="page"/><w:t>Page two.</w:t></w:r></w:p></w:body></w:document>',
    ),
  });
  const result = await extractFile(bytes, "notes.docx", "", stubModel([]));
  ok(
    result.pages.some((page) => page.page === 1 && page.section === "Overview"),
  );
  ok(result.pages.some((page) => page.page === 2 && page.text === "Page two."));
});

Deno.test("PPTX page numbers follow presentation order, not slide filenames", async () => {
  const bytes = zipSync({
    "ppt/presentation.xml": strToU8(
      '<p:presentation xmlns:p="urn:p" xmlns:r="urn:r"><p:sldIdLst><p:sldId id="5" r:id="rId5"/><p:sldId id="2" r:id="rId2"/></p:sldIdLst></p:presentation>',
    ),
    "ppt/_rels/presentation.xml.rels": strToU8(
      '<Relationships><Relationship Id="rId5" Target="slides/slide5.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>',
    ),
    "ppt/slides/slide5.xml": strToU8(
      '<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>First physical slide</a:t></a:r></a:p></p:sld>',
    ),
    "ppt/slides/slide2.xml": strToU8(
      '<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>Second physical slide</a:t></a:r></a:p></p:sld>',
    ),
  });
  const result = await extractFile(bytes, "deck.pptx", "", stubModel([]));
  deepEqual(result.pages.map((page) => [page.page, page.text]), [[
    1,
    "First physical slide",
  ], [2, "Second physical slide"]]);
});

Deno.test("legacy PPT extracts actual PowerPoint text atoms", async () => {
  const atom = (type: number, payload: Uint8Array, container = false) => {
    const output = new Uint8Array(payload.length + 8);
    const view = new DataView(output.buffer);
    view.setUint16(0, container ? 15 : 0, true);
    view.setUint16(2, type, true);
    view.setUint32(4, payload.length, true);
    output.set(payload, 8);
    return output;
  };
  const text = "Legacy slide text";
  const utf16 = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    new DataView(utf16.buffer).setUint16(i * 2, text.charCodeAt(i), true);
  }
  const persist = atom(1011, new Uint8Array(16));
  const textAtom = atom(4000, utf16);
  const content = new Uint8Array(persist.length + textAtom.length);
  content.set(persist);
  content.set(textAtom, persist.length);
  const compound = CFB.utils.cfb_new();
  CFB.utils.cfb_add(compound, "PowerPoint Document", atom(4080, content, true));
  const result = await extractFile(
    new Uint8Array(CFB.write(compound, { type: "array" })),
    "deck.ppt",
    "",
    stubModel([]),
  );
  equal(result.pages[0]?.text, text);
  equal(result.pages[0]?.page, 1);
});

Deno.test("OCR rejects invented physical page numbers", async () => {
  await rejects(() =>
    ocrDocument(
      new Uint8Array([1]),
      "image/png",
      stubModel([{
        pages: [{ page: 2, section: null, text: "Invented page." }],
      }]),
    )
  );
  await rejects(() =>
    ocrDocument(
      new Uint8Array([1]),
      "application/pdf",
      stubModel([{
        pages: [{ page: 1, section: null, text: "Missing page two." }],
      }]),
      [1, 2],
    )
  );
});

Deno.test("real PDF text extraction works without OCR or native canvas", async () => {
  const content =
    "BT /F1 12 Tf 72 720 Td (Readable PDF source material.) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${
    offsets.slice(1).map((offset) =>
      `${offset.toString().padStart(10, "0")} 00000 n \n`
    ).join("")
  }trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const result = await extractFile(
    strToU8(pdf),
    "source.pdf",
    "",
    stubModel([]),
  );
  equal(result.pages[0]?.page, 1);
  ok(result.pages[0]?.text.includes("Readable PDF source material."));
  equal(result.pages[0]?.extraction, "text");
});

Deno.test("link readability preserves paragraphs and sections without executing HTML", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (() =>
    Promise.resolve(
      new Response(
        `<!doctype html><html><head><title>Study article</title></head><body><main><article><h1>Source heading</h1><p>${
          "A useful source paragraph about studying and learning. ".repeat(15)
        }</p><h2>Next section</h2><p>${
          "Another grounded source paragraph for the next section. ".repeat(
            15,
          )
        }</p><script>throw new Error('never execute')</script></article></main></body></html>`,
        { headers: { "Content-Type": "text/html" } },
      ),
    )) as typeof fetch;
  try {
    const result = await extractLink("https://8.8.8.8/article");
    ok(result.pages.some((page) => page.section === "Next section"));
    ok(
      result.pages.every((page) =>
        page.page === null && !page.text.includes("never execute")
      ),
    );
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("every link redirect is checked before contacting a private address", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (() => {
    calls++;
    return Promise.resolve(
      new Response(null, {
        status: 302,
        headers: { Location: "https://127.0.0.1/private" },
      }),
    );
  }) as typeof fetch;
  try {
    await rejects(() => extractLink("https://8.8.8.8/article"));
    equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("file magic is checked and private/reserved IP ranges are blocked", () => {
  equal(detectMime(strToU8("%PDF-1.4"), "fake.txt"), "application/pdf");
  for (
    const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "169.254.169.254",
      "192.168.1.1",
      "172.16.0.1",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fc00::1",
      "::ffff:127.0.0.1",
      "2001:db8::1",
    ]
  ) equal(isPublicIp(ip), false);
  equal(isPublicIp("8.8.8.8"), true);
  equal(isPublicIp("2606:4700:4700::1111"), true);
  equal(databaseSubject("Biology"), "other");
  equal(databaseSubject("Cybersecurity"), "cybersecurity");
});

Deno.test("signed continuations reject tampering, user changes, and expiry", async () => {
  const state: ContinuationState = {
    version: 1,
    user_id: userId,
    run_id: crypto.randomUUID(),
    parameters: {
      material_id: materialId,
      subject: "math",
      type: "mcq",
      quantity: 200,
      language: "en",
    },
    source_hash: "a".repeat(64),
    offset: 10,
    saved_item_ids: [],
    rejected_count: 10,
    fingerprints: [],
    cited: {},
    topics: {},
    expires_at: Date.now() + 60_000,
  };
  const token = await sealContinuation(state, "test-only-signing-secret");
  deepEqual(
    await openContinuation(token, userId, "test-only-signing-secret"),
    state,
  );
  await rejects(() =>
    openContinuation(
      `${token.slice(0, 4)}X${token.slice(5)}`,
      userId,
      "test-only-signing-secret",
    )
  );
  await rejects(() =>
    openContinuation(token, crypto.randomUUID(), "test-only-signing-secret")
  );
  await rejects(() => openContinuation(token, userId, "wrong-secret"));
  await rejects(() =>
    sealContinuation({ ...state, expires_at: 0 }, "test-only-signing-secret")
  );
  const expired = await sealContinuation({
    ...state,
    expires_at: Date.now() - 1_000,
  }, "test-only-signing-secret");
  await rejects(() =>
    openContinuation(expired, userId, "test-only-signing-secret")
  );
});
