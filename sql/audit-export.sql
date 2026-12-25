-- Export Audit Package (2026-12-24). Run AFTER sql/decision-log.sql
-- and sql/decision-log-completion.sql. Idempotent.
-- Adds the audit_exported action and an admin-only export RPC that
-- returns minimized decision rows (no actor/reviewer/requester ids,
-- no comments, no question text, no evidence payloads or AI scores)
-- for ONE record type, oldest first, and records the export itself
-- in the append-only log before returning, so the package contains
-- its own export event.
alter table public.decision_log
  drop constraint if exists decision_log_action_check;
alter table public.decision_log
  add constraint decision_log_action_check check (action in (
    'invite_created', 'invite_resent', 'assigned', 'unassigned',
    'declined', 'withdrawn', 'approved', 'rejected',
    'changes_requested', 'human_override', 'removed_from_queue',
    'question_flagged', 'reviewer_comment', 'audit_exported'
  ));

create or replace function public.export_decision_log_admin(p_record_type text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_result jsonb;
begin
  if p_record_type not in ('test', 'production') then
    raise exception 'record_type must be test or production'
      using errcode = '22023';
  end if;
  v_user_id := public.require_deck_review_consent();
  if not public.is_review_admin(v_user_id) then
    raise exception 'Only a review admin can export the decision log'
      using errcode = '42501';
  end if;
  insert into public.decision_log (actor_id, actor_role, action, record_type)
  values (v_user_id, 'admin', 'audit_exported', p_record_type);
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id,
      'created_at', d.created_at,
      'action', d.action,
      'actor_role', d.actor_role,
      'record_type', d.record_type,
      'request_id', d.request_id,
      'deck_id', d.deck_id,
      'deck_name', d.deck_name,
      'content_hash', d.content_hash,
      'previous_status', d.previous_status,
      'new_status', d.new_status,
      'reason_code', d.reason_code,
      'subject_scope', d.subject_scope
    ) order by d.created_at asc, d.id asc), '[]'::jsonb)
  into v_result
  from public.decision_log d
  where d.record_type = p_record_type;
  return v_result;
end;
$$;
revoke all on function public.export_decision_log_admin(text)
  from public, anon;
grant execute on function public.export_decision_log_admin(text)
  to authenticated;
