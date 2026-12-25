-- Vault Recall — read-only auditor access (2026-12-25).
-- Run AFTER decision-log.sql, decision-log-completion.sql, and
-- audit-export.sql. Idempotent where possible.
-- Auditors get scoped RPCs only: search, view evidence, and signed
-- export. They do not get admin RPCs and cannot decide, override,
-- invite, assign, or change records. Search/view/export are logged.

begin;

create table if not exists public.audit_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.audit_access enable row level security;
revoke all on public.audit_access from public, anon, authenticated;

alter table public.decision_log
  drop constraint if exists decision_log_actor_role_check;
alter table public.decision_log
  add constraint decision_log_actor_role_check
  check (actor_role in ('admin', 'reviewer', 'submitter', 'system', 'auditor'));

alter table public.decision_log
  drop constraint if exists decision_log_action_check;
alter table public.decision_log
  add constraint decision_log_action_check check (action in (
    'invite_created', 'invite_resent', 'assigned', 'unassigned',
    'declined', 'withdrawn', 'approved', 'rejected',
    'changes_requested', 'human_override', 'removed_from_queue',
    'question_flagged', 'reviewer_comment', 'audit_exported',
    'audit_search', 'audit_viewed', 'auditor_granted', 'auditor_revoked'
  ));

create or replace function public.is_auditor(p_user_id uuid)
returns boolean language sql security definer
set search_path = public, pg_temp stable as $$
  select exists (
    select 1 from public.audit_access where user_id = p_user_id
  );
$$;
revoke all on function public.is_auditor(uuid) from public, anon, authenticated;

create or replace function public.require_auditor_or_admin()
returns table (user_id uuid, actor_role text)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user_id uuid;
begin
  v_user_id := public.require_deck_review_consent();
  if public.is_review_admin(v_user_id) then
    return query select v_user_id, 'admin'::text;
  elsif public.is_auditor(v_user_id) then
    return query select v_user_id, 'auditor'::text;
  else
    raise exception 'Only an auditor or review admin can use Audit'
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.require_auditor_or_admin()
  from public, anon, authenticated;

create or replace function public.get_my_audit_access()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp stable as $$
declare v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    return jsonb_build_object('role', 'guest', 'isAuditor', false, 'isAdmin', false);
  end if;
  return jsonb_build_object(
    'role', case when public.is_review_admin(v_user_id) then 'admin'
                 when public.is_auditor(v_user_id) then 'auditor'
                 else 'user' end,
    'isAuditor', public.is_auditor(v_user_id),
    'isAdmin', public.is_review_admin(v_user_id)
  );
end;
$$;
revoke all on function public.get_my_audit_access() from public, anon;
grant execute on function public.get_my_audit_access() to authenticated;

create or replace function public.audit_record_json(p_row public.decision_log)
returns jsonb language sql security definer
set search_path = public, pg_temp stable as $$
  select jsonb_build_object(
    'id', p_row.id,
    'created_at', p_row.created_at,
    'actor_name', (
      select nullif(trim(coalesce(p.first_name, '') || ' ' ||
                         coalesce(p.last_name, '')), '')
      from public.profiles p where p.user_id = p_row.actor_id
    ),
    'actor_role', p_row.actor_role,
    'action', p_row.action,
    'record_type', p_row.record_type,
    'request_id', p_row.request_id,
    'deck_id', p_row.deck_id,
    'deck_name', p_row.deck_name,
    'content_hash', p_row.content_hash,
    'snapshot_id', p_row.snapshot_id,
    'question_index', p_row.question_index,
    'question_front', p_row.question_front,
    'comment', p_row.comment,
    'reason_code', p_row.reason_code,
    'previous_status', p_row.previous_status,
    'new_status', p_row.new_status,
    'subject_scope', p_row.subject_scope,
    'evidence', coalesce(p_row.evidence, '{}'::jsonb)
  );
$$;
revoke all on function public.audit_record_json(public.decision_log)
  from public, anon, authenticated;

create or replace function public.list_audit_decision_records(
  p_search text default null,
  p_record_type text default null,
  p_action text default null,
  p_outcome text default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_limit integer default 100
)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_user_id uuid; v_role text; v_result jsonb;
  v_search text := nullif(trim(coalesce(p_search, '')), '');
begin
  select user_id, actor_role into v_user_id, v_role
  from public.require_auditor_or_admin();
  if p_record_type is not null and p_record_type not in ('test', 'production') then
    raise exception 'record_type must be test or production' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(public.audit_record_json(d::public.decision_log)
             order by d.created_at desc, d.id desc), '[]'::jsonb)
  into v_result
  from (
    select * from public.decision_log d
    where (p_record_type is null or d.record_type = p_record_type)
      and (p_action is null or d.action = p_action)
      and (p_outcome is null or d.action = p_outcome or d.new_status = p_outcome)
      and (p_from is null or d.created_at >= p_from)
      and (p_to is null or d.created_at <= p_to)
      and (v_search is null or
           d.deck_name ilike '%' || v_search || '%' or
           d.action ilike '%' || v_search || '%' or
           d.comment ilike '%' || v_search || '%' or
           d.question_front ilike '%' || v_search || '%' or
           exists (
             select 1 from public.profiles p
             where p.user_id = d.actor_id
               and (coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, ''))
                   ilike '%' || v_search || '%'
           ))
    order by d.created_at desc, d.id desc
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  ) d;
  insert into public.decision_log
    (actor_id, actor_role, action, record_type, comment, evidence)
  values (
    v_user_id, v_role, 'audit_search', coalesce(p_record_type, 'test'),
    left(v_search, 200),
    jsonb_build_object('record_type', p_record_type, 'action', p_action,
      'outcome', p_outcome, 'from', p_from, 'to', p_to,
      'result_count', jsonb_array_length(v_result))
  );
  return v_result;
