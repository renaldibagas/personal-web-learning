# LazyStudy

A bilingual study app with six visual themes, Supabase authentication and data,
upload/generation pipelines, community notes, public profiles, gamification,
admin tools, and an anonymous weekly leaderboard.
The React/Vite frontend deploys to Cloudflare Pages; backend Edge Functions run
separately on Supabase.

## Version 0.2.0

- Publish or withdraw community notes, browse by subject/week, and let authorized
  generators/admins compile published notes into study material.
- Open ghost-aware public profiles and customize a bio, XP-unlocked border,
  gradient banner, or owner-scoped banner image.
- Keep real names and avatars off the weekly board: it uses stable learner codes.
  Author names on explicitly published community notes are a separate feature.
- Preserve the workspace during profile refreshes, retain dark mode when applying
  a theme, and provide a retry when the initial profile cannot load.
- Include the `admin_list_users` email-type fix and a single-transaction SQL update.

The world feature is paused and **not included in this release**. Its work is
preserved locally in the Git-ignored `.paused/world/` archive.

## Local development

Use Node.js **22 or newer** and npm. Install the existing dependencies and start
the development server:

```sh
npm install
npm run dev
```

Vite serves the app at `http://localhost:5173/` by default. To use your own project
or rotated keys, set the variables from `.env.example` in your shell, or copy the
template to a private local `.env` and replace the key placeholder. Both values
must belong to the same Supabase project. **Never commit `.env`.** Existing
project URL/publishable-key fallbacks remain in `src/lib/supabase.ts`.

Build the production assets, then inspect them locally:

```sh
npm run build
npm run preview
```

The build writes to `dist`; preview normally runs at `http://localhost:4173/`.
`npm run preview` is a local check, not a production hosting server.

## Supabase setup

1. From the repository root, generate the release SQL:

   ```sh
   npm run sql:bundle
   ```

   Open **`.release/lazystudy-0.2.0.sql`** and run the entire file in the Supabase
   project's **SQL editor** as the database owner (not the browser JavaScript
   console). The default project reference is `bdltbobabpzhsyabeqls`.

   The bundle applies these sources in one transaction, with a final schema
   notification only after the complete update:
    1. **`supabase/schema.sql`** — consolidated base schema, RLS, Edge Function
       RPCs, learner codes, and private `materials` Storage bucket.
    2. **`supabase/profile.sql`** — display name, avatar, theme onboarding, and
       the public `avatars` Storage bucket.
    3. **`supabase/gamification.sql`** — XP, streaks, badges, leaderboard, and
       admin RPCs. Weekly identities are learner codes, never profile names or
       avatars; the legacy role-bearing leaderboard is not client-readable.
    4. **`supabase/community.sql`** — published note snapshots, compilation,
       public-profile/appearance RPCs, and owner-scoped banner Storage.

   The complete bundle is repeatable and rolls back if any statement fails.
   Prefer it over separately rerunning base scripts, which can temporarily
   replace newer grants or quota RPCs. **Do not apply the legacy
   `supabase/functions/requirements.sql` afterward.** Assign admin/generator
   roles only through trusted operations. The bundle contains no world SQL.
2. Under **Authentication > Providers > Google**, enable Google OAuth and enter
   a Google Web application's client ID and secret. In Google Cloud, configure
   the consent screen and add the production/local origins under **Authorized
   JavaScript origins**. Add this **Authorized redirect URI**:
   `https://bdltbobabpzhsyabeqls.supabase.co/auth/v1/callback` (use your project's
   callback URL if different). The Google secret stays in Supabase, never Vite.
3. Under **Authentication > URL Configuration**, set **Site URL** to
    `https://personal-web-learning.pages.dev/`, or your canonical HTTPS custom domain. Add these
   exact **Redirect URLs** as needed:
    - `https://personal-web-learning.pages.dev/`
   - Your custom domain's root URL, including the trailing `/`.
   - `http://localhost:5173/` for development.
   - `http://localhost:4173/` for local production preview.
   - Explicit approved Pages preview URLs. If necessary for trusted previews,
      use the project-scoped `https://*.personal-web-learning.pages.dev/**`, not a wildcard
     allowing every Pages project. Prefer exact URLs for production.
4. Enable email authentication for sign-up and magic-link sign-in. Keep email
   confirmation enabled for production and configure an SMTP provider for real
   users. If email templates are customized, ensure links honor the requested
   redirect URL rather than hardcoding localhost.
5. Before redeploying Edge Functions, revoke/rotate the previously committed
   Gemini credential and set its replacement as **`GEMINI_API_KEY`** under
   Supabase **Edge Functions > Secrets**. Alternatively, import it from a private,
   Git-ignored file such as `supabase/.env.local`. Never use a `VITE_*` variable
   for it. Deploy with an available Supabase CLI:

   ```sh
    supabase login
    supabase link --project-ref bdltbobabpzhsyabeqls
    supabase secrets set --env-file supabase/.env.local
   supabase functions deploy upload-process
   supabase functions deploy generate-items
   supabase functions deploy qa-answer
   supabase functions deploy validate-math
   ```

   Skip the `secrets set` command if you set the secret in the dashboard.
   A missing/blank Gemini secret fails closed before a model call or quota
   reservation. See `supabase/functions/README.md` for endpoint contracts and
   server checks. A frontend Git push does not deploy these functions or SQL.

Auth callbacks return to the current origin/path and are detected by the
Supabase client. New accounts see the theme chooser until they select a theme.
Returning accounts open the dashboard using their saved theme or Kertas.
Sign-ups awaiting email confirmation remain on the confirmation screen. All six
themes remain available through **Design lab** and **Settings**.

