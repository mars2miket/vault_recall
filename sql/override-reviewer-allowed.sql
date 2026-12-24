-- Override: allow the original reviewer (when admin) to override
-- their own closed decision. The submitter remains blocked.
-- Run after sql/decision-log.sql and sql/decision-log-completion.sql.
-- This replaces only public.override_deck_review; all other
-- behavior from decision-log-completion.sql is preserved.

begin;

create or replace function public.override_deck_review(
  p_request_id uuid,
  p_decision text,
  p_reason_code text,
  p_reason text,
  p_attestation_text text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_request public.deck_review_requests%rowtype;
  v_admin_reviewer public.deck_reviewers%rowtype;
  v_snapshot_id uuid;
  v_previous_snapshot_id uuid;
  v_version integer;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  v_user_id := public.require_deck_review_consent();
  if not public.is_review_admin(v_user_id) then
    raise exception 'Only a review admin can override a decision'
      using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected', 'changes_requested') then
    raise exception 'Override decision must be approved, rejected, or changes requested';
  end if;
  if length(v_reason) = 0 or length(v_reason) > 2000
     or v_reason ~* '<\s*/?\s*script' then
    raise exception 'Override reason is required and must be 2000 characters or less';
  end if;
  if length(trim(coalesce(p_attestation_text, ''))) = 0 then
    raise exception 'Human override attestation is required';
  end if;
  if p_decision in ('rejected', 'changes_requested') and (
    p_reason_code is null or p_reason_code not in (
      'inaccurate_content', 'junk_or_duplicate_data', 'unclear_source',
      'privacy_or_sensitive_content', 'incomplete', 'not_ready'
    )
  ) then
    raise exception 'Choose a valid reason';
  end if;

  select * into v_request
  from public.deck_review_requests
  where id = p_request_id
  for update;
  if not found then
    raise exception 'Review request not found' using errcode = '42501';
  end if;
  if v_request.status not in ('approved', 'rejected', 'changes_requested') then
    raise exception 'Only a final review decision can be overridden';
  end if;
  if p_decision = v_request.status then
    raise exception 'Choose a different outcome for the human override';
  end if;
  if v_user_id = v_request.requester_id then
    raise exception 'The submitter cannot override their own deck review'
      using errcode = '42501';
  end if;
  v_previous_snapshot_id := v_request.snapshot_id;
  v_snapshot_id := v_request.snapshot_id;

  if p_decision = 'approved' then
    if v_request.deck_id is null then
      raise exception 'A deleted deck cannot be override-approved';
    end if;
    select * into v_admin_reviewer
    from public.deck_reviewers
    where user_id = v_user_id and is_active = true;
    if not found then
      raise exception 'Override approval requires an active reviewer account'
        using errcode = '42501';
    end if;

    update public.deck_snapshots
    set status = 'superseded',
        status_changed_at = now(),
        status_changed_by = v_user_id,
        status_change_reason = 'Superseded by a human override approval'
    where deck_id = v_request.deck_id
      and status = 'approved';

    select coalesce(max(version), 0) + 1 into v_version
    from public.deck_snapshots
    where deck_id = v_request.deck_id;

    insert into public.deck_snapshots (
      deck_id, request_id, owner_id, reviewer_id, version,
      deck_name, cards, content_hash, review_standard_version,
      reviewer_qualification_basis, reviewer_subject_scopes,
      attestation_text, approval_reason
    ) values (
      v_request.deck_id, v_request.id, v_request.requester_id,
      v_user_id, v_version, v_request.deck_name, v_request.cards,
      v_request.content_hash, v_request.review_standard_version,
      v_admin_reviewer.qualification_basis,
      v_admin_reviewer.subject_scopes,
      trim(p_attestation_text), v_reason
    )
    returning id into v_snapshot_id;
  elsif v_request.status = 'approved' then
    update public.deck_snapshots
    set status = 'revoked',
        status_changed_at = now(),
        status_changed_by = v_user_id,
        status_change_reason = 'Revoked by human override: ' || v_reason
    where request_id = p_request_id
      and status = 'approved';
  end if;

  update public.deck_review_requests
  set status = p_decision,
      decided_at = now(),
      decision_reason_code = case
        when p_decision in ('rejected', 'changes_requested')
        then p_reason_code else null end,
      decision_reason = v_reason,
      attestation_text = trim(p_attestation_text),
      reviewer_qualification_basis = case
        when p_decision = 'approved'
        then v_admin_reviewer.qualification_basis
        else reviewer_qualification_basis end,
      reviewer_subject_scopes = case
        when p_decision = 'approved'
        then v_admin_reviewer.subject_scopes
        else reviewer_subject_scopes end,
      snapshot_id = v_snapshot_id,
      last_workflow_action = 'human_override',
      last_workflow_comment = regexp_replace(left(v_reason, 500), '[<>]', '', 'g'),
      last_workflow_at = now()
  where id = p_request_id;

  insert into public.deck_review_audit_events (
    request_id, snapshot_id, actor_id, event_type, details
  ) values (
    p_request_id, v_snapshot_id, v_user_id, 'review_human_override',
    jsonb_build_object(
      'previous_status', v_request.status,
      'new_status', p_decision,
      'reason_code', p_reason_code,
      'reason', v_reason,
      'original_reviewer_id', v_request.reviewer_id,
      'previous_snapshot_id', v_previous_snapshot_id,
      'snapshot_id', v_snapshot_id,
      'snapshot_version', v_version,
      'record_type', v_request.record_type,
      'content_hash', v_request.content_hash
    )
  );

  insert into public.deck_review_notifications (
    recipient_id, request_id, snapshot_id, notification_type, message
  )
  select distinct recipient_id, p_request_id, v_snapshot_id,
         'review_human_override',
         'A human override changed the deck review outcome to '
           || replace(p_decision, '_', ' ') || ': ' || v_request.deck_name
  from (values (v_request.requester_id), (v_request.reviewer_id))
    as recipients(recipient_id)
  where recipient_id is not null
    and recipient_id <> v_user_id;

  perform public.log_decision(
    v_user_id, 'admin', 'human_override', v_request.record_type,
    p_request_id, v_request.deck_id, v_request.deck_name,
    v_request.content_hash, null, v_snapshot_id,
    v_request.reviewer_id, v_request.requester_id,
    null, null, v_reason,
    case when p_decision in ('rejected', 'changes_requested')
      then p_reason_code else null end,
    v_request.status, p_decision, null,
    case when p_decision = 'approved'
      then v_admin_reviewer.qualification_basis else null end,
    jsonb_build_object(
      'original_reviewer_id', v_request.reviewer_id,
      'original_decision_reason', v_request.decision_reason,
      'original_decision_reason_code', v_request.decision_reason_code,
      'previous_snapshot_id', v_previous_snapshot_id,
      'snapshot_id', v_snapshot_id,
      'snapshot_version', v_version,
      'attestation_text', trim(p_attestation_text),
      'review_standard_version', v_request.review_standard_version
    )
  );

  return public.deck_review_request_json(p_request_id);
end;
$$;
revoke all on function public.override_deck_review(
  uuid, text, text, text, text
) from public, anon;
grant execute on function public.override_deck_review(
  uuid, text, text, text, text
) to authenticated;

commit;
