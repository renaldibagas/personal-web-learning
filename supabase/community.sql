-- LazyStudy — community notes, public profiles, and appearance extensions.
--
-- Extend Phase 6/8 with:
--   * community notes: students publish personal notes for a subject + study
--     week, tag them, browse/filter the weekly shelf, and (admin/generator)
--     compile several notes into one shared "txt" material — the exact entry
--     the existing generate-items pipeline already consumes.
--   * levels, ranks, profile borders: purely derived from profiles.xp, so
--     every screen agrees and nothing new is forgeable.
--   * public profile pages (respecting ghost mode) with a customisable
--     banner, border, and bio written ONLY through a guarded RPC.
--
-- Raw notes stay private in the existing `notes` table and its owner-only
-- policies. The `community_notes` registry stores a snapshot (title, body,
-- subject, week, tags) that is refreshed on every re-publish, so reading a
-- published note never depends on the author keeping the original.
--
-- XP rules (deterministic, server-computed only):
--   * +20 XP when a note is published to the shelf for the first time.
--   * +30 XP per community note to its author, when a compiled selection
--     uses that note for generation for the first time.
-- Badges follow the existing profile_badges table and are always derived.
--
-- Idempotent and safe to re-apply. Apply order:
--     schema.sql -> profile.sql -> gamification.sql -> community.sql
-- Contains a trailing `notify pgrst, 'reload schema'` + commit.

begin;

-- ---------------------------------------------------------------------------
-- community_notes registry
-- ---------------------------------------------------------------------------
create table if not exists public.community_notes (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null unique references public.notes (id) on delete cascade,
  author_id uuid not null,
  title text not null,
  body text not null,
  subject text not null,
  week_start date not null,
  tags text[] not null default '{}',
  status text not null default 'published'
    check (status in ('published', 'withdrawn', 'removed')),
  used_in_generation integer not null default 0,
  published_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint community_notes_subject_check
    check (subject in ('math', 'programming', 'cybersecurity', 'webdev', 'other')),
  constraint community_notes_tags_check check (pg_catalog.cardinality(tags) <= 8),
  constraint community_notes_used_check check (used_in_generation >= 0)
);

create index if not exists community_notes_week_idx
  on public.community_notes (status, week_start desc, published_at desc);
create index if not exists community_notes_recent_idx
  on public.community_notes (status, published_at desc);
create index if not exists community_notes_author_idx
  on public.community_notes (author_id, status);

drop trigger if exists community_notes_updated_at on public.community_notes;
create trigger community_notes_updated_at
  before update on public.community_notes
  for each row execute function public.set_updated_at();

-- Registry rows stay invisible through the API; every read goes through
-- SECURITY DEFINER functions for consistent privacy handling. RLS is the
-- belt (owner can read), the functions are the suspenders.
alter table public.community_notes enable row level security;
drop policy if exists "community_notes_owner_select" on public.community_notes;
create policy "community_notes_owner_select"
  on public.community_notes
  for select to authenticated
  using (author_id = auth.uid());

revoke all on public.community_notes from public, anon, authenticated;
grant select on public.community_notes to authenticated;

-- ---------------------------------------------------------------------------
-- profile appearance additions
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists bio text default null
    check (bio is null or pg_catalog.length(bio) <= 280),
  add column if not exists border_style text not null default 'none'
    check (border_style in ('none', 'brass', 'silver', 'gold', 'emerald', 'legend')),
  add column if not exists banner_kind text not null default 'gradient'
    check (banner_kind in ('gradient', 'image')),
  add column if not exists banner_gradient text not null default 'dawn'
    check (banner_gradient in ('dawn', 'forest', 'ocean', 'dusk', 'aurora', 'ember', 'lilac', 'mono')),
  add column if not exists banner_image_url text default null;

