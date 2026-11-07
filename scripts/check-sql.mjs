// Offline release checks against real PostgreSQL; never connects to Supabase.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildReleaseSql } from './build-sql.mjs';

const modulePath = process.env.PGLITE_MODULE;
if (!modulePath) {
  console.error('Set PGLITE_MODULE to the temporary @electric-sql/pglite module path.');
  process.exit(2);
}
const { PGlite } = await import(pathToFileURL(resolve(modulePath)).href);
const db = new PGlite();
const rawExec = db.exec.bind(db);
// pgvector is not used by these checks. Leave every other SQL expression,
// function, grant, and policy unchanged; do not invent pg_catalog helpers.
db.exec = (sql, options) => rawExec(String(sql).replace(
  /create\s+extension\s+if\s+not\s+exists\s+vector\s+with\s+schema\s+extensions;/gi,
  '-- pgvector omitted in this isolated fixture',
), options);

const results = [];
const step = async (name, fn) => {
  try {
    const value = await fn();
    results.push({ name, ok: true });
    return value;
  } catch (error) {
    const difference = error instanceof assert.AssertionError
      ? ` (actual=${JSON.stringify(error.actual)}, expected=${JSON.stringify(error.expected)})`
      : '';
    results.push({ name, ok: false, error: `${String(error.message ?? error).split('\n')[0]}${difference}`.slice(0, 500) });
    return undefined;
  }
};
const expectError = (name, needle, fn) => step(name, () => assert.rejects(
  fn, (error) => String(error.message).includes(needle),
));
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const all = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => (await one(sql, args)).result;
const actor = async (id = null, role = id ? 'authenticated' : null) => {
  assert.ok([null, 'authenticated', 'anon'].includes(role));
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claims', $1, false)", [id ? JSON.stringify({ sub: id, role }) : '']);
  if (role) await db.exec(`set role ${role}`);
};
const U = {
  admin: '11111111-1111-1111-1111-111111111111',
  aliceGen: '22222222-2222-2222-2222-222222222222',
  bob: '33333333-3333-3333-3333-333333333333',
};
const body = 'Rentang penyelesaian persamaan kuadrat diperoleh dengan melengkapkan kuadrat lalu menyeimbangkan kedua ruas.';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

