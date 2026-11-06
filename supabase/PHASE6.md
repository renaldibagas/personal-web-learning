# Phase 6 — Gamification, leaderboard, and admin

## Apply the database extension

1. Apply `supabase/schema.sql` as the database owner.
2. If using the older `supabase/functions/requirements.sql`, apply it **before** Phase 6.
3. Apply `supabase/gamification.sql` as the database owner, then reload the app.

The extension is idempotent. Reapply it after rerunning the base schema: it
restricts direct review-state writes and extends the existing quota RPC. It does
not reset profile XP, review history, invitations, caps, or earned badges.

The first admin must still be assigned by a trusted database owner, never by
signup metadata. Further assignments use the role-gated admin screen. The last
admin cannot be demoted through the admin RPC.

## Reward and privacy rules

- `record_review` derives the user, date, item type, difficulty, reward, and review
  schedule on the server. The client supplies only an approved item ID and rating.
- Reviews, profile XP/streak updates, and badge awards commit atomically.
  A retry or second review of the same item on the same UTC day is idempotent.
- Base XP: flashcard **10**, MCQ **15**, math/code explanation **20**. Difficulty
  bonuses: recall **0**, apply **5**, trap **10**.
- Level `n` begins at `100 × (n − 1)²` XP. Levels are display-only calculations
  over the server-maintained profile XP.
- A streak grows once per UTC day, resets on the next activity after a gap, and
  appears inactive after a gap. Historical streak badges remain earned.
- Subject mastery celebrates **20 distinct items** that have each reached at
  least three successful reviews. It is not a claim about exam performance.
- The weekly progress guide is **20 reviews**, not a mandatory goal. Counts are
  recorded item/day reviews, not repeated button clicks.
- Existing legacy review states contribute only their known latest review,
  with **zero retrospective XP**; missing older history is never fabricated.
- `weekly_leaderboard` exposes only learner IDs, XP totals from profiles,
  server-aggregated weekly XP/reviews, active streaks, subject, week, and ghost
  state. UI names are learner codes; emails and private source content are absent.
- Ghost mode excludes the whole user from public boards. Their private XP,
  reviews, streak history, and badges remain available.
- Weeks start on Monday at **00:00 UTC / 07.00 WIB**. The view selects the current
  week dynamically; no cron job or destructive lifetime-XP reset is required.
- Profile RLS remains owner-only. Admin user/usage/moderation RPCs independently
  verify the caller's current admin role and use a fixed, empty search path.

## Admin and generation

Individual generation caps are **0–500 item slots per day**. Generators use the
direct generation path without a queue; their assigned cap and the global safety
cap still apply. Members retain their assigned daily cap. A cap of zero pauses
generation, not studying.

The global default is **5,000 slots/day**, configurable from **0–1,000,000**. The
existing service-only `reserve_edge_usage` RPC takes a singleton row lock before
reserving generation slots across users. Usage is never editable by browser
clients. Reserved slots include unsuccessful generation attempts; model-token
usage and per-day/per-user counts remain available in the admin dashboard.

Moderation changes flagged items to approved/rejected and stores the reviewer
and time in QA metadata. It never makes a private source public. Rejected items
are retained and excluded from practice rather than deleted.

Invitations create access records, **not outbound email**. An admin shares the
signup link separately. `accept_invite`, invoked on workspace startup, requires
the caller's verified email to match a pending invitation. It only changes
member roles, never silently downgrading an existing admin/generator account.

## Verification

```powershell
npx tsc --noEmit
npm run build
node --test tests/gamification.test.mjs
```

`tests/phase6-database.test.mjs` exercises the real SQL in an isolated in-memory
Postgres engine. It uses stub Supabase auth/storage schemas and a text substitute
for the unused vector column; it makes **no requests to the live Supabase project**.
PGlite is a test-only temporary install, not an app dependency:

```powershell
npm install --prefix "$env:LOCALAPPDATA\Temp\opencode\lazystudy-phase6-check" --no-save --package-lock=false @electric-sql/pglite
node tests/phase6-database.test.mjs "$env:LOCALAPPDATA\Temp\opencode\lazystudy-phase6-check\node_modules\@electric-sql\pglite\dist\index.js"
```
