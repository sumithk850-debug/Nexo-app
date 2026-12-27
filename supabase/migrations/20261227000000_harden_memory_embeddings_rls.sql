-- Harden public.memory_embeddings RLS and lock down public.match_memories search_path/grants.
-- Safe and idempotent to run multiple times.

do $$
begin
  if to_regclass('public.memory_embeddings') is not null then
    alter table public.memory_embeddings enable row level security;

    revoke all on public.memory_embeddings from anon;
    revoke all on public.memory_embeddings from authenticated;
    grant select, insert, update, delete on public.memory_embeddings to authenticated;
    grant all on public.memory_embeddings to service_role;

    drop policy if exists "memory_embeddings_select_own" on public.memory_embeddings;
    create policy "memory_embeddings_select_own"
      on public.memory_embeddings for select to authenticated
      using ((select auth.uid()) = user_id);

    drop policy if exists "memory_embeddings_insert_own" on public.memory_embeddings;
    create policy "memory_embeddings_insert_own"
      on public.memory_embeddings for insert to authenticated
      with check ((select auth.uid()) = user_id);

    drop policy if exists "memory_embeddings_update_own" on public.memory_embeddings;
    create policy "memory_embeddings_update_own"
      on public.memory_embeddings for update to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id);

    drop policy if exists "memory_embeddings_delete_own" on public.memory_embeddings;
    create policy "memory_embeddings_delete_own"
      on public.memory_embeddings for delete to authenticated
      using ((select auth.uid()) = user_id);
  end if;
end $$;

do $$
begin
  if to_regclass('public.memory_embeddings') is not null then
    create or replace function public.match_memories(
      query_embedding vector(1536),
      match_threshold float,
      match_count int,
      p_user_id uuid
    )
    returns table (
      id uuid,
      content text,
      similarity float
    )
    language sql
    stable
    set search_path = public, pg_temp
    as $fn$
      select
        m.id,
        m.content,
        1 - (m.embedding <=> query_embedding) as similarity
      from public.memory_embeddings m
      where m.user_id = p_user_id
        and (
          auth.role() = 'service_role'
          or (select auth.uid()) = p_user_id
        )
        and 1 - (m.embedding <=> query_embedding) > match_threshold
      order by similarity desc
      limit least(greatest(coalesce(match_count, 5), 1), 100);
    $fn$;

    revoke all on function public.match_memories(vector(1536), float, int, uuid) from public, anon;
    grant execute on function public.match_memories(vector(1536), float, int, uuid) to authenticated, service_role;
  end if;
end $$;
