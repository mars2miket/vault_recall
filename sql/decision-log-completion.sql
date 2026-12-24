-- Vault Recall — decision-log completion (2026-12-24).
-- Run AFTER sql/decision-log.sql. Safe to rerun.
-- Adds send-back-for-changes, admin human override, and admin
-- remove-from-queue. Every action writes append-only decision-log
-- rows in the same transaction, inheriting the request record type.
-- Original decisions are never edited or deleted; an override is a
-- new accountable decision that supersedes the current outcome.

begin;

do $$
begin
  if to_regclass('public.decision_log') is null
     or not exists (
       select 1 from information_schema.columns
       where table_schema = 'public'
         and table_name = 'deck_review_requests'
         and column_name = 'record_type'
     ) then
    raise exception 'Run sql/decision-log.sql before decision-log-completion.sql';
  end if;
end;
$$;

-- Expand decision-log actions.
alter table public.decision_log
  drop constraint if exists decision_log_action_check;
alter table public.decision_log
  add constraint decision_log_action_check check (action in (
    'invite_created', 'invite_resent', 'assigned', 'unassigned',
    'declined', 'withdrawn', 'approved', 'rejected',
    'changes_requested', 'human_override', 'removed_from_queue',
    'question_flagged', 'reviewer_comment'
  ));

-- Replace status-related request checks (including unnamed legacy
-- checks) without touching record-type or content checks.
do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select conname
    from pg_constraint
    where conrelid = 'public.deck_review_requests'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
      and pg_get_constraintdef(oid) not ilike '%record_type%'
  loop
    execute format(
      'alter table public.deck_review_requests drop constraint %I',
      v_constraint.conname
    );
  end loop;
end;
$$;

alter table public.deck_review_requests
  add constraint deck_review_requests_status_check
    check (status in (
      'pending_assignment', 'pending_review', 'approved', 'rejected',
      'changes_requested', 'removed_from_queue', 'withdrawn'
    )),
  add constraint deck_review_requests_decided_check
    check (
      (status in ('pending_assignment', 'pending_review')
        and decided_at is null)
      or (status in (
        'approved', 'rejected', 'changes_requested',
        'removed_from_queue', 'withdrawn'
      ) and decided_at is not null)
    ),
  add constraint deck_review_requests_reviewer_check
    check (
      (status in ('pending_assignment', 'removed_from_queue')
        and reviewer_id is null)
      or status = 'withdrawn'
      or (status not in (
        'pending_assignment', 'removed_from_queue', 'withdrawn'
      ) and reviewer_id is not null)
    ),
  add constraint deck_review_requests_decision_reason_check
    check (
      status not in ('rejected', 'changes_requested')
      or (
        decision_reason_code is not null
        and length(trim(coalesce(decision_reason, ''))) > 0
      )
    );

-- A human override to approved creates a new snapshot version for
-- the same request; the prior snapshot stays as revoked/superseded
-- evidence. Remove only the one-snapshot-per-request uniqueness.
do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.deck_snapshots'::regclass
      and c.contype = 'u'
      and (
        select array_agg(a.attname order by a.attname)
        from unnest(c.conkey) as k(attnum)
        join pg_attribute a
          on a.attrelid = c.conrelid and a.attnum = k.attnum
      ) = array['request_id']::name[]
  loop
    execute format(
      'alter table public.deck_snapshots drop constraint %I',
      v_constraint.conname
    );
  end loop;
end;
$$;

create index if not exists deck_snapshots_request_idx
  on public.deck_snapshots (request_id, version desc);

