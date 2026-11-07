-- Phase 6: apply AFTER schema.sql (and requirements.sql, if using that legacy file).
-- Run as the database owner. Safe to rerun; no XP or badge history is reset.
-- Reapply this extension whenever the base schema is reapplied.
begin;

alter table public.profiles add column if not exists longest_streak integer not null default 0
  check (longest_streak >= 0);
update public.profiles set longest_streak = greatest(longest_streak, streak)
  where longest_streak < streak;
alter table public.items drop constraint if exists items_status_check;
alter table public.items add constraint items_status_check
  check (status in ('pending', 'approved', 'flagged', 'rejected'));

create table if not exists public.review_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Deliberately no item FK: deleting a source must not erase earned XP/history
  -- or allow deleting/recreating an item ID to earn a second reward that day.
  item_id uuid not null,
  activity_date date not null,
  reviewed_at timestamptz not null default now(),
  item_type text not null check (item_type in ('flashcard', 'mcq', 'math_explanation', 'code_explanation')),
  subject text not null check (subject in ('math', 'programming', 'cybersecurity', 'webdev', 'other')),
  difficulty text not null check (difficulty in ('recall', 'apply', 'trap')),
  rating text not null check (rating in ('again', 'okay', 'easy')),
  xp integer not null check (xp >= 0),
  mastered boolean not null default false,
  constraint review_events_user_item_date_key unique (user_id, item_id, activity_date)
);
create index if not exists review_events_user_date_idx on public.review_events (user_id, activity_date desc);
create index if not exists review_events_week_subject_idx on public.review_events (activity_date, subject, user_id);
create index if not exists review_events_mastery_idx on public.review_events (user_id, subject, item_id) where mastered;

create table if not exists public.profile_badges (
  user_id uuid not null references public.profiles (id) on delete cascade,
  badge_id text not null check (badge_id in (
    'first_review', 'streak_3', 'streak_7', 'streak_30', 'xp_100', 'xp_500', 'xp_1000', 'xp_5000',
    'mastery_math', 'mastery_programming', 'mastery_cybersecurity', 'mastery_webdev', 'mastery_other'
  )),
  earned_at timestamptz not null default now(),
  primary key (user_id, badge_id)
);