try {
  await db.exec(`
    create schema extensions;
    create type extensions.vector as (value text);
    create schema auth;
    create schema storage;
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create table auth.users (id uuid primary key, email varchar(255), raw_user_meta_data jsonb not null default '{}', email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable set search_path = '' as $$
      select (nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid;
    $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable set search_path = '' as $$
      select pg_catalog.string_to_array(name, '/');
    $$;
    grant usage on schema auth, storage to anon, authenticated, service_role;
  `);

  const release = await buildReleaseSql();
  await step('release bundle has one transaction and one final schema notification', () => {
    for (const statement of ['begin', 'commit']) {
      assert.equal([...release.sql.matchAll(new RegExp(`^${statement};$`, 'gm'))].length, 1);
    }
    assert.equal([...release.sql.matchAll(/^notify pgrst, 'reload schema';$/gm)].length, 1);
  });
  await step('an interrupted release rolls back all new public tables', async () => {
    try {
      await assert.rejects(db.exec(release.sql.replace(/commit;\n$/, 'select public.release_missing_function();\ncommit;\n')),
        (error) => error.code === '42883');
    } finally {
      await db.exec('rollback');
    }
    assert.equal(await scalar("select to_regclass('public.profiles') as result"), null);
    assert.equal(await scalar("select to_regclass('public.community_notes') as result"), null);
  });
  await db.exec(release.sql);
  for (const [name, id] of Object.entries(U)) {
    await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [id, `${name}@example.test`]);
    await db.query('update public.profiles set role = $2 where id = $1',
      [id, name === 'admin' ? 'admin' : name === 'aliceGen' ? 'generator' : 'member']);
  }

  await step('new accounts remain unonboarded after the full release', async () => {
    const rows = await all('select theme, theme_selected_at from public.profiles');
    assert.equal(rows.length, 3);
    assert.ok(rows.every((row) => row.theme === null && row.theme_selected_at === null));
  });
  await step('level calculation uses native PostgreSQL conditional expressions', async () => {
    for (const [xp, level] of [[-1, 1], [0, 1], [100, 2], [900, 4]]) {
      assert.equal(await scalar('select public.level_for_xp($1) as result', [xp]), level);
    }
  });
  await actor();
  await expectError('publishing requires a user even when invoked by the database owner', 'sign_in_required',
    () => db.query("select * from public.publish_community_note(gen_random_uuid(), 'math')"));
  await actor(null, 'anon');
  await expectError('anon cannot access the community shelf', 'permission denied',
    () => db.query('select * from public.list_community_notes()'));
  await expectError('anon cannot access profile RPCs', 'permission denied',
    () => db.query('select public.get_public_profile($1)', [U.bob]));

  await actor(U.bob);
  await expectError('invalid subjects are rejected', 'invalid_subject',
    () => db.query("select * from public.create_community_note('T', $1, 'history')", [body]));
  await expectError('empty content is rejected', 'empty_note',
    () => db.query("select * from public.create_community_note('T', '   ', 'math')"));
  await expectError('overlong titles are rejected', 'invalid_title',
    () => db.query("select * from public.create_community_note(repeat('x', 121), $1, 'math')", [body]));
  await expectError('non-Monday weeks are rejected', 'invalid_week_start',
    () => db.query("select * from public.publish_community_note(gen_random_uuid(), 'math', date '2026-01-06')"));

  const created = await step('creating a note publishes a normalized snapshot and awards 20 XP', async () => {
    const row = await one("select * from public.create_community_note($1, $2, 'math', null, array['kalkulus',' aljabar ','kalkulus'])", ['Kalkulus dasar', body]);
    assert.equal(row.xp_awarded, 20);
    assert.match(row.snapshot.id, uuid);
    assert.match(row.snapshot.note_id, uuid);
    assert.equal(row.snapshot.tags.length, 2);
    assert.deepEqual(new Set(row.snapshot.tags), new Set(['kalkulus', 'aljabar']));
    return row;
  });
  const registryId = created?.snapshot?.id ?? null;
  const noteId = created?.snapshot?.note_id ?? null;
  await step('first publication persists exactly 20 XP', async () => {
    assert.equal(await scalar('select xp as result from public.profiles where id = $1', [U.bob]), 20);
  });
  await step('republishing edits the subject without awarding XP again', async () => {
    const row = await one("select * from public.publish_community_note($1, 'programming')", [noteId]);
    assert.equal(row.xp_awarded, 0);
    assert.equal(row.snapshot.subject, 'programming');
    assert.equal(await scalar('select xp as result from public.profiles where id = $1', [U.bob]), 20);
  });
  await step('owners can withdraw their note', async () => {
    assert.equal((await one('select * from public.unpublish_community_note($1)', [noteId])).published, true);
    assert.equal((await all('select * from public.list_community_notes()')).length, 0);
  });
  await actor(U.aliceGen);
  await expectError('strangers cannot read a withdrawn note', 'note_not_available',
    () => db.query('select * from public.get_community_note($1)', [registryId]));
  await actor(U.bob);
  await step('owners can still read the withdrawn snapshot', async () => {
    assert.equal((await one('select * from public.get_community_note($1)', [registryId])).body, body);
  });
  await step('republishing returns the note to the shelf without more XP', async () => {
    assert.equal((await one("select * from public.publish_community_note($1, 'math')", [noteId])).xp_awarded, 0);
  });
  await step('the shelf and week filter return the expected note and counts', async () => {
    const rows = await all('select * from public.list_community_notes()');
    const weeks = await all('select * from public.list_community_weeks()');
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].total_count), 1);
    assert.equal(rows[0].excerpt.slice(0, 12), body.slice(0, 12));
    assert.ok(rows[0].author_name.length > 0);
    assert.equal(weeks.length, 1);
    const weekStart = weeks[0].week_start instanceof Date
      ? weeks[0].week_start.toISOString().slice(0, 10)
      : weeks[0].week_start;
    assert.equal(weekStart, created.snapshot.week_start);
    assert.equal(Number(weeks[0].note_count), 1);
  });
  await expectError('ordinary members cannot compile notes', 'elevation_required',
    () => db.query('select * from public.compile_community_notes($1::uuid[], $2)', [[registryId], 'M']));

  await actor(U.aliceGen);
  await expectError('compilation rejects unknown notes', 'note_unavailable',
    () => db.query('select * from public.compile_community_notes(array[gen_random_uuid()], null)'));
  await expectError('compilation rejects duplicate selections', 'invalid_selection',
    () => db.query('select * from public.compile_community_notes($1::uuid[], $2)', [[registryId, registryId], 'M2']));
  const compiled = await step('a generator can compile the published snapshot', async () => {
    const row = await one('select * from public.compile_community_notes($1::uuid[], $2)', [[registryId], 'Seleksi kalkulus']);
    assert.match(row.material_id, uuid);
    assert.equal(row.subject, 'math');
    assert.ok(row.chunk_count >= 1);
    assert.equal(row.awarded.length, 1);
    return row;
  });
  await step('compiled chunks retain note provenance and the material is ready', async () => {
    const chunks = await all('select content, provenance from public.chunks where material_id = $1', [compiled?.material_id]);
    const material = await one('select title, status, is_shared, pages from public.materials where id = $1', [compiled?.material_id]);
    assert.ok(chunks.length > 0);
    assert.equal(chunks[0].provenance.metadata.kind, 'community_note');
    assert.equal(chunks[0].provenance.metadata.note_id, noteId);
    assert.equal(material.status, 'ready');
    assert.equal(material.is_shared, true);
    assert.equal(material.pages, 1);
  });
  await actor(U.bob);
  await step('first compilation gives the author exactly 30 more XP', async () => {
    assert.equal(await scalar('select xp as result from public.profiles where id = $1', [U.bob]), 50);
    assert.equal(await scalar('select used_in_generation as result from public.community_notes where id = $1', [registryId]), 1);
  });
  await actor(U.aliceGen);
  await step('a second compilation cannot award the author again', async () => {
    assert.deepEqual((await one('select * from public.compile_community_notes($1::uuid[], null)', [[registryId]])).awarded, []);
    await actor(U.bob);
    assert.equal(await scalar('select xp as result from public.profiles where id = $1', [U.bob]), 50);
  });
  await actor(U.aliceGen);
  await expectError('generators cannot perform admin moderation', 'admin_required',
    () => db.query('select * from public.admin_hide_community_note($1)', [registryId]));
  await actor(U.admin);
  await step('admin removal takes the note off the shelf', async () => {
    assert.equal((await one('select * from public.admin_hide_community_note($1)', [registryId])).hidden, true);
    assert.equal((await all('select * from public.list_community_notes()')).length, 0);
  });
  await step('admin removal is idempotent', async () => {
    assert.equal((await one('select * from public.admin_hide_community_note($1)', [registryId])).hidden, false);
  });
  await actor(U.bob);
  await expectError('an author cannot republish a removed note', 'note_removed_by_admin',
    () => db.query("select * from public.publish_community_note($1, 'math')", [noteId]));

  await actor(U.aliceGen);
  await step('signed-in strangers receive the public profile JSON projection', async () => {
    const profile = await scalar('select public.get_public_profile($1) as result', [U.bob]);
    assert.equal(profile.ghosted, false);
    assert.equal(profile.xp, 50);
    assert.equal(profile.level, 1);
    assert.equal(profile.published_note_count, 0);
    assert.ok(!('email' in profile) && !('role' in profile));
  });
  await actor(U.bob);
  await db.query('update public.profiles set ghost_mode = true where id = $1', [U.bob]);
  await actor(U.aliceGen);
  await step('ghost mode reveals no profile fields to another account', async () => {
    assert.deepEqual(await scalar('select public.get_public_profile($1) as result', [U.bob]), { ghosted: true });
  });
  await expectError('ghost mode rejects note-page reads from another account', 'ghosted_profile',
    () => db.query('select * from public.get_public_profile_notes($1)', [U.bob]));
  await actor(U.bob);
  await step('ghost mode does not hide the owner profile or private XP', async () => {
    const profile = await scalar('select public.get_public_profile($1) as result', [U.bob]);
    assert.equal(profile.ghosted, false);
    assert.equal(profile.xp, 50);
  });
  await expectError('locked borders cannot be equipped', 'border_locked',
    () => db.query("select * from public.update_profile_appearance('legend', 'gradient', 'dawn', null, null)"));
  await step('an unlocked border, gradient, and bio can be saved', async () => {
    const appearance = await one("select * from public.update_profile_appearance('brass', 'gradient', 'ocean', null, 'Halo perfy')");
    assert.equal(appearance.border_style, 'brass');
    assert.equal(appearance.banner_gradient, 'ocean');
    assert.equal(appearance.bio, 'Halo perfy');
  });
  await expectError('a gradient banner rejects an image path', 'invalid_banner_image',
    () => db.query("select * from public.update_profile_appearance(null, 'gradient', 'dawn', $1, null)", [`${U.bob}/x.png`]));
  await step('image banners accept the owner path', async () => {
    const appearance = await one("select * from public.update_profile_appearance(null, 'image', 'dawn', $1, null)", [`${U.bob}/x.png`]);
    assert.equal(appearance.banner_kind, 'image');
    assert.equal(appearance.banner_image_url, `${U.bob}/x.png`);
  });
  await expectError('foreign banner paths are rejected', 'invalid_banner_image',
    () => db.query("select * from public.update_profile_appearance(null, 'image', 'dawn', $1, null)", ['efef/x.png']));
  await expectError('overlong bios are rejected', 'invalid_bio',
    () => db.query("select * from public.update_profile_appearance(null, null, null, null, repeat('a', 289))"));
  await step('appearance changes persist without failed edits leaking through', async () => {
    assert.deepEqual(await one('select bio, border_style, banner_kind, banner_gradient, banner_image_url from public.profiles where id = $1', [U.bob]), {
      bio: 'Halo perfy', border_style: 'brass', banner_kind: 'image', banner_gradient: 'dawn', banner_image_url: `${U.bob}/x.png`,
    });
  });
  const code = await scalar('select learner_code as result from public.profiles where id = $1', [U.bob]);
  await step('the public learner code has the expected stable format', () => assert.match(code, /^[0-9A-F]{8}$/));
  await actor();
  await step('reapplying the complete bundle preserves XP, moderation, appearance, and onboarding', async () => {
    const before = await one('select xp, bio, border_style, banner_image_url, theme_selected_at from public.profiles where id = $1', [U.bob]);
    await db.query('update public.profiles set learner_code = null where id = $1', [U.bob]);
    await db.exec(release.sql);
    assert.deepEqual(await one('select xp, bio, border_style, banner_image_url, theme_selected_at from public.profiles where id = $1', [U.bob]), before);
    assert.equal(await scalar('select learner_code as result from public.profiles where id = $1', [U.bob]), code);
    assert.equal(await scalar('select status as result from public.community_notes where id = $1', [registryId]), 'removed');
    assert.equal(before.theme_selected_at, null);
  });
  await actor(U.admin);
  await step('admin_list_users succeeds with the real varchar(255) auth email type', async () => {
    const users = await all("select * from public.admin_list_users(0, 25, '')");
    assert.equal(users.length, 3);
    assert.ok(users.some((user) => user.email === 'bob@example.test'));
  });
  await actor(U.bob);
  await expectError('direct bio writes are blocked', 'permission denied',
    () => db.query("update public.profiles set bio = 'hack' where id = $1", [U.bob]));
  await expectError('direct XP forgery is blocked', 'permission denied',
    () => db.query('update public.profiles set xp = 99999 where id = $1', [U.bob]));
  await db.query('update public.profiles set ghost_mode = false where id = $1', [U.bob]);
  await actor();
  await db.query("insert into public.review_events (user_id, item_id, activity_date, item_type, subject, difficulty, rating, xp) values ($1, gen_random_uuid(), (now() at time zone 'UTC')::date, 'flashcard', 'math', 'recall', 'okay', 10)", [U.bob]);
  await actor(null, 'anon');
  await step('the actual public weekly rows contain learner codes, not names or avatars', async () => {
    const row = await one("select * from public.weekly_leaderboard where id = $1 and subject = 'all'", [U.bob]);
    assert.equal(row.display_name, code);
    assert.equal(row.avatar_url, null);
    assert.ok(!('email' in row) && !('role' in row));
  });
  await expectError('the legacy role-leaking leaderboard is not readable by anon', 'permission denied',
    () => db.query('select * from public.leaderboard'));
} catch (error) {
  results.push({ name: 'release setup or test sequence', ok: false, error: String(error.message ?? error).split('\n')[0].slice(0, 300) });
} finally {
  await db.close();
}

for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name}${result.error ? `: ${result.error}` : ''}`);
const failed = results.filter((result) => !result.ok).length;
console.log(`${results.length - failed}/${results.length} release SQL checks passed.`);
process.exitCode = failed ? 1 : 0;