-- Request transitions. Content and record type remain immutable.
-- Closed final outcomes may change only through the override RPC's
-- approved/rejected/changes_requested transition; that RPC enforces
-- admin, non-self, reason, and attestation rules server-side.
create or replace function public.prevent_closed_review_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Deck review history cannot be deleted through the application';
  end if;

  if new.deck_id is null and old.deck_id is not null
     and not exists (select 1 from public.decks where id = old.deck_id)
     and new.status = old.status
     and new.reviewer_id is not distinct from old.reviewer_id
     and new.decided_at is not distinct from old.decided_at
     and new.record_type = old.record_type
     and new.id = old.id
     and new.requester_id = old.requester_id
     and new.previous_request_id is not distinct from old.previous_request_id
     and new.deck_name = old.deck_name
     and new.cards = old.cards
     and new.content_hash = old.content_hash
     and new.review_standard_version = old.review_standard_version
     and new.submitted_at = old.submitted_at then
    return new;
  end if;

  if new.record_type <> old.record_type
     and not (
       old.status = 'pending_assignment'
       and new.status = 'pending_review'
     ) then
    raise exception 'Record type cannot change after assignment';
  end if;

  if old.status = 'pending_assignment' then
    if new.status = 'pending_review' then
      if new.reviewer_id is null or new.decided_at is not null then
        raise exception 'A pending-assignment review may only be assigned a reviewer';
      end if;
    elsif new.status in ('withdrawn', 'removed_from_queue') then
      if new.reviewer_id is not null or new.decided_at is null then
        raise exception 'A closed queue review must record when it closed';
      end if;
    else
      raise exception 'A pending-assignment review may only be assigned, withdrawn, or removed from the queue';
    end if;
  elsif old.status = 'pending_review' then
    if new.status in ('approved', 'rejected', 'changes_requested') then
      if new.reviewer_id is distinct from old.reviewer_id then
        raise exception 'Submitted deck review content is immutable';
      end if;
    elsif new.status = 'pending_assignment' then
      if new.reviewer_id is not null or new.decided_at is not null then
        raise exception 'A returned review must clear its reviewer and decision';
      end if;
    elsif new.status = 'withdrawn' then
      if new.reviewer_id is distinct from old.reviewer_id
         or new.decided_at is null then
        raise exception 'A withdrawn review must record when it was withdrawn';
      end if;
    else
      raise exception 'A pending review may only be decided, sent back, returned, or withdrawn';
    end if;
  elsif old.status in ('approved', 'rejected', 'changes_requested') then
    -- Human override only: a different final outcome, same reviewer
    -- provenance and record type. The override RPC checks the actor.
    if new.status not in ('approved', 'rejected', 'changes_requested')
       or new.status = old.status
       or new.reviewer_id is distinct from old.reviewer_id
       or new.decided_at is null then
      raise exception 'A closed deck review may only be changed by a human override to a different outcome';
    end if;
  else
    raise exception 'A closed deck review request cannot be changed';
  end if;

  if new.id <> old.id
     or new.deck_id is distinct from old.deck_id
     or new.requester_id <> old.requester_id
     or new.previous_request_id is distinct from old.previous_request_id
     or new.deck_name <> old.deck_name
     or new.cards <> old.cards
     or new.content_hash <> old.content_hash
     or new.review_standard_version <> old.review_standard_version
     or new.submitted_at <> old.submitted_at then
    raise exception 'Submitted deck review content is immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.prevent_closed_review_mutation()
  from public, anon, authenticated;