create table if not exists public.generation_settings (
  id boolean primary key default true check (id),
  global_daily_cap integer not null default 5000 check (global_daily_cap between 0 and 1000000),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.generation_settings (id) values (true) on conflict (id) do nothing;
drop trigger if exists generation_settings_set_updated_at on public.generation_settings;
create trigger generation_settings_set_updated_at before update on public.generation_settings
  for each row execute function public.set_updated_at();

-- Import only the latest legacy review we actually know about. Do not invent
-- historical sessions or award retrospective XP that was never recorded.
insert into public.review_events (user_id, item_id, activity_date, reviewed_at, item_type, subject, difficulty, rating, xp, mastered)
  select r.user_id, r.item_id, r.last_reviewed, r.last_reviewed::timestamp at time zone 'UTC',
    i.type, i.subject, i.difficulty, case when r.repetitions > 0 then 'okay' else 'again' end, 0, r.repetitions >= 3
  from public.review_state r join public.items i on i.id = r.item_id
  where r.last_reviewed is not null
    and r.last_reviewed <= (now() at time zone 'UTC')::date
  on conflict (user_id, item_id, activity_date) do nothing;

alter table public.review_events enable row level security;
alter table public.profile_badges enable row level security;
alter table public.generation_settings enable row level security;
drop policy if exists review_events_owner_read on public.review_events;
create policy review_events_owner_read on public.review_events for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists profile_badges_owner_read on public.profile_badges;
create policy profile_badges_owner_read on public.profile_badges for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists generation_settings_admin_read on public.generation_settings;
create policy generation_settings_admin_read on public.generation_settings for select to authenticated
  using (exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin'));

revoke all on public.review_events, public.profile_badges, public.generation_settings from public, anon, authenticated;
grant select on public.review_events, public.profile_badges, public.generation_settings to authenticated;
grant all on public.review_events, public.profile_badges, public.generation_settings to service_role;

-- Keep profiles owner-only. Admin access below is through narrow, role-checked
-- RPC boundaries, not a broad profiles SELECT/UPDATE policy or browser secret.
revoke insert, update, delete on public.profiles from public, anon, authenticated;
revoke update (id, role, xp, streak, longest_streak, last_activity, ghost_mode, lang, daily_cap, created_at, updated_at)
  on public.profiles from public, anon, authenticated;
grant update (lang, ghost_mode, display_name, avatar_url, theme, dark_mode, theme_selected_at)
  on public.profiles to authenticated;
-- The schedule, event, reward, and streak must commit in a single transaction.
revoke insert, update, delete on public.review_state from public, anon, authenticated;
revoke insert (id, user_id, item_id, "interval", ease, due, repetitions, last_reviewed),
  update (id, user_id, item_id, "interval", ease, due, repetitions, last_reviewed)
  on public.review_state from public, anon, authenticated;

create or replace function public.award_profile_badges(p_user_id uuid)
returns text[] language sql security definer set search_path = '' as $$
  with eligible as (
    select 'first_review'::text as badge_id
      where exists (select 1 from public.review_events where user_id = p_user_id)
    union all
    select 'streak_' || threshold::text
      from public.profiles p cross join (values (3), (7), (30)) milestones(threshold)
      where p.id = p_user_id and greatest(p.streak, p.longest_streak) >= threshold
    union all
    select 'xp_' || threshold::text
      from public.profiles p cross join (values (100), (500), (1000), (5000)) milestones(threshold)
      where p.id = p_user_id and p.xp >= threshold
    union all
    select 'mastery_' || subject from public.review_events
      where user_id = p_user_id and mastered group by subject having count(distinct item_id) >= 20
  ), awarded as (
    insert into public.profile_badges (user_id, badge_id)
      select p_user_id, badge_id from eligible on conflict (user_id, badge_id) do nothing
      returning badge_id
  ) select coalesce(array_agg(badge_id order by badge_id), array[]::text[]) from awarded;
$$;
revoke all on function public.award_profile_badges(uuid) from public, anon, authenticated;
grant execute on function public.award_profile_badges(uuid) to service_role;
-- A rerun only adds newly eligible awards; it never removes existing badges.
do $$ declare v_id uuid; begin
  for v_id in select id from public.profiles loop perform public.award_profile_badges(v_id); end loop;
end $$;

create or replace function public.record_review(p_item_id uuid, p_rating text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_date date := (pg_catalog.now() at time zone 'UTC')::date;
  v_profile public.profiles%rowtype;
  v_item public.items%rowtype;
  v_review public.review_state%rowtype;
  v_ease double precision;
  v_interval numeric;
  v_repetitions integer;
  v_xp integer;
  v_streak integer;
  v_badges text[];
begin
  if v_user is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  if p_rating is null or p_rating not in ('again', 'okay', 'easy') then
    raise exception 'invalid_review_rating' using errcode = '22023';
  end if;
  -- Serializes a user's rewards across tabs/devices. The caller cannot supply XP,
  -- a user ID, a timestamp, a difficulty, a streak, or a review schedule.
  select * into v_profile from public.profiles where id = v_user for update;
  if not found then raise exception 'profile_not_found' using errcode = '23503'; end if;
  select i.* into v_item from public.items i join public.materials m on m.id = i.material_id
    where i.id = p_item_id and i.status = 'approved' and (m.user_id = v_user or m.is_shared)
    for share of i, m;
  if not found then raise exception 'item_not_available' using errcode = '42501'; end if;
  select * into v_review from public.review_state where user_id = v_user and item_id = p_item_id for update;
  -- Idempotent daily review: retrying a timed-out response neither grants XP
  -- again nor accidentally advances the spaced-repetition schedule twice.
  if v_review.id is not null and exists (
    select 1 from public.review_events where user_id = v_user and item_id = p_item_id and activity_date = v_date
  ) then
    return pg_catalog.jsonb_build_object('review', pg_catalog.to_jsonb(v_review), 'xp', v_profile.xp,
      'streak', v_profile.streak, 'xp_awarded', 0, 'new_badges', '[]'::jsonb);
  end if;
  v_ease := greatest(1.3, coalesce(v_review.ease, 2.5)
    + case p_rating when 'again' then -0.2 when 'easy' then 0.15 else 0.05 end);
  v_repetitions := case when p_rating = 'again' then 0 else coalesce(v_review.repetitions, 0) + 1 end;
  v_interval := case
    when p_rating = 'again' then 1
    when p_rating = 'easy' then greatest(coalesce(v_review."interval", 1) + 1,
      pg_catalog.round(coalesce(v_review."interval", 1) * v_ease * 1.3), 4)
    when coalesce(v_review.repetitions, 0) = 0 then case when v_review.id is null then 1 else v_review."interval" + 1 end
    when v_review.repetitions = 1 then greatest(6, v_review."interval" + 1)
    else greatest(v_review."interval"::numeric + 1, pg_catalog.round(v_review."interval" * v_ease)) end;
  -- Guard pathological old schedules against integer/date overflow.
  v_interval := least(36500, v_interval);
  insert into public.review_state (user_id, item_id, "interval", ease, due, repetitions, last_reviewed)
    values (v_user, p_item_id, v_interval::integer, v_ease, v_date + v_interval::integer, v_repetitions, v_date)
    on conflict (user_id, item_id) do update set "interval" = excluded."interval", ease = excluded.ease,
      due = excluded.due, repetitions = excluded.repetitions, last_reviewed = excluded.last_reviewed
    returning * into v_review;
  -- Keep the rule synchronized with src/lib/gamification.ts.
  v_xp := case v_item.type when 'flashcard' then 10 when 'mcq' then 15 else 20 end
    + case v_item.difficulty when 'apply' then 5 when 'trap' then 10 else 0 end;
  insert into public.review_events (user_id, item_id, activity_date, item_type, subject, difficulty, rating, xp, mastered)
    values (v_user, p_item_id, v_date, v_item.type, v_item.subject, v_item.difficulty, p_rating, v_xp, v_repetitions >= 3)
    on conflict (user_id, item_id, activity_date) do nothing;
  if not found then v_xp := 0; end if;
  v_streak := case when v_profile.last_activity = v_date then greatest(1, v_profile.streak)
    when v_profile.last_activity = v_date - 1 then v_profile.streak + 1 else 1 end;
  update public.profiles set xp = xp + v_xp, streak = v_streak,
    longest_streak = greatest(longest_streak, v_streak), last_activity = v_date
    where id = v_user returning * into v_profile;
  v_badges := public.award_profile_badges(v_user);
  return pg_catalog.jsonb_build_object('review', pg_catalog.to_jsonb(v_review), 'xp', v_profile.xp,
    'streak', v_profile.streak, 'xp_awarded', v_xp, 'new_badges', pg_catalog.to_jsonb(v_badges));
end;
$$;

create or replace function public.get_gamification()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'UTC')::date;
  v_profile public.profiles%rowtype;
  v_result jsonb;
begin
  if v_user is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  select * into v_profile from public.profiles where id = v_user;
  if not found then raise exception 'profile_not_found' using errcode = '23503'; end if;
  select pg_catalog.jsonb_build_object(
    'week_start', v_week,
    'weekly_reviews', count(*) filter (where activity_date >= v_week and activity_date < v_week + 7),
    'weekly_cards_reviewed', count(*) filter (where activity_date >= v_week and activity_date < v_week + 7 and item_type = 'flashcard'),
    'weekly_xp', coalesce(sum(xp) filter (where activity_date >= v_week and activity_date < v_week + 7), 0),
    'total_reviews', count(*),
    'longest_streak', greatest(v_profile.longest_streak, v_profile.streak),
    'review_days', (select coalesce(pg_catalog.jsonb_agg(activity_date order by activity_date), '[]'::jsonb)
      from (select distinct activity_date from public.review_events where user_id = v_user and activity_date >= v_week and activity_date < v_week + 7) days),
    'subject_mastery', (select coalesce(pg_catalog.jsonb_object_agg(subject, total), '{}'::jsonb)
      from (select subject, count(distinct item_id) total from public.review_events
        where user_id = v_user and mastered group by subject) mastery),
    'badges', (select coalesce(pg_catalog.jsonb_agg(badge_id order by earned_at, badge_id), '[]'::jsonb)
      from public.profile_badges where user_id = v_user)
  ) into v_result from public.review_events where user_id = v_user;
  return v_result;
end;
$$;

-- Owner-executed view intentionally bypasses base-table RLS ONLY for public,
-- non-private leaderboard fields. No emails, roles, source content, or settings.
-- Ghost mode removes the entire user, not just their name. No scheduled job or
-- destructive XP reset is needed: the view always selects this UTC week.
create or replace view public.weekly_leaderboard with (security_barrier = true) as
  with this_week as (
    select pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'UTC')::date as week_start
  ), activity as (
    select e.user_id, case when grouping(e.subject) = 1 then 'all' else e.subject end as subject,
      sum(e.xp) as weekly_xp, count(*) as reviews,
      count(*) filter (where e.item_type = 'flashcard') as cards_reviewed
    from public.review_events e cross join this_week w
    where e.activity_date >= w.week_start and e.activity_date < w.week_start + 7
    group by grouping sets ((e.user_id), (e.user_id, e.subject))
  ) select p.id, w.week_start, a.subject, p.xp, a.weekly_xp,
      case when p.last_activity between (pg_catalog.now() at time zone 'UTC')::date - 1
        and (pg_catalog.now() at time zone 'UTC')::date then p.streak else 0 end as streak,
      a.cards_reviewed, a.reviews, p.ghost_mode,
      p.learner_code as display_name, null::text as avatar_url
    from activity a join public.profiles p on p.id = a.user_id cross join this_week w
    where not p.ghost_mode;
revoke all on public.weekly_leaderboard from public, anon, authenticated;
grant select on public.weekly_leaderboard to anon, authenticated, service_role;

create or replace function public.assert_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception 'admin_required' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.assert_admin() from public, anon, authenticated;

create or replace function public.admin_list_users(p_offset integer default 0, p_limit integer default 50, p_search text default '')
returns table (id uuid, display_name text, email text, role text, daily_cap integer, xp integer, streak integer, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100
    or p_search is null or pg_catalog.length(p_search) > 200 then
    raise exception 'invalid_page' using errcode = '22023';
  end if;
  return query select p.id,
    coalesce(nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'full_name'), ''), pg_catalog.split_part(u.email, '@', 1), 'Pengguna'),
    coalesce(u.email, '')::text, p.role, p.daily_cap, p.xp, p.streak, count(*) over ()
    from public.profiles p join auth.users u on u.id = p.id
    where p_search = '' or pg_catalog.strpos(pg_catalog.lower(coalesce(u.email, '')), pg_catalog.lower(p_search)) > 0
      or pg_catalog.strpos(pg_catalog.lower(coalesce(u.raw_user_meta_data ->> 'full_name', '')), pg_catalog.lower(p_search)) > 0
    order by p.created_at, p.id limit p_limit offset p_offset;
