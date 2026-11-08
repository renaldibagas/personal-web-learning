-- LazyStudy — private note attachments (screenshots, images, PDFs, etc.).
-- Standalone upgrade applied after the v0.2.0 release bundle.
-- No Gemini key or Edge Function changes. Uploads stay private unless a note
-- is explicitly published to the community shelf.
begin;

-- A note row can be referenced jointly by (id, user_id) so attachment rows
-- keep an owner-scoped foreign key. `id` is already the primary key, so this
-- unique constraint is additive and backward compatible.
alter table public.notes
  add column if not exists subject text default 'other'
    check (subject in ('math', 'programming', 'cybersecurity', 'webdev', 'other'));

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'notes_id_user_id_unique') then
    alter table public.notes add constraint notes_id_user_id_unique unique (id, user_id);
  end if;
end $$;

-- Private attachment metadata. The storage object itself lives in the
-- `note-attachments` bucket at <auth.uid()>/<note_id>/<attachment_id>.<ext>.
create table if not exists public.note_attachments (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null,
  user_id uuid not null,
  storage_path text not null unique,
  filename text not null check (char_length(filename) <= 240),
  mime_type text not null
    check (mime_type ~ '^[a-z0-9][a-z0-9!#$&^_.+-]{0,127}/[a-z0-9!#$&^_.+-]{0,127}$'),
  byte_size bigint not null
    check (byte_size > 0 and byte_size <= 15 * 1024 * 1024),
  created_at timestamptz not null default now(),
  constraint note_attachments_note_owner_fkey
    foreign key (note_id, user_id) references public.notes (id, user_id) on delete cascade,
  constraint note_attachments_user_fkey
    foreign key (user_id) references public.profiles (id) on delete cascade
);

alter table public.note_attachments enable row level security;

drop policy if exists note_attachments_owner_crud on public.note_attachments;
create policy note_attachments_owner_crud on public.note_attachments
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Client DML on the metadata table is revoked: save_note is the only write
-- path and validates against Storage before persisting.
revoke all on table public.note_attachments from public, anon, authenticated;
grant select on table public.note_attachments to authenticated;

-- Snapshot copy of attachments for published community notes. It survives
-- private attachment removal so a published note never loses its files.
create table if not exists public.community_note_attachments (
  id uuid primary key default gen_random_uuid(),
  community_note_id uuid not null references public.community_notes (id) on delete cascade,
  storage_path text not null,
  filename text not null check (char_length(filename) <= 240),
  mime_type text not null,
  byte_size bigint not null check (byte_size > 0),
  created_at timestamptz not null default now(),
  constraint community_note_attachments_unique unique (community_note_id, storage_path)
);

alter table public.community_note_attachments enable row level security;

drop policy if exists community_note_attachments_reader on public.community_note_attachments;
create policy community_note_attachments_reader on public.community_note_attachments
  for select to authenticated
  using (
    exists (
      select 1 from public.community_notes c
      where c.id = community_note_attachments.community_note_id
        and (
          c.status = 'published'
          or (c.author_id = (select auth.uid()) and c.status in ('withdrawn', 'removed'))
        )
    )
  );

revoke all on table public.community_note_attachments from public, anon, authenticated;
grant select on table public.community_note_attachments to authenticated;

-- Track whether a community snapshot carries real text (vs file-only marker).
alter table public.community_notes
  add column if not exists has_text boolean default true;

-- ---------------------------------------------------------------------------
-- Structured study week: Week 1-16 within a Semester.
-- Replaces the free-form date picker with academic week + semester tags.
alter table public.community_notes
  add column if not exists week_number integer
    check (week_number is null or (week_number >= 1 and week_number <= 16));

alter table public.community_notes
  add column if not exists semester text
    check (semester is null or semester in ('Semester 1', 'Semester 2', 'Semester 3'));

-- week_start is no longer required; week_number + semester are the structured tags.
alter table public.community_notes alter column week_start drop not null;

-- Backfill existing rows from the old date-based week_start.
update public.community_notes
  set week_number = least(16, greatest(1,
      ((week_start - date '2024-01-01') / 7)::int + 1)),
      semester = case
        when extract(month from week_start) between 1 and 6 then 'Semester 1'
        when extract(month from week_start) between 7 and 12 then 'Semester 2'
        else 'Semester 3'
      end
  where week_number is null and week_start is not null;

