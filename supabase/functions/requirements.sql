-- Apply AFTER ../schema.sql, in the Supabase SQL editor as the database owner.
-- Separate support migration for the Edge Functions; does not edit the parallel bootstrap.
-- Reapply this file if schema.sql is rerun: the bootstrap grants client writes to usage.
begin;

alter table public.materials add column if not exists extracted_text text;
alter table public.materials add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.materials add column if not exists status text not null default 'uploaded';
alter table public.materials drop constraint if exists materials_edge_status_check;
alter table public.materials add constraint materials_edge_status_check
  check (status in ('uploaded', 'processing', 'ready', 'failed'));
alter table public.materials drop constraint if exists materials_type_check;
alter table public.materials add constraint materials_type_check
  check (type in ('pdf', 'docx', 'ppt', 'pptx', 'txt', 'md', 'link', 'image'));
create index if not exists materials_edge_cache_idx
  on public.materials (user_id, (metadata ->> 'content_hash')) where status = 'ready';

alter table public.generation_usage add column if not exists edge_counters jsonb not null default '{}'::jsonb;
alter table public.generation_usage add column if not exists input_tokens bigint not null default 0 check (input_tokens >= 0);
alter table public.generation_usage add column if not exists output_tokens bigint not null default 0 check (output_tokens >= 0);

-- Quotas MUST be server-authoritative. A user must not reset count or counters.
drop policy if exists generation_usage_owner_crud on public.generation_usage;
drop policy if exists generation_usage_owner_read on public.generation_usage;
create policy generation_usage_owner_read on public.generation_usage
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.generation_usage from public, anon, authenticated;
grant select on public.generation_usage to authenticated;

-- Preserve the base material editor, but prevent client-written cache/status poisoning.
revoke insert, update on public.materials from authenticated;
grant insert (id, user_id, filename, title, subject, type, pages, opened, excerpt, is_shared)
  on public.materials to authenticated;
grant update (filename, title, subject, type, pages, opened, excerpt, is_shared)
  on public.materials to authenticated;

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

insert into storage.buckets (id, name, public, file_size_limit)
  values ('materials', 'materials', false, 15728640) on conflict (id) do nothing;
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

notify pgrst, 'reload schema';
commit;
