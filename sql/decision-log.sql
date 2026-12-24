-- Vault Recall — decision log, immutable decision records, and
-- Test/Production record-type inheritance (2026-12-23).
--
-- Run once in the Supabase SQL Editor AFTER the governed deck review,
-- reviewer-invite, review-queue-tracking, review-workflow-bundle,
-- review-process-bundle, access-matrix, and delete-my-data SQL.
-- Safe to rerun: columns/tables use if-not-exists, functions use
-- create-or-replace, backfills are guarded by evidence keys, and
-- existing rows are never reclassified (everything that predates
-- this migration stays 'test').
--
-- What this adds:
--   * public.decision_log — append-only record of accountable human
--     review actions: invite created/resent, assigned, unassigned,
--     declined, withdrawn, approved, rejected, per-question flags,
--     and reviewer comments. Who, what, when, why/comment, evidence
--     references (deck/request/invite/snapshot ids, content hash,
--     question), previous/new status, and record type.
--   * record_type ('test' | 'production') on reviewer_invites and
--     deck_review_requests. The admin chooses at invite time
--     (default test); assignment and the final decision inherit it.
--     Reviewers get no toggle and cannot change it.
--   * Immutability: RLS on with no policies, all table privileges
--     revoked from anon/authenticated, and a trigger that raises on
--     any update or delete. Rows are written only inside
--     security-definer RPCs (and the invite-reviewer Edge Function
--     through the service role). This is an app/database control,
--     not a legal immutability guarantee: a database owner or
--     service-role holder can still bypass it, which is why the
--     delete-my-data exception below is explicit and transaction
--     scoped.
--   * delete_my_data() gains the decision log: the owner's own
--     decision rows are erased in the same transaction, with the
--     immutability trigger disabled only inside that transaction,
--     exactly like the existing audit/snapshot handling.
--   * Public totals RPC counts Production approvals/rejections
--     only. Test/UAT records never count publicly.
--
-- There is no separate send-back-for-changes or human-override
-- workflow in the app today: rejection is the request-changes path
-- (the submitter notification already says the deck "needs
-- changes"), and it is recorded accurately as 'rejected'.

begin;

-- ---------------------------------------------------------------------------
-- Record type on invites and requests. Existing rows backfill to
-- 'test' through the column default; nothing historical becomes
-- production.
-- ---------------------------------------------------------------------------
alter table public.reviewer_invites
  add column if not exists record_type text not null default 'test';
alter table public.reviewer_invites
  drop constraint if exists reviewer_invites_record_type_check;
alter table public.reviewer_invites
  add constraint reviewer_invites_record_type_check
    check (record_type in ('test', 'production'));

alter table public.deck_review_requests
  add column if not exists record_type text not null default 'test';
alter table public.deck_review_requests
  drop constraint if exists deck_review_requests_record_type_check;
alter table public.deck_review_requests
  add constraint deck_review_requests_record_type_check
    check (record_type in ('test', 'production'));

-- ---------------------------------------------------------------------------
-- Decision log table. Evidence ids that must survive deletion of the
-- thing they point at (deck, invite, snapshot) are plain uuids with
-- no foreign key, so deleting a deck can never be blocked by, or
-- cascade into, the log. request_id keeps a restrictive FK; the
-- delete-my-data path removes the owner's log rows first.
-- ---------------------------------------------------------------------------
create table if not exists public.decision_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor_id uuid references auth.users(id) on delete restrict,
  actor_role text not null default 'reviewer'
    check (actor_role in ('admin', 'reviewer', 'submitter', 'system')),
  action text not null check (action in (
    'invite_created', 'invite_resent', 'assigned', 'unassigned',
    'declined', 'withdrawn', 'approved', 'rejected',
    'question_flagged', 'reviewer_comment'
  )),
  record_type text not null default 'test'
    check (record_type in ('test', 'production')),
  request_id uuid references public.deck_review_requests(id)
    on delete restrict,
  deck_id uuid,
  deck_name text,
  content_hash text,
  invite_id uuid,
  snapshot_id uuid,
  reviewer_id uuid,
  requester_id uuid,
  question_index integer,
  question_front text,
  comment text,
  reason_code text,
  previous_status text,
  new_status text,
  subject_scope text,
  qualification_basis text,
  evidence jsonb not null default '{}'::jsonb
);

