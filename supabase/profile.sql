-- Phase 8: profiles (name, avatar, theme onboarding) and avatar Storage.
-- Apply AFTER schema.sql, then apply gamification.sql and community.sql.
-- The weekly board uses learner codes; community authors opt to share profiles.
-- Safe to rerun. Existing accounts are marked as already onboarded once; new
-- accounts start with theme_selected_at = null and see the theme chooser after
-- their first sign-in.
begin;

alter table public.profiles add column if not exists display_name text;
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists theme text;
alter table public.profiles add column if not exists dark_mode boolean not null default false;

do $$
begin
  -- Backfill only during the original column upgrade. A rerun must never mark
  -- newly registered accounts as onboarded before they choose a theme.
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles'
      and column_name = 'theme_selected_at'
  ) then
    alter table public.profiles add column theme_selected_at timestamptz;
    update public.profiles set theme_selected_at = now();
  end if;
end
$$;

alter table public.profiles drop constraint if exists profiles_theme_check;
alter table public.profiles add constraint profiles_theme_check
  check (theme is null or theme in ('kertas', 'malam', 'sinyal', 'taman', 'sorak', 'kopi'));

-- Fill names from trusted auth metadata for accounts created before this
-- migration. New accounts are handled by the updated trigger below.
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

alter table public.profiles drop constraint if exists profiles_display_name_check;
alter table public.profiles add constraint profiles_display_name_check
  check (
    display_name is null
    or char_length(btrim(display_name)) between 1 and 60
  );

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

-- RLS restricts rows; these column grants allow an owner to edit only their
-- public-facing profile fields. Roles, XP, caps, and timestamps stay trusted.
revoke update (display_name, avatar_url, theme, dark_mode, theme_selected_at)
  on public.profiles from public, anon, authenticated;
grant update (display_name, avatar_url, theme, dark_mode, theme_selected_at)
  on public.profiles to authenticated;

-- The anonymized weekly leaderboard lives in gamification.sql. Apply that file
-- after this one to keep its grants and trusted gamification RPCs installed.

-- Public avatars keep community/profile images cheap to render. Writes stay
-- scoped to the owner's <auth.uid()>/ folder. Listing is owner-only.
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
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists lazystudy_avatars_owner_insert on storage.objects;
create policy lazystudy_avatars_owner_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists lazystudy_avatars_owner_update on storage.objects;
create policy lazystudy_avatars_owner_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists lazystudy_avatars_owner_delete on storage.objects;
create policy lazystudy_avatars_owner_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

notify pgrst, 'reload schema';
commit;
