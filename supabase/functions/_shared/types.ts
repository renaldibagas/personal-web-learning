import { z } from "./http.ts";

export const languageSchema = z.enum(["id", "en"]);
export type Language = z.infer<typeof languageSchema>;
export const itemTypeSchema = z.enum(["flashcard", "mcq", "math_explanation"]);
export type ItemType = z.infer<typeof itemTypeSchema>;

export interface Material {
  id: string;
  user_id: string;
  title: string;
  subject?: string;
  extracted_text?: string | null;
  status?: "uploaded" | "processing" | "ready" | "failed";
  metadata?: Record<string, unknown>;
}

export interface SourceChunk {
  id: string;
  material_id: string | null;
  chunk_index: number;
  content: string;
  page_start: number | null;
  page_end: number | null;
  section: string | null;
  metadata?: Record<string, unknown>;
}

export const citationSchema = z.object({
  chunk_id: z.string().uuid(),
  quote: z.string().min(8).max(800),
}).strict();

export interface Citation extends z.infer<typeof citationSchema> {
  material_id: string | null;
  page_start: number | null;
  page_end: number | null;
  section: string | null;
}

const expressionSchema = z.string().min(1).max(500);
const variablesSchema = z.record(z.number().finite()).default({});
export const numericCheckSchema = z.object({
  expression: expressionSchema,
  variables: variablesSchema,
  expected: z.number().finite(),
  tolerance: z.number().positive().max(0.0001).default(0.0000001),
}).strict();
export type NumericCheck = z.infer<typeof numericCheckSchema>;

export const equationSchema = z.object({
  lhs: expressionSchema,
  rhs: expressionSchema,
  variable: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,23}$/),
  solutions: z.array(z.number().finite()).min(1).max(20),
  variables: variablesSchema,
  // A real-valued interval allows an independent bounded root search.
  domain: z.tuple([z.number().finite(), z.number().finite()]).optional(),
  tolerance: z.number().positive().max(0.0001).default(0.0000001),
}).strict();
export type EquationCheck = z.infer<typeof equationSchema>;

export const mathEvidenceSchema = z.object({
  equations: z.array(equationSchema).max(12).default([]),
  numeric_checks: z.array(numericCheckSchema).max(24).default([]),
}).strict();
export type MathEvidence = z.infer<typeof mathEvidenceSchema>;

const commonItem = {
  provenance: z.enum(["from_source", "inferred"]),
  citations: z.array(citationSchema).min(1).max(8),
  topic: z.string().min(1).max(160),
  latex: z.array(z.string().min(1).max(4_000)).max(40).default([]),
  math_evidence: mathEvidenceSchema.optional(),
};

export const generatedItemSchema = z.discriminatedUnion("type", [
  z.object({
    ...commonItem,
    type: z.literal("flashcard"),
    content: z.object({
      front: z.string().min(1).max(4_000),
      back: z.string().min(1).max(8_000),
      explanation: z.string().max(8_000).optional(),
    }).strict(),
  }).strict(),
  z.object({
    ...commonItem,
    type: z.literal("mcq"),
    content: z.object({
      question: z.string().min(1).max(4_000),
      options: z.array(
        z.object({
          id: z.enum(["A", "B", "C", "D"]),
          text: z.string().min(1).max(2_000),
          misconception: z.string().min(3).max(500).nullable(),
        }).strict(),
      ).length(4),
      correct_option: z.enum(["A", "B", "C", "D"]),
      explanation: z.string().min(1).max(8_000),
    }).strict(),
  }).strict(),
  z.object({
    ...commonItem,
    type: z.literal("math_explanation"),
    content: z.object({
      question: z.string().min(1).max(4_000),
      answer: z.string().min(1).max(8_000),
      steps: z.array(
        z.object({
          explanation: z.string().min(1).max(4_000),
          formula: z.string().min(1).max(4_000).optional(),
        }).strict(),
      ).min(1).max(20),
      assumptions: z.array(z.string().min(1).max(300)).max(12).default([]),
    }).strict(),
  }).strict(),
]);

export type GeneratedItem = z.infer<typeof generatedItemSchema>;
export const generationResponseSchema = z.object({
  items: z.array(generatedItemSchema).max(10),
}).strict();

export const criticResponseSchema = z.object({
  reviews: z.array(
    z.object({
      index: z.number().int().min(0),
      verdict: z.enum(["accept", "revise", "reject"]),
      grounded: z.boolean(),
      issues: z.array(z.string().min(1).max(500)).max(12),
      corrected_item: generatedItemSchema.optional(),
      // This must be derived independently from the problem, not copied from the draft.
      math_verification: z.object({
        verdict: z.enum(["valid", "invalid", "inconclusive"]),
        independent_solution: z.string().max(8_000),
        evidence: mathEvidenceSchema,
      }).strict().optional(),
    }).strict(),
  ).max(10),
}).strict();

export interface ExtractedPage {
  page: number | null;
  section: string | null;
  text: string;
  extraction: "text" | "ocr" | "readability";
}
