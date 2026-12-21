-- Vault Recall — review process bundle migration (2026-12-20).
-- Run once in the Supabase SQL Editor AFTER the governed deck review,
-- reviewer-invite, required-profile-name, review-queue-tracking,
-- review-flow-fixes, and review-workflow-bundle SQL. Safe to rerun:
-- functions use create-or-replace, triggers are dropped and recreated,
-- and the foreign-key change below is a no-op once applied.
--
-- Backlog items 35-46 plus the Review / Review Admin split:
--   * Admin list of assigned reviews (unassign lives in the queue).
--   * Reviewer-facing notification wording without assignment language.
--   * Deleting a deck auto-withdraws a pending review, notifies the
--     reviewer and admins, and retains the request/snapshot for audit.
--   * Server-side quotas: 100 decks/user, 1,000 rows/deck,
--     100 notes/user, 2,000 chars/cell, note title 200, content 100,000.
--
-- Table/column names verified from bundle sources before writing:
-- decks(id, user_id, name), list_rows(list_id, user_id, a, b, row_order),
-- notes(user_id, title, content) from js/cloud-sync.js;
-- deck_review_requests / deck_snapshots / deck_review_audit_events /
-- deck_review_notifications / reviewer_invite_admins from the governed
-- review, queue-tracking, and workflow SQL.

begin;

-- ---------------------------------------------------------------------------
-- Item 35 / split: admin-only list of assigned pending reviews, so the
-- Assignment queue can offer Unassign. Reviewers cannot call this.
-- ---------------------------------------------------------------------------
create or replace function public.list_assigned_deck_reviews_admin()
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
    raise exception 'Only a review admin can see assigned reviews'
      using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.submitted_at asc), '[]'::jsonb)
  into v_result
  from public.deck_review_requests r
  where r.status = 'pending_review';
  return v_result;
end;
$$;
revoke all on function public.list_assigned_deck_reviews_admin() from public, anon;
grant execute on function public.list_assigned_deck_reviews_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Item 43: reviewer/submitter notification wording. Same RPCs and rules
-- as before; only the message text drops assignment language.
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

  update public.deck_review_requests
  set reviewer_id = p_reviewer_id, status = 'pending_review'
  where id = p_request_id;

  insert into public.deck_review_audit_events (request_id, actor_id, event_type, details)
  values (
    p_request_id, v_user_id, 'reviewer_assigned',
    jsonb_build_object('reviewer_id', p_reviewer_id)
  );
  insert into public.deck_review_notifications (
    recipient_id, request_id, notification_type, message
  ) values (
    p_reviewer_id, p_request_id, 'review_assigned',
    'A deck is waiting for your review: ' || v_request.deck_name
  );

  return public.deck_review_request_json(p_request_id);
end;
$$;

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

  return public.deck_review_request_json(p_request_id);
end;
$$;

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

  return public.deck_review_request_json(p_request_id);
