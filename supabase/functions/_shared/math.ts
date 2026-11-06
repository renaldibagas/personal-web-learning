// @deno-types="npm:@types/katex@0.16.7"
import katex from "npm:katex@0.16.22";
import { LIMITS } from "./config.ts";
import type { EquationCheck, MathEvidence, NumericCheck } from "./types.ts";

export interface FormulaValidation {
  formula: string;
  valid: boolean;
  error?: string;
}

const forbiddenTex =
  /\\(?:gdef|edef|xdef|def|let|futurelet|newcommand|renewcommand|providecommand|includegraphics|href|url|html\w*)\b/i;

export function validateFormula(formula: string): FormulaValidation {
  if (!formula.trim()) {
    return { formula, valid: false, error: "Formula is empty." };
  }
  if (formula.length > LIMITS.formulaCharacters) {
    return { formula, valid: false, error: "Formula is too long." };
  }
  if (forbiddenTex.test(formula)) {
    return {
      formula,
      valid: false,
      error: "Unsafe or redefining TeX commands are not allowed.",
    };
  }
  try {
    katex.renderToString(formula, {
      throwOnError: true,
      strict: "error",
      trust: false,
      maxExpand: 1_000,
      output: "htmlAndMathml",
    });
    return { formula, valid: true };
  } catch (error) {
    return {
      formula,
      valid: false,
      error: error instanceof Error
        ? error.message.slice(0, 500)
        : "Invalid KaTeX.",
    };
  }
}

function escapedAt(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i--) slashes++;
  return slashes % 2 === 1;
}

function delimitedFormulas(text: string): FormulaValidation[] {
  const formulas: FormulaValidation[] = [];
  for (let i = 0; i < text.length; i++) {
    let opening = "";
    let closing = "";
    if (text.startsWith("\\(", i) && !escapedAt(text, i)) {
      opening = "\\(";
      closing = "\\)";
    } else if (text.startsWith("\\[", i) && !escapedAt(text, i)) {
      opening = "\\[";
      closing = "\\]";
    } else if (text[i] === "$" && !escapedAt(text, i)) {
      opening = text[i + 1] === "$" ? "$$" : "$";
      closing = opening;
    }
    if (!opening) continue;
    const start = i + opening.length;
    let end = text.indexOf(closing, start);
    while (end >= 0 && escapedAt(text, end)) {
      end = text.indexOf(closing, end + closing.length);
    }
    if (end < 0) {
      // An isolated currency amount is not a formula; other unclosed math is rejected.
      if (opening !== "$" || !/^\d[\d,.]*(?:\s|$)/.test(text.slice(start))) {
        formulas.push({
          formula: text.slice(start),
          valid: false,
          error: "Unclosed math delimiter.",
        });
      }
      break;
    }
    formulas.push(validateFormula(text.slice(start, end)));
    i = end + closing.length - 1;
  }
  return formulas;
}

export function validateAllFormulas(value: unknown): FormulaValidation[] {
  const checks: FormulaValidation[] = [];
  const visit = (node: unknown, explicit = false): void => {
    if (typeof node === "string") {
      checks.push(
        ...(explicit ? [validateFormula(node)] : delimitedFormulas(node)),
      );
    } else if (Array.isArray(node)) {
      for (const child of node) visit(child, explicit);
    } else if (node && typeof node === "object") {
      for (const [key, child] of Object.entries(node)) {
        visit(
          child,
          key === "latex" || key === "formula" || key === "formulas" ||
            key === "corrected_formula",
        );
      }
    }
  };
  visit(value);
  if (checks.length > LIMITS.formulas) {
    return [{
      formula: "",
      valid: false,
      error: "Too many formulas in one item.",
    }];
  }
  return [
    ...new Map(
      checks.map((check) => [`${check.formula}:${check.error ?? ""}`, check]),
    ).values(),
  ];
}

type Ast =
  | { kind: "number"; value: number }
  | { kind: "variable"; name: string }
  | { kind: "unary"; op: string; operand: Ast }
  | { kind: "binary"; op: string; left: Ast; right: Ast }
  | { kind: "function"; name: string; args: Ast[] };

const functions: Record<string, (...args: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sqrt: Math.sqrt,
  abs: Math.abs,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log,
  log10: Math.log10,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  min: Math.min,
  max: Math.max,
  pow: Math.pow,
};
const constants: Record<string, number> = { pi: Math.PI, e: Math.E };

