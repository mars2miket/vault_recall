-- Vault Recall — exception register + privacy policy 2026-12.5.
-- Run AFTER auditor-access.sql. Idempotent where possible.
-- NOTE: policy bump also needs the service-worker cache version
-- bumped in sw.js before/at deploy (not included in this bundle).

begin;

-- Consent bump: policy 2026-12.5 discloses authorized auditor access
-- and logging of auditor searches, views, and exports.
create or replace function public.require_deck_review_consent()
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Sign in to use deck review' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.user_consents
    where user_id = v_user_id and policy_version = '2026-12.5'
  ) then
    raise exception 'Accept the current Privacy Policy to use deck review'
      using errcode = '42501';
  end if;
  return v_user_id;
end;
$$;
revoke all on function public.require_deck_review_consent()
  from public, anon, authenticated;

alter table public.decision_log
  drop constraint if exists decision_log_action_check;
alter table public.decision_log
  add constraint decision_log_action_check check (action in (
    'invite_created', 'invite_resent', 'assigned', 'unassigned',
    'declined', 'withdrawn', 'approved', 'rejected',
    'changes_requested', 'human_override', 'removed_from_queue',
    'question_flagged', 'reviewer_comment', 'audit_exported',
    'audit_search', 'audit_viewed', 'auditor_granted', 'auditor_revoked',
    'exception_created', 'exception_closed', 'exception_renewed',
    'exception_expired'
  ));

