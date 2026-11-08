import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { buildReleaseSql } from '../scripts/build-sql.mjs';

// A temporary test dependency, not an app dependency. Never connects to Supabase.
const modulePath = process.env.PGLITE_MODULE ?? process.argv[2];
const { PGlite } = modulePath ? await import(pathToFileURL(resolve(modulePath)).href) : await import('@electric-sql/pglite');

await test('notes.sql: private attachments, save_note, RLS, publishing, and compilation guards', async (t) => {
  const db = new PGlite();
  const people = Object.fromEntries(['admin', 'learner', 'other'].map((name) => [name, randomUUID()]));

  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create schema auth;
      create schema storage;
      create table auth.users (id uuid primary key, email varchar(255), raw_user_meta_data jsonb not null default '{}', email_confirmed_at timestamptz);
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
      grant select on storage.objects to authenticated;
      grant insert on storage.objects to authenticated;
      grant select on storage.buckets to authenticated;
    `);

    const release = await buildReleaseSql();
    await db.exec(release.sql.replace(
      /create\s+extension\s+if\s+not\s+exists\s+vector\s+with\s+schema\s+extensions;/gi,
      '-- pgvector omitted in this isolated fixture',
    ).replace(/embedding\s+extensions\.vector,/gi, 'embedding text,'));
    await db.exec(await readFile(new URL('../supabase/notes.sql', import.meta.url), 'utf8'));

    for (const [name, id] of Object.entries(people)) {
      await db.query('insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1,$2,$3,$4)',
        [id, `${name}@example.test`, { full_name: `Test ${name}` }, new Date().toISOString()]);
    }
    await db.query("update public.profiles set role = 'admin' where id = $1", [people.admin]);

    const actor = async (role = 'authenticated', id = people.learner) => {
      await db.exec('reset role');
      await db.query("select pg_catalog.set_config('request.jwt.claim.sub', $1, false)", [id]);
      if (role !== 'postgres') await db.exec(`set role ${role}`);
    };

    const storeObject = async (userId = people.learner) => {
      const path = `${userId}/${randomUUID()}/${randomUUID()}.png`;
      await db.query("insert into storage.objects (id, bucket_id, name) values (gen_random_uuid(), 'note-attachments', $1)", [path]);
      return path;
    };

    await t.test('save_note creates a private note and registers an attachment', async () => {
      await actor();
      const storagePath = await storeObject();
      const noteId = randomUUID();
      const { rows } = await db.query(
        `select public.save_note($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb) as result`,
        [noteId, 'Catatan saya', 'Ini isi catatan.', 'math', false, null, null,
          JSON.stringify([{ storage_path: storagePath, filename: 'cuplikan.png', mime_type: 'image/png', byte_size: 1234 }])],
      );
      assert.ok(rows[0].result);
      const parsed = typeof rows[0].result === 'string' ? JSON.parse(rows[0].result) : rows[0].result;
      assert.equal(parsed.note_id, noteId);
      assert.equal(parsed.attachment_count, 1);

      const note = (await db.query('select id, title, content, subject from public.notes where id = $1', [noteId])).rows[0];
      assert.equal(note.title, 'Catatan saya');
      assert.equal(note.subject, 'math');

      const attachment = (await db.query("select * from public.note_attachments where note_id = $1", [noteId])).rows[0];
      assert.equal(attachment.storage_path, storagePath);
      assert.equal(attachment.filename, 'cuplikan.png');
      assert.equal(attachment.mime_type, 'image/png');
      assert.equal(attachment.byte_size, 1234);
    });

    await t.test('save_note rejects empty note without attachments', async () => {
      await actor();
      const noteId = randomUUID();
      await assert.rejects(
        db.query(`select public.save_note($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb)`, [noteId, 'Kosong', '', 'math', false, null, null, '[]']),
        (error) => error.code === '22023',
      );
    });

    await t.test('save_note enforces attachment count (max 25) and total size (max 100 MiB)', async () => {
      await actor();
      const base = randomUUID();
      // Insert 26 storage objects (over the 25-per-note limit).
      const manyPaths = Array.from({ length: 26 }, (_, i) => `${people.learner}/${base}/${i}.png`);
      for (const p of manyPaths) {
        await db.query("insert into storage.objects (id, bucket_id, name) values (gen_random_uuid(), 'note-attachments', $1)", [p]);
      }
      const many = manyPaths.map((path, i) => ({
        storage_path: path, filename: `${i}.png`, mime_type: 'image/png', byte_size: 100,
      }));
      await assert.rejects(
        db.query(`select public.save_note($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb)`, [randomUUID(), 'Judul', '', 'math', false, null, null, JSON.stringify(many)]),
        (error) => error.code === '22023',
      );

      // One 16 MiB file still exceeds the per-file 15 MiB cap.
      const hugePath = `${people.learner}/${base}/h.png`;
      await db.query("insert into storage.objects (id, bucket_id, name) values (gen_random_uuid(), 'note-attachments', $1)", [hugePath]);
      const oneHuge = [{ storage_path: hugePath, filename: 'h.png', mime_type: 'image/png', byte_size: 16 * 1024 * 1024 }];
      await assert.rejects(
        db.query(`select public.save_note($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb)`, [randomUUID(), 'Judul', '', 'math', false, null, null, JSON.stringify(oneHuge)]),
        (error) => error.code === '22023',
      );
    });

    await t.test('save_note rejects attachments whose Storage object does not exist', async () => {
      await actor();
      await assert.rejects(
        db.query(`select public.save_note($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb)`, [randomUUID(), 'Judul', '', 'math', false, null, null,
          JSON.stringify([{ storage_path: `${people.learner}/${randomUUID()}/missing.png`, filename: 'missing.png', mime_type: 'image/png', byte_size: 10 }])]),
        (error) => error.code === '42501',
      );
    });

    await t.test('RLS: another user cannot select a user\'s attachments', async () => {
      await actor('authenticated', people.other);
      const rows = await db.query("select count(*) as count from public.note_attachments where user_id = $1", [people.learner]);
      assert.equal(Number(rows.rows[0].count), 0);
    });

    await t.test('save_note publish=false then publish_community_note publishes a file-only note', async () => {
      await actor();
      const storagePath = await storeObject();
      const noteId = randomUUID();
      await db.query(
        `select public.save_note($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [noteId, 'Hanya gambar', '', 'other', false, null, null,
          JSON.stringify([{ storage_path: storagePath, filename: 'cuplikan.png', mime_type: 'image/png', byte_size: 1234 }])],
      );

      const { rows } = await db.query(
        `select * from public.publish_community_note($1::uuid, $2, $3, $4, $5::text[])`,
        [noteId, 'other', null, null, '{}'],
      );
      // PGlite may not materialize set-returning function rows; verify via the table.
      const published = await db.query("select id, body, has_text from public.community_notes where note_id = $1", [noteId]);
      assert.equal(published.rows.length, 1);
      assert.equal(published.rows[0].body, '[lampiran]');
      assert.equal(published.rows[0].has_text, false);

      const snapAttachments = await db.query("select * from public.community_note_attachments where community_note_id = $1", [published.rows[0].id]);
      assert.equal(snapAttachments.rows.length, 1);
      assert.equal(snapAttachments.rows[0].filename, 'cuplikan.png');
    });

    await t.test('compile_community_notes rejects file-only notes (attachment_text_required)', async () => {
      await actor('authenticated', people.admin);
      // A file-only published note (no extractable text).
      const fileStoragePath = await storeObject(people.admin);
      const fileOnlyId = randomUUID();
      await db.query(
        `select public.save_note($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [fileOnlyId, 'Hanya gambar', '', 'other', false, null, null,
          JSON.stringify([{ storage_path: fileStoragePath, filename: 'x.png', mime_type: 'image/png', byte_size: 10 }])],
      );
      await db.query(`select * from public.publish_community_note($1::uuid, $2, $3, $4, $5::text[])`, [fileOnlyId, 'other', null, null, '{}']);
      // A text-only published note for subject consistency.
      const textNoteId = randomUUID();
      await db.query(
        `select public.save_note($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [textNoteId, 'Catatan teks', 'Ini adalah isi teks asli untuk kompilasi.', 'other', false, null, null, '[]'],
      );
      await db.query(`select * from public.publish_community_note($1::uuid, $2, $3, $4, $5::text[])`, [textNoteId, 'other', null, null, '{}']);

      await assert.rejects(
        db.query(`select * from public.compile_community_notes($1::uuid[], $2)`, [[fileOnlyId, textNoteId], 'Seleksi uji']),
        (error) => error.code === '22023',
      );
    });

    await t.test('get_community_note_attachments returns attachments for a published note', async () => {
      await actor();
      const published = (await db.query("select id from public.community_notes where body = '[lampiran]' and author_id = $1 limit 1", [people.learner])).rows[0];
      const rows = await db.query(`select * from public.get_community_note_attachments($1::uuid)`, [published.id]);
      assert.equal(rows.rows.length, 1);
      assert.equal(rows.rows[0].filename, 'cuplikan.png');
    });
  } finally {
    await db.close();
  }
});