-- Storage bucket for private note attachments (separate from source materials).
insert into storage.buckets (id, name, public, file_size_limit)
  values ('note-attachments', 'note-attachments', false, 15 * 1024 * 1024)
  on conflict (id) do update set file_size_limit = excluded.file_size_limit;
do $$ begin
  if exists (select 1 from storage.buckets where id = 'note-attachments' and public) then
    raise exception 'The note-attachments bucket already exists and is public. Make it private before applying this file.';
  end if;
end $$;

drop policy if exists note_attachments_storage_owner_select on storage.objects;
create policy note_attachments_storage_owner_select on storage.objects
  for select to authenticated
  using (bucket_id = 'note-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists note_attachments_storage_owner_insert on storage.objects;
create policy note_attachments_storage_owner_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'note-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- No client update/delete of attachment objects; the server owns the lifecycle.
-- Published snapshot files stay readable until the snapshot is replaced or the
-- note is withdrawn/removed; signed URLs are short-lived.

-- ---------------------------------------------------------------------------
-- community_note_body: attachment-aware so file-only notes can be published.
-- Returns a nonblank marker for file-only notes so the publisher's empty-body
-- guard passes; the real attachments live in note_attachments /
-- community_note_attachments. Exactly one value is always returned.
create or replace function public.community_note_body(p_note_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select nullif(pg_catalog.btrim(n.content), '') from public.notes n where n.id = p_note_id limit 1),
    (select pg_catalog.btrim(string_agg(
             pg_catalog.btrim(s.title) || E'\n' || pg_catalog.btrim(s.content), E'\n\n'
           ))
       from (
         select title, content from public.note_sections
         where note_id = p_note_id and pg_catalog.btrim(content) <> ''
         order by order_index, id
       ) s),
    (select '[lampiran]'::text where exists (
      select 1 from public.note_attachments a
      where a.note_id = p_note_id and a.user_id = (select auth.uid()) limit 1))
  );
$$;

