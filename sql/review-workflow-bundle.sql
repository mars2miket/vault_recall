-- Vault Recall — review workflow bundle migration (2026-12-20).
-- Run once in the Supabase SQL Editor AFTER the governed deck review,
-- reviewer-invite, required-profile-name, review-queue-tracking, and
-- review-flow-fixes SQL. Safe to rerun: constraints are dropped by name
-- and re-added, functions use create-or-replace.
--
-- Adds: reviewer decline (back to queue), submitter withdraw (terminal),
-- admin unassign (back to queue), each with a required comment recorded
-- on the request, in the audit log, and in notifications. Also blocks
-- script tags in decision reasons server-side.

begin;

-- ---------------------------------------------------------------------------
-- Request columns: last workflow action/comment (decline/withdraw/unassign)
-- ---------------------------------------------------------------------------
alter table public.deck_review_requests
  add column if not exists last_workflow_action text,
  add column if not exists last_workflow_comment text,
  add column if not exists last_workflow_at timestamptz;

-- Status set gains 'withdrawn'. Reviewer may be null only while waiting
-- for assignment, or on a withdrawn request that was never assigned.
alter table public.deck_review_requests
  drop constraint if exists deck_review_requests_status_check,
  drop constraint if exists deck_review_requests_decided_check,
  drop constraint if exists deck_review_requests_reviewer_check,
  drop constraint if exists deck_review_requests_workflow_comment_check;

alter table public.deck_review_requests
  add constraint deck_review_requests_status_check
    check (status in ('pending_assignment', 'pending_review',
                      'approved', 'rejected', 'withdrawn')),
  add constraint deck_review_requests_decided_check
    check (
      (status in ('pending_assignment', 'pending_review') and decided_at is null)
      or (status in ('approved', 'rejected', 'withdrawn') and decided_at is not null)
    ),
  add constraint deck_review_requests_reviewer_check
    check (
      (status = 'pending_assignment' and reviewer_id is null)
      or (status = 'withdrawn')
      or (status not in ('pending_assignment', 'withdrawn') and reviewer_id is not null)
    ),
  add constraint deck_review_requests_workflow_comment_check
    check (
      last_workflow_comment is null
      or (
        char_length(trim(last_workflow_comment)) between 1 and 500
        and last_workflow_comment !~ '[<>]'
      )
    );

-- One pending request per deck; withdrawn/closed frees the deck.
drop index if exists public.deck_review_requests_one_pending_per_deck_idx;
create unique index deck_review_requests_one_pending_per_deck_idx
  on public.deck_review_requests (deck_id)
  where status in ('pending_assignment', 'pending_review');

-- ---------------------------------------------------------------------------
-- Immutability: content never changes. Allowed transitions:
-- pending_assignment -> pending_review   (admin assigns)
-- pending_assignment -> withdrawn        (submitter withdraws)
-- pending_review     -> approved/rejected (reviewer decides)
-- pending_review     -> pending_assignment (decline or admin unassign)
-- pending_review     -> withdrawn        (submitter withdraws)
-- approved/rejected/withdrawn are terminal.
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

  if old.status = 'pending_assignment' then
    if new.status = 'pending_review' then
      if new.reviewer_id is null or new.decided_at is not null then
        raise exception 'A pending-assignment review may only be assigned a reviewer';
      end if;
    elsif new.status = 'withdrawn' then
      if new.reviewer_id is not null or new.decided_at is null then
        raise exception 'A withdrawn review must record when it was withdrawn';
      end if;
    else
      raise exception 'A pending-assignment review may only be assigned or withdrawn';
    end if;
  elsif old.status = 'pending_review' then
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
     or new.deck_id <> old.deck_id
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

-- Script tags never land in a stored decision reason (flagged-question
-- notes are appended there). Client validation is stricter; this is the
-- server backstop and does not touch existing rows.
create or replace function public.validate_review_decision_text()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.decision_reason is distinct from old.decision_reason
     and new.decision_reason ~* '<\s*/?\s*script' then
    raise exception 'Decision reason contains illegal characters';
  end if;
  return new;
end;
$$;

drop trigger if exists deck_review_requests_validate_text
  on public.deck_review_requests;
create trigger deck_review_requests_validate_text
before update on public.deck_review_requests
for each row execute function public.validate_review_decision_text();

revoke all on function public.validate_review_decision_text()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Shared comment validation (mirrors validateReviewField in the client)
-- ---------------------------------------------------------------------------
create or replace function public.require_workflow_comment(p_comment text)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_comment text := trim(coalesce(p_comment, ''));
begin
  if char_length(v_comment) = 0 then
    raise exception 'A short comment is required';
  end if;
  if char_length(v_comment) > 500 or v_comment ~ '[<>]' then
    raise exception 'Comment contains illegal characters. Use letters, numbers, spaces, and basic punctuation only.';
  end if;
  return v_comment;
end;
$$;
revoke all on function public.require_workflow_comment(text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC: reviewer declines an assignment; deck returns to the queue.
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
    'A reviewer declined your deck review; it is back in the assignment queue: '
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

  return public.deck_review_request_json(p_request_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: submitter withdraws their own pending request (terminal).
-- ---------------------------------------------------------------------------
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
      'A deck review assigned to you was withdrawn by the submitter: '
        || v_request.deck_name
    );
  end if;

  return public.deck_review_request_json(p_request_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: admin unassigns a reviewer; deck returns to the queue.
-- ---------------------------------------------------------------------------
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
    'You were unassigned from a deck review: ' || v_request.deck_name
  );
  if v_request.requester_id <> v_request.reviewer_id then
    insert into public.deck_review_notifications (
      recipient_id, request_id, notification_type, message
    ) values (
      v_request.requester_id, p_request_id, 'reviewer_unassigned',
      'Your deck review is back in the assignment queue: ' || v_request.deck_name
    );
  end if;

  return public.deck_review_request_json(p_request_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.decline_deck_review(uuid, text) from public, anon;
revoke all on function public.withdraw_deck_review(uuid, text) from public, anon;
revoke all on function public.unassign_deck_review(uuid, text) from public, anon;

grant execute on function public.decline_deck_review(uuid, text) to authenticated;
grant execute on function public.withdraw_deck_review(uuid, text) to authenticated;
grant execute on function public.unassign_deck_review(uuid, text) to authenticated;

commit;
