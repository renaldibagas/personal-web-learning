import { sourceForPrompt } from "./chunks.ts";
import { type GeminiClient } from "./gemini.ts";
import { containsRawHtml, groundCitations, validateMcq } from "./grounding.ts";
import { validateAllFormulas, verifyMathEvidence } from "./math.ts";
import { HttpError } from "./http.ts";
import {
  CRITIC_INSTRUCTION,
  generationInstruction,
  languageInstruction,
  subjectInstruction,
} from "./prompts.ts";
import {
  type Citation,
  criticResponseSchema,
  type GeneratedItem,
  generationResponseSchema,
  type ItemType,
  type Language,
  type SourceChunk,
} from "./types.ts";

export interface ReviewedItem {
  item: GeneratedItem;
  citations: Citation[];
  position: number;
  qa: Record<string, unknown>;
}

export interface RejectedItem {
  position: number;
  reasons: string[];
}

function sameOriginalEquations(
  draft: GeneratedItem,
  evidence: ReturnType<
    typeof criticResponseSchema.parse
  >["reviews"][number]["math_verification"],
): boolean {
  const equations = draft.math_evidence?.equations ?? [];
  if (!equations.length) return true;
  const normalize = (value: string) => value.replace(/\s+/g, "");
  const scope = (value: Record<string, number>) =>
    JSON.stringify(
      Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
    );
  return equations.every((equation) =>
    evidence?.evidence.equations.some((candidate) =>
      normalize(equation.lhs) === normalize(candidate.lhs) &&
      normalize(equation.rhs) === normalize(candidate.rhs) &&
      equation.variable === candidate.variable &&
      scope(equation.variables) === scope(candidate.variables) &&
      JSON.stringify(equation.domain ?? null) ===
        JSON.stringify(candidate.domain ?? null)
    )
  );
}

export async function generateReviewedBatch(
  model: GeminiClient,
  parameters: { type: ItemType; subject: string; language: Language },
  chunks: SourceChunk[],
  quantity: number,
  offset: number,
  deadline: number,
): Promise<{ accepted: ReviewedItem[]; rejected: RejectedItem[] }> {
  const source = sourceForPrompt(chunks);
  const instruction = `${languageInstruction(parameters.language)}\n${
    subjectInstruction(parameters.subject)
  }`;
  const draft = await model.json(
    `${instruction}\n${
      generationInstruction(parameters.type)
    }\nReturn JSON only: {"items":[...]}.`,
    `Create up to ${quantity} distinct ${parameters.type} items. Subject data: ${
      JSON.stringify(parameters.subject)
    }. Batch position: ${offset}.
SOURCE_CHUNKS_DATA=${source}`,
    generationResponseSchema,
    { deadline },
  );
  const accepted: ReviewedItem[] = [];
  const rejected: RejectedItem[] = [];
  if (draft.items.length > quantity) {
    throw new HttpError(
      502,
      "model_invalid_output",
      "The model exceeded the reserved batch quantity; nothing from this batch was saved.",
    );
  }
  for (let i = draft.items.length; i < quantity; i++) {
    rejected.push({
      position: offset + i,
      reasons: ["The source did not support another distinct item."],
    });
  }
  if (!draft.items.length) return { accepted, rejected };
  const review = async (items: GeneratedItem[]) =>
    await model.json(
      `${instruction}\n${CRITIC_INSTRUCTION}`,
      `SOURCE_CHUNKS_DATA=${source}\nDRAFT_ITEMS_DATA=${JSON.stringify(items)}`,
      criticResponseSchema,
      { temperature: 0, deadline },
    );
  let reviews = await review(draft.items);
  const revisedIndices = new Set<number>();
  const revisions = reviews.reviews.filter((entry) =>
    entry.verdict === "revise" && entry.corrected_item &&
    entry.index < draft.items.length
  );
  // A critic's edit is a new candidate, not an automatic pass. Review edits independently.
  if (revisions.length) {
    for (const entry of revisions) revisedIndices.add(entry.index);
    const rechecked = await review(
      revisions.map((entry) => entry.corrected_item!),
    );
    const replacement = new Map(
      revisions.map((
        entry,
        index,
      ) => [
        entry.index,
        rechecked.reviews.find((candidate) => candidate.index === index),
      ]),
    );
    reviews = {
      reviews: reviews.reviews.map((entry) =>
        replacement.has(entry.index)
          ? {
            ...(replacement.get(entry.index) ??
              {
                verdict: "reject" as const,
                grounded: false,
                issues: ["The revised item was not reviewed."],
              }),
            index: entry.index,
            corrected_item: entry.corrected_item,
          }
          : entry
      ),
    };
  }

  for (const [index, original] of draft.items.entries()) {
    const entries = reviews.reviews.filter((entry) => entry.index === index);
    const critic = entries[0];
    const item = revisedIndices.has(index) && critic?.corrected_item
      ? critic.corrected_item
      : original;
    const reasons: string[] = [];
    if (
      entries.length !== 1 || !critic || critic.verdict !== "accept" ||
      !critic.grounded || critic.issues.length
    ) {
      reasons.push(
        ...(critic?.issues.length
          ? critic.issues
          : ["The independent critic did not accept this item."]),
      );
    }
    if (item.type !== parameters.type) {
      reasons.push("The generated type did not match the requested type.");
    }
    if (containsRawHtml(item.content)) {
      reasons.push("Raw HTML is not allowed in generated content.");
    }
    reasons.push(...validateMcq(item));
    let citations: Citation[] = [];
    try {
      citations = groundCitations(item.citations, chunks);
    } catch {
      reasons.push("A source citation was missing or not an exact quote.");
    }
    const formulas = validateAllFormulas({
      ...item,
      citations,
      independent_solution: critic?.math_verification?.independent_solution ??
        null,
    });
    if (formulas.some((formula) => !formula.valid)) {
      reasons.push("A KaTeX formula failed server-side validation.");
    }

    const needsMath = item.type === "math_explanation" ||
      !!item.math_evidence || item.latex.some((formula) =>
        /[=+*/]|\\(?:frac|sqrt)|\d/.test(formula)
      );
    let math: ReturnType<typeof verifyMathEvidence> | null = null;
    if (needsMath) {
      const verification = critic?.math_verification;
      if (
        !verification || verification.verdict !== "valid" ||
        !verification.independent_solution.trim()
      ) reasons.push("Independent mathematical re-solving was not conclusive.");
      if (!sameOriginalEquations(original, verification)) {
        reasons.push("The critic changed or omitted the original equation.");
      }
      if (verification) {
        math = verifyMathEvidence(verification.evidence);
        if (!math.valid) {
          reasons.push(
            "Substitute-back or numeric validation failed or had no meaningful evidence.",
          );
        }
      }
      if (item.math_evidence) {
        const proposed = verifyMathEvidence(item.math_evidence);
        if (!proposed.valid) {
          reasons.push(
            "The proposed answer failed its original numeric/equation checks.",
          );
        }
      }
    }

    if (reasons.length) {
      rejected.push({
        position: offset + index,
        reasons: [...new Set(reasons)],
      });
    } else {accepted.push({
        item,
        citations,
        position: offset + index,
        qa: {
          status: "passed",
          critic: "accepted",
          critic_model: "gemini-2.5-flash (separate independent request)",
          grounded: true,
          formula_validation: formulas,
          math_validation: math,
          independent_solution:
            critic?.math_verification?.independent_solution ?? null,
          human_approval_required: true,
        },
      });}
  }
  return { accepted, rejected };
}
