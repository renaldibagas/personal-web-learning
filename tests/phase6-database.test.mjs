import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { calculateXP } from '../src/lib/gamification.ts';

// A temporary test dependency, not an app dependency. Never connects to Supabase.
const modulePath = process.env.PGLITE_MODULE ?? process.argv[2];
const { PGlite } = modulePath ? await import(pathToFileURL(resolve(modulePath)).href) : await import('@electric-sql/pglite');

await test('Phase 6 SQL: real Postgres rewards, RLS, admin actions, invitations, and quotas', async (t) => {
  const db = new PGlite();
  const people = Object.fromEntries(['admin', 'learner', 'generator', 'unverified', 'legacy', 'mastery', 'uninvited'].map((name) => [name, randomUUID()]));
  const materials = {};
  const rewardItems = [];
  let legacyItem;
  let approveItem;
  let rejectItem;
  const extension = await readFile(new URL('../supabase/gamification.sql', import.meta.url), 'utf8');
  const actor = async (role = 'postgres', id = null) => {
    assert.ok(['postgres', 'anon', 'authenticated', 'service_role'].includes(role));
    await db.exec('reset role');
    await db.query("select pg_catalog.set_config('request.jwt.claim.sub', $1, false)", [id ?? '']);
    if (role !== 'postgres') await db.exec(`set role ${role}`);
  };
  const value = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;
  const makeItem = async (person, type = 'flashcard', difficulty = 'recall', status = 'approved', subject = 'math') => {
    const id = randomUUID();
    await db.query('insert into public.items (id, material_id, type, question, answer, provenance_label, status, subject, difficulty) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [id, materials[person], type, 'A grounded practice question', 'A grounded practice answer', 'from_source', status, subject, difficulty]);
    return id;
  };
  const expectDenied = async (sql, args = []) => assert.rejects(db.query(sql, args), (error) => error.code === '42501');

  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create schema auth;
      create schema storage;
      create table auth.users (id uuid primary key, email varchar(255), raw_user_meta_data jsonb default '{}', email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable set search_path = '' as $$
        select nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
      alter table storage.objects enable row level security;
      create function storage.foldername(name text) returns text[] language sql immutable set search_path = '' as $$
        select pg_catalog.string_to_array(name, '/');
      $$;
      grant usage on schema auth, storage to anon, authenticated, service_role;
    `);
    // Phase 6 does not use vectors. Substitute that column only in this isolated
    // base-schema fixture while executing all real policies/functions unchanged.
    const original = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
    assert.ok(original.includes('create extension if not exists vector with schema extensions;'));
    assert.ok(original.includes('embedding extensions.vector,'));
    await db.exec(original.replace('create extension if not exists vector with schema extensions;', '')
      .replace('embedding extensions.vector,', 'embedding text,'));

    for (const [name, id] of Object.entries(people)) {
      await db.query('insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1,$2,$3,$4)',
        [id, `${name}@example.test`, { full_name: `Test ${name}`, role: 'admin' }, name === 'unverified' ? null : new Date().toISOString()]);
      materials[name] = randomUUID();
      await db.query('insert into public.materials (id,user_id,filename,title,type) values ($1,$2,$3,$4,$5)',
        [materials[name], id, `${name}.txt`, `Private ${name} source`, 'txt']);
    }
    await db.query("update public.profiles set role = 'admin' where id = $1", [people.admin]);
    legacyItem = await makeItem('legacy');
    await db.query('insert into public.review_state (user_id,item_id,last_reviewed,repetitions) values ($1,$2,(now() at time zone \'UTC\')::date - 10,3)', [people.legacy, legacyItem]);
    for (const type of ['flashcard', 'mcq', 'math_explanation', 'code_explanation']) {
      for (const difficulty of ['recall', 'apply', 'trap']) {
        const subject = ['math', 'programming', 'cybersecurity', 'webdev', 'other'][rewardItems.length % 5];
        rewardItems.push({ id: await makeItem('learner', type, difficulty, 'approved', subject), type, difficulty, subject });
      }
    }
    approveItem = await makeItem('generator', 'flashcard', 'recall', 'flagged');
    rejectItem = await makeItem('generator', 'flashcard', 'recall', 'flagged');
    await db.exec(extension);
    await db.exec(extension);

    await t.test('migration is repeatable and never trusts requested signup roles or fabricates legacy XP', async () => {
      await actor();
      assert.equal(await value('select role as result from public.profiles where id = $1', [people.learner]), 'member');
      assert.equal(await value('select xp as result from public.profiles where id = $1', [people.legacy]), 0);
      assert.equal(Number(await value('select count(*) as result from public.review_events where user_id = $1', [people.legacy])), 1);
      assert.equal(await value('select xp as result from public.review_events where user_id = $1', [people.legacy]), 0);
    });

    await t.test('reward rules match TypeScript for all 12 item/difficulty combinations', async () => {
      await actor('authenticated', people.learner);
      let total = 0;
      for (const item of rewardItems) {
        const result = await value('select public.record_review($1,$2) as result', [item.id, 'okay']);
        const xp = calculateXP(item.type, item.difficulty);
        total += xp;
        assert.equal(result.xp_awarded, xp);
        assert.equal(result.xp, total);
        assert.equal(result.streak, 1);
        assert.equal(result.review.user_id, people.learner);
      }
      assert.equal(total, 255);
      assert.equal(await value('select xp as result from public.profiles where id = $1', [people.learner]), 255);
    });

    await t.test('same-day retry is idempotent for XP, review events, and the schedule', async () => {
      await actor('authenticated', people.learner);
      const before = await value('select row_to_json(r) as result from public.review_state r where item_id = $1', [rewardItems[0].id]);
      const retry = await value('select public.record_review($1,$2) as result', [rewardItems[0].id, 'easy']);
      assert.equal(retry.xp_awarded, 0);
      assert.equal(retry.xp, 255);
      assert.deepEqual(retry.review, before);
      const stats = await value('select public.get_gamification() as result');
      assert.equal(stats.weekly_reviews, 12);
      assert.equal(stats.weekly_cards_reviewed, 3);
      assert.equal(stats.weekly_xp, 255);
      assert.equal(stats.review_days.length, 1);
      assert.ok(stats.badges.includes('first_review') && stats.badges.includes('xp_100'));
    });

    await t.test('profiles/history stay owner-only and direct XP, role, badge, quota, and schedule writes are denied', async () => {
      await actor('authenticated', people.generator);
      assert.equal(Number(await value('select count(*) as result from public.profiles where id = $1', [people.learner])), 0);
      assert.equal(Number(await value('select count(*) as result from public.review_events where user_id = $1', [people.learner])), 0);
      await expectDenied('update public.profiles set xp = 999999 where id = $1', [people.generator]);
      await expectDenied("update public.profiles set role = 'admin' where id = $1", [people.generator]);
      await expectDenied('update public.review_state set repetitions = 99 where user_id = $1', [people.generator]);
      await expectDenied("insert into public.profile_badges (user_id,badge_id) values ($1,'xp_5000')", [people.generator]);
      await expectDenied('select public.award_profile_badges($1)', [people.generator]);
      await expectDenied("select public.reserve_edge_usage($1,'generation',1,500)", [people.generator]);
      await expectDenied('select public.admin_list_users()');
      await expectDenied('select public.admin_usage_dashboard(current_date)');
      await expectDenied('select public.admin_flagged_items()');
      await expectDenied('select public.admin_update_global_cap(999999)');
      await expectDenied('select public.admin_update_user($1,$2,500)', [people.generator, 'admin']);
      await expectDenied('select public.admin_moderate_item($1,true)', [approveItem]);
      await expectDenied('select public.record_review($1,$2)', [rewardItems[0].id, 'okay']);
      await actor('anon');
      await expectDenied('select * from public.profiles');
      await expectDenied('select * from public.invites');
      await expectDenied('select public.get_gamification()');
      await expectDenied('select public.record_review($1,$2)', [rewardItems[0].id, 'okay']);
    });

    await t.test('public weekly view uses profile totals, filters previous weeks, and has all five subjects', async () => {
      await actor();
      await db.query("insert into public.review_events (user_id,item_id,activity_date,item_type,subject,difficulty,rating,xp) values ($1,$2,(now() at time zone 'UTC')::date - 21,'flashcard','math','recall','okay',8000)", [people.learner, randomUUID()]);
      await actor('anon');
      const result = (await db.query('select * from public.weekly_leaderboard where id = $1', [people.learner])).rows;
      assert.equal(result.length, 6);
      assert.deepEqual(new Set(result.map((row) => row.subject)), new Set(['all', 'math', 'programming', 'cybersecurity', 'webdev', 'other']));
      const all = result.find((row) => row.subject === 'all');
      assert.equal(Number(all.weekly_xp), 255);
      assert.equal(all.xp, 255);
      assert.equal(Number(all.reviews), 12);
      assert.ok(!('email' in all) && !('role' in all) && !('material_id' in all));
    });

    await t.test('ghost mode excludes the whole user while private XP and badges remain', async () => {
      await actor('authenticated', people.learner);
      await db.query('update public.profiles set ghost_mode = true where id = $1', [people.learner]);
      const own = await value('select public.get_gamification() as result');
      assert.equal(own.weekly_xp, 255);
      assert.ok(own.badges.includes('xp_100'));
      await actor('anon');
      assert.equal(Number(await value('select count(*) as result from public.weekly_leaderboard where id = $1', [people.learner])), 0);
      // The legacy leaderboard view is owner/service-only since it discloses
      // roles anonymously (SQLSTATE 42501 for client roles).
      await assert.rejects(value('select count(*) as result from public.leaderboard where id = $1', [people.learner]), /permission denied/);
      await actor('authenticated', people.learner);
      await db.query('update public.profiles set ghost_mode = false where id = $1', [people.learner]);
    });

    await t.test('streak grows once, resets after a gap, and keeps historical streak badges', async () => {
      await actor();
      const one = await makeItem('legacy');
      const two = await makeItem('legacy');
      await db.query("update public.profiles set streak = 3, longest_streak = 7, last_activity = (now() at time zone 'UTC')::date - 1 where id = $1", [people.legacy]);
      await actor('authenticated', people.legacy);
      assert.equal((await value('select public.record_review($1,$2) as result', [one, 'okay'])).streak, 4);
      assert.equal((await value('select public.record_review($1,$2) as result', [one, 'easy'])).streak, 4);
      await actor();
      await db.query("update public.profiles set last_activity = (now() at time zone 'UTC')::date - 3 where id = $1", [people.legacy]);
      await actor('authenticated', people.legacy);
      assert.equal((await value('select public.record_review($1,$2) as result', [two, 'again'])).streak, 1);
      const stats = await value('select public.get_gamification() as result');
      assert.equal(stats.longest_streak, 7);
      assert.ok(stats.badges.includes('streak_3') && stats.badges.includes('streak_7'));
    });

    await t.test('subject mastery counts distinct mastered items, not repeats of one item', async () => {
      await actor();
      await db.query('update public.profiles set ghost_mode = true where id = $1', [people.mastery]);
      const ids = Array.from({ length: 20 }, () => randomUUID());
      for (const id of ids.slice(0, 19)) await db.query("insert into public.review_events (user_id,item_id,activity_date,item_type,subject,difficulty,rating,xp,mastered) values ($1,$2,(now() at time zone 'UTC')::date,'flashcard','programming','recall','okay',10,true)", [people.mastery, id]);
      for (let day = 1; day <= 5; day++) await db.query("insert into public.review_events (user_id,item_id,activity_date,item_type,subject,difficulty,rating,xp,mastered) values ($1,$2,(now() at time zone 'UTC')::date - $3::integer,'flashcard','programming','recall','okay',10,true)", [people.mastery, ids[0], day]);
      const first = await value('select public.award_profile_badges($1) as result', [people.mastery]);
      assert.ok(!first.includes('mastery_programming'));
      await db.query("insert into public.review_events (user_id,item_id,activity_date,item_type,subject,difficulty,rating,xp,mastered) values ($1,$2,(now() at time zone 'UTC')::date,'flashcard','programming','recall','okay',10,true)", [people.mastery, ids[19]]);
      assert.ok((await value('select public.award_profile_badges($1) as result', [people.mastery])).includes('mastery_programming'));
      await actor('authenticated', people.mastery);
      assert.equal((await value('select public.get_gamification() as result')).subject_mastery.programming, 20);
    });

    await t.test('admin can change generator/member caps but cannot remove the last admin', async () => {
      await actor('authenticated', people.admin);
      const list = (await db.query('select * from public.admin_list_users(0,25,\'\')')).rows;
      assert.equal(list.length, Object.keys(people).length);
      assert.equal(Number(list[0].total_count), list.length);
      assert.ok(list.some((row) => row.email === 'learner@example.test'));
      await value('select public.admin_update_user($1,$2,$3) as result', [people.generator, 'generator', 2]);
      await value('select public.admin_update_user($1,$2,$3) as result', [people.learner, 'member', 1]);
      await assert.rejects(db.query('select public.admin_update_user($1,$2,$3)', [people.admin, 'member', 45]), (error) => error.message.includes('last_admin_required'));
      await assert.rejects(db.query('select public.admin_update_user($1,$2,$3)', [people.learner, 'member', -1]), (error) => error.code === '22023');
      await assert.rejects(db.query('select public.admin_update_global_cap(-1)'), (error) => error.code === '22023');
    });

    await t.test('service reservations enforce individual/global caps and usage/token reporting', async () => {
      await actor('authenticated', people.admin);
      await value('select public.admin_update_global_cap(2) as result');
      await actor('service_role');
      assert.equal((await value("select public.reserve_edge_usage($1,'generation',1,500) as result", [people.learner])).allowed, true);
      const personal = await value("select public.reserve_edge_usage($1,'generation',1,500) as result", [people.learner]);
      assert.equal(personal.allowed, false);
      assert.equal(personal.scope, 'user');
      assert.equal((await value("select public.reserve_edge_usage($1,'generation',1,500) as result", [people.generator])).allowed, true);
      const global = await value("select public.reserve_edge_usage($1,'generation',1,500) as result", [people.generator]);
      assert.equal(global.allowed, false);
      assert.equal(global.scope, 'global');
      await db.query('select public.record_generation_tokens($1,7,3)', [people.learner]);
      await actor('authenticated', people.admin);
      const usage = await value("select public.admin_usage_dashboard((now() at time zone 'UTC')::date,0,25) as result");
      assert.equal(usage.total_count, 2);
      assert.equal(usage.total_users, 2);
      assert.equal(usage.input_tokens, 7);
      assert.equal(usage.output_tokens, 3);
      assert.equal(usage.users.length, 2);
      await value('select public.admin_update_global_cap(0) as result');
      await actor('service_role');
      assert.equal((await value("select public.reserve_edge_usage($1,'generation',1,500) as result", [people.uninvited])).allowed, false);
      assert.equal((await value("select public.reserve_edge_usage($1,'upload',1,25) as result", [people.uninvited])).allowed, true);
    });

    await t.test('moderation approves/rejects without publishing private material or deleting evidence', async () => {
      await actor('authenticated', people.admin);
      assert.equal((await db.query('select * from public.admin_flagged_items(0,25)')).rows.length, 2);
      const approved = await value('select public.admin_moderate_item($1,true) as result', [approveItem]);
      const rejected = await value('select public.admin_moderate_item($1,false) as result', [rejectItem]);
      assert.equal(approved.status, 'approved');
      assert.equal(rejected.status, 'rejected');
      assert.equal(rejected.qa.moderation.reviewed_by, people.admin);
      assert.equal((await db.query('select * from public.admin_flagged_items(0,25)')).rows.length, 0);
      await assert.rejects(db.query('select public.admin_moderate_item($1,true)', [approveItem]), (error) => error.code === '40001');
      await actor();
      assert.equal(await value('select is_shared as result from public.materials where id = $1', [materials.generator]), false);
      await actor('anon');
      assert.equal(Number(await value('select count(*) as result from public.items where id = $1', [approveItem])), 0);
      await actor('authenticated', people.generator);
      await expectDenied('select public.record_review($1,$2)', [rejectItem, 'okay']);
    });

    await t.test('only verified matching member accounts can accept admin-created invitations', async () => {
      await actor('authenticated', people.admin);
      await db.query('insert into public.invites (email,invited_by,role) values ($1,$2,$3)', ['unverified@example.test', people.admin, 'generator']);
      await actor('authenticated', people.unverified);
      assert.equal(await value('select public.accept_invite() as result'), false);
      await actor('authenticated', people.uninvited);
      assert.equal(await value('select public.accept_invite() as result'), false);
      await expectDenied('insert into public.invites (email,invited_by,role) values ($1,$2,$3)', ['attacker@example.test', people.uninvited, 'admin']);
      await actor();
      await db.query('update auth.users set email_confirmed_at = now() where id = $1', [people.unverified]);
      await actor('authenticated', people.unverified);
      assert.equal(await value('select public.accept_invite() as result'), true);
      assert.equal(await value('select public.accept_invite() as result'), false);
      assert.equal(await value('select role as result from public.profiles where id = $1', [people.unverified]), 'generator');
      await actor('authenticated', people.admin);
      assert.equal(await value('select accepted as result from public.invites where email = $1', ['unverified@example.test']), true);
      await db.query('insert into public.invites (email,invited_by,role) values ($1,$2,$3)', ['admin@example.test', people.admin, 'member']);
      assert.equal(await value('select public.accept_invite() as result'), false);
      assert.equal(await value('select role as result from public.profiles where id = $1', [people.admin]), 'admin');
    });

    await t.test('admin authorization is checked against the current profile on every operation', async () => {
      await actor('authenticated', people.admin);
      await value('select public.admin_update_user($1,$2,2) as result', [people.generator, 'admin']);
      await value('select public.admin_update_user($1,$2,45) as result', [people.admin, 'member']);
      await expectDenied('select public.admin_list_users()');
      await expectDenied('select public.admin_usage_dashboard(current_date)');
      await expectDenied('select public.admin_update_global_cap(5000)');
      await actor('authenticated', people.generator);
      await value('select public.admin_update_user($1,$2,45) as result', [people.admin, 'admin']);
    });

    await t.test('reapplying the extension preserves rewards, badges, usage, and moderation outcomes', async () => {
      await actor();
      const before = await value('select jsonb_build_object(\'xp\', (select xp from public.profiles where id = $1), \'events\', (select count(*) from public.review_events), \'badges\', (select count(*) from public.profile_badges), \'usage\', (select sum(count) from public.generation_usage)) as result', [people.learner]);
      await db.exec(extension);
      const after = await value('select jsonb_build_object(\'xp\', (select xp from public.profiles where id = $1), \'events\', (select count(*) from public.review_events), \'badges\', (select count(*) from public.profile_badges), \'usage\', (select sum(count) from public.generation_usage)) as result', [people.learner]);
      assert.deepEqual(after, before);
      assert.equal(await value('select status as result from public.items where id = $1', [rejectItem]), 'rejected');
      assert.equal(await value('select global_daily_cap as result from public.generation_settings'), 0);
    });
  } finally {
    await db.close();
  }
});