create table if not exists public.exception_register (
  id uuid primary key default gen_random_uuid(),
  request_id uuid,
  deck_id uuid,
  deck_name text,
  record_type text not null default 'test'
    check (record_type in ('test', 'production')),
  risk_accepted text not null,
  owner text not null,
  reason text not null,
  status text not null default 'open'
    check (status in ('open', 'closed', 'expired')),
  review_due date not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  closed_by uuid references auth.users(id) on delete set null,
  closed_at timestamptz,
  close_reason text,
  renewed_count integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.exception_register enable row level security;
revoke all on public.exception_register from public, anon, authenticated;

create or replace function public.exception_json(p_row public.exception_register)
returns jsonb language sql security definer
set search_path = public, pg_temp stable as $$
  select jsonb_build_object(
    'id', p_row.id, 'request_id', p_row.request_id,
    'deck_id', p_row.deck_id, 'deck_name', p_row.deck_name,
    'record_type', p_row.record_type,
    'risk_accepted', p_row.risk_accepted, 'owner', p_row.owner,
    'reason', p_row.reason, 'status', p_row.status,
    'review_due', p_row.review_due, 'created_at', p_row.created_at,
    'closed_at', p_row.closed_at, 'close_reason', p_row.close_reason,
    'renewed_count', p_row.renewed_count
  );
$$;
revoke all on function public.exception_json(public.exception_register)
  from public, anon, authenticated;

-- Mark overdue open exceptions expired once, logging each.
create or replace function public.expire_exceptions()
returns void language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_row public.exception_register;
begin
  for v_row in
    update public.exception_register
    set status = 'expired', updated_at = now()
    where status = 'open' and review_due < current_date
    returning *
  loop
    insert into public.decision_log
      (actor_id, actor_role, action, record_type, request_id, deck_id,
       deck_name, comment, evidence)
    values (v_row.created_by, 'system', 'exception_expired',
      v_row.record_type, v_row.request_id, v_row.deck_id, v_row.deck_name,
      v_row.risk_accepted,
      jsonb_build_object('exception_id', v_row.id,
        'owner', v_row.owner, 'review_due', v_row.review_due));
  end loop;
end;
$$;
revoke all on function public.expire_exceptions()
  from public, anon, authenticated;

create or replace function public.require_review_admin()
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_user_id uuid := public.require_deck_review_consent();
begin
  if not public.is_review_admin(v_user_id) then
    raise exception 'Only a review admin can manage exceptions'
      using errcode = '42501';
  end if;
  return v_user_id;
end;
$$;
revoke all on function public.require_review_admin()
  from public, anon, authenticated;

create or replace function public.list_exceptions_admin()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_result jsonb;
begin
  perform public.require_review_admin();
  perform public.expire_exceptions();
  select coalesce(jsonb_agg(public.exception_json(e)
             order by (e.status = 'expired') desc, e.review_due asc,
                      e.created_at desc), '[]'::jsonb)
  into v_result from public.exception_register e;
  return v_result;
end;
$$;
revoke all on function public.list_exceptions_admin() from public, anon;
grant execute on function public.list_exceptions_admin() to authenticated;

create or replace function public.list_exceptions_auditor()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_result jsonb;
begin
  perform public.require_auditor_or_admin();
  perform public.expire_exceptions();
  select coalesce(jsonb_agg(public.exception_json(e)
             order by (e.status = 'expired') desc, e.review_due asc,
                      e.created_at desc), '[]'::jsonb)
  into v_result from public.exception_register e;
  return v_result;
end;
$$;
revoke all on function public.list_exceptions_auditor() from public, anon;
grant execute on function public.list_exceptions_auditor() to authenticated;

create or replace function public.create_exception(
  p_request_id uuid, p_risk_accepted text, p_owner text,
  p_reason text, p_review_due date)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_admin uuid := public.require_review_admin();
  v_log public.decision_log; v_row public.exception_register;
begin
  if nullif(trim(coalesce(p_risk_accepted, '')), '') is null
     or nullif(trim(coalesce(p_owner, '')), '') is null
     or nullif(trim(coalesce(p_reason, '')), '') is null
     or p_review_due is null then
    raise exception 'Risk, owner, reason, and review date are required'
      using errcode = '22023';
  end if;
  select * into v_log from public.decision_log
  where request_id = p_request_id
  order by created_at desc, id desc limit 1;
  if not found then
    raise exception 'No decision record for that request'
      using errcode = 'P0002';
  end if;
  insert into public.exception_register
    (request_id, deck_id, deck_name, record_type, risk_accepted,
     owner, reason, review_due, created_by)
  values (p_request_id, v_log.deck_id, v_log.deck_name, v_log.record_type,
    trim(p_risk_accepted), trim(p_owner), trim(p_reason), p_review_due,
    v_admin)
  returning * into v_row;
  insert into public.decision_log
    (actor_id, actor_role, action, record_type, request_id, deck_id,
     deck_name, comment, evidence)
  values (v_admin, 'admin', 'exception_created', v_row.record_type,
    p_request_id, v_row.deck_id, v_row.deck_name, trim(p_reason),
    jsonb_build_object('exception_id', v_row.id,
      'risk_accepted', v_row.risk_accepted, 'owner', v_row.owner,
      'review_due', v_row.review_due));
  return public.exception_json(v_row);
end;
$$;
revoke all on function public.create_exception(uuid, text, text, text, date)
  from public, anon;
grant execute on function public.create_exception(uuid, text, text, text, date)
  to authenticated;

create or replace function public.close_exception(
  p_exception_id uuid, p_reason text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_admin uuid := public.require_review_admin();
  v_row public.exception_register;
begin
  if nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'Close reason is required' using errcode = '22023';
  end if;
  update public.exception_register
  set status = 'closed', closed_by = v_admin, closed_at = now(),
      close_reason = trim(p_reason), updated_at = now()
  where id = p_exception_id and status <> 'closed'
  returning * into v_row;
  if not found then
    raise exception 'Open exception not found' using errcode = 'P0002';
  end if;
  insert into public.decision_log
    (actor_id, actor_role, action, record_type, request_id, deck_id,
     deck_name, comment, evidence)
  values (v_admin, 'admin', 'exception_closed', v_row.record_type,
    v_row.request_id, v_row.deck_id, v_row.deck_name, trim(p_reason),
    jsonb_build_object('exception_id', v_row.id));
  return public.exception_json(v_row);
end;
$$;
revoke all on function public.close_exception(uuid, text) from public, anon;
grant execute on function public.close_exception(uuid, text) to authenticated;

create or replace function public.renew_exception(
  p_exception_id uuid, p_review_due date, p_reason text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_admin uuid := public.require_review_admin();
  v_row public.exception_register;
begin
  if p_review_due is null or p_review_due < current_date
     or nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'A future review date and reason are required'
      using errcode = '22023';
  end if;
  update public.exception_register
  set status = 'open', review_due = p_review_due,
      renewed_count = renewed_count + 1, updated_at = now()
  where id = p_exception_id and status <> 'closed'
  returning * into v_row;
  if not found then
    raise exception 'Open exception not found' using errcode = 'P0002';
  end if;
  insert into public.decision_log
    (actor_id, actor_role, action, record_type, request_id, deck_id,
     deck_name, comment, evidence)
  values (v_admin, 'admin', 'exception_renewed', v_row.record_type,
    v_row.request_id, v_row.deck_id, v_row.deck_name, trim(p_reason),
    jsonb_build_object('exception_id', v_row.id,
      'review_due', v_row.review_due));
  return public.exception_json(v_row);
end;
$$;
revoke all on function public.renew_exception(uuid, date, text)
  from public, anon;
grant execute on function public.renew_exception(uuid, date, text)
  to authenticated;

-- Privacy email dedupe tables (service-role only; see
-- notify-privacy-policy). Idempotent so this bundle is self-contained.
create table if not exists public.privacy_policy_notifications (
  policy_version text primary key,
  status text not null default 'sending'
    check (status in ('sending', 'completed', 'partial')),
  recipient_count int not null default 0,
  sent_count int not null default 0,
  failed_count int not null default 0,
  triggered_by uuid,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.privacy_policy_notifications enable row level security;
revoke all on public.privacy_policy_notifications
  from public, anon, authenticated;
create table if not exists public.privacy_policy_deliveries (
  policy_version text not null
    references public.privacy_policy_notifications (policy_version),
  user_id uuid not null,
  email text not null,
  status text not null check (status in ('sent', 'failed')),
  error text,
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (policy_version, user_id)
);
alter table public.privacy_policy_deliveries enable row level security;
revoke all on public.privacy_policy_deliveries
  from public, anon, authenticated;

commit;