-- Resubmission may link to a sent-back or queue-removed request.
create or replace function public.submit_deck_review(
  p_deck_id uuid,
  p_reviewer_id uuid,
  p_deck_name text,
  p_cards jsonb,
  p_content_hash text,
  p_review_standard_version text,
  p_previous_request_id uuid default null,
  p_record_type text default 'test'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_request_id uuid;
  v_record_type text := coalesce(nullif(trim(p_record_type), ''), 'test');
  v_invite public.reviewer_invites%rowtype;
begin
  v_user_id := public.require_deck_review_consent();
  if v_record_type not in ('test', 'production') then
    raise exception 'Record type must be test or production';
  end if;
  if length(trim(coalesce(p_deck_name, ''))) = 0 then
    raise exception 'Deck name is required';
  end if;
  if jsonb_typeof(p_cards) <> 'array' or jsonb_array_length(p_cards) = 0 then
    raise exception 'Deck cards must be a non-empty array';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_cards) as card
    where jsonb_typeof(card) <> 'object'
       or length(trim(coalesce(card->>'front', ''))) = 0
       or length(trim(coalesce(card->>'back', ''))) = 0
  ) then
    raise exception 'Every submitted card needs a front and a back';
  end if;
  if p_content_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Content hash must be lowercase SHA-256 hex';
  end if;
  if length(trim(coalesce(p_review_standard_version, ''))) = 0 then
    raise exception 'Review standard version is required';
  end if;
  if not exists (
    select 1 from public.decks where id = p_deck_id and user_id = v_user_id
  ) then
    raise exception 'Deck not found for this account' using errcode = '42501';
  end if;
  if p_reviewer_id is not null then
    if p_reviewer_id = v_user_id then
      raise exception 'You cannot review your own deck';
    end if;
    if not exists (
      select 1 from public.deck_reviewers
      where user_id = p_reviewer_id and is_active = true
    ) then
      raise exception 'Reviewer is not active or qualified';
    end if;
  end if;
  if v_record_type = 'production' then
    if p_reviewer_id is null then
      raise exception 'A production review needs an invited production reviewer';
    end if;
    if not public.is_review_admin(v_user_id) then
      raise exception 'Only a review admin can start a production review'
        using errcode = '42501';
    end if;
    select * into v_invite
    from public.reviewer_invites
    where reviewer_id = p_reviewer_id
      and invited_by = v_user_id
      and record_type = 'production'
      and length(trim(coalesce(subject_scope, ''))) > 0
      and lower(trim(subject_scope)) <> 'testing'
      and length(trim(coalesce(qualification_basis, ''))) > 0
    order by sent_at desc, updated_at desc
    limit 1;
    if not found then
      raise exception 'No production invite with subject area and qualification basis exists for this reviewer';
    end if;
  end if;
  if p_previous_request_id is not null and not exists (
    select 1 from public.deck_review_requests
    where id = p_previous_request_id
      and deck_id = p_deck_id
      and requester_id = v_user_id
      and status in ('approved', 'rejected', 'changes_requested', 'removed_from_queue')
  ) then
    raise exception 'Previous review request is not a closed request for this deck';
  end if;

  insert into public.deck_review_requests (
    deck_id, requester_id, reviewer_id, previous_request_id,
    deck_name, cards, content_hash, review_standard_version, status,
    record_type
  ) values (
    p_deck_id, v_user_id, p_reviewer_id, p_previous_request_id,
    trim(p_deck_name), p_cards, p_content_hash,
    trim(p_review_standard_version),
    case when p_reviewer_id is null
      then 'pending_assignment' else 'pending_review' end,
    v_record_type
  )
  returning id into v_request_id;

  insert into public.deck_review_audit_events (request_id, actor_id, event_type, details)
  values (
    v_request_id, v_user_id, 'review_submitted',
    jsonb_build_object(
      'deck_id', p_deck_id,
      'reviewer_id', p_reviewer_id,
      'content_hash', p_content_hash,
      'previous_request_id', p_previous_request_id,
      'record_type', v_record_type
    )
  );

  if p_reviewer_id is not null then
    insert into public.deck_review_notifications (
      recipient_id, request_id, notification_type, message
    ) values (
      p_reviewer_id, v_request_id, 'review_assigned',
      'A deck is waiting for your review: ' || trim(p_deck_name)
    );
    -- Invite-and-assign path: the assignment is a decision-log row
    -- stamped with the inherited record type.
    perform public.log_decision(
      v_user_id,
      case when public.is_review_admin(v_user_id)
        then 'admin' else 'submitter' end,
      'assigned', v_record_type,
      v_request_id, p_deck_id, trim(p_deck_name), p_content_hash,
      v_invite.id, null, p_reviewer_id, v_user_id,
      null, null, null, null, null, 'pending_review',
      v_invite.subject_scope, v_invite.qualification_basis,
      jsonb_build_object('via', 'invite_and_assign')
    );
  end if;

  return public.deck_review_request_json(v_request_id);
exception
  when unique_violation then
    raise exception 'This deck already has a pending review';
end;
$$;
revoke all on function public.submit_deck_review(
  uuid, uuid, text, jsonb, text, text, uuid, text
) from public, anon;
grant execute on function public.submit_deck_review(
  uuid, uuid, text, jsonb, text, text, uuid, text
) to authenticated;