end;
$$;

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

  return public.deck_review_request_json(p_request_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Item 37: deleting a deck with a pending review.
--
-- The request and any approved snapshot are retained for audit, so
-- deck_id becomes nullable and its foreign keys switch to
-- ON DELETE SET NULL. The submitted deck name, cards, and content hash
-- stay on the retained rows; only the link to the deleted deck clears.
-- ---------------------------------------------------------------------------
alter table public.deck_review_requests alter column deck_id drop not null;
alter table public.deck_snapshots alter column deck_id drop not null;

do $$
declare
  fk record;
begin
  for fk in
    select c.conname, n.nspname as schema_name, rel.relname as table_name
    from pg_constraint c
    join pg_class rel on rel.oid = c.conrelid
    join pg_namespace n on n.oid = rel.relnamespace
    where c.contype = 'f'
      and c.conrelid in ('public.deck_review_requests'::regclass,
                         'public.deck_snapshots'::regclass)
      and c.confrelid = 'public.decks'::regclass
      and c.confdeltype <> 'n'  -- not already SET NULL
  loop
    execute format('alter table %I.%I drop constraint %I',
                   fk.schema_name, fk.table_name, fk.conname);
    execute format(
      'alter table %I.%I add constraint %I foreign key (deck_id) '
      'references public.decks(id) on delete set null',
      fk.schema_name, fk.table_name, fk.conname);
  end loop;
end;
$$;

-- Immutability guards gain one narrow exception: deck_id clearing to
-- null after the deck row is gone (the SET NULL above). Every other
-- field must be unchanged, and the deck must actually be deleted, so
-- this cannot be used to repoint or edit a retained record.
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

create or replace function public.prevent_deck_snapshot_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Approved deck snapshots cannot be deleted through the application';
  end if;

  if new.deck_id is null and old.deck_id is not null
     and not exists (select 1 from public.decks where id = old.deck_id)
     and new.status = old.status
     and new.id = old.id
     and new.request_id = old.request_id
     and new.owner_id = old.owner_id
     and new.reviewer_id = old.reviewer_id
     and new.version = old.version
     and new.deck_name = old.deck_name
     and new.cards = old.cards
     and new.content_hash = old.content_hash
     and new.review_standard_version = old.review_standard_version
     and new.reviewer_qualification_basis = old.reviewer_qualification_basis
     and new.reviewer_subject_scopes = old.reviewer_subject_scopes
     and new.attestation_text = old.attestation_text
     and new.approval_reason = old.approval_reason
     and new.approved_at = old.approved_at then
    return new;
  end if;

  if old.status <> 'approved' then
    raise exception 'A superseded or revoked snapshot cannot be changed';
  end if;

  if new.status not in ('superseded', 'revoked') then
    raise exception 'An approved snapshot may only be superseded or revoked';
  end if;

  if new.id <> old.id
     or new.deck_id is distinct from old.deck_id
     or new.request_id <> old.request_id
     or new.owner_id <> old.owner_id
     or new.reviewer_id <> old.reviewer_id
     or new.version <> old.version
     or new.deck_name <> old.deck_name
     or new.cards <> old.cards
     or new.content_hash <> old.content_hash
     or new.review_standard_version <> old.review_standard_version
     or new.reviewer_qualification_basis <> old.reviewer_qualification_basis
     or new.reviewer_subject_scopes <> old.reviewer_subject_scopes
     or new.attestation_text <> old.attestation_text
     or new.approval_reason <> old.approval_reason
     or new.approved_at <> old.approved_at then
    raise exception 'Approved snapshot content and provenance are immutable';
  end if;

  return new;
end;
$$;

-- Auto-withdraw on deck delete. Runs for every delete path (single
-- deck, folder delete with files), inside the same transaction, so a
-- pending request can never outlive its deck in Decks to review or
-- the Assignment queue. Terminal requests are untouched. The AI
-- panel runs synchronously at submit time and has no pending state
-- here; this covers the pending expert-review request.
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

drop trigger if exists decks_auto_withdraw_review on public.decks;
create trigger decks_auto_withdraw_review
before delete on public.decks
for each row execute function public.auto_withdraw_review_on_deck_delete();

revoke all on function public.auto_withdraw_review_on_deck_delete()
  from public, anon, authenticated;
revoke all on function public.prevent_closed_review_mutation()
  from public, anon, authenticated;
revoke all on function public.prevent_deck_snapshot_mutation()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Item 45: server-side quotas. Invisible abuse caps, no tiers.
-- Triggers (not check constraints) so existing over-limit rows do not
-- fail this migration; they block new writes past the cap. Upserts of
-- an existing deck/note by name/title stay allowed at the cap.
-- ---------------------------------------------------------------------------
create index if not exists vault_quota_decks_user_idx
  on public.decks (user_id);
create index if not exists vault_quota_notes_user_idx
  on public.notes (user_id);
create index if not exists vault_quota_list_rows_list_idx
  on public.list_rows (list_id);

create or replace function public.enforce_deck_quota()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtext('vault-deck-quota:' || new.user_id::text));
  if tg_op = 'INSERT' and exists (
    select 1 from public.decks
    where user_id = new.user_id and name = new.name
  ) then
    return new;  -- upsert of an existing deck, not a new one
  end if;
  if (select count(*) from public.decks where user_id = new.user_id) >= 100 then
    raise exception 'Deck limit reached (100 decks max). Delete a deck to add another.';
  end if;
  return new;
end;
$$;

drop trigger if exists decks_enforce_quota on public.decks;
create trigger decks_enforce_quota
before insert or update of user_id on public.decks
for each row execute function public.enforce_deck_quota();

create or replace function public.enforce_note_quota()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if char_length(coalesce(new.title, '')) > 200 then
    raise exception 'Note title limit exceeded (200 characters max).';
  end if;
  if char_length(coalesce(new.content, '')) > 100000 then
    raise exception 'Note content limit exceeded (100,000 characters max).';
  end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('vault-note-quota:' || new.user_id::text));
    if exists (
      select 1 from public.notes
      where user_id = new.user_id and title = new.title
    ) then
      return new;  -- upsert of an existing note, not a new one
    end if;
    if (select count(*) from public.notes where user_id = new.user_id) >= 100 then
      raise exception 'Note limit reached (100 notes max). Delete a note to add another.';
    end if;
  elsif new.user_id is distinct from old.user_id then
    perform pg_advisory_xact_lock(hashtext('vault-note-quota:' || new.user_id::text));
    if (select count(*) from public.notes where user_id = new.user_id) >= 100 then
      raise exception 'Note limit reached (100 notes max). Delete a note to add another.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists notes_enforce_quota on public.notes;
create trigger notes_enforce_quota
before insert or update of user_id, title, content on public.notes
for each row execute function public.enforce_note_quota();

create or replace function public.enforce_list_row_quota()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if char_length(coalesce(new.a, '')) > 2000
     or char_length(coalesce(new.b, '')) > 2000 then
    raise exception 'Cell limit exceeded (2,000 characters max per cell).';
  end if;
  if tg_op = 'INSERT'
     or (tg_op = 'UPDATE' and new.list_id is distinct from old.list_id) then
    perform pg_advisory_xact_lock(hashtext('vault-row-quota:' || new.list_id::text));
    if (select count(*) from public.list_rows where list_id = new.list_id) >= 1000 then
      raise exception 'Row limit reached (1,000 rows max per deck).';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists list_rows_enforce_quota on public.list_rows;
create trigger list_rows_enforce_quota
before insert or update of list_id, a, b on public.list_rows
for each row execute function public.enforce_list_row_quota();

revoke all on function public.enforce_deck_quota()
  from public, anon, authenticated;
revoke all on function public.enforce_note_quota()
  from public, anon, authenticated;
revoke all on function public.enforce_list_row_quota()
  from public, anon, authenticated;

commit;
