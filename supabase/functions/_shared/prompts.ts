import type { ItemType, Language } from "./types.ts";

export function languageInstruction(language: Language): string {
  return language === "id"
    ? "Write natural, clear bahasa Indonesia for students, following EYD V. Prefer established Indonesian terminology. Keep TeX commands and machine-readable expression syntax unchanged; decimal points in numeric JSON remain dots."
    : "Write clear, concise English for students.";
}

export function subjectInstruction(subject: string): string {
  if (/cyber|security|keamanan/i.test(subject)) {
    return "Cybersecurity: distinguish threats, vulnerabilities, controls, and evidence. Focus on defensive learning, threat models, cryptographic assumptions, and common security misconceptions; do not invent claims about an actual system.";
  }
  if (/web|html|css/i.test(subject)) {
    return "Web development: distinguish browser/server behavior, HTML semantics, CSS cascade/specificity, accessibility, and HTTP/security assumptions. Honor framework versions in the source and name precise implementation misconceptions.";
  }
  if (/math|matematik|algebra|calculus|kalkulus|statisti/i.test(subject)) {
    return "Mathematics: state domains and assumptions, preserve signs and restrictions, show each justified step, check all real solutions, and substitute into the ORIGINAL equation. Reject extraneous roots. Plain numeric expressions use ^, sqrt(), sin(), cos(), ln(), pi; never code or TeX in numeric evidence.";
  }
  if (/physics|fisika|mechanic|mekanik/i.test(subject)) {
    return "Physics: state the system and assumptions, track SI units and dimensions, distinguish scalars/vectors, and name common sign, unit, and force misconceptions. Recalculate numerical answers independently.";
  }
  if (/chem|kimia/i.test(subject)) {
    return "Chemistry: preserve charge, stoichiometry, units, phase and conditions. Separate observations from inference. Name misconceptions about mole ratios, limiting reagents, equilibrium, or charge conservation when relevant.";
  }
  if (/bio|medicine|medic|anatomi|kedokteran/i.test(subject)) {
    return "Biology/medicine: distinguish mechanisms, evidence, and exceptions. Avoid absolute causal claims not supported by the notes. Do not provide personalized medical advice. Name plausible concept confusions for distractors.";
  }
  if (/program|computer|komputer|coding|software|informatik/i.test(subject)) {
    return "Computing: honor the language/version and assumptions in the material, distinguish syntax from runtime behavior, and name actual misconceptions such as off-by-one errors, scope confusion, mutation, or complexity confusion.";
  }
  if (/history|sejarah|law|hukum|civic/i.test(subject)) {
    return "History/law/civics: preserve dates, jurisdiction, attribution, and context. Distinguish source statements from interpretation. Do not invent quotations, events, or legal rules; identify chronology/causality/jurisdiction misconceptions.";
  }
  if (/econom|ekonomi|account|akuntansi/i.test(subject)) {
    return "Economics/accounting: state assumptions, distinguish correlation/causation, stock/flow and nominal/real values, verify arithmetic and accounting identities, and name specific conceptual misconceptions.";
  }
  return "Stay within the subject and learning level of the source. Test meaningful concepts rather than trivia. Avoid unsupported absolute claims and ambiguous answers.";
}

export function generationInstruction(type: ItemType): string {
  const common =
    `Every item must have type, topic, provenance (from_source or inferred), citations [{chunk_id,quote}], and latex (an array of all bare TeX formulas).
Use from_source only for claims explicitly supported by the source; mark derived examples, calculations, or extrapolations inferred, with supporting source citations.
Copy exact contiguous quotes of 8–800 characters. Never fabricate page numbers or chunk IDs.
Use \\( ... \\) or \\[ ... \\] in prose; each latex entry is bare TeX without delimiters. No HTML or custom macros.
Do not repeat questions. If the material cannot support enough distinct items, return fewer; never invent source claims.
For mathematical calculations add math_evidence: {equations:[{lhs,rhs,variable,solutions,variables,domain?,tolerance:0.0000001}],numeric_checks:[{expression,variables,expected,tolerance:0.0000001}]}.
lhs/rhs/expression are plain numeric expressions (not TeX). Equations are the ORIGINAL problem, solutions are proposed finite real answers, and expected values must not be tautologies invented to pass a check.`;
  if (type === "flashcard") {
    return `${common}\ncontent is {front,back,explanation?}. One focused question and one unambiguous answer per card.`;
  }
  if (type === "mcq") {
    return `${common}\ncontent is {question,options:[{id:"A",text,misconception:null},{id:"B",text,misconception:"specific named misconception"},...],correct_option:"A",explanation}.
Exactly four distinct options A–D and exactly one correct answer. The correct option has misconception:null; each wrong option has a DIFFERENT specific named misconception, not 'wrong answer'. Explain why the correct option is supported. Vary the correct-option position.`;
  }
  return `${common}\ncontent is {question,answer,steps:[{explanation,formula?}],assumptions:[]}.
Every formula in a step is bare TeX. Re-solve and substitute into the original equation. math_evidence is mandatory and must contain meaningful executable checks. If a symbolic/complex proof cannot be checked in real arithmetic, do not fabricate numeric evidence.`;
}

export const CRITIC_INSTRUCTION =
  `You are a SECOND, independent critical reviewer, not the author. Do not rubber-stamp the draft.
Read the source before the draft. Verify every factual claim, the exact citation quote, provenance label, question clarity, answer, and assumptions.
For MCQs, independently answer the question, ensure exactly one correct option, and check that each wrong option is a plausible, distinct, NAMED misconception.
For any mathematical calculation, IGNORE the draft solution initially: independently re-solve the ORIGINAL problem, then compare, substitute all candidate solutions back into the original equation, and produce meaningful numeric checks.
Do not silently change the original equation to make an answer fit. Preserve the original lhs/rhs/variable in evidence. Re-check all real roots when feasible.
Return {"reviews":[{"index":0,"verdict":"accept|revise|reject","grounded":true,"issues":[],"corrected_item":optional complete item,"math_verification":optional {"verdict":"valid|invalid|inconclusive","independent_solution":"your independent derivation","evidence":{"equations":[],"numeric_checks":[]}}}]}.
Use accept ONLY with grounded:true and no unresolved issues. For revise include the COMPLETE corrected item; it will be reviewed again. For insufficient evidence or unverifiable math, reject or mark inconclusive. Math explanations require math_verification.`;