-- bio/border/banner are written only through update_profile_appearance so its
-- lock checks cannot be bypassed with a direct table write.
revoke update
  (bio, border_style, banner_kind, banner_gradient, banner_image_url)
  on public.profiles from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- banner storage bucket (public read; each account confined to its folder)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('banners', 'banners', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "banners_owner_insert" on storage.objects;
create policy "banners_owner_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'banners'
    and (storage.foldername(name))[1] = auth.uid()::text
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "banners_owner_update" on storage.objects;
create policy "banners_owner_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'banners'
    and (storage.foldername(name))[1] = auth.uid()::text
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "banners_owner_delete" on storage.objects;
create policy "banners_owner_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'banners'
    and (storage.foldername(name))[1] = auth.uid()::text
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- ---------------------------------------------------------------------------
-- derived level / rank / border helpers
-- ---------------------------------------------------------------------------
create or replace function public.level_for_xp(p_xp integer)
returns integer language sql immutable strict set search_path = '' as $$
  select pg_catalog.floor(pg_catalog.sqrt(greatest(p_xp, 0)::numeric / 100))::integer + 1;
$$;

-- Rank names live on the client (localized). Thresholds:
--   0 Pemula < 900 Penjelajah < 2500 Ahli < 6400 Guru < 10000 Legenda
create or replace function public.rank_index_for_xp(p_xp integer)
returns integer language sql immutable strict set search_path = '' as $$
  select case
    when p_xp >= 10000 then 4
    when p_xp >= 6400 then 3
    when p_xp >= 2500 then 2
    when p_xp >= 900 then 1
    else 0
  end;
$$;

-- A border is unlocked once the matching rank index is reached:
--   none free | brass 0 | silver 1 | gold 2 | emerald 3 | legend 4
create or replace function public.border_style_for_xp(p_border_style text, p_xp integer)
returns boolean language sql stable strict set search_path = '' as $$
  select case p_border_style
    when 'none' then true
    when 'brass' then public.rank_index_for_xp(p_xp) >= 0
    when 'silver' then public.rank_index_for_xp(p_xp) >= 1
    when 'gold' then public.rank_index_for_xp(p_xp) >= 2
    when 'emerald' then public.rank_index_for_xp(p_xp) >= 3
    when 'legend' then public.rank_index_for_xp(p_xp) >= 4
    else false
  end;
$$;

-- ---------------------------------------------------------------------------
-- guards
-- ---------------------------------------------------------------------------
create or replace function public.assert_elevated()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin', 'generator')
  ) then
    raise exception 'elevation_required' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.assert_elevated() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- note body assembly (prefers the free-form note, otherwise sections)
