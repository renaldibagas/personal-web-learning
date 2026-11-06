# LazyStudy Edge Functions

Authenticated, server-only Deno endpoints. No frontend files, root npm
dependencies, or `.env` files are changed. The temporary Gemini credential lives
only in `_shared/config.ts`; rotate it before publishing the repository.
Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` automatically
in its Edge runtime.

## Structure

```text
supabase/functions/
├── generate-items/index.ts
├── upload-process/index.ts
├── qa-answer/index.ts
├── validate-math/index.ts
├── _shared/
│   ├── config.ts         # server credential, model, resource limits
│   ├── http.ts           # bearer-token verification, bounded bodies, CORS/errors
│   ├── db.ts             # ownership, atomic quota reservations, persistence
│   ├── gemini.ts         # server-only REST client, retries, token accounting
│   ├── extract.ts        # PDF, OOXML, legacy PPT, OCR, guarded link readability
│   ├── chunks.ts         # page/section-preserving chunks, offsets, hashes
│   ├── types.ts          # strict request/model-output validation
│   ├── grounding.ts      # exact source quotes, named misconceptions, coverage
│   ├── prompts.ts        # language and subject-specific generation/critic prompts
│   ├── math.ts           # safe KaTeX rendering and a restricted arithmetic parser
│   ├── generation.ts     # independent critic and deterministic QA gates
│   ├── continuation.ts   # user-bound, source-bound HMAC continuations
│   └── pipeline_test.ts
├── requirements.sql
├── deno.json
└── deno.lock
```

## Required database setup

1. Apply `supabase/schema.sql` from the parallel schema task.
2. Apply **`supabase/functions/requirements.sql` afterward**. This adds
   extraction cache columns, DOCX/PPT material types, usage counters, a private
   `materials` Storage bucket, and four **service-role-only** RPCs:
   - `reserve_edge_usage`: row-locked, atomic daily reservations.
   - `record_generation_tokens`: actual input/output token accounting.
   - `save_material_extraction`: material/chunks commit together.
   - `save_generated_items`: ownership/source checks and pending-only inserts.
3. Regenerate Supabase database types after deployment. The parallel
   `supabase/types.ts` describes the base schema, not these extra columns/RPCs.

The support SQL revokes client writes to `generation_usage`, and client writes
to server-maintained material cache/status fields. **Reapply it whenever the
base bootstrap is rerun**, because the bootstrap restores broad usage write
grants. Without these RPCs, endpoints fail closed with `503`; there is no racy
read-then-write or uncapped fallback.

Existing material/item columns stay compatible: `chunks.provenance` stores
section/index/offset details; `items.qa` stores structured flashcard/MCQ/math
content, citations, formulas, QA reports, and generation-run information.
Subjects are normalized to the base schema's five values; richer subject names
are preserved as `metadata.requested_subject` / `qa.requested_subject` and used
in the subject-specific prompt.

### Daily limits

All dates/reset times use UTC. Generation is limited to
`min(profiles.daily_cap, 500)` reserved item slots per user/day. **The base
profile default is 45**: a trusted admin must increase that cap for 100/200+
item runs. Additional caps are 25 processing requests, 100 answers, 100 math
validations, and 200 total Gemini attempts across all endpoints per user/day.
Failed attempts still count; this prevents retry abuse. Tokens are tracked, not
separately capped. Server limits and their SQL counterparts must be changed
together.

## Deployment and checks

After linking a Supabase project, deploy each function with the Supabase CLI:

```sh
supabase functions deploy generate-items
supabase functions deploy upload-process
supabase functions deploy qa-answer
supabase functions deploy validate-math
```

All POSTs need `Authorization: Bearer <Supabase user access token>`. Every
handler verifies the token with `auth.getUser`, including when gateway JWT
verification is disabled for a project's asymmetric signing setup. OPTIONS is
unauthenticated. Do not call these functions with a service-role key from the
browser.

```sh
cd supabase/functions
deno task check
deno task test
deno task lint
deno fmt --check
```

Deno was not installed globally in the task environment; the same checks worked
using `npx --yes --package deno deno task check` / `... task test` (Deno 2.9.6).
They also pass on Deno 2.1.4, the older Supabase-compatible runtime. The frozen
version-4 lockfile preserves compatibility with that runtime. Dependencies use
explicit versioned `npm:` imports so deployment needs no import-map wiring; the
newer linter's import-prefix style rule is intentionally excluded. The 23 tests
do not call Gemini or a live Supabase project. They cover PDF, DOCX, PPT/PPTX,
readability, redirect blocking, grounding, math, critic gates, and token
tampering. The support SQL was additionally smoke-tested twice against an
in-memory PostgreSQL instance with base-schema/auth/storage fixtures.

## Request contracts

### `generate-items`

```json
{
  "material_id": "11111111-1111-4111-8111-111111111111",
  "subject": "math",
  "type": "mcq",
  "quantity": 200,
  "language": "id"
}
```

Types: `flashcard | mcq | math_explanation`; languages: `id | en`; quantities:
1–500, default 10. It loads only the user's material, spreads batches across the
source, generates up to ten items per batch, then runs a **separate independent
Gemini critic**. Critic edits are reviewed again. Exact quotes, provenance,
distinct named MCQ misconceptions, KaTeX syntax, original-equation preservation,
independent math re-solving, substitute-back, and numeric checks gate saving.
New items are always `pending`; nothing auto-approves them.

Requests run at most about 110 seconds. Large quantities may return
`complete:false`, `remaining_quantity`, `saved_item_ids`, and an opaque
`continuation`. Continue the same run with:

```json
{ "continuation": "<token returned by the previous response>" }
```

The token is signed, user-bound, expires after 30 minutes, and rejects changed
source chunks. Do not change parameters between calls. Stable item IDs prevent
duplicate saves on replay and never overwrite an approval/flag. Returned `items`
are only this response's items; accumulate them or load `saved_item_ids`. Handle
a continuation even on a non-2xx error response. Partial successes use 200 and
can contain an `error` field; inspect it rather than assuming every slot passed.
Rejected/failed slots are reported, not silently replaced. Coverage is
calculated from actual saved citations and explicitly measures **chunk citation
coverage**, not syllabus/conceptual completeness.

### `upload-process`

Accepts multipart form data (`file`, optional `title`, `subject`, `material_id`)
or JSON with exactly one source:

- `{ "text": "...", "markdown": true, "subject": "math" }`
- `{ "source_url": "https://example.org/article", "text": "optional paste fallback" }`
- `{ "storage_path": "<user-id>/notes.pdf", "filename": "notes.pdf" }`
- `{ "file_base64": "<raw base64>", "filename": "notes.docx", "mime_type": "..." }`

Supports PDF, DOCX, PPT/PPTX, TXT, Markdown, PNG/JPEG/WebP/HEIC/HEIF. Limits: 15
MiB/file, 200 physical pages/slides, 16 scanned/blank PDF pages, 800,000
extracted characters, 600 chunks. File signatures and selected ZIP expansion
sizes are checked. No text is silently truncated. OCR uses Gemini on the server.
Cache entries are content-addressed and scoped to the user.

Only public HTTPS pages on port 443 are fetched; all DNS addresses and redirects
are checked against private/reserved ranges.
Unreadable/paywalled/JavaScript-only pages return a paste-text fallback
instruction; submitting `text` with the link uses that fallback and labels it as
pasted, not a verified remote copy. For a stronger production SSRF boundary
against DNS rebinding, use an egress proxy that pins the validated destination
IP or a domain allowlist.

PDF pages and presentation order are preserved. DOCX pagination exists only when
saved page breaks are present; unpaginated files/links use sections and offsets.
DOCX extraction covers the main document; Office embedded images/charts and
image-only slides should be exported to PDF/images for OCR. Some old binary PPTs
cannot expose text atoms and correctly request export/paste instead. Complex PDF
fonts/layouts and OCR transcription still need human review; the PDF test emits
a non-fatal standard-font fallback warning. Replacing a material with existing
items is blocked to preserve citations: upload changed sources as a new
material.

### `qa-answer`

```json
{
  "material_id": "11111111-1111-4111-8111-111111111111",
  "passage": "Selected passage",
  "question": "Why does this work?",
  "section": "Algebra",
  "source_chunks": ["22222222-2222-4222-8222-222222222222"],
  "action": "explain",
  "language": "en",
  "allow_beyond_notes": true
}
```

Actions: `explain`, `give_example`, `simplify`, `quiz_me`; human-readable
aliases like `Give example` and `Quiz me` work, as does the `mode` field. Stored
chunk IDs require `material_id`; submitted content cannot impersonate a stored
chunk. Without a material ID, passage/raw chunks are labeled
`source_origin:user_provided` and citations have `material_id:null`. Answers
present notes first and physically separate/language-label outside information
**beyond your notes**. A second critic checks grounding. Quiz answers live only
in the separate `quiz` object, so the UI can hide them. Returns Markdown,
structured sections, source citations, and usage.

### `validate-math`

```json
{
  "formula": "x^2=4",
  "problem": "Solve x squared equals four over the reals.",
  "proposed_solution": "x = -2 or x = 2",
  "equations": [
    { "lhs": "x^2", "rhs": "4", "variable": "x", "solutions": [-2, 2] }
  ],
  "numeric_checks": [{ "expression": "2^2", "expected": 4 }],
  "language": "en"
}
```

Formula fields use bare TeX; numeric evidence uses plain arithmetic, never code
or TeX. The restricted parser supports real arithmetic, common functions, scoped
variables, exact linear/quadratic re-solving, and bounded numeric root searches.
It never uses `eval` or executes expressions as JavaScript. Returns
`katex_valid`, `formula_checks`, independently checked corrections,
`corrected_formula`, math reports, and tri-state `valid`: **null/inconclusive is
not approval**. Syntax alone cannot establish mathematical correctness, and
finite sampling cannot prove general symbolic identities, complex solutions, or
non-polynomial completeness.

## Not verified against live services

No paid Gemini calls, Supabase deployment, project credentials, or real Storage
uploads were exercised. The supplied Gemini key's validity/model access is
unverified. Apply the support SQL and run authenticated integration tests before
connecting production users. No commits were made.