end;
$$;
revoke all on function public.list_audit_decision_records(text, text, text, text, timestamptz, timestamptz, integer)
  from public, anon;
grant execute on function public.list_audit_decision_records(text, text, text, text, timestamptz, timestamptz, integer)
  to authenticated;

create or replace function public.get_audit_decision_record(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_user_id uuid; v_role text; v_row public.decision_log; v_related jsonb;
begin
  select user_id, actor_role into v_user_id, v_role
  from public.require_auditor_or_admin();
  select * into v_row from public.decision_log where id = p_id;
  if not found then
    raise exception 'Decision record not found' using errcode = 'P0002';
  end if;
  select coalesce(jsonb_agg(public.audit_record_json(d::public.decision_log)
             order by d.created_at asc, d.id asc), '[]'::jsonb)
  into v_related
  from public.decision_log d
  where (v_row.request_id is not null and d.request_id = v_row.request_id)
     or d.id = v_row.id;
  insert into public.decision_log
    (actor_id, actor_role, action, record_type, request_id, deck_id, deck_name,
     content_hash, evidence)
  values (
    v_user_id, v_role, 'audit_viewed', v_row.record_type,
    v_row.request_id, v_row.deck_id, v_row.deck_name, v_row.content_hash,
    jsonb_build_object('viewed_record_id', v_row.id)
  );
  return jsonb_build_object(
    'record', public.audit_record_json(v_row),
    'related', v_related
  );
end;
$$;
revoke all on function public.get_audit_decision_record(uuid) from public, anon;
grant execute on function public.get_audit_decision_record(uuid) to authenticated;

create or replace function public.export_decision_log_auditor(p_record_type text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_user_id uuid; v_role text; v_result jsonb;
begin
  if p_record_type not in ('test', 'production') then
    raise exception 'record_type must be test or production' using errcode = '22023';
  end if;
  select user_id, actor_role into v_user_id, v_role
  from public.require_auditor_or_admin();
  insert into public.decision_log (actor_id, actor_role, action, record_type)
  values (v_user_id, v_role, 'audit_exported', p_record_type);
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'created_at', d.created_at, 'action', d.action,
      'actor_role', d.actor_role, 'record_type', d.record_type,
      'request_id', d.request_id, 'deck_id', d.deck_id,
      'deck_name', d.deck_name, 'content_hash', d.content_hash,
      'previous_status', d.previous_status, 'new_status', d.new_status,
      'reason_code', d.reason_code, 'subject_scope', d.subject_scope
    ) order by d.created_at asc, d.id asc), '[]'::jsonb)
  into v_result
  from public.decision_log d
  where d.record_type = p_record_type;
  return v_result;
end;
$$;
revoke all on function public.export_decision_log_auditor(text) from public, anon;
grant execute on function public.export_decision_log_auditor(text) to authenticated;

create or replace function public.set_auditor_access(p_email text, p_grant boolean)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_admin uuid; v_target uuid;
begin
  v_admin := public.require_deck_review_consent();
  if not public.is_review_admin(v_admin) then
    raise exception 'Only a review admin can assign auditor access'
      using errcode = '42501';
  end if;
  select id into v_target from auth.users
  where lower(email) = lower(trim(coalesce(p_email, '')))
  limit 1;
  if v_target is null then
    raise exception 'No account exists for that email. Invite or create the account first.'
      using errcode = 'P0002';
  end if;
  if p_grant then
    insert into public.audit_access (user_id, granted_by)
    values (v_target, v_admin)
    on conflict (user_id) do update set granted_by = excluded.granted_by;
  else
    delete from public.audit_access where user_id = v_target;
  end if;
  insert into public.decision_log
    (actor_id, actor_role, action, record_type, evidence)
  values (
    v_admin, 'admin',
    case when p_grant then 'auditor_granted' else 'auditor_revoked' end,
    'test', jsonb_build_object('target_user_id', v_target)
  );
  return jsonb_build_object('user_id', v_target, 'isAuditor', p_grant);
end;
$$;
revoke all on function public.set_auditor_access(text, boolean) from public, anon;
grant execute on function public.set_auditor_access(text, boolean) to authenticated;

create or replace function public.get_my_access_capabilities()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_admin boolean; v_reviewer boolean; v_auditor boolean;
begin
  if v_uid is null then raise exception 'Sign in required.'; end if;
  v_admin := public.is_review_admin(v_uid);
  v_auditor := public.is_auditor(v_uid);
  select exists (
    select 1 from public.deck_reviewers
    where user_id = v_uid and is_active = true
  ) into v_reviewer;
  return jsonb_build_object(
    'role', case when v_admin then 'admin'
                 when v_auditor then 'auditor'
                 when v_reviewer then 'reviewer' else 'user' end,
    'isAdmin', v_admin,
    'isAuditor', v_auditor,
    'isReviewer', v_reviewer,
    'capabilities', jsonb_build_object(
      'localDecksNotes', true,
      'cloudSyncOwnRows', true,
      'aiFeedbackAndPanel', true,
      'submitForReview', true,
      'reviewAssignedDecks', v_reviewer or v_admin,
      'auditReadOnly', v_auditor or v_admin,
      'inviteAssignUnassign', v_admin,
      'sendPrivacyPolicyEmail', v_admin
    )
  );
end;
$$;
revoke all on function public.get_my_access_capabilities() from public, anon;
grant execute on function public.get_my_access_capabilities() to authenticated;

commit;