-- ---------------------------------------------------------------------------
create or replace function public.community_note_body(p_note_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_content text;
  v_sections text;
begin
  select content into v_content from public.notes where id = p_note_id;
  if v_content is not null and pg_catalog.btrim(v_content) <> '' then
    return v_content;
  end if;
  select string_agg(
           (case when c.title is null or pg_catalog.btrim(c.title) = '' then ''
                 else c.title || '\n\n' end) || c.content,
           '\n\n---\n\n'
           order by c.order_index, c.id
         )
    into v_sections
    from public.note_sections c
    where c.note_id = p_note_id;
  if v_sections is not null and pg_catalog.btrim(v_sections) <> '' then
    return v_sections;
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- tag normalisation: dedupe preserving order, each <= 24 chars, <= 8 tags,
-- <= 192 chars total (NULL-safe).
-- ---------------------------------------------------------------------------
create or replace function public.normalise_community_tags(p_tags text[])
returns text[] language plpgsql stable security definer set search_path = '' as $$
declare
  v_tags text[] := '{}';
  v_tag text;
  v_tag_trim text;
  v_total integer := 0;
begin
  if p_tags is null then
    return '{}'::text[];
  end if;
  for v_tag in select * from pg_catalog.unnest(p_tags) loop
    v_tag_trim := pg_catalog.btrim(v_tag);
    continue when v_tag_trim = '';
    if pg_catalog.length(v_tag_trim) > 24 then
      raise exception 'invalid_tags' using errcode = '22023';
    end if;
    if not (v_tag_trim = any (v_tags)) then
      v_tags := v_tags || v_tag_trim;
      v_total := v_total + pg_catalog.length(v_tag_trim);
    end if;
  end loop;
  if pg_catalog.cardinality(v_tags) > 8 or v_total > 192 then
    raise exception 'invalid_tags' using errcode = '22023';
  end if;
  return v_tags;
end;
$$;

-- ---------------------------------------------------------------------------
-- publish (create + re-publish share one guarded path; XP only on first)
-- ---------------------------------------------------------------------------
create or replace function public.publish_community_note(
  p_note_id uuid,
  p_subject text,
  p_week_start date default null,
  p_tags text[] default null
)
returns table (snapshot jsonb, xp_awarded integer, new_badges text[])
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_note_owner uuid;
  v_existing record;
  v_body text;
  v_note_title text;
  v_subject text;
  v_week_start date;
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
  if p_week_start is null then
    v_week_start := pg_catalog.date_trunc('week', now() at time zone 'utc')::date;
  else
    if extract(dow from p_week_start) <> 1 then
      raise exception 'invalid_week_start' using errcode = '22023';
    end if;
    if p_week_start < date '2024-01-01'
      or p_week_start > pg_catalog.date_trunc('week', now() at time zone 'utc')::date + 366 then
      raise exception 'invalid_week_start' using errcode = '22023';
    end if;
    v_week_start := p_week_start;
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
      (note_id, author_id, title, body, subject, week_start, tags, status, published_at)
    values
      (p_note_id, v_note_owner, v_note_title, pg_catalog.btrim(v_body), p_subject, v_week_start, v_tags, 'published', now());
    v_created := true;
    v_xp := 20;
  elsif v_existing.status = 'removed' then
    raise exception 'note_removed_by_admin' using errcode = '42501';
  else
    update public.community_notes
      set title = v_note_title,
          body = pg_catalog.btrim(v_body),
          subject = p_subject,
          week_start = v_week_start,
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
create or replace function public.create_community_note(
  p_title text,
  p_content text,
  p_subject text,
  p_week_start date default null,
  p_tags text[] default null
)
returns table (snapshot jsonb, xp_awarded integer, new_badges text[])
language plpgsql security definer set search_path = '' as $$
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
    select * from public.publish_community_note(v_note_id, p_subject, p_week_start, p_tags);
end;
$$;

create or replace function public.unpublish_community_note(p_note_id uuid)
returns table (published boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_owner uuid;
  v_status text;
  v_updated boolean := false;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'sign_in_required' using errcode = '42501';
  end if;
  if p_note_id is null then
    raise exception 'note_not_available' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtext('lazy_study.community.notes'));
  select n.user_id into v_owner from public.notes n where n.id = p_note_id;
  if v_owner is null or v_owner <> v_user_id then
    raise exception 'note_not_available' using errcode = '42501';
  end if;
  select c.status into v_status from public.community_notes c where c.note_id = p_note_id for update;
  if v_status is not null and v_status <> 'removed' then
    update public.community_notes set status = 'withdrawn' where note_id = p_note_id;
    v_updated := true;
  end if;
  return query select v_updated as published;
end;
$$;

-- ---------------------------------------------------------------------------
-- weekly shelf listing
-- ---------------------------------------------------------------------------
create or replace function public.list_community_notes(
  p_offset integer default 0,
  p_limit integer default 20,
  p_subject text default 'all',
  p_week_start date default null
)
returns table
(id uuid, title text, subject text, week_start date, tags text[],
 published_at timestamptz, used_in_generation integer, author_id uuid,
 author_name text, author_avatar text, excerpt text, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_offset is null or p_offset < 0
    or p_limit is null or p_limit not between 1 and 100
    or (p_subject is not null and p_subject <> 'all'
        and p_subject not in ('math', 'programming', 'cybersecurity', 'webdev', 'other')) then
    raise exception 'invalid_page' using errcode = '22023';
  end if;
  return query
    select c.id,
           c.title,
           c.subject,
           c.week_start,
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
       and (p_week_start is null or c.week_start = p_week_start)
     order by c.published_at desc, c.id
     limit p_limit offset p_offset;
end;
$$;

create or replace function public.list_community_weeks()
returns table (week_start date, note_count bigint)
language sql stable security definer set search_path = '' as $$
  select c.week_start, pg_catalog.count(*)::bigint
    from public.community_notes c
   where c.status = 'published'
   group by c.week_start
   order by c.week_start desc
   limit 56;
$$;

create or replace function public.get_community_note(p_id uuid)
returns table
(id uuid, title text, subject text, week_start date, tags text[],
 published_at timestamptz, used_in_generation integer,
 author_id uuid, author_name text, author_avatar text, body text)
language plpgsql stable security definer set search_path = '' as $$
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
           c.week_start,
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

-- ---------------------------------------------------------------------------
-- compile selected notes into one shared txt material
-- (generatable via the existing generate-items Edge pipeline)
-- ---------------------------------------------------------------------------
create or replace function public.compile_community_notes(
  p_note_ids uuid[],
  p_title text
)
returns table (material_id uuid, material_title text, subject text,
               chunk_count integer, awarded jsonb)
language plpgsql security definer set search_path = '' as $$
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
    select n.note_id as id, n.author_id, n.title, n.subject, n.week_start, n.body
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
  if (select pg_catalog.count(distinct n2.subject) from selected_notes n2) <> 1 then
    raise exception 'mixed_selection_subjects' using errcode = '22023';
  end if;
  if (select coalesce(sum(pg_catalog.length(n2.body)), 0) from selected_notes n2) > 150000 then
    raise exception 'selection_too_large' using errcode = '22023';
  end if;

  -- lock every author so their XP cannot be modified concurrently mid-award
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
      v_rewards := coalesce(v_rewards, '[]'::jsonb) || jsonb_build_object(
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
-- moderation
-- ---------------------------------------------------------------------------
create or replace function public.admin_hide_community_note(p_note_id uuid)
returns table (hidden boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_hidden boolean := false;
begin
  perform public.assert_admin();
  if p_note_id is null then
    raise exception 'note_not_available' using errcode = '22023';
  end if;
  select c.status into v_status from public.community_notes c where c.id = p_note_id for update;
  if v_status is null then
    raise exception 'note_not_available' using errcode = '22023';
  end if;
  if v_status <> 'removed' then
    update public.community_notes set status = 'removed' where id = p_note_id;
    v_hidden := true;
  end if;
  return query select v_hidden as hidden;
end;
$$;

-- ---------------------------------------------------------------------------
-- public profile pages (ghost-aware)
-- ---------------------------------------------------------------------------
create or replace function public.get_public_profile(p_user_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_viewer uuid := auth.uid();
  v_user public.profiles%ROWTYPE;
  v_week date := pg_catalog.date_trunc('week', now() at time zone 'utc')::date;
  v_utc_today date := (now() at time zone 'utc')::date;
  v_weekly integer;
  v_reviews bigint;
  v_badges text[];
  v_note_count bigint;
begin
  if p_user_id is null then
    return jsonb_build_object('ghosted', true);
  end if;
  select * into v_user from public.profiles where id = p_user_id;
  if not found
    or (v_user.ghost_mode and v_viewer is distinct from p_user_id) then
    -- Missing and ghosted profiles look identical: no existence oracle.
    return jsonb_build_object('ghosted', true);
  end if;
  select coalesce(pg_catalog.sum(xp), 0)::integer into v_weekly
    from public.review_events where user_id = p_user_id and activity_date >= v_week;
  select pg_catalog.count(*) into v_reviews
    from public.review_events where user_id = p_user_id;
  select coalesce(pg_catalog.array_agg(b.badge_id order by b.badge_id), '{}'::text[]) into v_badges
    from public.profile_badges b where b.user_id = p_user_id;
  select pg_catalog.count(*) into v_note_count
    from public.community_notes c where c.author_id = p_user_id and c.status = 'published';
  return jsonb_build_object(
    'ghosted', false,
    'id', v_user.id,
    'display_name', nullif(pg_catalog.btrim(v_user.display_name), ''),
    'avatar_url', v_user.avatar_url,
    'bio', v_user.bio,
    'border_style', v_user.border_style,
    'banner_kind', v_user.banner_kind,
    'banner_gradient', v_user.banner_gradient,
    'banner_image_url', v_user.banner_image_url,
    'theme', v_user.theme,
    'created_at', v_user.created_at,
    'xp', v_user.xp,
    'level', public.level_for_xp(v_user.xp),
    'rank_index', public.rank_index_for_xp(v_user.xp),
    'longest_streak', v_user.longest_streak,
    'streak_active', case when v_user.last_activity between v_utc_today - 1 and v_utc_today then true else false end,
    'streak', case when v_user.last_activity between v_utc_today - 1 and v_utc_today then v_user.streak else 0 end,
    'weekly_xp', v_weekly,
    'total_reviews', v_reviews,
    'subject_mastery', jsonb_build_object(
      'math', (select pg_catalog.count(distinct e.item_id) from public.review_events e where e.user_id = p_user_id and e.mastered and e.subject = 'math'),
      'programming', (select pg_catalog.count(distinct e.item_id) from public.review_events e where e.user_id = p_user_id and e.mastered and e.subject = 'programming'),
      'cybersecurity', (select pg_catalog.count(distinct e.item_id) from public.review_events e where e.user_id = p_user_id and e.mastered and e.subject = 'cybersecurity'),
      'webdev', (select pg_catalog.count(distinct e.item_id) from public.review_events e where e.user_id = p_user_id and e.mastered and e.subject = 'webdev'),
      'other', (select pg_catalog.count(distinct e.item_id) from public.review_events e where e.user_id = p_user_id and e.mastered and e.subject = 'other')),
    'badges', v_badges,
    'published_note_count', v_note_count);
end;
$$;

create or replace function public.get_public_profile_notes(
  p_user_id uuid, p_offset integer default 0, p_limit integer default 20)
returns table (id uuid, title text, subject text, week_start date, tags text[],
               published_at timestamptz, excerpt text, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_viewer uuid := auth.uid();
  v_row record;
begin
  if p_user_id is null or p_offset is null or p_offset < 0
    or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'invalid_page' using errcode = '22023';
  end if;
  select p.ghost_mode into v_row from public.profiles p where p.id = p_user_id;
  if not found then
    return;
  end if;
  if v_row.ghost_mode and v_viewer is distinct from p_user_id then
    raise exception 'ghosted_profile' using errcode = '42501';
  end if;
  return query
    select c.id, c.title, c.subject, c.week_start, c.tags, c.published_at,
           pg_catalog.left(pg_catalog.btrim(c.body), 240) as excerpt,
           pg_catalog.count(*) over () as total_count
      from public.community_notes c
     where c.author_id = p_user_id
       and (c.status = 'published'
            or (v_viewer is not null and v_viewer = p_user_id and c.status = 'withdrawn'))
     order by c.published_at desc, c.id
     limit p_limit offset p_offset;
end;
$$;

-- ---------------------------------------------------------------------------
-- appearance (banner, border, bio) — the only writer of those columns
-- ---------------------------------------------------------------------------
create or replace function public.update_profile_appearance(
  p_border_style text, p_banner_kind text, p_banner_gradient text,
  p_banner_image_url text, p_bio text)
returns table (bio text, border_style text, banner_kind text,
               banner_gradient text, banner_image_url text)
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := auth.uid();
  v_xp integer;
  v_border text;
  v_kind text;
  v_gradient text;
  v_image text;
  v_bio text;
begin
  if v_user_id is null then
    raise exception 'sign_in_required' using errcode = '42501';
  end if;
  select p.bio, p.border_style, p.banner_kind, p.banner_gradient, p.banner_image_url
    into v_bio, v_border, v_kind, v_gradient, v_image
    from public.profiles p where p.id = v_user_id;
  if not found then
    raise exception 'sign_in_required' using errcode = '42501';
  end if;
  select p.xp into v_xp from public.profiles p where p.id = v_user_id;
  if v_xp is null then
    raise exception 'sign_in_required' using errcode = '42501';
  end if;
  if p_border_style is not null then
    if p_border_style not in ('none', 'brass', 'silver', 'gold', 'emerald', 'legend') then
      raise exception 'invalid_border_style' using errcode = '22023';
    end if;
    if not public.border_style_for_xp(p_border_style, v_xp) then
      raise exception 'border_locked' using errcode = '22023';
    end if;
    v_border := p_border_style;
  end if;
  if p_banner_kind is not null then
    if p_banner_kind not in ('gradient', 'image') then
      raise exception 'invalid_banner_kind' using errcode = '22023';
    end if;
    v_kind := p_banner_kind;
  end if;
  if p_banner_gradient is not null then
    if p_banner_gradient not in
      ('dawn', 'forest', 'ocean', 'dusk', 'aurora', 'ember', 'lilac', 'mono') then
      raise exception 'invalid_banner_gradient' using errcode = '22023';
    end if;
    v_gradient := p_banner_gradient;
  end if;
  if p_bio is not null then
    if pg_catalog.length(pg_catalog.btrim(p_bio)) > 280 then
      raise exception 'invalid_bio' using errcode = '22023';
    end if;
    v_bio := pg_catalog.btrim(p_bio);
  end if;
  if p_banner_image_url is not null then
    if v_kind <> 'image'
      or p_banner_image_url !~
         ('^' || v_user_id::text || '/[^/]+\.(png|jpe?g|webp)$') then
      raise exception 'invalid_banner_image' using errcode = '22023';
    end if;
    v_image := p_banner_image_url;
  end if;
  if v_kind = 'gradient' then
    v_image := null;
  end if;

  update public.profiles
     set bio = v_bio, border_style = v_border, banner_kind = v_kind,
         banner_gradient = v_gradient, banner_image_url = v_image
   where id = v_user_id;

  return query select v_bio, v_border, v_kind, v_gradient, v_image;
end;
$$;

-- ---------------------------------------------------------------------------
-- API surface
-- ---------------------------------------------------------------------------
revoke all on function
  public.create_community_note(text, text, text, date, text[]),
  public.publish_community_note(uuid, text, date, text[]),
  public.unpublish_community_note(uuid),
  public.list_community_notes(integer, integer, text, date),
  public.list_community_weeks(),
  public.get_community_note(uuid),
  public.compile_community_notes(uuid[], text),
  public.get_public_profile(uuid),
  public.get_public_profile_notes(uuid, integer, integer),
  public.update_profile_appearance(text, text, text, text, text),
  public.admin_hide_community_note(uuid),
  public.normalise_community_tags(text[]),
  public.level_for_xp(integer),
  public.rank_index_for_xp(integer),
  public.border_style_for_xp(text, integer)
  from public, anon, authenticated;

grant execute on function
  public.create_community_note(text, text, text, date, text[]),
  public.publish_community_note(uuid, text, date, text[]),
  public.unpublish_community_note(uuid),
  public.list_community_notes(integer, integer, text, date),
  public.list_community_weeks(),
  public.get_community_note(uuid),
  public.compile_community_notes(uuid[], text),
  public.get_public_profile(uuid),
  public.get_public_profile_notes(uuid, integer, integer),
  public.update_profile_appearance(text, text, text, text, text),
  public.admin_hide_community_note(uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;