function tokenize(expression: string): string[] {
  if (expression.length > 500) {
    throw new Error("Numeric expression is too long.");
  }
  const normalized = expression.replace(/[×·]/g, "*").replace(/÷/g, "/")
    .replace(/−/g, "-").replace(/π/g, "pi").replace(/\*\*/g, "^");
  const tokens: string[] = [];
  let i = 0;
  while (i < normalized.length) {
    if (/\s/.test(normalized[i] ?? "")) {
      i++;
      continue;
    }
    const rest = normalized.slice(i);
    const match = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/) ??
      rest.match(/^[A-Za-z][A-Za-z0-9_]*/) ?? rest.match(/^[()+\-*/^,]/);
    if (!match) {
      throw new Error(
        "Unsupported numeric syntax. Use plain expressions, not TeX, assignments, or code.",
      );
    }
    tokens.push(match[0]);
    i += match[0].length;
    if (tokens.length > 300) {
      throw new Error("Numeric expression is too complex.");
    }
  }
  if (!tokens.length) throw new Error("Numeric expression is empty.");
  return tokens;
}

function parseExpression(expression: string): Ast {
  const tokens = tokenize(expression);
  let position = 0;
  let depth = 0;
  const parse = (minimumPrecedence = 0): Ast => {
    if (++depth > 40) {
      throw new Error("Numeric expression is nested too deeply.");
    }
    const token = tokens[position++];
    let left: Ast;
    if (token === "+" || token === "-") {
      left = { kind: "unary", op: token, operand: parse(3) };
    } else if (token === "(") {
      left = parse();
      if (tokens[position++] !== ")") {
        throw new Error("Missing closing parenthesis.");
      }
    } else if (token && /^(?:\d|\.)/.test(token)) {
      left = { kind: "number", value: Number(token) };
    } else if (token && /^[A-Za-z]/.test(token)) {
      if (Object.hasOwn(functions, token) && tokens[position] === "(") {
        position++;
        const args: Ast[] = [];
        if (tokens[position] !== ")") {
          do {
            args.push(parse());
            if (tokens[position] !== ",") break;
            position++;
          } while (true);
        }
        if (tokens[position++] !== ")") {
          throw new Error("Missing function closing parenthesis.");
        }
        if (
          args.length < 1 || args.length > 8 ||
          (!(["min", "max", "pow"] as string[]).includes(token) &&
            args.length !== 1) ||
          (token === "pow" && args.length !== 2)
        ) throw new Error("Invalid function arity.");
        left = { kind: "function", name: token, args };
      } else left = { kind: "variable", name: token };
    } else {throw new Error(
        "Expected a number, variable, function, or parenthesis.",
      );}

    while (position < tokens.length) {
      const next = tokens[position] ?? "";
      const implicit = /^(?:\d|\.|[A-Za-z]|\()/.test(next);
      const op = implicit ? "*" : next;
      const precedence = op === "+" || op === "-"
        ? 1
        : op === "*" || op === "/"
        ? 2
        : op === "^"
        ? 4
        : -1;
      if (precedence < minimumPrecedence) break;
      if (!implicit) position++;
      left = {
        kind: "binary",
        op,
        left,
        right: parse(op === "^" ? precedence : precedence + 1),
      };
    }
    depth--;
    return left;
  };
  const ast = parse();
  if (position !== tokens.length) {
    throw new Error("Unexpected token in numeric expression.");
  }
  return ast;
}

function evaluateAst(ast: Ast, variables: Record<string, number>): number {
  let result: number;
  if (ast.kind === "number") result = ast.value;
  else if (ast.kind === "variable") {
    const value = Object.hasOwn(variables, ast.name)
      ? variables[ast.name]
      : constants[ast.name];
    if (value === undefined || !Number.isFinite(value)) {
      throw new Error(`Missing finite variable: ${ast.name}.`);
    }
    result = value;
  } else if (ast.kind === "unary") {
    const operand = evaluateAst(ast.operand, variables);
    result = ast.op === "-" ? -operand : operand;
  } else if (ast.kind === "function") {
    const fn = Object.hasOwn(functions, ast.name)
      ? functions[ast.name]
      : undefined;
    if (!fn) throw new Error("Unsupported function.");
    result = fn(...ast.args.map((arg) => evaluateAst(arg, variables)));
  } else {
    const left = evaluateAst(ast.left, variables);
    const right = evaluateAst(ast.right, variables);
    switch (ast.op) {
      case "+":
        result = left + right;
        break;
      case "-":
        result = left - right;
        break;
      case "*":
        result = left * right;
        break;
      case "/":
        result = left / right;
        break;
      case "^":
        result = left ** right;
        break;
      default:
        throw new Error("Unsupported operator.");
    }
  }
  if (!Number.isFinite(result)) {
    throw new Error("Expression is undefined or not a finite real number.");
  }
  return result;
}

// No eval(), new Function(), arbitrary property access, assignments, or code execution.
export function evaluateNumeric(
  expression: string,
  variables: Record<string, number> = {},
): number {
  return evaluateAst(parseExpression(expression), variables);
}

type Polynomial = [number, number, number];
function multiplyPolynomial(a: Polynomial, b: Polynomial): Polynomial | null {
  const output = [0, 0, 0, 0, 0];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      output[i + j] = (output[i + j] ?? 0) + (a[i] ?? 0) * (b[j] ?? 0);
    }
  }
  if ((output[3] ?? 0) !== 0 || (output[4] ?? 0) !== 0) return null;
  return [output[0] ?? 0, output[1] ?? 0, output[2] ?? 0];
}

