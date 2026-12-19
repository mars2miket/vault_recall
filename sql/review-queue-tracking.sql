-- Vault Recall — review queue + invite tracking migration.
-- Run once in the Supabase SQL Editor AFTER the governed deck review,
-- reviewer-invite, and required-profile-name SQL.
--
-- IMPORTANT: fix any existing invalid profile names first (for example a
-- script tag saved as a last name, or a blank name). The name check at the
-- bottom will fail until profiles.first_name / last_name use letters,
-- spaces, hyphens, apostrophes, and periods only (50 characters max).
-- Check with:
--   select user_id, first_name, last_name from public.profiles
--   where first_name !~ '^[[:alpha:]][[:alpha:] .''-]{0,49}$'
--      or last_name  !~ '^[[:alpha:]][[:alpha:] .''-]{0,49}$';

begin;

-- ---------------------------------------------------------------------------
-- Requests: pending_assignment (no reviewer yet)
-- ---------------------------------------------------------------------------
alter table public.deck_review_requests
  alter column reviewer_id drop not null;

-- Drop old check constraints on this table (names vary by creation path),
-- then add named replacements. Foreign keys / primary key are untouched.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.deck_review_requests'::regclass
      and contype = 'c'
  loop
    execute format('alter table public.deck_review_requests drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.deck_review_requests
  add constraint deck_review_requests_deck_name_check
    check (length(trim(deck_name)) > 0),
  add constraint deck_review_requests_cards_check
    check (jsonb_typeof(cards) = 'array' and jsonb_array_length(cards) > 0),
  add constraint deck_review_requests_hash_check
    check (content_hash ~ '^[0-9a-f]{64}$'),
  add constraint deck_review_requests_standard_check
    check (length(trim(review_standard_version)) > 0),
  add constraint deck_review_requests_status_check
    check (status in ('pending_assignment', 'pending_review', 'approved', 'rejected')),
  add constraint deck_review_requests_decided_check
    check (
      (status in ('pending_assignment', 'pending_review') and decided_at is null)
      or (status in ('approved', 'rejected') and decided_at is not null)
    ),
  add constraint deck_review_requests_reviewer_check
    check (
      (status = 'pending_assignment' and reviewer_id is null)
      or (status <> 'pending_assignment' and reviewer_id is not null)
    ),
  add constraint deck_review_requests_reason_code_check
    check (
      decision_reason_code is null or decision_reason_code in (
        'inaccurate_content', 'junk_or_duplicate_data', 'unclear_source',
        'privacy_or_sensitive_content', 'incomplete', 'not_ready'
      )
    ),
  add constraint deck_review_requests_rejected_reason_check
    check (
      status <> 'rejected'
      or (decision_reason_code is not null and length(trim(decision_reason)) > 0)
    );

drop index if exists public.deck_review_requests_one_pending_per_deck_idx;
create unique index deck_review_requests_one_pending_per_deck_idx
  on public.deck_review_requests (deck_id)
  where status in ('pending_assignment', 'pending_review');

-- Immutability: content never changes. Allowed transitions:
-- pending_assignment -> pending_review (admin sets reviewer)
-- pending_review -> approved / rejected (reviewer decision)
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
    if new.status <> 'pending_review' or new.reviewer_id is null then
      raise exception 'A pending-assignment review may only be assigned a reviewer';
    end if;
  elsif old.status = 'pending_review' then
    if new.status not in ('approved', 'rejected') then
      raise exception 'A pending review may only be approved or rejected';
    end if;
    if new.reviewer_id is distinct from old.reviewer_id then
      raise exception 'Submitted deck review content is immutable';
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

-- ---------------------------------------------------------------------------
-- Invite tracking
-- ---------------------------------------------------------------------------
create table if not exists public.reviewer_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (length(trim(email)) > 0),
  deck_name text,
  subject_scope text,
  qualification_basis text,
  reviewer_id uuid references public.deck_reviewers(user_id) on delete restrict,
  invited_by uuid references auth.users(id) on delete restrict,
  status text not null default 'sent'
    check (status in ('sent', 'failed', 'expired')),
  sent_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.reviewer_invites enable row level security;
revoke all on public.reviewer_invites from anon, authenticated;
create index if not exists reviewer_invites_sent_idx
  on public.reviewer_invites (sent_at desc);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_review_admin(p_user_id uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.reviewer_invite_admins where user_id = p_user_id
  );
$$;
revoke all on function public.is_review_admin(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------
-- Reviewer directory: admin-only now (privacy). Submitters never see it.
create or replace function public.list_assignable_deck_reviewers(
  p_subject_scope text default null
)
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
    raise exception 'Only a review admin can list reviewers' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.display_name), '[]'::jsonb)
  into v_result
  from (
    select user_id, display_name, qualification_basis, subject_scopes
    from public.deck_reviewers
    where is_active = true
      and (
        p_subject_scope is null
        or trim(p_subject_scope) = ''
        or subject_scopes @> array[trim(p_subject_scope)]
      )
  ) x;
  return v_result;
