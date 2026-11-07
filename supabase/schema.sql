-- LazyStudy schema, including the Edge Functions contract and private Storage.
-- Run this single file in the Supabase SQL editor as the database owner.
-- Safe to rerun or apply over Phase 1; requirements.sql is no longer required.
begin;

create schema if not exists extensions;
create extension if not exists vector with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'member'
    check (role in ('admin', 'generator', 'member')),
  xp integer not null default 0 check (xp >= 0),
  streak integer not null default 0 check (streak >= 0),
  last_activity date,
  ghost_mode boolean not null default false,
  lang text not null default 'id' check (lang in ('id', 'en')),
  daily_cap integer not null default 45 check (daily_cap >= 0),
  display_name text,
  avatar_url text,
  learner_code text unique,
  theme text check (theme is null or theme in ('kertas', 'malam', 'sinyal', 'taman', 'sorak', 'kopi')),
  dark_mode boolean not null default false,
  -- Null means this account has not seen the theme chooser yet.
  theme_selected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Additive profile columns keep this file safe to reapply over an existing
-- database. New accounts keep theme_selected_at null until they pick a theme;
-- accounts that already existed before this migration are treated as onboarded.
alter table public.profiles add column if not exists display_name text;
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists learner_code text;
alter table public.profiles drop constraint if exists profiles_learner_code_unique;
alter table public.profiles add constraint profiles_learner_code_unique unique (learner_code);
alter table public.profiles add column if not exists theme text;
alter table public.profiles add column if not exists dark_mode boolean not null default false;

do $$
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'theme_selected_at'
  ) then
    alter table public.profiles add column theme_selected_at timestamptz;
    update public.profiles set theme_selected_at = now();
  end if;
end
$$;

update public.profiles p
set display_name = left(
  coalesce(
    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), '')
  ),
  60
)
from auth.users u
where p.id = u.id
  and (p.display_name is null or btrim(p.display_name) = '');

-- Stable public learner code for the weekly board. Deterministic from the
-- account id, so reruns never churn an identity the person already shared.
alter table public.profiles drop constraint if exists profiles_learner_code_unique;
alter table public.profiles add constraint profiles_learner_code_unique unique (learner_code);
update public.profiles
set learner_code = upper(substr(encode(sha256(convert_to(id::text, 'utf8')), 'hex'), 1, 8))
where learner_code is null;

alter table public.profiles drop constraint if exists profiles_theme_check;
alter table public.profiles add constraint profiles_theme_check
  check (theme is null or theme in ('kertas', 'malam', 'sinyal', 'taman', 'sorak', 'kopi'));

alter table public.profiles drop constraint if exists profiles_display_name_check;
alter table public.profiles add constraint profiles_display_name_check
  check (
    display_name is null
    or char_length(btrim(display_name)) between 1 and 60
  );

create table if not exists public.materials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  filename text not null,
  title text not null,
  subject text not null default 'other'
    check (subject in ('math', 'programming', 'cybersecurity', 'webdev', 'other')),
  type text not null check (type in ('pdf', 'docx', 'ppt', 'pptx', 'txt', 'md', 'link', 'image')),
  pages integer not null default 0 check (pages >= 0),
  opened timestamptz,
  excerpt text,
  extracted_text text,
  metadata jsonb not null default '{}'::jsonb,
  status text not null default 'uploaded',
  -- Sharing must be explicit; ownership alone never publishes source material.
  is_shared boolean not null default false,
  created_at timestamptz not null default now()
);

-- CREATE TABLE IF NOT EXISTS does not upgrade an existing Phase 1 table.
alter table public.materials add column if not exists extracted_text text;
alter table public.materials add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.materials add column if not exists status text not null default 'uploaded';
alter table public.materials add column if not exists is_shared boolean not null default false;
alter table public.materials drop constraint if exists materials_edge_status_check;
alter table public.materials add constraint materials_edge_status_check
  check (status in ('uploaded', 'processing', 'ready', 'failed'));
alter table public.materials drop constraint if exists materials_type_check;
alter table public.materials add constraint materials_type_check
  check (type in ('pdf', 'docx', 'ppt', 'pptx', 'txt', 'md', 'link', 'image'));