## Cloudflare Pages deployment

`wrangler.toml` declares the Pages project **lazystudy**, output directory
**dist**, compatibility date **2026-11-06**, and production runtime settings.
This is a static SPA; it needs no Cloudflare Worker entrypoint or Node runtime
compatibility flag.

The existing production site is **personal-web-learning.pages.dev**. Release it
through its existing Git integration on `main`; do not create a new Pages project
or switch deployment modes for this update. The Wrangler project name is an
example for a separate direct-upload installation, not a reason to rename the
existing production project.

### Direct upload with Wrangler

Use an available Wrangler CLI (or prefix the commands with `npx`, without adding
Wrangler to this app's dependencies). Create the Pages project once if it does
not already exist:

```sh
wrangler login
wrangler pages project create lazystudy --production-branch main
```

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the local/CI **build**
environment, replace all placeholders, then build and deploy:

```sh
npm run build
wrangler pages deploy dist --project-name lazystudy --branch main
```

Replace `main` with your configured production branch. Pages selects production
versus preview by branch, not a Workers-style `--env production` flag. Direct
upload deploys existing assets; it does **not** run the build command for you.

### Git-integrated builds

Alternatively, connect the repository when creating a Pages project under
**Workers & Pages**. Choose these build settings:

| Setting | Value |
| --- | --- |
| Project name | Existing `personal-web-learning` project, or your own project |
| Framework preset | React (Vite) |
| Root directory | Repository root |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Production branch | Your release branch (for example, `main`) |

In **Settings > Environment variables**, set `NODE_VERSION=22`,
`VITE_SUPABASE_URL`, and the actual public/publishable `VITE_SUPABASE_ANON_KEY`
for the **Production** build environment. Configure **Preview** separately with
the intended project/key. Do not deploy the placeholder from `.env.example`.

Pages does not support the Workers-only `[build]` section in `wrangler.toml`, so
the build command is recorded there as a comment and configured in Pages/CI.
Vite embeds `VITE_*` values into JavaScript **at build time**; Wrangler Function
runtime variables cannot change them. Changing either Supabase value requires a
fresh build and deployment.

After deployment, finish the Supabase redirect allowlist for the final URL and
smoke-test Google sign-in, email confirmation/magic links, dashboard landing,
uploads, generation, and sign-out on the HTTPS site. Choose Git integration or
Direct Upload when creating the project; switching deployment modes may require
a new Pages project.

## Credentials and key rotation

- **NEVER commit `.env`; rotate development keys post-launch.** `.env.example`
  is the only environment template intended for source control.
- Browser `VITE_*` values are public. Use only a Supabase publishable/anon key,
  with RLS enabled. Never include a service-role/secret key, Gemini credential,
  Google client secret, or database password in frontend variables or assets.
- `supabase/functions/_shared/config.ts` now reads the server-only
  `GEMINI_API_KEY` secret; no replacement credential belongs in source control.
  The old credential still exists in Git history, so revoke/rotate it in its
  owning provider and set the replacement in Supabase before redeploying Edge
  Functions. Removing the source constant does not revoke the historical key.
- For Supabase public-key rotation, create a replacement publishable key under
  **Project Settings > API Keys**, update `VITE_SUPABASE_ANON_KEY` in all Pages/CI
  build environments and private local configuration, then rebuild/redeploy.
  Verify authentication and data access before revoking the old key. Retire or
  update the development fallback in `src/lib/supabase.ts` as part of rotation;
  unconfigured builds must not keep using the revoked key.
- Rotate server/provider secrets in their owning services and Supabase secrets,
  redeploy dependent functions, then revoke the old credentials. If a credential
  was exposed, revoke it immediately rather than waiting for launch.

## Ceria

The second temperament adds three cheerful rooms:

- **D — Taman:** an inset garden-bed sidebar, botanical seed packets, and leafy progress.
- **E — Sorak:** an expressive bento board, cobalt and coral, bold numerals, and ink shadows.
- **F — Kopi:** a study-café menu, warm paper, italic accents, and perforated tickets.

Each includes an **Energi hari ini / Today’s energy** check-in, saved to
`lazystudy.energy`, and a twelve-piece CSS celebration for correct quiz answers.
Reduced-motion mode shows a static sticker and confetti. All controls work with
a keyboard, and new copy is available in Indonesian and English.

`src/cheerful.css` is loaded after the original stylesheet and is scoped to the
three new themes or chooser-only classes. Shared-screen additions are gated by
`isCheerful(direction)`; the preview switcher follows the active temperament.
Use **Design lab** to return to all six directions.

## Checks

```sh
npm test
npm run build
npm run sql:bundle
```

Database checks use an externally installed `@electric-sql/pglite`, not an app
dependency or a live Supabase connection. Set `PGLITE_MODULE` to its
`dist/index.js` path, then run:

```sh
npm run test:db
npm run check:sql
```

Use Node 22.18+ or 24 for the tests' native TypeScript imports. The release SQL
checks exercise real PostgreSQL functions/grants, anonymous and signed-in roles,
rerun safety, and rollback of an interrupted bundle; only pgvector is stubbed.

Verify `dist/index.html` and `wrangler.toml` before deploying. If your installed
Wrangler version supports it, use `wrangler pages deploy dist --dry-run`; some
Pages CLI versions do not offer this flag, so do not substitute a live deployment
for a configuration check. Builds/type checks alone do not verify live Supabase,
OAuth, Storage, or Gemini behavior.