-- Send back for changes uses the existing decide RPC with the new
-- changes_requested outcome, reason code, flags, comment, and
-- attestation. It creates no approved snapshot.
create or replace function public.decide_deck_review(
  p_request_id uuid,
  p_decision text,
  p_reason_code text,
  p_reason text,
  p_attestation_text text,
  p_review_standard_version text,
  p_flags jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_request public.deck_review_requests%rowtype;
  v_reviewer public.deck_reviewers%rowtype;
  v_snapshot_id uuid;
  v_version integer;
  v_flag jsonb;
  v_flag_front text;
  v_flag_note text;
begin
  v_user_id := public.require_deck_review_consent();

  if p_decision not in ('approved', 'rejected', 'changes_requested') then
    raise exception 'Decision must be approved, rejected, or changes requested';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Decision reason is required';
  end if;
  if length(trim(coalesce(p_attestation_text, ''))) = 0 then
    raise exception 'Reviewer attestation is required';
  end if;
  if p_decision in ('rejected', 'changes_requested') and (
    p_reason_code is null or p_reason_code not in (
      'inaccurate_content', 'junk_or_duplicate_data', 'unclear_source',
      'privacy_or_sensitive_content', 'incomplete', 'not_ready'
    )
  ) then
    raise exception 'Choose a valid reason';
  end if;
  if p_flags is null then
    p_flags := '[]'::jsonb;
  end if;
  if jsonb_typeof(p_flags) <> 'array' or jsonb_array_length(p_flags) > 100 then
    raise exception 'Flagged questions must be a list of at most 100';
  end if;
  if p_decision = 'approved' and jsonb_array_length(p_flags) > 0 then
    raise exception 'Resolve flagged questions before approving. You can still reject.';
  end if;
  for v_flag in select value from jsonb_array_elements(p_flags) loop
    v_flag_front := trim(coalesce(v_flag->>'front', ''));
    v_flag_note := trim(coalesce(v_flag->>'note', ''));
    if length(v_flag_front) = 0 or length(v_flag_front) > 10000 then
      raise exception 'Each flagged question needs its question text';
    end if;
    if length(v_flag_note) = 0 or length(v_flag_note) > 500
       or v_flag_note ~ '[<>]' then
      raise exception 'Add a short note for each flagged question before rejecting.';
    end if;
  end loop;

  select * into v_request
  from public.deck_review_requests
  where id = p_request_id
  for update;

  if not found or v_request.reviewer_id <> v_user_id then
    raise exception 'Review request is not assigned to this account' using errcode = '42501';
  end if;
  if v_request.status <> 'pending_review' then
    raise exception 'Review request is already closed';
  end if;
  if v_request.review_standard_version <> trim(p_review_standard_version) then
    raise exception 'Review standard version does not match the submitted request';
  end if;

  select * into v_reviewer
  from public.deck_reviewers
  where user_id = v_user_id and is_active = true;
  if not found then
    raise exception 'Reviewer is not active or qualified';
  end if;

  if p_decision = 'approved' then
    update public.deck_snapshots
    set status = 'superseded',
        status_changed_at = now(),
        status_changed_by = v_user_id,
        status_change_reason = 'Superseded by a newly approved deck version'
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
      v_request.deck_id, v_request.id, v_request.requester_id, v_user_id, v_version,
      v_request.deck_name, v_request.cards, v_request.content_hash,
      v_request.review_standard_version, v_reviewer.qualification_basis,
      v_reviewer.subject_scopes, trim(p_attestation_text), trim(p_reason)
    )
    returning id into v_snapshot_id;
  end if;

  update public.deck_review_requests
  set status = p_decision,
      decided_at = now(),
      decision_reason_code = case when p_decision in ('rejected', 'changes_requested') then p_reason_code else null end,
      decision_reason = trim(p_reason),
      attestation_text = trim(p_attestation_text),
      reviewer_qualification_basis = v_reviewer.qualification_basis,
      reviewer_subject_scopes = v_reviewer.subject_scopes,
      snapshot_id = v_snapshot_id
  where id = p_request_id;

  insert into public.deck_review_audit_events (
    request_id, snapshot_id, actor_id, event_type, details
  ) values (
    p_request_id, v_snapshot_id, v_user_id,
    case p_decision when 'approved' then 'review_approved' when 'changes_requested' then 'review_changes_requested' else 'review_rejected' end,
    jsonb_build_object(
      'decision', p_decision,
      'reason_code', p_reason_code,
      'reason', trim(p_reason),
      'content_hash', v_request.content_hash,
      'snapshot_version', v_version,
      'record_type', v_request.record_type,
      'flagged_questions', jsonb_array_length(p_flags)
    )
  );

  insert into public.deck_review_notifications (
    recipient_id, request_id, snapshot_id, notification_type, message
  ) values (
    v_request.requester_id, p_request_id, v_snapshot_id,
    case p_decision when 'approved' then 'review_approved' when 'changes_requested' then 'review_changes_requested' else 'review_rejected' end,
    case p_decision
      when 'approved' then 'Your deck review was approved: ' || v_request.deck_name
      when 'changes_requested' then 'Your deck review was sent back for changes: ' || v_request.deck_name
      else 'Your deck review was rejected: ' || v_request.deck_name
    end
  );

  -- Decision log: the decision itself, the reviewer's comment, and
  -- one immutable row per flagged question. created_at is the
  -- reviewer response timestamp.
  perform public.log_decision(
    v_user_id, 'reviewer', p_decision, v_request.record_type,
    p_request_id, v_request.deck_id, v_request.deck_name,
    v_request.content_hash, null, v_snapshot_id,
    v_user_id, v_request.requester_id,
    null, null, trim(p_reason),
    case when p_decision in ('rejected', 'changes_requested') then p_reason_code else null end,
    'pending_review', p_decision, null,
    v_reviewer.qualification_basis,
    jsonb_build_object(
      'snapshot_version', v_version,
      'attestation_text', trim(p_attestation_text),
      'review_standard_version', v_request.review_standard_version,
      'flagged_questions', jsonb_array_length(p_flags)
    )
  );
  perform public.log_decision(
    v_user_id, 'reviewer', 'reviewer_comment', v_request.record_type,
    p_request_id, v_request.deck_id, v_request.deck_name,
    v_request.content_hash, null, v_snapshot_id,
    v_user_id, v_request.requester_id,
    null, null, trim(p_reason),
    case when p_decision in ('rejected', 'changes_requested') then p_reason_code else null end,
    'pending_review', p_decision, null, null,
    jsonb_build_object('decision', p_decision)
  );
  for v_flag in select value from jsonb_array_elements(p_flags) loop
    perform public.log_decision(
      v_user_id, 'reviewer', 'question_flagged', v_request.record_type,
      p_request_id, v_request.deck_id, v_request.deck_name,
      v_request.content_hash, null, v_snapshot_id,
      v_user_id, v_request.requester_id,
      case when (v_flag->>'index') ~ '^[0-9]+$'
        then (v_flag->>'index')::integer else null end,
      trim(v_flag->>'front'), trim(v_flag->>'note'), p_reason_code,
      'pending_review', p_decision, null, null,
      jsonb_build_object('decision', p_decision)
    );
  end loop;

  return public.deck_review_request_json(p_request_id);