create table if not exists public.chunks (
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.materials (id) on delete cascade,
  page_number integer check (page_number > 0),
  content text not null,
  -- The embedding model is not chosen yet. Set vector(N) before adding an ANN index.
  embedding extensions.vector,
  provenance jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.materials (id) on delete cascade,
  type text not null
    check (type in ('flashcard', 'mcq', 'math_explanation', 'code_explanation')),
  question text not null,
  answer text not null,
  language text not null default 'id' check (language in ('id', 'en')),
  provenance_label text not null check (provenance_label in ('from_source', 'inferred')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'flagged')),
  source_page integer check (source_page > 0),
  subject text not null default 'other'
    check (subject in ('math', 'programming', 'cybersecurity', 'webdev', 'other')),
  difficulty text not null default 'recall' check (difficulty in ('recall', 'apply', 'trap')),
  qa jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.item_feedback (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  helpful boolean not null,
  created_at timestamptz not null default now(),
  constraint item_feedback_user_id_item_id_key unique (user_id, item_id)
);

-- Create exams before notes so both optional links below are real foreign keys.
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  subject text not null
    check (subject in ('math', 'programming', 'cybersecurity', 'webdev', 'other')),
  date date not null,
  language text not null default 'id' check (language in ('id', 'en')),
  coverage text,
  created_at timestamptz not null default now()
);

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  exam_id uuid references public.exams (id) on delete set null,
  title text not null,
  content text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.note_sections (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes (id) on delete cascade,
  title text not null,
  content text not null default '',
  order_index integer not null default 0 check (order_index >= 0),
  constraint note_sections_note_id_order_index_key unique (note_id, order_index)
);

create table if not exists public.clarifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  note_id uuid references public.notes (id) on delete set null,
  passage text not null,
  question text not null,
  answer text,
  created_at timestamptz not null default now()
);

create table if not exists public.review_state (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  item_id uuid not null references public.items (id) on delete cascade,
  "interval" integer not null default 1 check ("interval" > 0),
  ease double precision not null default 2.5 check (ease >= 1.3),
  due date not null default current_date,
  repetitions integer not null default 0 check (repetitions >= 0),
  last_reviewed date,
  constraint review_state_user_id_item_id_key unique (user_id, item_id)
);

create table if not exists public.generation_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  date date not null default current_date,
  count integer not null default 0 check (count >= 0),
  edge_counters jsonb not null default '{}'::jsonb,
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  constraint generation_usage_user_id_date_key unique (user_id, date)
);

alter table public.generation_usage add column if not exists edge_counters jsonb not null default '{}'::jsonb;
alter table public.generation_usage add column if not exists input_tokens bigint not null default 0 check (input_tokens >= 0);
alter table public.generation_usage add column if not exists output_tokens bigint not null default 0 check (output_tokens >= 0);

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (btrim(email) <> ''),
  invited_by uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'generator', 'member')),
  accepted boolean not null default false,
  created_at timestamptz not null default now()
);

-- Foreign-key, owner, filter, ordering, and due-review lookup indexes.
create index if not exists profiles_role_idx on public.profiles (role);
create index if not exists profiles_leaderboard_idx
  on public.profiles (xp desc, streak desc) where not ghost_mode;
create index if not exists materials_user_created_at_idx
  on public.materials (user_id, created_at desc);
create index if not exists materials_user_subject_idx on public.materials (user_id, subject);
create index if not exists materials_shared_created_at_idx
  on public.materials (created_at desc) where is_shared;
create index if not exists materials_edge_cache_idx
  on public.materials (user_id, (metadata ->> 'content_hash')) where status = 'ready';
create index if not exists chunks_material_page_idx on public.chunks (material_id, page_number);
create index if not exists items_material_status_idx on public.items (material_id, status);
create index if not exists items_material_type_language_idx
  on public.items (material_id, type, language);
create index if not exists items_approved_subject_language_type_idx
  on public.items (subject, language, type) where status = 'approved';
create index if not exists item_feedback_item_id_idx on public.item_feedback (item_id);
create index if not exists exams_user_date_idx on public.exams (user_id, date);
create index if not exists notes_user_updated_at_idx on public.notes (user_id, updated_at desc);
create index if not exists notes_exam_id_idx on public.notes (exam_id);
create index if not exists clarifications_user_created_at_idx
  on public.clarifications (user_id, created_at desc);