create index if not exists decision_log_request_idx
  on public.decision_log (request_id, created_at asc);
create index if not exists decision_log_actor_idx
  on public.decision_log (actor_id, created_at desc);
create index if not exists decision_log_public_idx
  on public.decision_log (record_type, action);

alter table public.decision_log enable row level security;
revoke all on public.decision_log from public, anon, authenticated;
-- No RLS policies: direct table access is denied to browser roles.
-- Reads and writes go through the security-definer RPCs below.

create or replace function public.prevent_decision_log_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'Decision log records are append-only and cannot be changed or deleted through the application';
end;
$$;
revoke all on function public.prevent_decision_log_mutation()
  from public, anon, authenticated;

drop trigger if exists decision_log_append_only on public.decision_log;
create trigger decision_log_append_only
before update or delete on public.decision_log
for each row execute function public.prevent_decision_log_mutation();

-- ---------------------------------------------------------------------------
-- Internal writer. Not executable by browser roles; the RPCs below
-- (security definer) and the invite-reviewer Edge Function (service
-- role) are the only callers.
-- ---------------------------------------------------------------------------
create or replace function public.log_decision(
  p_actor_id uuid,
  p_actor_role text,
  p_action text,
  p_record_type text,
  p_request_id uuid default null,
  p_deck_id uuid default null,
  p_deck_name text default null,
  p_content_hash text default null,
  p_invite_id uuid default null,
  p_snapshot_id uuid default null,
  p_reviewer_id uuid default null,
  p_requester_id uuid default null,
  p_question_index integer default null,
  p_question_front text default null,
  p_comment text default null,
  p_reason_code text default null,
  p_previous_status text default null,
  p_new_status text default null,
  p_subject_scope text default null,
  p_qualification_basis text default null,
  p_evidence jsonb default '{}'::jsonb,
  p_created_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if coalesce(p_record_type, 'test') not in ('test', 'production') then
    raise exception 'Record type must be test or production';
  end if;
  insert into public.decision_log (
    created_at, actor_id, actor_role, action, record_type,
    request_id, deck_id, deck_name, content_hash, invite_id,
    snapshot_id, reviewer_id, requester_id, question_index,
    question_front, comment, reason_code, previous_status,
    new_status, subject_scope, qualification_basis, evidence
  ) values (
    coalesce(p_created_at, now()), p_actor_id, p_actor_role, p_action,
    coalesce(p_record_type, 'test'),
    p_request_id, p_deck_id, p_deck_name, p_content_hash, p_invite_id,
    p_snapshot_id, p_reviewer_id, p_requester_id, p_question_index,
    p_question_front, p_comment, p_reason_code, p_previous_status,
    p_new_status, p_subject_scope, p_qualification_basis,
    coalesce(p_evidence, '{}'::jsonb)
  )
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.log_decision(
  uuid, text, text, text, uuid, uuid, text, text, uuid, uuid, uuid,
  uuid, integer, text, text, text, text, text, text, text, jsonb,
  timestamptz
) from public, anon, authenticated;
grant execute on function public.log_decision(
  uuid, text, text, text, uuid, uuid, text, text, uuid, uuid, uuid,
  uuid, integer, text, text, text, text, text, text, text, jsonb,
  timestamptz
) to service_role;

-- Latest invite record type for a reviewer: the inheritance source
-- when an admin assigns from the queue. No invite on file = test.
create or replace function public.latest_invite_record_type(p_reviewer_id uuid)
returns text
language sql
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select record_type
    from public.reviewer_invites
    where reviewer_id = p_reviewer_id
    order by sent_at desc, updated_at desc
    limit 1
  ), 'test');