revoke all on function public.community_note_body(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- save_note: create or update a private note and replace its attachment set
-- in one transaction. Attachments are registered only after a successful
-- Storage upload; the RPC validates object existence and ownership before
-- persisting. Caller-chosen note id makes retries idempotent (no duplicate XP).
drop function if exists public.save_note(uuid, text, text, text, boolean, jsonb);
create or replace function public.save_note(
  p_id uuid,
  p_title text,
  p_content text default '',
  p_subject text default 'other',
  p_publish boolean default false,
  p_week_number integer default null,
  p_semester text default null,
  p_attachments jsonb default '[]'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_note_id uuid;
  v_owner uuid;
  v_attachment_count integer;
  v_total_size bigint := 0;
  v_storage_ok boolean;
  v_publish_result jsonb;
begin
  if v_user_id is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_title is null or trim(p_title) = '' then
    raise exception 'note_title_required' using errcode = '22023';
  end if;
  if char_length(trim(p_title)) > 120 then
    raise exception 'note_title_too_long' using errcode = '22023';
  end if;
  if p_subject not in ('math', 'programming', 'cybersecurity', 'webdev', 'other') then
    raise exception 'note_subject_invalid' using errcode = '22023';
  end if;
  if char_length(coalesce(p_content, '')) > 100000 then
    raise exception 'note_content_too_long' using errcode = '22023';
  end if;

  v_attachment_count := coalesce(jsonb_array_length(p_attachments), 0);
  if v_attachment_count > 25 then
    raise exception 'too_many_attachments' using errcode = '22023';
  end if;

  for i in 0 .. v_attachment_count - 1 loop
    declare
      v_path text := (p_attachments -> i ->> 'storage_path');
      v_filename text := (p_attachments -> i ->> 'filename');
      v_mime text := (p_attachments -> i ->> 'mime_type');
      v_size bigint := nullif(p_attachments -> i ->> 'byte_size', '')::bigint;
    begin
      if v_path is null or v_filename is null or v_mime is null or v_size is null then
        raise exception 'attachment_incomplete' using errcode = '22023';
      end if;
      if char_length(v_filename) > 240 then
        raise exception 'attachment_filename_too_long' using errcode = '22023';
      end if;
      if v_mime !~ '^[a-z0-9][a-z0-9!#$&^_.+-]{0,127}/[a-z0-9!#$&^_.+-]{0,127}$' then
        raise exception 'attachment_mime_invalid' using errcode = '22023';
      end if;
      if v_size <= 0 or v_size > 15 * 1024 * 1024 then
        raise exception 'attachment_size_invalid' using errcode = '22023';
      end if;
      -- Path must be <uid>/<noteId>/<attachmentId>.<ext> and owned by the signer.
      if (storage.foldername(v_path))[1] <> v_user_id::text then
        raise exception 'attachment_path_not_owned' using errcode = '42501';
      end if;
      -- The object must exist (uploaded through the owner-only insert policy).
      select exists (
        select 1 from storage.objects o
        where o.bucket_id = 'note-attachments' and o.name = v_path
          and (storage.foldername(o.name))[1] = v_user_id::text
      ) into v_storage_ok;
      if not v_storage_ok then
        raise exception 'attachment_object_missing' using errcode = '42501';
      end if;
      v_total_size := v_total_size + v_size;
    end;
  end loop;

  if v_total_size > 100 * 1024 * 1024 then
    raise exception 'attachments_total_too_large' using errcode = '22023';
  end if;
  if char_length(coalesce(p_content, '')) = 0 and v_attachment_count = 0 then
    raise exception 'note_empty' using errcode = '22023';
  end if;

  -- Create or update the note idempotently by caller-chosen id. A null id is
  -- server-generated; retries with the same id never duplicate the note or XP.
  if p_id is not null then
    v_note_id := p_id;
    insert into public.notes (id, user_id, title, content, subject, exam_id)
      values (v_note_id, v_user_id, trim(p_title), coalesce(p_content, ''), p_subject, null)
    on conflict (id) do update
      set title = excluded.title, content = excluded.content, subject = excluded.subject,
          updated_at = now()
    where public.notes.user_id = v_user_id
    returning id into v_note_id;
    if not found then
      select user_id into v_owner from public.notes where id = p_id;
      if v_owner is null then
        raise exception 'note_not_found' using errcode = '42501';
      end if;
      raise exception 'note_not_found' using errcode = '42501';
    end if;
  else
    v_note_id := gen_random_uuid();
    insert into public.notes (id, user_id, title, content, subject, exam_id)
      values (v_note_id, v_user_id, trim(p_title), coalesce(p_content, ''), p_subject, null)
    returning id into v_note_id;
  end if;

  -- Transactionally replace the attachment set. Objects referenced by committed
  -- rows are never deleted here; orphan cleanup is a separate concern.
  delete from public.note_attachments
  where note_id = v_note_id and user_id = v_user_id;

  for i in 0 .. v_attachment_count - 1 loop
    insert into public.note_attachments (note_id, user_id, storage_path, filename, mime_type, byte_size)
      values (v_note_id, v_user_id,
        (p_attachments -> i ->> 'storage_path'),
        (p_attachments -> i ->> 'filename'),
        (p_attachments -> i ->> 'mime_type'),
        ((p_attachments -> i ->> 'byte_size')::bigint));
  end loop;

  -- Optional explicit publication to the community shelf (first publish: +20 XP).
  if p_publish then
    select public.publish_community_note(v_note_id, p_subject, p_week_number, p_semester, null)::jsonb
      into v_publish_result;
  end if;

  return jsonb_build_object(
    'note_id', v_note_id,
    'attachment_count', v_attachment_count,
    'publish', v_publish_result
  );
end;
$$;

revoke all on function public.save_note(uuid, text, text, text, boolean, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_note(uuid, text, text, text, boolean, integer, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Trigger: copy attachments into the community snapshot on publish, and track
-- whether the snapshot carries real text (so compilation rejects file-only
-- notes which have no extractable educational text).
create or replace function public.refresh_community_note_attachments()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_text_present boolean := false;
begin
  select (coalesce(pg_catalog.btrim(new.body), '') <> '' and new.body <> '[lampiran]')
      or exists (
        select 1 from public.note_sections s
        where s.note_id = new.note_id and pg_catalog.btrim(s.content) <> ''
        limit 1
      ) into v_text_present;

  update public.community_notes set has_text = v_text_present where id = new.id;

  if tg_op = 'INSERT' then
    if new.status = 'published' then
      insert into public.community_note_attachments
        (community_note_id, storage_path, filename, mime_type, byte_size)
      select new.id, a.storage_path, a.filename, a.mime_type, a.byte_size
        from public.note_attachments a where a.note_id = new.note_id;
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    if new.status = 'published' then
      delete from public.community_note_attachments
        where community_note_id = new.id;
      insert into public.community_note_attachments
        (community_note_id, storage_path, filename, mime_type, byte_size)
      select new.id, a.storage_path, a.filename, a.mime_type, a.byte_size
        from public.note_attachments a where a.note_id = new.note_id;
    end if;
    return new;
  end if;
  return null;
end;
$$;

drop trigger if exists community_note_attachments_refresh on public.community_notes;
create trigger community_note_attachments_refresh
  after insert or update of body, status, published_at on public.community_notes
  for each row execute function public.refresh_community_note_attachments();

revoke all on function public.refresh_community_note_attachments() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- get_community_note_attachments: attachment files for a published note (or
-- the author's own withdrawn/removed note), for the viewer download links.
create or replace function public.get_community_note_attachments(p_id uuid)
returns table (
  id uuid, storage_path text, filename text, mime_type text, byte_size bigint
)
language plpgsql
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  return query
    select a.id, a.storage_path, a.filename, a.mime_type, a.byte_size
      from public.community_note_attachments a
      join public.community_notes c on c.id = a.community_note_id
     where c.id = p_id
       and (
         c.status = 'published'
         or (v_user_id is not null and c.author_id = v_user_id and c.status in ('withdrawn', 'removed'))
       );
end;
$$;

revoke all on function public.get_community_note_attachments(uuid) from public, anon, authenticated;
grant execute on function public.get_community_note_attachments(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- compile_community_notes: reject selection of file-only notes (no extractable
-- educational text) so raw attachment filenames are not compiled as lesson text.
create or replace function public.compile_community_notes(
  p_note_ids uuid[],
  p_title text
)
returns table (material_id uuid, material_title text, subject text,
               chunk_count integer, awarded jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_note_ids uuid[];
  v_title text;
  v_subject text;
  v_chunk_count integer := 0;
  v_extracted text := '';
  v_material_id uuid;
  v_rewards jsonb;
  v_reward record;
begin
  perform public.assert_elevated();
  v_user_id := auth.uid();
  if v_user_id is null
    or p_note_ids is null
    or pg_catalog.cardinality(p_note_ids) not between 1 and 12
    or exists (select 1 from pg_catalog.unnest(p_note_ids) as u where u is null) then
    raise exception 'invalid_selection' using errcode = '22023';
  end if;
  select pg_catalog.array_agg(x) into v_note_ids
    from (select distinct pg_catalog.unnest(p_note_ids) as x order by x) s;
  if pg_catalog.cardinality(v_note_ids) <> pg_catalog.cardinality(p_note_ids) then
    raise exception 'invalid_selection' using errcode = '22023';
  end if;
  if p_title is null then
    v_title := 'Seleksi komunitas ' || pg_catalog.to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI');
  else
    v_title := pg_catalog.btrim(p_title);
    if pg_catalog.length(v_title) not between 1 and 120 then
      raise exception 'invalid_title' using errcode = '22023';
    end if;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtext('lazy_study.community.compilation'));

  create local temp table selected_notes on commit drop as
    select n.note_id as id, n.author_id, n.title, n.subject, n.week_start, n.body, n.has_text
      from public.community_notes n
     where n.id in (select * from pg_catalog.unnest(v_note_ids))
       and n.status = 'published';

  create local temp table author_rewards on commit drop as
    select author_id, pg_catalog.count(*) filter (where used_in_generation = 0) as first_use
      from public.community_notes
     where note_id in (select id from selected_notes)
     group by author_id;

  if (select pg_catalog.count(*) from selected_notes) = 0 then
    raise exception 'note_unavailable' using errcode = '22023';
  end if;
  if (select pg_catalog.count(*) from selected_notes) <> pg_catalog.cardinality(v_note_ids) then
    raise exception 'note_unavailable' using errcode = '22023';
  end if;
  if exists (select 1 from selected_notes where not has_text) then
    raise exception 'attachment_text_required' using errcode = '22023';
  end if;
  if (select pg_catalog.count(distinct n2.subject) from selected_notes n2) <> 1 then
    raise exception 'mixed_selection_subjects' using errcode = '22023';
  end if;
  if (select coalesce(sum(pg_catalog.length(n2.body)), 0) from selected_notes n2) > 150000 then
    raise exception 'selection_too_large' using errcode = '22023';
  end if;

  perform 1
    from public.profiles f
   where f.id in (select author_id from selected_notes)
   order by f.id
   for update;

  select pg_catalog.min(n2.subject) into v_subject from selected_notes n2;
  select coalesce(sum(pg_catalog.ceil(pg_catalog.length(n2.body) / 2400.0)), 0)::integer into v_chunk_count from selected_notes n2;
  select string_agg(title || E'\n\n' || body, E'\n\n=====\n\n' order by id) into v_extracted from selected_notes;

  insert into public.materials
    (user_id, filename, title, subject, type, pages, excerpt, extracted_text, metadata, status, is_shared)
  values
    (v_user_id,
     'seleksi-komunitas-' || to_char(now() at time zone 'utc', 'YYYYMMDDHH24MISS') || '.txt',
     v_title, v_subject, 'txt', v_chunk_count,
     pg_catalog.left(v_extracted, 500), v_extracted,
     jsonb_build_object('source', 'community_selection', 'note_ids', v_note_ids,
                        'chunk_count', v_chunk_count, 'page_count', v_chunk_count),
     'ready', true)
  returning id into v_material_id;

  insert into public.chunks (material_id, page_number, content, provenance)
  select v_material_id,
         row_number() over (order by s.note_id, s.segment) as page_number,
         pg_catalog.left(s.segment, 2400) as content,
         jsonb_build_object(
           'chunk_index', row_number() over (order by s.note_id, s.segment),
           'page_start', row_number() over (order by s.note_id, s.segment),
           'page_end', row_number() over (order by s.note_id, s.segment),
           'section', s.title,
           'metadata', jsonb_build_object(
             'kind', 'community_note', 'note_id', s.note_id,
             'author_id', s.author_id, 'week_start', s.week_start)
         )
    from (
      select sn.id as note_id, sn.title, sn.author_id, sn.week_start, sn.body,
             gs,
             substr(sn.body, (gs - 1) * 2400 + 1, 2400) as segment
        from selected_notes sn
             cross join generate_series(1,
               greatest(1, pg_catalog.ceil(pg_catalog.length(sn.body) / 2400.0))::integer) as gs
      order by sn.id, gs
    ) s;

  update public.community_notes
     set used_in_generation = used_in_generation + 1
   where note_id in (select id from selected_notes);

  for v_reward in select * from author_rewards loop
    if v_reward.first_use > 0 then
      update public.profiles set xp = xp + 30 * v_reward.first_use where id = v_reward.author_id;
      v_rewards := coalesce(v_rewards, '[]::jsonb'::jsonb) || jsonb_build_object(
        'author_id', v_reward.author_id, 'xp', 30 * v_reward.first_use);
    end if;
  end loop;

  return query
    select v_material_id as material_id,
           v_title as material_title,
           v_subject as subject,
           v_chunk_count as chunk_count,
           coalesce(v_rewards, '[]'::jsonb) as awarded;
end;
$$;

-- ---------------------------------------------------------------------------
-- publish_community_note: accept week_number (1-16) and semester instead of a
-- free-form date. week_start is kept for backward compatibility.
drop function if exists public.publish_community_note(uuid, text, date, text[]);
create or replace function public.publish_community_note(
  p_note_id uuid,
  p_subject text,
  p_week_number integer default null,
  p_semester text default null,
  p_tags text[] default null
)
returns table (snapshot jsonb, xp_awarded integer, new_badges text[])
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid;
  v_note_owner uuid;
  v_existing record;
  v_body text;
  v_note_title text;
  v_subject text;
  v_week_number integer;
  v_semester text;
  v_tags text[];
  v_created boolean := false;
  v_xp integer := 0;
  v_new_badges text[] := '{}';
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'sign_in_required' using errcode = '42501';
  end if;
  if p_note_id is null then
    raise exception 'note_not_available' using errcode = '22023';
  end if;
  if p_subject is null
    or p_subject not in ('math', 'programming', 'cybersecurity', 'webdev', 'other') then
    raise exception 'invalid_subject' using errcode = '22023';
  end if;
  if p_week_number is not null
    and (p_week_number < 1 or p_week_number > 16) then
    raise exception 'invalid_week_number' using errcode = '22023';
  end if;
  if p_semester is not null
    and p_semester not in ('Semester 1', 'Semester 2', 'Semester 3') then
    raise exception 'invalid_semester' using errcode = '22023';
  end if;
  if p_week_number is null then
    v_week_number := least(16, greatest(1,
      ((pg_catalog.date_trunc('week', now() at time zone 'utc')::date - date '2024-01-01') / 7)::int + 1));
  else
    v_week_number := p_week_number;
  end if;
  if p_semester is null then
    v_semester := case
      when extract(month from now() at time zone 'utc') between 1 and 6 then 'Semester 1'
      when extract(month from now() at time zone 'utc') between 7 and 12 then 'Semester 2'
      else 'Semester 3'
    end;
  else
    v_semester := p_semester;
  end if;
  v_tags := public.normalise_community_tags(p_tags);

  perform pg_catalog.pg_advisory_xact_lock(hashtext('lazy_study.community.notes'));

  select n.user_id
    into v_note_owner
    from public.notes n
    where n.id = p_note_id;
  if v_note_owner is null then
    raise exception 'note_not_available' using errcode = '22023';
  end if;
  if v_note_owner <> v_user_id then
    raise exception 'note_not_available' using errcode = '42501';
  end if;

  v_body := public.community_note_body(p_note_id);
  if v_body is null or pg_catalog.btrim(v_body) = '' then
    raise exception 'empty_note' using errcode = '22023';
  end if;

  select pg_catalog.btrim(title) into v_note_title from public.notes where id = p_note_id;
  if v_note_title is null or v_note_title = '' then
    raise exception 'invalid_title' using errcode = '22023';
  end if;

  select status
    into v_existing
    from public.community_notes
    where note_id = p_note_id
    for update;
  if v_existing is null then
    v_subject := p_subject;
    insert into public.community_notes
      (note_id, author_id, title, body, subject, week_number, semester, tags, status, published_at)
    values
      (p_note_id, v_note_owner, v_note_title, pg_catalog.btrim(v_body), p_subject, v_week_number, v_semester, v_tags, 'published', now());
    v_created := true;
    v_xp := 20;
  elsif v_existing.status = 'removed' then
    raise exception 'note_removed_by_admin' using errcode = '42501';
  else
    update public.community_notes
      set title = v_note_title,
          body = pg_catalog.btrim(v_body),
          subject = p_subject,
          week_number = v_week_number,
          semester = v_semester,
          tags = v_tags,
          status = 'published',
          published_at = now()
      where note_id = p_note_id;
  end if;

  if v_xp > 0 then
    update public.profiles set xp = xp + v_xp where id = v_note_owner;
    v_new_badges := public.award_profile_badges(v_note_owner);
  end if;

  return query
    select to_jsonb(r.*) as snapshot, v_xp as xp_awarded, v_new_badges as new_badges
    from public.community_notes r
    where r.note_id = p_note_id
    limit 1;
end;
$$;

-- Thin wrapper so the composer screen can publish in one round-trip.
drop function if exists public.create_community_note(text, text, text, date, text[]);
create or replace function public.create_community_note(
  p_title text,
  p_content text,
  p_subject text,
  p_week_number integer default null,
  p_semester text default null,
  p_tags text[] default null
)
returns table (snapshot jsonb, xp_awarded integer, new_badges text[])
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid;
  v_note_id uuid;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'sign_in_required' using errcode = '42501';
  end if;
  if p_title is null or pg_catalog.length(pg_catalog.btrim(p_title)) not between 1 and 120 then
    raise exception 'invalid_title' using errcode = '22023';
  end if;
  if p_content is null
    or pg_catalog.length(pg_catalog.btrim(p_content)) not between 1 and 20000 then
    raise exception 'empty_note' using errcode = '22023';
  end if;

  insert into public.notes (user_id, title, content)
  values (v_user_id, pg_catalog.btrim(p_title), pg_catalog.btrim(p_content))
  returning id into v_note_id;

  return query
    select * from public.publish_community_note(v_note_id, p_subject, p_week_number, p_semester, p_tags);
end;
$$;

-- ---------------------------------------------------------------------------
-- weekly shelf listing: filter by week_number and/or semester.
drop function if exists public.list_community_notes(integer, integer, text, date);
create or replace function public.list_community_notes(
  p_offset integer default 0,
  p_limit integer default 20,
  p_subject text default 'all',
  p_week_number integer default null,
  p_semester text default null
)
returns table
(id uuid, title text, subject text, week_number integer, semester text,
 tags text[], published_at timestamptz, used_in_generation integer,
 author_id uuid, author_name text, author_avatar text, excerpt text, total_count bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_offset is null or p_offset < 0
    or p_limit is null or p_limit not between 1 and 100
    or (p_subject is not null and p_subject <> 'all'
        and p_subject not in ('math', 'programming', 'cybersecurity', 'webdev', 'other')) then
    raise exception 'invalid_page' using errcode = '22023';
  end if;
  if p_week_number is not null and (p_week_number < 1 or p_week_number > 16) then
    raise exception 'invalid_week_number' using errcode = '22023';
  end if;
  if p_semester is not null
    and p_semester not in ('Semester 1', 'Semester 2', 'Semester 3') then
    raise exception 'invalid_semester' using errcode = '22023';
  end if;
  return query
    select c.id,
           c.title,
           c.subject,
           c.week_number,
           c.semester,
           c.tags,
           c.published_at,
           c.used_in_generation,
           c.author_id,
           nullif(pg_catalog.btrim(p.display_name), '') as author_name,
           p.avatar_url as author_avatar,
           pg_catalog.left(pg_catalog.btrim(c.body), 240) as excerpt,
           pg_catalog.count(*) over () as total_count
      from public.community_notes c
      left join public.profiles p on p.id = c.author_id
     where c.status = 'published'
       and (p_subject is null or p_subject = 'all' or c.subject = p_subject)
       and (p_week_number is null or c.week_number = p_week_number)
       and (p_semester is null or c.semester = p_semester)
     order by c.published_at desc, c.id
     limit p_limit offset p_offset;
end;
$$;

drop function if exists public.list_community_weeks();
create or replace function public.list_community_weeks()
returns table (week_number integer, semester text, note_count bigint)
language sql stable security definer set search_path = ''
as $$
  select c.week_number, c.semester, pg_catalog.count(*)::bigint
    from public.community_notes c
   where c.status = 'published'
     and c.week_number is not null
     and c.semester is not null
   group by c.week_number, c.semester
   order by c.semester, c.week_number
   limit 56;
$$;

-- get_community_note: return week_number and semester alongside existing fields.
drop function if exists public.get_community_note(uuid);
create or replace function public.get_community_note(p_id uuid)
returns table
(id uuid, title text, subject text, week_number integer, semester text,
 tags text[], published_at timestamptz, used_in_generation integer,
 author_id uuid, author_name text, author_avatar text, body text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if p_id is null or not exists (select 1 from public.community_notes c where c.id = p_id) then
    raise exception 'note_not_available' using errcode = '22023';
  end if;
  return query
    select c.id,
           c.title,
           c.subject,
           c.week_number,
           c.semester,
           c.tags,
           c.published_at,
           c.used_in_generation,
           c.author_id,
           nullif(pg_catalog.btrim(p.display_name), '') as author_name,
           p.avatar_url,
           c.body
      from public.community_notes c
      left join public.profiles p on p.id = c.author_id
     where c.id = p_id
       and (c.status = 'published'
            or (v_user_id is not null and c.author_id = v_user_id and c.status = 'withdrawn'))
     limit 1;
  if not found then
    raise exception 'note_not_available' using errcode = '22023';
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