end;
$$;
revoke all on function public.decide_deck_review(
  uuid, text, text, text, text, text, jsonb
) from public, anon;
grant execute on function public.decide_deck_review(
  uuid, text, text, text, text, text, jsonb
) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin remove-from-queue: closes only a pending_assignment request.
-- The request and decision-log evidence are retained.
-- ---------------------------------------------------------------------------
create or replace function public.remove_deck_review_from_queue(
  p_request_id uuid,
  p_comment text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_comment text;
  v_request public.deck_review_requests%rowtype;
begin
  v_user_id := public.require_deck_review_consent();
  if not public.is_review_admin(v_user_id) then
    raise exception 'Only a review admin can remove a deck from the queue'
      using errcode = '42501';
  end if;
  v_comment := public.require_workflow_comment(p_comment);

  select * into v_request
  from public.deck_review_requests
  where id = p_request_id
  for update;
  if not found then
    raise exception 'Review request not found' using errcode = '42501';
  end if;
  if v_request.status <> 'pending_assignment' then
    raise exception 'Only a deck waiting for assignment can be removed from the queue';
  end if;

  update public.deck_review_requests
  set status = 'removed_from_queue',
      decided_at = now(),
      last_workflow_action = 'removed_from_queue',
      last_workflow_comment = v_comment,
      last_workflow_at = now()
  where id = p_request_id;

  insert into public.deck_review_audit_events (
    request_id, actor_id, event_type, details
  ) values (
    p_request_id, v_user_id, 'review_removed_from_queue',
    jsonb_build_object(
      'comment', v_comment,
      'previous_status', v_request.status,
      'record_type', v_request.record_type,
      'content_hash', v_request.content_hash
    )
  );

  if v_request.requester_id <> v_user_id then
    insert into public.deck_review_notifications (
      recipient_id, request_id, notification_type, message
    ) values (
      v_request.requester_id, p_request_id, 'review_removed_from_queue',
      'Your deck review was removed from the assignment queue: '
        || v_request.deck_name
    );
  end if;

  perform public.log_decision(
    v_user_id, 'admin', 'removed_from_queue', v_request.record_type,
    p_request_id, v_request.deck_id, v_request.deck_name,
    v_request.content_hash, null, v_request.snapshot_id,
    null, v_request.requester_id,
    null, null, v_comment, null,
    v_request.status, 'removed_from_queue', null, null,
    jsonb_build_object(
      'previous_request_id', v_request.previous_request_id,
      'review_standard_version', v_request.review_standard_version
    )
  );

  return public.deck_review_request_json(p_request_id);
end;
$$;
revoke all on function public.remove_deck_review_from_queue(uuid, text)
  from public, anon;
grant execute on function public.remove_deck_review_from_queue(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Human override: an admin who is neither submitter nor original
-- reviewer changes a final outcome with a reason and attestation.
-- The original decision-log rows stay untouched. Override to
-- approved requires the admin to be an active reviewer and creates
-- a new snapshot version; override away from approved revokes the
-- current snapshot. Record type is inherited unchanged.
-- ---------------------------------------------------------------------------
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
  if v_user_id = v_request.reviewer_id then
    raise exception 'The original reviewer cannot override their own decision'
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

-- Admins can open a closed request to review evidence and override;
-- submitter/reviewer access is unchanged.
create or replace function public.get_deck_review_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_result jsonb;
begin
  v_user_id := public.require_deck_review_consent();
  select to_jsonb(r) into v_result
  from public.deck_review_requests r
  where r.id = p_request_id
    and (
      r.requester_id = v_user_id
      or r.reviewer_id = v_user_id
      or public.is_review_admin(v_user_id)
    );
  if v_result is null then
    raise exception 'Review request not found for this account'
      using errcode = '42501';
  end if;
  return v_result;
end;
$$;
revoke all on function public.get_deck_review_request(uuid)
  from public, anon;
grant execute on function public.get_deck_review_request(uuid)
  to authenticated;

create or replace function public.list_closed_deck_reviews_admin()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_result jsonb;
begin
  v_user_id := public.require_deck_review_consent();
  if not public.is_review_admin(v_user_id) then
    raise exception 'Only a review admin can see closed reviews'
      using errcode = '42501';
  end if;
  select coalesce(
    jsonb_agg(to_jsonb(r) order by r.decided_at desc, r.submitted_at desc),
    '[]'::jsonb
  )
  into v_result
  from (
    select *
    from public.deck_review_requests
    where status in ('approved', 'rejected', 'changes_requested')
    order by decided_at desc, submitted_at desc
    limit 100
  ) r;
  return v_result;
end;
$$;
revoke all on function public.list_closed_deck_reviews_admin()
  from public, anon;
grant execute on function public.list_closed_deck_reviews_admin()
  to authenticated;

-- Public totals reflect each Production request's current final
-- outcome once, so an override never double-counts the original.
create or replace function public.get_public_decision_totals()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'total', count(*) filter (where status in ('approved', 'rejected')),
    'approved', count(*) filter (where status = 'approved'),
    'rejected', count(*) filter (where status = 'rejected')
  )
  from public.deck_review_requests
  where record_type = 'production';
$$;
revoke all on function public.get_public_decision_totals() from public;
grant execute on function public.get_public_decision_totals()
  to anon, authenticated;

commit;

-- Manual verification after running:
-- select status, record_type, count(*) from public.deck_review_requests
-- group by status, record_type order by status, record_type;
-- select action, record_type, count(*) from public.decision_log
-- group by action, record_type order by action, record_type;