function polynomial(
  ast: Ast,
  variable: string,
  variables: Record<string, number>,
): Polynomial | null {
  if (ast.kind === "number") return [ast.value, 0, 0];
  if (ast.kind === "variable") {
    return ast.name === variable
      ? [0, 1, 0]
      : [evaluateAst(ast, variables), 0, 0];
  }
  if (ast.kind === "unary") {
    const p = polynomial(ast.operand, variable, variables);
    return p ? p.map((x) => ast.op === "-" ? -x : x) as Polynomial : null;
  }
  if (ast.kind === "function") {
    const args = ast.args.map((arg) => polynomial(arg, variable, variables));
    if (args.some((arg) => !arg || arg[1] !== 0 || arg[2] !== 0)) return null;
    return [evaluateAst(ast, variables), 0, 0];
  }
  const a = polynomial(ast.left, variable, variables);
  const b = polynomial(ast.right, variable, variables);
  if (!a || !b) return null;
  if (ast.op === "+" || ast.op === "-") {
    return a.map((value, i) =>
      value + (ast.op === "+" ? 1 : -1) * (b[i] ?? 0)
    ) as Polynomial;
  }
  if (ast.op === "*") return multiplyPolynomial(a, b);
  if (ast.op === "/" && b[1] === 0 && b[2] === 0 && b[0] !== 0) {
    return a.map((value) => value / b[0]) as Polynomial;
  }
  if (ast.op === "^" && b[1] === 0 && b[2] === 0) {
    if (b[0] === 0) return [1, 0, 0];
    if (b[0] === 1) return a;
    if (b[0] === 2) return multiplyPolynomial(a, a);
  }
  return null;
}

const closeEnough = (a: number, b: number, tolerance: number): boolean =>
  Math.abs(a - b) <=
    Math.min(tolerance, 1e-7) * Math.max(1, Math.abs(a), Math.abs(b));

export function validateNumericCheck(
  check: NumericCheck,
): { valid: boolean; actual?: number; expected: number; error?: string } {
  try {
    const actual = evaluateNumeric(check.expression, check.variables);
    return {
      valid: closeEnough(actual, check.expected, check.tolerance),
      actual,
      expected: check.expected,
    };
  } catch (error) {
    return {
      valid: false,
      expected: check.expected,
      error: error instanceof Error
        ? error.message
        : "Numeric validation failed.",
    };
  }
}