end;
$$;

create or replace function public.admin_update_user(p_user_id uuid, p_role text, p_daily_cap integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_profile public.profiles%rowtype;
begin
  -- Prevent two admins from concurrently demoting the last remaining admins.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('lazystudy.admin.roles'));
  perform public.assert_admin();
  if p_role is null or p_role not in ('admin', 'generator', 'member')
    or p_daily_cap is null or p_daily_cap not between 0 and 500 then
    raise exception 'invalid_role_or_cap' using errcode = '22023';
  end if;
  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then raise exception 'profile_not_found' using errcode = '23503'; end if;
  if v_profile.role = 'admin' and p_role <> 'admin' and (select count(*) from public.profiles where role = 'admin') <= 1 then
    raise exception 'last_admin_required' using errcode = '22023';
  end if;
  update public.profiles set role = p_role, daily_cap = p_daily_cap where id = p_user_id returning * into v_profile;
  return pg_catalog.to_jsonb(v_profile);
end;
$$;

create or replace function public.admin_update_global_cap(p_cap integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_settings public.generation_settings%rowtype;
begin
  perform public.assert_admin();
  if p_cap is null or p_cap not between 0 and 1000000 then raise exception 'invalid_global_cap' using errcode = '22023'; end if;
  update public.generation_settings set global_daily_cap = p_cap, updated_by = auth.uid()
    where id returning * into v_settings;
  if not found then raise exception 'settings_not_found' using errcode = '23503'; end if;
  return pg_catalog.to_jsonb(v_settings);
end;
$$;

create or replace function public.admin_usage_dashboard(p_date date, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_result jsonb;
begin
  perform public.assert_admin();
  if p_date is null or p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'invalid_usage_page' using errcode = '22023';
  end if;
  select pg_catalog.jsonb_build_object('date', p_date, 'total_users', count(*),
    'total_count', coalesce(sum(g.count), 0), 'input_tokens', coalesce(sum(g.input_tokens), 0),
    'output_tokens', coalesce(sum(g.output_tokens), 0),
    'users', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(rows)), '[]'::jsonb) from (
      select usage.user_id, coalesce(nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'full_name'), ''),
        pg_catalog.split_part(u.email, '@', 1), 'Pengguna') as display_name,
        coalesce(u.email, '') as email, p.role, p.daily_cap, usage.count, usage.input_tokens, usage.output_tokens, usage.edge_counters
      from public.generation_usage usage join public.profiles p on p.id = usage.user_id join auth.users u on u.id = p.id
      where usage.date = p_date order by usage.count desc, usage.user_id limit p_limit offset p_offset
    ) rows)
  ) into v_result from public.generation_usage g where g.date = p_date;
  return v_result;