create index if not exists clarifications_note_id_idx on public.clarifications (note_id);
create index if not exists review_state_user_due_idx on public.review_state (user_id, due);
create index if not exists review_state_item_id_idx on public.review_state (item_id);
create index if not exists generation_usage_date_idx on public.generation_usage (date);
create index if not exists invites_invited_by_idx on public.invites (invited_by);
create unique index if not exists invites_pending_email_idx
  on public.invites (lower(btrim(email))) where not accepted;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists notes_set_updated_at on public.notes;
create trigger notes_set_updated_at
  before update on public.notes
  for each row execute function public.set_updated_at();

-- user_metadata is client-controlled. Never copy a requested role into profiles.role.
-- Bootstrap the first admin, assign generator roles, and accept invites only through
-- trusted database/server operations. All new accounts start as members.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, lang, display_name, learner_code)
  values (
    new.id,
    case when new.raw_user_meta_data ->> 'lang' = 'en' then 'en' else 'id' end,
    left(
      coalesce(
        nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
        nullif(split_part(coalesce(new.email, ''), '@', 1), '')
      ),
      60
    ),
    -- Seed-stable public identity for the weekly board (never the real name).
    upper(substr(encode(sha256(convert_to(new.id::text, 'utf8')), 'hex'), 1, 8))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Provision any accounts created before this schema was applied without overwriting
-- existing profile data or trusting role metadata. Accounts that predate the app
-- are treated as already onboarded; new accounts keep theme_selected_at null.
insert into public.profiles (id, lang, display_name, theme_selected_at)
select
  id,
  case when raw_user_meta_data ->> 'lang' = 'en' then 'en' else 'id' end,
  left(
    coalesce(
      nullif(btrim(raw_user_meta_data ->> 'full_name'), ''),
      nullif(btrim(raw_user_meta_data ->> 'name'), ''),
      nullif(split_part(coalesce(email, ''), '@', 1), '')
    ),
    60
  ),
  now()
from auth.users
on conflict (id) do nothing;

alter table public.profiles enable row level security;
alter table public.materials enable row level security;
alter table public.chunks enable row level security;
alter table public.items enable row level security;
alter table public.item_feedback enable row level security;
alter table public.clarifications enable row level security;
alter table public.notes enable row level security;
alter table public.note_sections enable row level security;
alter table public.exams enable row level security;
alter table public.review_state enable row level security;
alter table public.generation_usage enable row level security;
alter table public.invites enable row level security;

drop policy if exists profiles_owner_read on public.profiles;
create policy profiles_owner_read on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists profiles_owner_update on public.profiles;
create policy profiles_owner_update on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- RLS restricts rows, not columns. This intentionally owner-executed, read-only view
-- exposes ONLY leaderboard fields and excludes ghost-mode users. Do not add private
-- profile fields here or enable security_invoker (anon cannot read the base table).
create or replace view public.leaderboard with (security_barrier = true) as
  select id, role, xp, streak
  from public.profiles
  where not ghost_mode;

drop policy if exists materials_owner_crud on public.materials;
create policy materials_owner_crud on public.materials
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists materials_shared_read on public.materials;
create policy materials_shared_read on public.materials
  for select to anon, authenticated
  using (is_shared);

drop policy if exists chunks_owner_read on public.chunks;
create policy chunks_owner_read on public.chunks
  for select to authenticated
  using (
    exists (
      select 1 from public.materials
      where materials.id = chunks.material_id
        and materials.user_id = (select auth.uid())
    )
  );

drop policy if exists items_owner_crud on public.items;
create policy items_owner_crud on public.items
  for all to authenticated
  using (
    exists (
      select 1 from public.materials
      where materials.id = items.material_id
        and materials.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.materials
      where materials.id = items.material_id
        and materials.user_id = (select auth.uid())
    )
  );

-- Approval controls quality, sharing controls privacy. Approved items from private
-- materials remain private; publicly readable items must satisfy both conditions.
drop policy if exists items_approved_shared_read on public.items;
create policy items_approved_shared_read on public.items
  for select to anon, authenticated
  using (
    status = 'approved'
    and exists (
      select 1 from public.materials
      where materials.id = items.material_id and materials.is_shared
    )
  );

drop policy if exists item_feedback_owner_crud on public.item_feedback;
create policy item_feedback_owner_crud on public.item_feedback
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    -- The items SELECT policies enforce ownership or approved/public access.
    and exists (select 1 from public.items where items.id = item_feedback.item_id)
  );

