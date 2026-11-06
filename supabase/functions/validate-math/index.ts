import { reserveUsage } from "../_shared/db.ts";
import { GeminiClient } from "../_shared/gemini.ts";
import { HttpError, parseJson, serve, z } from "../_shared/http.ts";
import {
  validateAllFormulas,
  validateFormula,
  verifyMathEvidence,
} from "../_shared/math.ts";
import { containsRawHtml } from "../_shared/grounding.ts";
import { languageInstruction } from "../_shared/prompts.ts";
import {
  equationSchema,
  languageSchema,
  mathEvidenceSchema,
  numericCheckSchema,
} from "../_shared/types.ts";

export const requestSchema = z.object({
  formula: z.string().min(1).max(4_000).optional(),
  formulas: z.array(z.string().min(1).max(4_000)).max(40).optional(),
  problem: z.string().min(1).max(20_000).optional(),
  proposed_solution: z.string().min(1).max(20_000).optional(),
  equations: z.array(equationSchema).max(12).default([]),
  numeric_checks: z.array(numericCheckSchema).max(24).default([]),
  language: languageSchema.default("id"),
}).strict().refine(
  (value) =>
    value.formula || value.formulas?.length || value.problem ||
    value.equations.length || value.numeric_checks.length,
  "Supply formulas, a problem, or executable math checks.",
);

const mathCriticSchema = z.object({
  verdict: z.enum(["valid", "invalid", "inconclusive"]),
  reason: z.string().min(1).max(4_000),
  independent_solution: z.string().max(12_000),
  corrected_answer: z.string().max(12_000).nullable(),
  corrections: z.array(
    z.object({
      original_formula: z.string().max(4_000),
      corrected_formula: z.string().min(1).max(4_000),
      reason: z.string().max(500),
    }).strict(),
  ).max(40),
  evidence: mathEvidenceSchema,
}).strict();

serve(async ({ request, db, userId }) => {
  const input = await parseJson(request, requestSchema);
  await reserveUsage(db, userId, "math");
  const formulas = [
    ...new Set([
      ...(input.formula ? [input.formula] : []),
      ...(input.formulas ?? []),
    ]),
  ];
  const originalChecks = formulas.map(validateFormula);
  const proposedMath = verifyMathEvidence({
    equations: input.equations,
    numeric_checks: input.numeric_checks,
  });
  const hasMathContext = !!input.problem || proposedMath.has_evidence;
  const model = new GeminiClient(db, userId);
  const analysis = hasMathContext || originalChecks.some((check) =>
      !check.valid
    )
    ? await model.json(
      `${
        languageInstruction(input.language)
      }\nYou are an independent mathematical verifier. Ignore the proposed answer initially and re-solve the ORIGINAL problem, then compare it to the proposed solution.
Preserve domains, assumptions, units, and original lhs/rhs/variable/parameter values. Reject extraneous roots. Substitute proposed values back into the original equation and independently recompute numerical results.
For syntax repair only, preserve mathematical meaning; without a problem or meaningful executable evidence, math verdict must be inconclusive even if KaTeX renders.
Return {verdict:"valid|invalid|inconclusive",reason,independent_solution,corrected_answer:null|string,corrections:[{original_formula,corrected_formula,reason}],evidence:{equations:[],numeric_checks:[]}}.
Use bare TeX for corrections and ONLY correct formulas from the supplied formula list. Use plain arithmetic (not TeX or code) in evidence. Never invent tautological checks to claim validity. No symbolic/complex proof can be claimed verified by finite numeric samples.`,
      `PROBLEM_DATA=${
        JSON.stringify(input.problem ?? null)
      }\nPROPOSED_SOLUTION_DATA=${
        JSON.stringify(input.proposed_solution ?? null)
      }\nFORMULAS_DATA=${JSON.stringify(formulas)}\nORIGINAL_EQUATIONS_DATA=${
        JSON.stringify(input.equations)
      }\nNUMERIC_CHECKS_DATA=${JSON.stringify(input.numeric_checks)}`,
      mathCriticSchema,
      { temperature: 0, maxOutputTokens: 8_000 },
    )
    : null;
  if (
    analysis &&
    (containsRawHtml(analysis) ||
      validateAllFormulas({
        independent_solution: analysis.independent_solution,
        corrected_answer: analysis.corrected_answer,
      }).some((formula) => !formula.valid))
  ) {
    throw new HttpError(
      502,
      "invalid_verifier_output",
      "The verifier returned unsafe text or an invalid KaTeX formula.",
    );
  }
  const independentMath = analysis
    ? verifyMathEvidence(analysis.evidence)
    : null;
  const normalize = (value: string) => value.replace(/\s+/g, "");
  const fixedScope = (value: Record<string, number>) =>
    JSON.stringify(
      Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
    );
  const anchorsPreserved = input.equations.every((equation) =>
    analysis?.evidence.equations.some((candidate) =>
      normalize(equation.lhs) === normalize(candidate.lhs) &&
      normalize(equation.rhs) === normalize(candidate.rhs) &&
      equation.variable === candidate.variable &&
      fixedScope(equation.variables) === fixedScope(candidate.variables) &&
      JSON.stringify(equation.domain ?? null) ===
        JSON.stringify(candidate.domain ?? null)
    )
  );
  const corrections = (analysis?.corrections ?? []).map((correction) => {
    if (!formulas.includes(correction.original_formula)) {
      throw new HttpError(
        502,
        "invalid_math_correction",
        "The verifier attempted to correct an unknown formula.",
      );
    }
    return {
      ...correction,
      validation: validateFormula(correction.corrected_formula),
    };
  });
  const formulaChecks = originalChecks.map((check) => ({
    ...check,
    corrected_formula: corrections.find((correction) =>
      correction.original_formula === check.formula &&
      correction.validation.valid
    )?.corrected_formula ?? null,
  }));
  const syntaxValid = originalChecks.every((check) => check.valid);
  const knownInvalid = !syntaxValid ||
    (proposedMath.has_evidence && !proposedMath.valid) ||
    analysis?.verdict === "invalid";
  const verified = syntaxValid && hasMathContext && anchorsPreserved &&
    analysis?.verdict === "valid" && !!analysis.independent_solution.trim() &&
    independentMath?.valid === true &&
    (!proposedMath.has_evidence || proposedMath.valid);
  const status = knownInvalid ? "invalid" : verified ? "valid" : "inconclusive";
  return {
    valid: status === "inconclusive" ? null : status === "valid",
    status,
    katex_valid: syntaxValid,
    formula_checks: formulaChecks,
    corrected_formula: formulaChecks.find((check) =>
      !check.valid && check.corrected_formula
    )
      ?.corrected_formula ?? null,
    corrections,
    corrected_answer: analysis?.corrected_answer ?? null,
    math: {
      independent_verdict: analysis?.verdict ?? "inconclusive",
      independent_solution: analysis?.independent_solution ?? null,
      reason: analysis?.reason ??
        "Only KaTeX syntax was checked. Supply the original problem and executable checks to verify correctness.",
      original_equations_preserved: anchorsPreserved,
      proposed_validation: proposedMath,
      independent_validation: independentMath,
    },
    validation_level: verified
      ? "independent_llm_and_real_numeric_checks"
      : "syntax_or_inconclusive_math",
    limitation:
      "KaTeX syntax is not mathematical correctness. Real arithmetic and linear/quadratic solving are supported; sampling does not prove general symbolic identities, complex solutions, or non-polynomial root completeness.",
    usage: model.usage,
  };
});