end;
$$;

-- Submit: p_reviewer_id null -> pending_assignment (admin assigns later).
-- Non-null keeps the invite-and-assign path. Self-review blocked server-side.
create or replace function public.submit_deck_review(
  p_deck_id uuid,
  p_reviewer_id uuid,
  p_deck_name text,
  p_cards jsonb,
  p_content_hash text,
  p_review_standard_version text,
  p_previous_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_request_id uuid;
begin
  v_user_id := public.require_deck_review_consent();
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
    deck_name, cards, content_hash, review_standard_version, status
  ) values (
    p_deck_id, v_user_id, p_reviewer_id, p_previous_request_id,
    trim(p_deck_name), p_cards, p_content_hash, trim(p_review_standard_version),
    case when p_reviewer_id is null then 'pending_assignment' else 'pending_review' end
  )
  returning id into v_request_id;

  insert into public.deck_review_audit_events (request_id, actor_id, event_type, details)
  values (
    v_request_id, v_user_id, 'review_submitted',
    jsonb_build_object(
      'deck_id', p_deck_id,
      'reviewer_id', p_reviewer_id,
      'content_hash', p_content_hash,
      'previous_request_id', p_previous_request_id
    )
  );

  if p_reviewer_id is not null then
    insert into public.deck_review_notifications (
      recipient_id, request_id, notification_type, message
    ) values (
      p_reviewer_id, v_request_id, 'review_assigned',
      'A deck was assigned to you for review: ' || trim(p_deck_name)
    );
  end if;

  return public.deck_review_request_json(v_request_id);
exception
  when unique_violation then
    raise exception 'This deck already has a pending review';
end;
$$;

create or replace function public.list_unassigned_deck_reviews()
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
    raise exception 'Only a review admin can see the assignment queue' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.submitted_at asc), '[]'::jsonb)
  into v_result
  from public.deck_review_requests r
  where r.status = 'pending_assignment';
  return v_result;
end;
$$;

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
    'A deck was assigned to you for review: ' || v_request.deck_name
  );

  return public.deck_review_request_json(p_request_id);
end;
$$;

-- Request detail: requester, assigned reviewer, or admin.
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
    raise exception 'Review request not found for this account' using errcode = '42501';
  end if;
  return v_result;
end;
$$;

-- Invite tracking: admin-only. Status derives 'accepted' once the reviewer
-- has set their own profile name; otherwise the stored status stands.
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

-- ---------------------------------------------------------------------------
-- Profile name validation (database backstop for the client check)
-- ---------------------------------------------------------------------------
alter table public.profiles
  drop constraint if exists profiles_name_characters;
alter table public.profiles
  add constraint profiles_name_characters
  check (
    first_name ~ '^[[:alpha:]][[:alpha:] .''-]{0,49}$'
    and last_name ~ '^[[:alpha:]][[:alpha:] .''-]{0,49}$'
  );

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.list_assignable_deck_reviewers(text) from public, anon;
revoke all on function public.submit_deck_review(uuid, uuid, text, jsonb, text, text, uuid) from public, anon;
revoke all on function public.list_unassigned_deck_reviews() from public, anon;
revoke all on function public.assign_deck_review(uuid, uuid) from public, anon;
revoke all on function public.get_deck_review_request(uuid) from public, anon;
revoke all on function public.list_reviewer_invites() from public, anon;

grant execute on function public.list_assignable_deck_reviewers(text) to authenticated;
grant execute on function public.submit_deck_review(uuid, uuid, text, jsonb, text, text, uuid) to authenticated;
grant execute on function public.list_unassigned_deck_reviews() to authenticated;
grant execute on function public.assign_deck_review(uuid, uuid) to authenticated;
grant execute on function public.get_deck_review_request(uuid) to authenticated;
grant execute on function public.list_reviewer_invites() to authenticated;

commit;