end;
$$;

create or replace function public.admin_flagged_items(p_offset integer default 0, p_limit integer default 25)
returns table (id uuid, material_id uuid, type text, question text, answer text, language text,
  provenance_label text, status text, source_page integer, subject text, difficulty text, qa jsonb,
  created_at timestamptz, material_title text, material_filename text, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'invalid_page' using errcode = '22023';
  end if;
  return query select i.id, i.material_id, i.type, i.question, i.answer, i.language, i.provenance_label,
    i.status, i.source_page, i.subject, i.difficulty, i.qa, i.created_at, m.title, m.filename, count(*) over ()
    from public.items i join public.materials m on m.id = i.material_id where i.status = 'flagged'
    order by i.created_at, i.id limit p_limit offset p_offset;
end;
$$;

create or replace function public.admin_moderate_item(p_item_id uuid, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_item public.items%rowtype;
begin
  perform public.assert_admin();
  if p_approve is null then raise exception 'invalid_moderation_decision' using errcode = '22023'; end if;
  update public.items set status = case when p_approve then 'approved' else 'rejected' end,
    qa = qa || pg_catalog.jsonb_build_object('moderation', pg_catalog.jsonb_build_object(
      'decision', case when p_approve then 'approved' else 'rejected' end, 'reviewed_by', auth.uid(), 'reviewed_at', pg_catalog.now()))
    where id = p_item_id and status = 'flagged' returning * into v_item;
  if not found then raise exception 'moderation_conflict' using errcode = '40001'; end if;
  -- Never changes material sharing or deletes evidence. A rejected item stays
  -- excluded from practice, with its moderation decision available to the owner.
  return pg_catalog.to_jsonb(v_item);
end;
$$;

create or replace function public.accept_invite()
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_email text; v_invite public.invites%rowtype; v_role text;
begin
  if v_user is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  select pg_catalog.lower(pg_catalog.btrim(email)) into v_email from auth.users
    where id = v_user and email_confirmed_at is not null;
  if v_email is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('lazystudy.admin.roles'));
  select role into v_role from public.profiles where id = v_user for update;
  -- Invitations never silently downgrade an existing elevated account.
  if v_role is distinct from 'member' then return false; end if;
  select * into v_invite from public.invites where not accepted
    and pg_catalog.lower(pg_catalog.btrim(email)) = v_email for update;
  if not found then return false; end if;
  update public.profiles set role = v_invite.role where id = v_user;
  update public.invites set accepted = true where id = v_invite.id;
  return true;
end;
$$;

revoke all on function public.record_review(uuid, text), public.get_gamification(), public.accept_invite(),
  public.admin_list_users(integer, integer, text), public.admin_update_user(uuid, text, integer),
  public.admin_update_global_cap(integer), public.admin_usage_dashboard(date, integer, integer),
  public.admin_flagged_items(integer, integer), public.admin_moderate_item(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.record_review(uuid, text), public.get_gamification(), public.accept_invite(),
  public.admin_list_users(integer, integer, text), public.admin_update_user(uuid, text, integer),
  public.admin_update_global_cap(integer), public.admin_usage_dashboard(date, integer, integer),
  public.admin_flagged_items(integer, integer), public.admin_moderate_item(uuid, boolean)
  to authenticated;

-- Same service-only Edge Functions signature. A singleton row lock serializes
-- global reservations across users; individual caps still come from profiles.
-- Generators use the direct generation path (no member queue/cooldown), but
-- their admin-assigned cap and the global safety budget are still enforced.
create or replace function public.reserve_edge_usage(p_user_id uuid, p_kind text, p_units integer, p_limit integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_date date := (pg_catalog.now() at time zone 'UTC')::date;
  v_profile_cap integer;
  v_cap integer;
  v_used integer;
  v_global_cap integer;
  v_global_used bigint;
  v_row public.generation_usage%rowtype;
begin
  if p_units is null or p_units < 1 or p_units > 500 or p_limit is null or p_limit < 0 then
    raise exception 'invalid_usage_reservation' using errcode = '22023';
  end if;
  select daily_cap into v_profile_cap from public.profiles where id = p_user_id;
  if not found then raise exception 'profile_not_found' using errcode = '23503'; end if;
  v_cap := case p_kind when 'generation' then least(500, v_profile_cap)
    when 'upload' then 25 when 'answer' then 100 when 'math' then 100 when 'model_call' then 200 else null end;
  if v_cap is null then raise exception 'invalid_usage_kind' using errcode = '22023'; end if;
  v_cap := least(v_cap, p_limit);
  if p_kind = 'generation' then
    select global_daily_cap into v_global_cap from public.generation_settings where id for update;
    if not found then raise exception 'settings_not_found' using errcode = '23503'; end if;
    select coalesce(sum(count), 0) into v_global_used from public.generation_usage where date = v_date;
    if p_units > v_global_cap - v_global_used then
      return pg_catalog.jsonb_build_object('allowed', false, 'used', v_global_used, 'limit', v_global_cap,
        'usage_date', v_date, 'scope', 'global');
    end if;
  end if;
  insert into public.generation_usage (user_id, date) values (p_user_id, v_date) on conflict (user_id, date) do nothing;
  select * into v_row from public.generation_usage where user_id = p_user_id and date = v_date for update;
  v_used := case when p_kind = 'generation' then v_row.count else coalesce((v_row.edge_counters ->> p_kind)::integer, 0) end;
  if p_units > v_cap - v_used then
    return pg_catalog.jsonb_build_object('allowed', false, 'used', v_used, 'limit', v_cap, 'usage_date', v_date, 'scope', 'user');
  end if;
  update public.generation_usage set count = count + case when p_kind = 'generation' then p_units else 0 end,
    edge_counters = pg_catalog.jsonb_set(edge_counters, array[p_kind], pg_catalog.to_jsonb(v_used + p_units), true)
    where user_id = p_user_id and date = v_date;
  return pg_catalog.jsonb_build_object('allowed', true, 'used', v_used + p_units, 'limit', v_cap, 'usage_date', v_date);
end;
$$;
revoke all on function public.reserve_edge_usage(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_edge_usage(uuid, text, integer, integer) to service_role;

notify pgrst, 'reload schema';
commit;