drop policy if exists exams_owner_crud on public.exams;
create policy exams_owner_crud on public.exams
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists notes_owner_crud on public.notes;
create policy notes_owner_crud on public.notes
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (
      exam_id is null
      or exists (
        select 1 from public.exams
        where exams.id = notes.exam_id and exams.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists note_sections_owner_crud on public.note_sections;
create policy note_sections_owner_crud on public.note_sections
  for all to authenticated
  using (
    exists (
      select 1 from public.notes
      where notes.id = note_sections.note_id and notes.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.notes
      where notes.id = note_sections.note_id and notes.user_id = (select auth.uid())
    )
  );

drop policy if exists clarifications_owner_crud on public.clarifications;
create policy clarifications_owner_crud on public.clarifications
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (
      note_id is null
      or exists (
        select 1 from public.notes
        where notes.id = clarifications.note_id and notes.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists review_state_owner_crud on public.review_state;
create policy review_state_owner_crud on public.review_state
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.items where items.id = review_state.item_id)
  );

-- Quotas are server-authoritative. Clients may read, but never reset usage.
drop policy if exists generation_usage_owner_crud on public.generation_usage;
drop policy if exists generation_usage_owner_read on public.generation_usage;
create policy generation_usage_owner_read on public.generation_usage
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Only admins can see email addresses or manage invitations. Role assignment on
-- acceptance still belongs in trusted server code, never in a client metadata hook.
drop policy if exists invites_admin_read on public.invites;
create policy invites_admin_read on public.invites
  for select to authenticated
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid()) and profiles.role = 'admin'
    )
  );

drop policy if exists invites_admin_insert on public.invites;
create policy invites_admin_insert on public.invites
  for insert to authenticated
  with check (
    invited_by = (select auth.uid())
    and exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid()) and profiles.role = 'admin'
    )
  );

drop policy if exists invites_admin_update on public.invites;
create policy invites_admin_update on public.invites
  for update to authenticated
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid()) and profiles.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid()) and profiles.role = 'admin'
    )
  );

drop policy if exists invites_admin_delete on public.invites;
create policy invites_admin_delete on public.invites
  for delete to authenticated
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid()) and profiles.role = 'admin'
    )
  );

-- Explicit privileges complement RLS and replace Supabase's broad default grants.
grant usage on schema public, extensions to anon, authenticated, service_role;
revoke all on table public.profiles, public.materials, public.chunks, public.items,
  public.item_feedback, public.clarifications, public.notes, public.note_sections,
  public.exams, public.review_state, public.generation_usage, public.invites
  from public, anon, authenticated;
revoke all on table public.leaderboard from public, anon, authenticated;

-- Table-level REVOKE does not remove older column-level grants.
revoke insert (id, user_id, filename, title, subject, type, pages, opened, excerpt,
  extracted_text, metadata, status, is_shared, created_at),
  update (id, user_id, filename, title, subject, type, pages, opened, excerpt,
  extracted_text, metadata, status, is_shared, created_at)
  on public.materials from public, anon, authenticated;
revoke insert (id, user_id, date, count, edge_counters, input_tokens, output_tokens),
  update (id, user_id, date, count, edge_counters, input_tokens, output_tokens)
  on public.generation_usage from public, anon, authenticated;

grant select on table public.profiles to authenticated;
-- Roles, caps, XP, streaks, activity, IDs, and timestamps are server-maintained.
-- display_name, avatar_url, theme, dark_mode, and theme_selected_at are safe for
-- the owner to edit; see profile.sql for the matching migration.
revoke update (display_name, avatar_url, theme, dark_mode, theme_selected_at)
  on public.profiles from public, anon, authenticated;
grant update (lang, ghost_mode, display_name, avatar_url, theme, dark_mode, theme_selected_at)
  on public.profiles to authenticated;
-- Legacy view is unused by the client; its role column would disclose
-- elevated accounts. Keep owner/service access only.
revoke all on table public.leaderboard from anon, authenticated, public;
grant select on table public.materials, public.items to anon;
grant select on table public.chunks to authenticated;
grant select, delete on table public.materials to authenticated;
-- Extraction, cache metadata, status, ownership changes, and timestamps are trusted-only.
grant insert (id, user_id, filename, title, subject, type, pages, opened, excerpt, is_shared)
  on public.materials to authenticated;
grant update (filename, title, subject, type, pages, opened, excerpt, is_shared)
  on public.materials to authenticated;