export function validateEquation(check: EquationCheck) {
  try {
    if (Object.hasOwn(check.variables, check.variable)) {
      throw new Error(
        "The solved variable must not be fixed in the variable scope.",
      );
    }
    if (
      check.domain &&
      (check.domain[0] >= check.domain[1] ||
        check.domain[1] - check.domain[0] > 1e6)
    ) throw new Error("Invalid or excessively wide real domain.");
    const lhsAst = parseExpression(check.lhs);
    const rhsAst = parseExpression(check.rhs);
    const substitutions = check.solutions.map((solution) => {
      const scope = { ...check.variables, [check.variable]: solution };
      const lhs = evaluateAst(lhsAst, scope);
      const rhs = evaluateAst(rhsAst, scope);
      const inDomain = !check.domain ||
        (solution >= check.domain[0] && solution <= check.domain[1]);
      return {
        solution,
        lhs,
        rhs,
        residual: lhs - rhs,
        valid: inDomain && closeEnough(lhs, rhs, check.tolerance),
      };
    });
    const left = polynomial(lhsAst, check.variable, check.variables);
    const right = polynomial(rhsAst, check.variable, check.variables);
    let roots: number[] | null = null;
    let method = "unsupported";
    if (left && right) {
      const [c, b, a] = left.map((value, i) =>
        value - (right[i] ?? 0)
      ) as Polynomial;
      method = "independent_linear_or_quadratic_solve";
      if (a !== 0) {
        const discriminant = b * b - 4 * a * c;
        if (discriminant < 0) roots = [];
        else if (discriminant === 0) roots = [-b / (2 * a)];
        else {
          // Stable quadratic formula avoids cancellation for very different root sizes.
          const q = -0.5 * (b + (b >= 0 ? 1 : -1) * Math.sqrt(discriminant));
          roots = [q / a, c / q];
        }
      } else if (b !== 0) roots = [-c / b];
      else if (c !== 0) roots = [];
      else method = "identity_infinite_solutions";
    } else if (check.domain) {
      method = "bounded_numeric_bisection_not_a_completeness_proof";
      roots = [];
      const [lo, hi] = check.domain;
      const fn = (x: number) =>
        evaluateAst(lhsAst, { ...check.variables, [check.variable]: x }) -
        evaluateAst(rhsAst, { ...check.variables, [check.variable]: x });
      let previousX = lo;
      let previousY: number | null = null;
      for (let i = 0; i <= 256; i++) {
        const x = lo + (hi - lo) * i / 256;
        let y: number;
        try {
          y = fn(x);
        } catch {
          previousY = null;
          previousX = x;
          continue;
        }
        if (Math.abs(y) <= Math.min(check.tolerance, 1e-7)) roots.push(x);
        if (previousY !== null && previousY * y < 0) {
          let a = previousX;
          let b = x;
          let fa = previousY;
          for (let iteration = 0; iteration < 65; iteration++) {
            const midpoint = (a + b) / 2;
            let fm: number;
            try {
              fm = fn(midpoint);
            } catch {
              break;
            }
            if (Math.abs(fm) <= Math.min(check.tolerance, 1e-7)) {
              roots.push(midpoint);
              break;
            }
            if (fa * fm < 0) b = midpoint;
            else {
              a = midpoint;
              fa = fm;
            }
          }
        }
        previousX = x;
        previousY = y;
      }
    }
    if (roots && check.domain) {
      roots = roots.filter((root) =>
        root >= check.domain![0] && root <= check.domain![1]
      );
    }
    roots = roots
      ? roots.filter((root, index, all) =>
        Number.isFinite(root) &&
        all.findIndex((other) => closeEnough(root, other, check.tolerance)) ===
          index
      )
      : null;
    const exactPolynomialSolve =
      method === "independent_linear_or_quadratic_solve";
    const candidateMatches = roots === null
      ? null
      : check.solutions.every((solution) =>
        roots!.some((root) => closeEnough(root, solution, check.tolerance))
      );
    const allRootsProvided = roots === null
      ? null
      : roots.every((root) =>
        check.solutions.some((solution) =>
          closeEnough(root, solution, check.tolerance)
        )
      );
    return {
      valid: substitutions.every((entry) => entry.valid) &&
        (!exactPolynomialSolve ||
          (candidateMatches === true && allRootsProvided === true)),
      substitutions,
      re_solve: {
        method,
        roots,
        candidates_match: candidateMatches,
        all_real_roots_provided: exactPolynomialSolve ? allRootsProvided : null,
      },
    };
  } catch (error) {
    return {
      valid: false,
      substitutions: [],
      re_solve: {
        method: "failed",
        roots: null,
        candidates_match: null,
        all_real_roots_provided: null,
      },
      error: error instanceof Error
        ? error.message
        : "Equation validation failed.",
    };
  }
}

export function verifyMathEvidence(evidence: MathEvidence) {
  const equations = evidence.equations.map((equation) => ({
    equation,
    ...validateEquation(equation),
  }));
  const numericChecks = evidence.numeric_checks.map((check) => ({
    check,
    ...validateNumericCheck(check),
  }));
  const hasEvidence = equations.length + numericChecks.length > 0;
  return {
    valid: hasEvidence && equations.every((equation) => equation.valid) &&
      numericChecks.every((check) => check.valid),
    has_evidence: hasEvidence,
    equations,
    numeric_checks: numericChecks,
    limitation:
      "Real-valued checks only. Numeric sampling does not prove symbolic identities or completeness for non-polynomial equations.",
  };
}
