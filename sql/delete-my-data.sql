-- Item 62: self-service delete all my data.
-- Run once in Supabase SQL editor. The RPC is one transaction:
-- any failure rolls every delete back. Auth user itself is kept
-- (delete-content only; close-account is separate scope).
begin;

create or replace function public.delete_my_data()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  item record;
  n bigint;
  counts jsonb := '{}'::jsonb;
  remaining bigint;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- Immutable audit/snapshot triggers would otherwise block the
  -- owner's own erasure. Disabled only inside this transaction;
  -- rollback restores them, commit path re-enables below.
  for item in
    select c.relname as tbl
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind = 'r'
      and c.relname in ('deck_review_audit_events','deck_snapshots',
                        'deck_review_requests','ai_deck_reviews',
                        'ai_deck_review_evaluations','ai_shadow_evaluations')
  loop
    execute format('alter table public.%I disable trigger user', item.tbl);
  end loop;

  -- Child rows of my review requests and my decks first, so no
  -- orphan can survive even where FKs lack ON DELETE CASCADE.
  for item in
    select * from (values
      ('deck_review_notifications','request_id','deck_review_requests','requester_id'),
      ('deck_review_audit_events','request_id','deck_review_requests','requester_id'),
      ('ai_deck_review_evaluations','review_id','ai_deck_reviews','user_id'),
      ('ai_deck_reviews','request_id','deck_review_requests','requester_id'),
      ('deck_snapshots','deck_id','decks','user_id'),
      ('deck_review_requests','deck_id','decks','user_id'),
      ('list_rows','list_id','decks','user_id'),
      ('deck_tags','deck_id','decks','user_id'),
      ('note_tags','note_id','notes','user_id')
    ) as v(tbl, fk, parent, owner_col)
  loop
    if to_regclass('public.' || item.tbl) is not null
       and to_regclass('public.' || item.parent) is not null
       and exists (select 1 from information_schema.columns
                   where table_schema='public' and table_name=item.tbl
                     and column_name=item.fk)
       and exists (select 1 from information_schema.columns
                   where table_schema='public' and table_name=item.parent
                     and column_name=item.owner_col) then
      execute format(
        'delete from public.%I where %I in (select id from public.%I where %I = $1)',
        item.tbl, item.fk, item.parent, item.owner_col) using uid;
      get diagnostics n = row_count;
      counts := counts || jsonb_build_object(item.tbl, n);
    end if;
  end loop;

  -- Every remaining own-row table, children before parents.
  -- Dynamic column check tolerates optional/not-yet-installed
  -- tables (usage, security scans, preferences, invites).
  for item in
    select * from (values
      ('deck_review_notifications','user_id'),
      ('deck_review_notifications','recipient_id'),
      ('deck_review_audit_events','actor_id'),
      ('deck_review_audit_events','user_id'),
      ('ai_deck_review_evaluations','user_id'),
      ('ai_deck_reviews','user_id'),
      ('ai_shadow_evaluations','user_id'),
      ('content_security_scans','user_id'),
      ('ai_usage_logs','user_id'),
      ('deck_review_requests','requester_id'),
      ('deck_review_requests','user_id'),
      ('reviewer_invites','invited_by'),
      ('reviewer_invites','user_id'),
      ('deck_reviewers','user_id'),
      ('reviewer_invite_admins','user_id'),
      ('test_results','user_id'),
      ('list_rows','user_id'),
      ('deck_tags','user_id'),
      ('note_tags','user_id'),
      ('decks','user_id'),
      ('notes','user_id'),
      ('tags','user_id'),
      ('folders','user_id'),
      ('user_ai_preferences','user_id'),
      ('user_consents','user_id'),
      ('profiles','user_id')
    ) as v(tbl, col)
  loop
    if to_regclass('public.' || item.tbl) is not null
       and exists (select 1 from information_schema.columns
                   where table_schema='public' and table_name=item.tbl
                     and column_name=item.col) then
      execute format('delete from public.%I where %I = $1', item.tbl, item.col)
        using uid;
      get diagnostics n = row_count;
      counts := counts || jsonb_build_object(
        item.tbl || '.' || item.col, n);
    end if;
  end loop;

  -- Verification: zero own rows may remain in any public table
  -- carrying a user_id column. Failure rolls the whole delete back.
  for item in
    select table_name as tbl from information_schema.columns
    where table_schema='public' and column_name='user_id'
  loop
    execute format('select count(*) from public.%I where user_id = $1', item.tbl)
      into remaining using uid;
    if remaining > 0 then
      raise exception 'delete_my_data: % rows remain in %', remaining, item.tbl;
    end if;
  end loop;

  for item in
    select c.relname as tbl
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind = 'r'
      and c.relname in ('deck_review_audit_events','deck_snapshots',
                        'deck_review_requests','ai_deck_reviews',
                        'ai_deck_review_evaluations','ai_shadow_evaluations')
  loop
    execute format('alter table public.%I enable trigger user', item.tbl);
  end loop;

  return jsonb_build_object('deleted', counts, 'remaining_user_rows', 0);
end;
$$;

revoke all on function public.delete_my_data() from public, anon;
grant execute on function public.delete_my_data() to authenticated;

commit;

-- Manual verification after a test-account delete (expect 0s):
-- select
--   (select count(*) from public.decks    where user_id = '<uid>') as decks,
--   (select count(*) from public.notes    where user_id = '<uid>') as notes,
--   (select count(*) from public.profiles where user_id = '<uid>') as profiles;