grant select on table public.generation_usage to authenticated;
grant select, insert, update, delete on table public.items,
  public.item_feedback, public.clarifications, public.notes, public.note_sections,
  public.exams, public.review_state, public.invites
  to authenticated;
grant all on table public.profiles, public.materials, public.chunks, public.items,
  public.item_feedback, public.clarifications, public.notes, public.note_sections,
  public.exams, public.review_state, public.generation_usage, public.invites
  to service_role;
grant select on table public.leaderboard to service_role;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;

-- These RPCs are called only by authenticated Edge Functions using service_role.
-- Row locks make reservations and material/item persistence atomic.
create or replace function public.reserve_edge_usage(
  p_user_id uuid, p_kind text, p_units integer, p_limit integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_date date := (pg_catalog.now() at time zone 'UTC')::date;
  v_profile_cap integer;
  v_cap integer;
  v_used integer;
  v_row public.generation_usage%rowtype;
begin
  if p_units is null or p_units < 1 or p_units > 500 or p_limit is null or p_limit < 0 then
    raise exception 'invalid_usage_reservation' using errcode = '22023';
  end if;
  select daily_cap into v_profile_cap from public.profiles where id = p_user_id;
  if not found then raise exception 'profile_not_found' using errcode = '23503'; end if;
  v_cap := case p_kind
    when 'generation' then least(500, v_profile_cap)
    when 'upload' then 25 when 'answer' then 100 when 'math' then 100 when 'model_call' then 200
    else null end;
  if v_cap is null then raise exception 'invalid_usage_kind' using errcode = '22023'; end if;
  v_cap := least(v_cap, p_limit);
  insert into public.generation_usage (user_id, date) values (p_user_id, v_date)
    on conflict (user_id, date) do nothing;
  select * into v_row from public.generation_usage
    where user_id = p_user_id and date = v_date for update;
  v_used := case when p_kind = 'generation' then v_row.count
    else coalesce((v_row.edge_counters ->> p_kind)::integer, 0) end;
  if p_units > v_cap - v_used then
    return pg_catalog.jsonb_build_object('allowed', false, 'used', v_used, 'limit', v_cap, 'usage_date', v_date);
  end if;
  update public.generation_usage set
    count = count + case when p_kind = 'generation' then p_units else 0 end,
    edge_counters = pg_catalog.jsonb_set(edge_counters, array[p_kind], pg_catalog.to_jsonb(v_used + p_units), true)
    where user_id = p_user_id and date = v_date;
  return pg_catalog.jsonb_build_object('allowed', true, 'used', v_used + p_units, 'limit', v_cap, 'usage_date', v_date);
end;
$$;

create or replace function public.record_generation_tokens(
  p_user_id uuid, p_input_tokens integer, p_output_tokens integer
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_date date := (pg_catalog.now() at time zone 'UTC')::date;
begin
  if p_input_tokens is null or p_output_tokens is null or p_input_tokens < 0 or p_output_tokens < 0
    or p_input_tokens > 100000000 or p_output_tokens > 100000000 then
    raise exception 'invalid_token_usage' using errcode = '22023';
  end if;
  insert into public.generation_usage (user_id, date) values (p_user_id, v_date)
    on conflict (user_id, date) do nothing;
  update public.generation_usage set input_tokens = input_tokens + p_input_tokens,
    output_tokens = output_tokens + p_output_tokens
    where user_id = p_user_id and date = v_date;
end;
$$;

create or replace function public.save_material_extraction(
  p_user_id uuid, p_material jsonb, p_chunks jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_material ->> 'id')::uuid;
  v_existing public.materials%rowtype;
  v_material public.materials%rowtype;
  v_chunk jsonb;
  v_index integer := 0;
  v_pages integer;
begin
  if pg_catalog.jsonb_typeof(p_chunks) <> 'array' or pg_catalog.jsonb_array_length(p_chunks) < 1
    or pg_catalog.jsonb_array_length(p_chunks) > 600 or coalesce(pg_catalog.length(p_material ->> 'extracted_text'), 0) > 850000 then
    raise exception 'invalid_material_extraction' using errcode = '22023';
  end if;
  select * into v_existing from public.materials where id = v_id for update;
  if found then
    if v_existing.user_id <> p_user_id then raise exception 'material_forbidden' using errcode = '42501'; end if;
    if exists (select 1 from public.items where material_id = v_id) then
      raise exception 'material_has_generated_items' using errcode = '23514';
    end if;
  end if;
  v_pages := coalesce((p_material -> 'metadata' ->> 'page_count')::integer, 0);
  insert into public.materials (id, user_id, filename, title, subject, type, pages, excerpt, extracted_text, metadata, status)
    values (v_id, p_user_id, p_material ->> 'filename', p_material ->> 'title', p_material ->> 'subject',
      p_material ->> 'type', v_pages, pg_catalog.left(p_material ->> 'extracted_text', 500),
      p_material ->> 'extracted_text', coalesce(p_material -> 'metadata', '{}'::jsonb), 'ready')
    on conflict (id) do update set filename = excluded.filename, title = excluded.title,
      subject = excluded.subject, type = excluded.type, pages = excluded.pages, excerpt = excluded.excerpt,
      extracted_text = excluded.extracted_text, metadata = excluded.metadata, status = 'ready'
    where public.materials.user_id = p_user_id
    returning * into v_material;
  if v_material.id is null then raise exception 'material_forbidden' using errcode = '42501'; end if;
  -- Recheck under the upsert lock in case a concurrent first insert created this ID.
  if exists (select 1 from public.items where material_id = v_id) then
    raise exception 'material_has_generated_items' using errcode = '23514';
  end if;
  delete from public.chunks where material_id = v_id;
  for v_chunk in select value from pg_catalog.jsonb_array_elements(p_chunks) loop
    if (v_chunk ->> 'material_id')::uuid <> v_id or (v_chunk ->> 'chunk_index')::integer <> v_index
      or coalesce(pg_catalog.length(v_chunk ->> 'content'), 0) < 1
      or pg_catalog.length(v_chunk ->> 'content') > 2400 then
      raise exception 'invalid_source_chunk' using errcode = '22023';
    end if;
    insert into public.chunks (id, material_id, page_number, content, provenance) values (
      (v_chunk ->> 'id')::uuid, v_id, (v_chunk ->> 'page_start')::integer, v_chunk ->> 'content',
      pg_catalog.jsonb_build_object('chunk_index', v_index, 'page_start', v_chunk -> 'page_start',
        'page_end', v_chunk -> 'page_end', 'section', v_chunk -> 'section', 'metadata', v_chunk -> 'metadata')
    );
    v_index := v_index + 1;
  end loop;
  return pg_catalog.to_jsonb(v_material);
end;
$$;

create or replace function public.save_generated_items(
  p_user_id uuid, p_material_id uuid, p_items jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
  v_item jsonb;
  v_citation jsonb;
  v_source public.chunks%rowtype;
  v_row public.items%rowtype;
  v_answer text;
  v_question text;
  v_page integer;
  v_output jsonb := '[]'::jsonb;
begin
  if pg_catalog.jsonb_typeof(p_items) <> 'array' or pg_catalog.jsonb_array_length(p_items) > 30 then
    raise exception 'invalid_generated_batch' using errcode = '22023';
  end if;
  -- Same lock as extraction: replacing chunks cannot race the final provenance check.
  select user_id into v_owner from public.materials where id = p_material_id for update;
  if not found or v_owner <> p_user_id then raise exception 'material_forbidden' using errcode = '42501'; end if;
  for v_item in select value from pg_catalog.jsonb_array_elements(p_items) loop
    if (v_item ->> 'material_id')::uuid <> p_material_id or v_item ->> 'type' not in ('flashcard', 'mcq', 'math_explanation')
      or (v_item -> 'qa_report' ->> 'status') is distinct from 'passed'
      or pg_catalog.jsonb_typeof(v_item -> 'citations') <> 'array'
      or pg_catalog.jsonb_array_length(v_item -> 'citations') < 1 then
      raise exception 'invalid_reviewed_item' using errcode = '22023';
    end if;
    v_page := null;
    for v_citation in select value from pg_catalog.jsonb_array_elements(v_item -> 'citations') loop
      select * into v_source from public.chunks
        where id = (v_citation ->> 'chunk_id')::uuid and material_id = p_material_id;
      if not found then raise exception 'source_chunks_changed' using errcode = '23514'; end if;
      if pg_catalog.strpos(
        pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.normalize(v_source.content), '[[:space:]]+', ' ', 'g')),
        pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.normalize(v_citation ->> 'quote'), '[[:space:]]+', ' ', 'g'))
      ) = 0 then raise exception 'source_chunks_changed' using errcode = '23514'; end if;
      if v_source.page_number is not null then v_page := least(v_page, v_source.page_number); end if;
    end loop;
    v_question := case when v_item ->> 'type' = 'flashcard'
      then v_item -> 'content' ->> 'front' else v_item -> 'content' ->> 'question' end;
    if v_item ->> 'type' = 'flashcard' then v_answer := v_item -> 'content' ->> 'back';
    elsif v_item ->> 'type' = 'mcq' then
      select option ->> 'text' into v_answer
        from pg_catalog.jsonb_array_elements(v_item -> 'content' -> 'options') as option
        where option ->> 'id' = v_item -> 'content' ->> 'correct_option';
    else v_answer := v_item -> 'content' ->> 'answer'; end if;
    insert into public.items (id, material_id, type, question, answer, language, provenance_label, status, source_page, subject, difficulty, qa)
      values ((v_item ->> 'id')::uuid, p_material_id, v_item ->> 'type', v_question, v_answer,
        v_item ->> 'language', v_item ->> 'provenance', 'pending', v_page, v_item ->> 'subject',
        case when v_item ->> 'type' = 'math_explanation' then 'apply' else 'recall' end,
        coalesce(v_item -> 'qa_report', '{}'::jsonb) || pg_catalog.jsonb_build_object(
          'content', v_item -> 'content', 'latex', v_item -> 'latex', 'citations', v_item -> 'citations',
          'topic', v_item -> 'topic', 'math_evidence', v_item -> 'math_evidence',
          'generation_run_id', v_item -> 'generation_run_id', 'batch_position', v_item -> 'batch_position',
          'requested_subject', v_item -> 'requested_subject', 'human_approval_required', true))
      on conflict (id) do nothing;
    -- Retries never overwrite existing content or reverse a human approval/flag.
    select * into v_row from public.items where id = (v_item ->> 'id')::uuid and material_id = p_material_id;
    if not found then raise exception 'item_id_conflict' using errcode = '23505'; end if;
    v_output := v_output || pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(v_row) || pg_catalog.jsonb_build_object(
      'content', v_row.qa -> 'content', 'latex', v_row.qa -> 'latex', 'citations', v_row.qa -> 'citations',
      'topic', v_row.qa -> 'topic', 'provenance', v_row.provenance_label,
      'qa_report', v_row.qa, 'generation_run_id', v_row.qa -> 'generation_run_id'));
  end loop;
  return v_output;