$$;
revoke all on function public.latest_invite_record_type(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Request immutability: same guards as the review-process bundle,
-- plus record_type may change only on the assignment transition
-- (pending_assignment -> pending_review), where it inherits the
-- assigned reviewer's invite type. Every other transition, and the
-- deck_id-clearing exception, must keep record_type unchanged, so a
-- closed or decided record can never be reclassified.
-- ---------------------------------------------------------------------------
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

  if old.status = 'pending_assignment' then
    if new.status = 'pending_review' then
      if new.reviewer_id is null or new.decided_at is not null then
        raise exception 'A pending-assignment review may only be assigned a reviewer';
      end if;
      -- record_type inherits from the invite on this transition only.
    elsif new.status = 'withdrawn' then
      if new.reviewer_id is not null or new.decided_at is null then
        raise exception 'A withdrawn review must record when it was withdrawn';
      end if;
      if new.record_type <> old.record_type then
        raise exception 'Record type cannot change after assignment';
      end if;
    else
      raise exception 'A pending-assignment review may only be assigned or withdrawn';
    end if;
  elsif old.status = 'pending_review' then
    if new.record_type <> old.record_type then
      raise exception 'Record type cannot change after assignment';
    end if;
    if new.status in ('approved', 'rejected') then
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
      raise exception 'A pending review may only be decided, returned, or withdrawn';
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

-- ---------------------------------------------------------------------------
-- Submit: gains p_record_type (default test). Production is never
-- trusted from the client: the caller must be an invite admin and a
-- production invite for this reviewer, sent by this admin with a
-- subject area and qualification basis, must already exist (the
-- invite-reviewer Edge Function creates it first). The old 7-arg
-- signature is dropped so it cannot bypass the stamp.
-- ---------------------------------------------------------------------------
drop function if exists public.submit_deck_review(
  uuid, uuid, text, jsonb, text, text, uuid
);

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
      and status in ('approved', 'rejected')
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

-- ---------------------------------------------------------------------------
-- Assign from the queue: record type inherits from the reviewer's
-- latest invite; the assignment is logged with that stamp.
-- ---------------------------------------------------------------------------
create or replace function public.assign_deck_review(
  p_request_id uuid,
  p_reviewer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_request public.deck_review_requests%rowtype;
  v_record_type text;
  v_invite public.reviewer_invites%rowtype;
begin
  v_user_id := public.require_deck_review_consent();
  if not public.is_review_admin(v_user_id) then
    raise exception 'Only a review admin can assign a reviewer' using errcode = '42501';
  end if;
  select * into v_request
  from public.deck_review_requests
  where id = p_request_id
  for update;
  if not found then
    raise exception 'Review request not found' using errcode = '42501';
  end if;
  if v_request.status <> 'pending_assignment' then
    raise exception 'This deck is not waiting for assignment';
  end if;
  if p_reviewer_id = v_request.requester_id then
    raise exception 'The submitter cannot review their own deck';
  end if;
  if not exists (
    select 1 from public.deck_reviewers
    where user_id = p_reviewer_id and is_active = true
  ) then
    raise exception 'Reviewer is not active or qualified';
  end if;

  v_record_type := public.latest_invite_record_type(p_reviewer_id);
  select * into v_invite
  from public.reviewer_invites
  where reviewer_id = p_reviewer_id
  order by sent_at desc, updated_at desc
  limit 1;

  update public.deck_review_requests
  set reviewer_id = p_reviewer_id, status = 'pending_review',
      record_type = v_record_type
  where id = p_request_id;

  insert into public.deck_review_audit_events (request_id, actor_id, event_type, details)
  values (
    p_request_id, v_user_id, 'reviewer_assigned',
    jsonb_build_object('reviewer_id', p_reviewer_id,
                       'record_type', v_record_type)
  );
  insert into public.deck_review_notifications (
    recipient_id, request_id, notification_type, message
  ) values (
    p_reviewer_id, p_request_id, 'review_assigned',
    'A deck is waiting for your review: ' || v_request.deck_name
  );

  perform public.log_decision(
    v_user_id, 'admin', 'assigned', v_record_type,
    p_request_id, v_request.deck_id, v_request.deck_name,
    v_request.content_hash, v_invite.id, null,
    p_reviewer_id, v_request.requester_id,
    null, null, null, null, 'pending_assignment', 'pending_review',
    v_invite.subject_scope, v_invite.qualification_basis,
    jsonb_build_object('via', 'assignment_queue')
  );

  return public.deck_review_request_json(p_request_id);
end;
$$;
revoke all on function public.assign_deck_review(uuid, uuid) from public, anon;
grant execute on function public.assign_deck_review(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Decide: gains p_flags (structured per-question flags). Records the
-- decision, the reviewer comment, and one row per flagged question,
-- all stamped with the request's inherited record type. Flagged
-- questions block approval server-side too. The old 6-arg signature
-- is dropped so it cannot bypass the log.
-- ---------------------------------------------------------------------------
drop function if exists public.decide_deck_review(
  uuid, text, text, text, text, text
);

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

  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Decision reason is required';
  end if;
  if length(trim(coalesce(p_attestation_text, ''))) = 0 then
    raise exception 'Reviewer attestation is required';
  end if;
  if p_decision = 'rejected' and (
    p_reason_code is null or p_reason_code not in (
      'inaccurate_content', 'junk_or_duplicate_data', 'unclear_source',
      'privacy_or_sensitive_content', 'incomplete', 'not_ready'
    )
  ) then
    raise exception 'Choose a valid rejection reason';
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
      decision_reason_code = case when p_decision = 'rejected' then p_reason_code else null end,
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
    case when p_decision = 'approved' then 'review_approved' else 'review_rejected' end,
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
    case when p_decision = 'approved' then 'review_approved' else 'review_rejected' end,
    case
      when p_decision = 'approved' then 'Your deck review was approved: ' || v_request.deck_name
      else 'Your deck review needs changes: ' || v_request.deck_name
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
    case when p_decision = 'rejected' then p_reason_code else null end,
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
    case when p_decision = 'rejected' then p_reason_code else null end,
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
-- Decline / withdraw / unassign: same rules and notifications as the
-- review-process bundle, plus a decision-log row each.
-- ---------------------------------------------------------------------------
create or replace function public.decline_deck_review(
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
  v_comment := public.require_workflow_comment(p_comment);

  select * into v_request
  from public.deck_review_requests
  where id = p_request_id
  for update;
  if not found or v_request.reviewer_id <> v_user_id then
    raise exception 'Review request is not assigned to this account'
      using errcode = '42501';
  end if;
  if v_request.status <> 'pending_review' then
    raise exception 'Only a pending assigned review can be declined';
  end if;

  update public.deck_review_requests
  set status = 'pending_assignment',
      reviewer_id = null,
      last_workflow_action = 'declined',
      last_workflow_comment = v_comment,
      last_workflow_at = now()
  where id = p_request_id;

  insert into public.deck_review_audit_events (request_id, actor_id, event_type, details)
  values (
    p_request_id, v_user_id, 'review_declined',
    jsonb_build_object('comment', v_comment, 'previous_reviewer_id', v_user_id)
  );

  insert into public.deck_review_notifications (
    recipient_id, request_id, notification_type, message
  ) values (
    v_request.requester_id, p_request_id, 'review_declined',
    'A reviewer declined your deck review; it is waiting for a new reviewer: '
      || v_request.deck_name
  );
  insert into public.deck_review_notifications (
    recipient_id, request_id, notification_type, message
  )
  select a.user_id, p_request_id, 'review_declined',
         'A reviewer declined a deck review; it needs a new reviewer: '
           || v_request.deck_name
  from public.reviewer_invite_admins a
  where a.user_id <> v_user_id
    and a.user_id <> v_request.requester_id;

  perform public.log_decision(
    v_user_id, 'reviewer', 'declined', v_request.record_type,
    p_request_id, v_request.deck_id, v_request.deck_name,
    v_request.content_hash, null, null,
    v_user_id, v_request.requester_id,
    null, null, v_comment, null,
    'pending_review', 'pending_assignment', null, null, '{}'::jsonb
  );

  return public.deck_review_request_json(p_request_id);
end;
$$;
revoke all on function public.decline_deck_review(uuid, text) from public, anon;
grant execute on function public.decline_deck_review(uuid, text) to authenticated;

create or replace function public.withdraw_deck_review(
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
  v_comment := public.require_workflow_comment(p_comment);

  select * into v_request
  from public.deck_review_requests
  where id = p_request_id
  for update;
  if not found or v_request.requester_id <> v_user_id then
    raise exception 'Review request not found for this account'
      using errcode = '42501';
  end if;
  if v_request.status not in ('pending_assignment', 'pending_review') then
    raise exception 'Only a pending review request can be withdrawn';
  end if;

  update public.deck_review_requests
  set status = 'withdrawn',
      decided_at = now(),
      last_workflow_action = 'withdrawn',
      last_workflow_comment = v_comment,
      last_workflow_at = now()
  where id = p_request_id;

  insert into public.deck_review_audit_events (request_id, actor_id, event_type, details)
  values (
    p_request_id, v_user_id, 'review_withdrawn',
    jsonb_build_object('comment', v_comment, 'reviewer_id', v_request.reviewer_id)
  );

  if v_request.reviewer_id is not null then
    insert into public.deck_review_notifications (
      recipient_id, request_id, notification_type, message
    ) values (
      v_request.reviewer_id, p_request_id, 'review_withdrawn',
      'A deck you were reviewing was withdrawn by the submitter: '
        || v_request.deck_name
    );
  end if;

  perform public.log_decision(
    v_user_id, 'submitter', 'withdrawn', v_request.record_type,
    p_request_id, v_request.deck_id, v_request.deck_name,
    v_request.content_hash, null, null,
    v_request.reviewer_id, v_user_id,
    null, null, v_comment, null,
    v_request.status, 'withdrawn', null, null, '{}'::jsonb
  );

  return public.deck_review_request_json(p_request_id);
end;
$$;
revoke all on function public.withdraw_deck_review(uuid, text) from public, anon;
grant execute on function public.withdraw_deck_review(uuid, text) to authenticated;

create or replace function public.unassign_deck_review(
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
    raise exception 'Only a review admin can unassign a reviewer'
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
  if v_request.status <> 'pending_review' then
    raise exception 'Only an assigned pending review can be unassigned';
  end if;

  update public.deck_review_requests
  set status = 'pending_assignment',
      reviewer_id = null,
      last_workflow_action = 'unassigned',
      last_workflow_comment = v_comment,
      last_workflow_at = now()
  where id = p_request_id;

  insert into public.deck_review_audit_events (request_id, actor_id, event_type, details)
  values (
    p_request_id, v_user_id, 'reviewer_unassigned',
    jsonb_build_object('comment', v_comment,
                       'previous_reviewer_id', v_request.reviewer_id)
  );

  insert into public.deck_review_notifications (
    recipient_id, request_id, notification_type, message
  ) values (
    v_request.reviewer_id, p_request_id, 'reviewer_unassigned',
    'You no longer need to review this deck: ' || v_request.deck_name
  );
  if v_request.requester_id <> v_request.reviewer_id then
    insert into public.deck_review_notifications (
      recipient_id, request_id, notification_type, message
    ) values (
      v_request.requester_id, p_request_id, 'reviewer_unassigned',
      'Your deck review is waiting for a new reviewer: ' || v_request.deck_name
    );
  end if;

  perform public.log_decision(
    v_user_id, 'admin', 'unassigned', v_request.record_type,
    p_request_id, v_request.deck_id, v_request.deck_name,
    v_request.content_hash, null, null,
    v_request.reviewer_id, v_request.requester_id,
    null, null, v_comment, null,
    'pending_review', 'pending_assignment', null, null, '{}'::jsonb
  );

  return public.deck_review_request_json(p_request_id);
end;
$$;
revoke all on function public.unassign_deck_review(uuid, text) from public, anon;
grant execute on function public.unassign_deck_review(uuid, text) to authenticated;

-- Auto-withdraw on deck delete also leaves a decision-log row.
create or replace function public.auto_withdraw_review_on_deck_delete()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_id uuid := coalesce(auth.uid(), old.user_id);
  v_request public.deck_review_requests%rowtype;
begin
  for v_request in
    select *
    from public.deck_review_requests
    where deck_id = old.id
      and status in ('pending_assignment', 'pending_review')
    for update
  loop
    update public.deck_review_requests
    set status = 'withdrawn',
        decided_at = now(),
        last_workflow_action = 'withdrawn_deck_deleted',
        last_workflow_comment =
          'Deck deleted by the submitter; review request withdrawn automatically.',
        last_workflow_at = now()
    where id = v_request.id;

    insert into public.deck_review_audit_events (request_id, actor_id, event_type, details)
    values (
      v_request.id, v_actor_id, 'review_withdrawn_deck_deleted',
      jsonb_build_object(
        'deck_id', old.id,
        'deck_name', v_request.deck_name,
        'previous_status', v_request.status,
        'reviewer_id', v_request.reviewer_id)
    );

    perform public.log_decision(
      v_actor_id, 'submitter', 'withdrawn', v_request.record_type,
      v_request.id, old.id, v_request.deck_name,
      v_request.content_hash, null, null,
      v_request.reviewer_id, v_request.requester_id,
      null, null,
      'Deck deleted by the submitter; review request withdrawn automatically.',
      null, v_request.status, 'withdrawn', null, null,
      jsonb_build_object('via', 'deck_deleted')
    );

    if v_request.reviewer_id is not null
       and v_request.reviewer_id <> v_actor_id then
      insert into public.deck_review_notifications (
        recipient_id, request_id, notification_type, message
      ) values (
        v_request.reviewer_id, v_request.id, 'review_withdrawn_deck_deleted',
        'A deck you were reviewing was deleted by the submitter, so the review is closed: '
          || v_request.deck_name
      );
    end if;

    insert into public.deck_review_notifications (
      recipient_id, request_id, notification_type, message
    )
    select a.user_id, v_request.id, 'review_withdrawn_deck_deleted',
           'A deck with a pending review was deleted by the submitter; '
             || 'the request was withdrawn automatically: '
             || v_request.deck_name
    from public.reviewer_invite_admins a
    where a.user_id <> v_actor_id
      and (v_request.reviewer_id is null or a.user_id <> v_request.reviewer_id);
  end loop;
  return old;
end;
$$;
revoke all on function public.auto_withdraw_review_on_deck_delete()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reads. Detail history: admins see every row for the request;
-- signed-in users see rows for a request they are part of (their own
-- request, their assignment, or an action they took). Nobody sees
-- another user's deck history. Admin list: admins only, all rows.
-- Public totals: Production approvals/rejections only, no names,
-- deck names, comments, or flags.
-- ---------------------------------------------------------------------------
create or replace function public.decision_log_row_json(p_row public.decision_log)
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(p_row) || jsonb_build_object(
    'actor_name', (
      select nullif(trim(coalesce(p.first_name, '') || ' ' ||
                         coalesce(p.last_name, '')), '')
      from public.profiles p
      where p.user_id = p_row.actor_id
    )
  );
$$;
revoke all on function public.decision_log_row_json(public.decision_log)
  from public, anon, authenticated;

create or replace function public.list_decision_log_for_request(p_request_id uuid)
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
  if not (
    public.is_review_admin(v_user_id)
    or exists (
      select 1 from public.deck_review_requests r
      where r.id = p_request_id
        and (r.requester_id = v_user_id or r.reviewer_id = v_user_id)
    )
    or exists (
      select 1 from public.decision_log d
      where d.request_id = p_request_id and d.actor_id = v_user_id
    )
  ) then
    raise exception 'Decision history is not available for this account'
      using errcode = '42501';
  end if;
  select coalesce(
    jsonb_agg(public.decision_log_row_json(d::public.decision_log) order by d.created_at asc, d.id asc),
    '[]'::jsonb
  )
  into v_result
  from public.decision_log d
  where d.request_id = p_request_id;
  return v_result;
end;
$$;
revoke all on function public.list_decision_log_for_request(uuid)
  from public, anon;
grant execute on function public.list_decision_log_for_request(uuid)
  to authenticated;

create or replace function public.list_decision_log_admin(p_limit integer default 100)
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
    raise exception 'Only a review admin can see the full decision log'
      using errcode = '42501';
  end if;
  select coalesce(
    jsonb_agg(public.decision_log_row_json(d::public.decision_log)
              order by d.created_at desc, d.id desc),
    '[]'::jsonb
  )
  into v_result
  from (
    select * from public.decision_log
    order by created_at desc, id desc
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  ) d;
  return v_result;
end;
$$;
revoke all on function public.list_decision_log_admin(integer)
  from public, anon;
grant execute on function public.list_decision_log_admin(integer)
  to authenticated;

create or replace function public.get_public_decision_totals()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'total', count(*) filter (where action in ('approved', 'rejected')),
    'approved', count(*) filter (where action = 'approved'),
    'rejected', count(*) filter (where action = 'rejected')
  )
  from public.decision_log
  where record_type = 'production';
$$;
revoke all on function public.get_public_decision_totals() from public;
grant execute on function public.get_public_decision_totals()
  to anon, authenticated;

-- Invite tracking now carries the record type so a resend keeps the
-- original Test/Production choice instead of silently changing it.
create or replace function public.list_reviewer_invites()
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
    raise exception 'Only a review admin can see invite tracking' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.sent_at desc), '[]'::jsonb)
  into v_result
  from (
    select
      i.id, i.email, i.deck_name, i.subject_scope, i.qualification_basis,
      i.reviewer_id, i.invited_by, i.sent_at, i.updated_at,
      i.record_type,
      case
        when i.status = 'sent'
         and length(trim(coalesce(p.first_name, ''))) > 0
         and length(trim(coalesce(p.last_name, ''))) > 0
        then 'accepted'
        else i.status
      end as status
    from public.reviewer_invites i
    left join public.profiles p on p.user_id = i.reviewer_id
  ) x;
  return v_result;
end;
$$;
revoke all on function public.list_reviewer_invites() from public, anon;
grant execute on function public.list_reviewer_invites() to authenticated;

-- ---------------------------------------------------------------------------
-- delete_my_data: same transaction and verification as the
-- delete-my-data bundle, plus the decision log. The owner's log
-- rows (acted, requested, or reviewed) are erased first, with the
-- append-only trigger disabled only inside this transaction.
-- ---------------------------------------------------------------------------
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

  for item in
    select c.relname as tbl
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind = 'r'
      and c.relname in ('deck_review_audit_events','deck_snapshots',
                        'deck_review_requests','ai_deck_reviews',
                        'ai_deck_review_evaluations','ai_shadow_evaluations',
                        'decision_log')
  loop
    execute format('alter table public.%I disable trigger user', item.tbl);
  end loop;

  for item in
    select * from (values
      ('decision_log','request_id','deck_review_requests','requester_id'),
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

  for item in
    select * from (values
      ('decision_log','actor_id'),
      ('decision_log','requester_id'),
      ('decision_log','reviewer_id'),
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

  -- Decision-log verification: no row naming this user may remain.
  select count(*) into remaining
  from public.decision_log
  where actor_id = uid or requester_id = uid or reviewer_id = uid;
  if remaining > 0 then
    raise exception 'delete_my_data: % rows remain in decision_log', remaining;
  end if;

  for item in
    select c.relname as tbl
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind = 'r'
      and c.relname in ('deck_review_audit_events','deck_snapshots',
                        'deck_review_requests','ai_deck_reviews',
                        'ai_deck_review_evaluations','ai_shadow_evaluations',
                        'decision_log')
  loop
    execute format('alter table public.%I enable trigger user', item.tbl);
  end loop;

  return jsonb_build_object('deleted', counts, 'remaining_user_rows', 0);
end;
$$;
revoke all on function public.delete_my_data() from public, anon;
grant execute on function public.delete_my_data() to authenticated;

-- ---------------------------------------------------------------------------
-- Backfill, all Test: existing invites and audit events become
-- decision-log rows at their original timestamps. Guarded by
-- evidence keys so rerunning this file inserts nothing twice.
-- Historical flagged questions were stored as text inside the
-- decision reason; they stay readable there and are not split into
-- structured flag rows.
-- ---------------------------------------------------------------------------
insert into public.decision_log (
  created_at, actor_id, actor_role, action, record_type,
  deck_name, invite_id, reviewer_id, subject_scope,
  qualification_basis, comment, evidence
)
select
  coalesce(i.sent_at, now()),
  i.invited_by, 'admin', 'invite_created', 'test',
  i.deck_name, i.id, i.reviewer_id, i.subject_scope,
  i.qualification_basis,
  'Backfilled from invite tracking (status: ' || i.status || ')',
  jsonb_build_object('backfill_invite_id', i.id, 'email', i.email)
from public.reviewer_invites i
where not exists (
  select 1 from public.decision_log d
  where d.evidence->>'backfill_invite_id' = i.id::text
);

insert into public.decision_log (
  created_at, actor_id, actor_role, action, record_type,
  request_id, deck_id, deck_name, content_hash, snapshot_id,
  reviewer_id, requester_id, comment, reason_code,
  previous_status, new_status, evidence
)
select
  a.created_at,
  a.actor_id,
  case a.event_type
    when 'reviewer_assigned' then 'admin'
    when 'reviewer_unassigned' then 'admin'
    when 'review_withdrawn' then 'submitter'
    when 'review_withdrawn_deck_deleted' then 'submitter'
    else 'reviewer'
  end,
  case a.event_type
    when 'reviewer_assigned' then 'assigned'
    when 'reviewer_unassigned' then 'unassigned'
    when 'review_declined' then 'declined'
    when 'review_withdrawn' then 'withdrawn'
    when 'review_withdrawn_deck_deleted' then 'withdrawn'
    when 'review_approved' then 'approved'
    when 'review_rejected' then 'rejected'
  end,
  'test',
  a.request_id, r.deck_id, r.deck_name, r.content_hash, a.snapshot_id,
  case when a.event_type in ('review_approved', 'review_rejected',
                             'review_declined')
    then a.actor_id
    else nullif(a.details->>'reviewer_id', '')::uuid end,
  r.requester_id,
  coalesce(a.details->>'comment', a.details->>'reason'),
  a.details->>'reason_code',
  case a.event_type
    when 'reviewer_assigned' then 'pending_assignment'
    when 'reviewer_unassigned' then 'pending_review'
    when 'review_declined' then 'pending_review'
    when 'review_approved' then 'pending_review'
    when 'review_rejected' then 'pending_review'
    else a.details->>'previous_status'
  end,
  case a.event_type
    when 'reviewer_assigned' then 'pending_review'
    when 'reviewer_unassigned' then 'pending_assignment'
    when 'review_declined' then 'pending_assignment'
    when 'review_withdrawn' then 'withdrawn'
    when 'review_withdrawn_deck_deleted' then 'withdrawn'
    when 'review_approved' then 'approved'
    when 'review_rejected' then 'rejected'
  end,
  jsonb_build_object('backfill_audit_event_id', a.id,
                     'event_type', a.event_type)
from public.deck_review_audit_events a
join public.deck_review_requests r on r.id = a.request_id
where a.event_type in (
    'reviewer_assigned', 'reviewer_unassigned', 'review_declined',
    'review_withdrawn', 'review_withdrawn_deck_deleted',
    'review_approved', 'review_rejected'
  )
  and not exists (
    select 1 from public.decision_log d
    where d.evidence->>'backfill_audit_event_id' = a.id::text
  );

-- Historical reviewer comments from approved/rejected decisions.
insert into public.decision_log (
  created_at, actor_id, actor_role, action, record_type,
  request_id, deck_id, deck_name, content_hash, snapshot_id,
  reviewer_id, requester_id, comment, reason_code,
  previous_status, new_status, evidence
)
select
  a.created_at, a.actor_id, 'reviewer', 'reviewer_comment', 'test',
  a.request_id, r.deck_id, r.deck_name, r.content_hash, a.snapshot_id,
  a.actor_id, r.requester_id, a.details->>'reason',
  a.details->>'reason_code', 'pending_review',
  case a.event_type when 'review_approved' then 'approved'
    else 'rejected' end,
  jsonb_build_object('backfill_audit_comment_id', a.id)
from public.deck_review_audit_events a
join public.deck_review_requests r on r.id = a.request_id
where a.event_type in ('review_approved', 'review_rejected')
  and length(trim(coalesce(a.details->>'reason', ''))) > 0
  and not exists (
    select 1 from public.decision_log d
    where d.evidence->>'backfill_audit_comment_id' = a.id::text
  );

commit;

-- Manual verification after running (expect: existing rows test,
-- production totals zero until a real production decision exists):
-- select record_type, action, count(*) from public.decision_log
--   group by 1, 2 order by 1, 2;
-- select public.get_public_decision_totals();
-- update public.decision_log set comment = 'x' where true;
--   -- must raise: append-only