end;
$$;

revoke all on function public.reserve_edge_usage(uuid, text, integer, integer) from public, anon, authenticated;
revoke all on function public.record_generation_tokens(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.save_material_extraction(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.save_generated_items(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.reserve_edge_usage(uuid, text, integer, integer) to service_role;
grant execute on function public.record_generation_tokens(uuid, integer, integer) to service_role;
grant execute on function public.save_material_extraction(uuid, jsonb, jsonb) to service_role;
grant execute on function public.save_generated_items(uuid, uuid, jsonb) to service_role;

-- Storage object names must start with <auth.uid()>/; source files stay private.
insert into storage.buckets (id, name, public, file_size_limit)
  values ('materials', 'materials', false, 15728640)
  on conflict (id) do update set file_size_limit = excluded.file_size_limit;
do $$ begin
  if exists (select 1 from storage.buckets where id = 'materials' and public) then
    raise exception 'The materials bucket already exists and is public. Make it private before applying this file.';
  end if;
end $$;

drop policy if exists lazystudy_materials_owner_read on storage.objects;
create policy lazystudy_materials_owner_read on storage.objects for select to authenticated
  using (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists lazystudy_materials_owner_insert on storage.objects;
create policy lazystudy_materials_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists lazystudy_materials_owner_update on storage.objects;
create policy lazystudy_materials_owner_update on storage.objects for update to authenticated
  using (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists lazystudy_materials_owner_delete on storage.objects;
create policy lazystudy_materials_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Profile avatars are public-read (cheap <img> URLs) but owner-write only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists lazystudy_avatars_owner_read on storage.objects;
create policy lazystudy_avatars_owner_read on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists lazystudy_avatars_owner_insert on storage.objects;
create policy lazystudy_avatars_owner_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists lazystudy_avatars_owner_update on storage.objects;
create policy lazystudy_avatars_owner_update on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists lazystudy_avatars_owner_delete on storage.objects;
create policy lazystudy_avatars_owner_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

notify pgrst, 'reload schema';
commit;
