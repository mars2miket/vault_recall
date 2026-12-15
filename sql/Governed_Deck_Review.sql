-- Vault Recall — Governed Deck Review Workflow
-- Run once in the Supabase SQL Editor.
--
-- Design:
--   * Browser code calls RPC functions only.
--   * Direct table access is denied to anon/authenticated roles.
--   * RPC functions are SECURITY DEFINER and re-check auth, current privacy
--     consent, deck ownership, reviewer assignment, and reviewer qualification.
--   * Approval creates an immutable snapshot; later edits require a new review.
--   * Revocation/supersession preserves history instead of deleting it.
--
-- Before live use, insert at least one active reviewer qualification record.
-- Example is at the bottom and is intentionally commented out.

begin;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.deck_reviewers (
  user_id uuid primary key references auth.users(id) on delete restrict,
  display_name text not null check (length(trim(display_name)) > 0),
  qualification_basis text not null check (length(trim(qualification_basis)) > 0),
  subject_scopes text[] not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.deck_review_requests (
  id uuid primary key default gen_random_uuid(),
  deck_id uuid not null references public.decks(id) on delete restrict,
  requester_id uuid not null references auth.users(id) on delete restrict,
  reviewer_id uuid not null references public.deck_reviewers(user_id) on delete restrict,
  previous_request_id uuid references public.deck_review_requests(id) on delete restrict,
  deck_name text not null check (length(trim(deck_name)) > 0),
  cards jsonb not null check (jsonb_typeof(cards) = 'array' and jsonb_array_length(cards) > 0),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  review_standard_version text not null check (length(trim(review_standard_version)) > 0),
  status text not null default 'pending_review'
    check (status in ('pending_review', 'approved', 'rejected')),
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  decision_reason_code text
    check (
      decision_reason_code is null or decision_reason_code in (
        'inaccurate_content',
        'junk_or_duplicate_data',
        'unclear_source',
        'privacy_or_sensitive_content',
        'incomplete',
        'not_ready'
      )
    ),
  decision_reason text,
  attestation_text text,
  reviewer_qualification_basis text,
  reviewer_subject_scopes text[],
  snapshot_id uuid,
  check (
    (status = 'pending_review' and decided_at is null)
    or
    (status in ('approved', 'rejected') and decided_at is not null)
  ),
  check (
    status <> 'rejected'
    or (decision_reason_code is not null and length(trim(decision_reason)) > 0)
  )
);

create table if not exists public.deck_snapshots (
  id uuid primary key default gen_random_uuid(),
  deck_id uuid not null references public.decks(id) on delete restrict,
  request_id uuid not null unique references public.deck_review_requests(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  reviewer_id uuid not null references public.deck_reviewers(user_id) on delete restrict,
  version integer not null check (version > 0),
  deck_name text not null check (length(trim(deck_name)) > 0),
  cards jsonb not null check (jsonb_typeof(cards) = 'array' and jsonb_array_length(cards) > 0),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  review_standard_version text not null,
  reviewer_qualification_basis text not null,
  reviewer_subject_scopes text[] not null default '{}',
  attestation_text text not null,
  approval_reason text not null check (length(trim(approval_reason)) > 0),
  status text not null default 'approved'
    check (status in ('approved', 'superseded', 'revoked')),
  approved_at timestamptz not null default now(),
  status_changed_at timestamptz,
  status_changed_by uuid references auth.users(id) on delete restrict,
  status_change_reason text,
  unique (deck_id, version)
);

alter table public.deck_review_requests
  drop constraint if exists deck_review_requests_snapshot_id_fkey;
alter table public.deck_review_requests
  add constraint deck_review_requests_snapshot_id_fkey
  foreign key (snapshot_id) references public.deck_snapshots(id) on delete restrict;

create table if not exists public.deck_review_audit_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid references public.deck_review_requests(id) on delete restrict,
  snapshot_id uuid references public.deck_snapshots(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete restrict,
  event_type text not null check (length(trim(event_type)) > 0),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.deck_review_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid references public.deck_review_requests(id) on delete restrict,
  snapshot_id uuid references public.deck_snapshots(id) on delete restrict,
  notification_type text not null,
  message text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists deck_review_requests_requester_idx
  on public.deck_review_requests (requester_id, submitted_at desc);
create index if not exists deck_review_requests_reviewer_idx
  on public.deck_review_requests (reviewer_id, status, submitted_at desc);
create index if not exists deck_review_requests_deck_idx
  on public.deck_review_requests (deck_id, submitted_at desc);
create unique index if not exists deck_review_requests_one_pending_per_deck_idx
  on public.deck_review_requests (deck_id)
  where status = 'pending_review';
create index if not exists deck_snapshots_deck_status_idx
  on public.deck_snapshots (deck_id, status, version desc);
create index if not exists deck_review_notifications_recipient_idx
  on public.deck_review_notifications (recipient_id, read_at, created_at desc);
create index if not exists deck_review_audit_request_idx
  on public.deck_review_audit_events (request_id, created_at desc);

-- Direct browser table access is intentionally denied. The RPC functions
-- below are the only authenticated entry points.
alter table public.deck_reviewers enable row level security;
alter table public.deck_review_requests enable row level security;
alter table public.deck_snapshots enable row level security;
alter table public.deck_review_audit_events enable row level security;
alter table public.deck_review_notifications enable row level security;

revoke all on public.deck_reviewers from anon, authenticated;
revoke all on public.deck_review_requests from anon, authenticated;
revoke all on public.deck_snapshots from anon, authenticated;
revoke all on public.deck_review_audit_events from anon, authenticated;
revoke all on public.deck_review_notifications from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Immutability guards
-- ---------------------------------------------------------------------------

create or replace function public.prevent_deck_snapshot_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Approved deck snapshots cannot be deleted through the application';
  end if;

  if old.status <> 'approved' then
    raise exception 'A superseded or revoked snapshot cannot be changed';
  end if;

  if new.status not in ('superseded', 'revoked') then
    raise exception 'An approved snapshot may only be superseded or revoked';
  end if;

  if new.id <> old.id
     or new.deck_id <> old.deck_id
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

drop trigger if exists deck_snapshots_immutable on public.deck_snapshots;
create trigger deck_snapshots_immutable
before update or delete on public.deck_snapshots
for each row execute function public.prevent_deck_snapshot_mutation();

create or replace function public.prevent_closed_review_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Deck review history cannot be deleted through the application';
  end if;

  if old.status <> 'pending_review' then
    raise exception 'A closed deck review request cannot be changed';
  end if;

  if new.status not in ('approved', 'rejected') then
    raise exception 'A pending review may only be approved or rejected';
  end if;

  if new.id <> old.id
     or new.deck_id <> old.deck_id
     or new.requester_id <> old.requester_id
     or new.reviewer_id <> old.reviewer_id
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

drop trigger if exists deck_review_requests_immutable on public.deck_review_requests;
create trigger deck_review_requests_immutable
before update or delete on public.deck_review_requests
for each row execute function public.prevent_closed_review_mutation();

create or replace function public.prevent_audit_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'Deck review audit events are append-only';
end;
$$;

drop trigger if exists deck_review_audit_append_only on public.deck_review_audit_events;
create trigger deck_review_audit_append_only
before update or delete on public.deck_review_audit_events
for each row execute function public.prevent_audit_mutation();

-- ---------------------------------------------------------------------------
-- Internal helpers (not executable by browser roles)
-- ---------------------------------------------------------------------------

create or replace function public.require_deck_review_consent()
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Sign in to use deck review' using errcode = '28000';
  end if;

  if not exists (
    select 1
    from public.user_consents
    where user_id = v_user_id
      and policy_version = '2026-12.1'
  ) then
    raise exception 'Accept the current Privacy Policy to use deck review'
      using errcode = '42501';
  end if;

  return v_user_id;
end;
$$;

create or replace function public.deck_review_request_json(p_request_id uuid)
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(r)
  from public.deck_review_requests r
  where r.id = p_request_id;
$$;

revoke all on function public.require_deck_review_consent() from public, anon, authenticated;
revoke all on function public.deck_review_request_json(uuid) from public, anon, authenticated;
revoke all on function public.prevent_deck_snapshot_mutation() from public, anon, authenticated;
revoke all on function public.prevent_closed_review_mutation() from public, anon, authenticated;
revoke all on function public.prevent_audit_mutation() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC: reviewer lookup and submission
-- ---------------------------------------------------------------------------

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
    select 1
    from jsonb_array_elements(p_cards) as card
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
    select 1 from public.decks
    where id = p_deck_id and user_id = v_user_id
  ) then
    raise exception 'Deck not found for this account' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.deck_reviewers
    where user_id = p_reviewer_id and is_active = true
  ) then
    raise exception 'Reviewer is not active or qualified';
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
    deck_name, cards, content_hash, review_standard_version
  ) values (
    p_deck_id, v_user_id, p_reviewer_id, p_previous_request_id,
    trim(p_deck_name), p_cards, p_content_hash, trim(p_review_standard_version)
  )
  returning id into v_request_id;

  insert into public.deck_review_audit_events (
    request_id, actor_id, event_type, details
  ) values (
    v_request_id, v_user_id, 'review_submitted',
    jsonb_build_object(
      'deck_id', p_deck_id,
      'reviewer_id', p_reviewer_id,
      'content_hash', p_content_hash,
      'previous_request_id', p_previous_request_id
    )
  );

  insert into public.deck_review_notifications (
    recipient_id, request_id, notification_type, message
  ) values (
    p_reviewer_id, v_request_id, 'review_assigned',
    'A deck was assigned to you for review: ' || trim(p_deck_name)
  );

  return public.deck_review_request_json(v_request_id);
exception
  when unique_violation then
    raise exception 'This deck already has a pending review';
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: queues and request detail
-- ---------------------------------------------------------------------------

create or replace function public.list_my_deck_review_requests()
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
  select coalesce(jsonb_agg(to_jsonb(r) order by r.submitted_at desc), '[]'::jsonb)
  into v_result
  from public.deck_review_requests r
  where r.requester_id = v_user_id;
  return v_result;
end;
$$;

create or replace function public.list_assigned_deck_review_requests()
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
  select coalesce(jsonb_agg(to_jsonb(r) order by r.submitted_at desc), '[]'::jsonb)
  into v_result
  from public.deck_review_requests r
  where r.reviewer_id = v_user_id;
  return v_result;
end;
$$;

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
    and (r.requester_id = v_user_id or r.reviewer_id = v_user_id);
  if v_result is null then
    raise exception 'Review request not found for this account' using errcode = '42501';
  end if;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: decision, snapshot creation, revocation
-- ---------------------------------------------------------------------------

create or replace function public.decide_deck_review(
  p_request_id uuid,
  p_decision text,
  p_reason_code text,
  p_reason text,
  p_attestation_text text,
  p_review_standard_version text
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
      'snapshot_version', v_version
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

  return public.deck_review_request_json(p_request_id);
end;
$$;

create or replace function public.revoke_deck_snapshot(
  p_snapshot_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_snapshot public.deck_snapshots%rowtype;
begin
  v_user_id := public.require_deck_review_consent();
  if length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Revocation reason is required';
  end if;

  select * into v_snapshot
  from public.deck_snapshots
  where id = p_snapshot_id
  for update;

  if not found or (v_snapshot.owner_id <> v_user_id and v_snapshot.reviewer_id <> v_user_id) then
    raise exception 'Snapshot not found for this account' using errcode = '42501';
  end if;
  if v_snapshot.status <> 'approved' then
    raise exception 'Only a currently approved snapshot can be revoked';
  end if;

  update public.deck_snapshots
  set status = 'revoked',
      status_changed_at = now(),
      status_changed_by = v_user_id,
      status_change_reason = trim(p_reason)
  where id = p_snapshot_id
  returning * into v_snapshot;

  insert into public.deck_review_audit_events (
    request_id, snapshot_id, actor_id, event_type, details
  ) values (
    v_snapshot.request_id, v_snapshot.id, v_user_id, 'snapshot_revoked',
    jsonb_build_object('reason', trim(p_reason), 'content_hash', v_snapshot.content_hash)
  );

  insert into public.deck_review_notifications (
    recipient_id, request_id, snapshot_id, notification_type, message
  )
  select distinct recipient_id, v_snapshot.request_id, v_snapshot.id,
         'snapshot_revoked', 'An approved deck snapshot was revoked: ' || v_snapshot.deck_name
  from (values (v_snapshot.owner_id), (v_snapshot.reviewer_id)) as recipients(recipient_id)
  where recipient_id <> v_user_id;

  return to_jsonb(v_snapshot);
end;
$$;

create or replace function public.get_approved_deck_snapshot(p_deck_id uuid)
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
  select to_jsonb(s) into v_result
  from public.deck_snapshots s
  where s.deck_id = p_deck_id
    and s.status = 'approved'
    and (s.owner_id = v_user_id or s.reviewer_id = v_user_id)
  order by s.version desc
  limit 1;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: notifications
-- ---------------------------------------------------------------------------

create or replace function public.list_my_deck_review_notifications()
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
  select coalesce(jsonb_agg(to_jsonb(n) order by n.created_at desc), '[]'::jsonb)
  into v_result
  from public.deck_review_notifications n
  where n.recipient_id = v_user_id;
  return v_result;
end;
$$;

create or replace function public.mark_deck_review_notification_read(
  p_notification_id uuid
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
  update public.deck_review_notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id
    and recipient_id = v_user_id
  returning to_jsonb(deck_review_notifications) into v_result;

  if v_result is null then
    raise exception 'Notification not found for this account' using errcode = '42501';
  end if;
  return v_result;
end;
$$;

-- Authenticated users may execute the RPC contract, never the helpers/tables.
revoke all on function public.list_assignable_deck_reviewers(text) from public, anon;
revoke all on function public.submit_deck_review(uuid, uuid, text, jsonb, text, text, uuid) from public, anon;
revoke all on function public.list_my_deck_review_requests() from public, anon;
revoke all on function public.list_assigned_deck_review_requests() from public, anon;
revoke all on function public.get_deck_review_request(uuid) from public, anon;
revoke all on function public.decide_deck_review(uuid, text, text, text, text, text) from public, anon;
revoke all on function public.revoke_deck_snapshot(uuid, text) from public, anon;
revoke all on function public.get_approved_deck_snapshot(uuid) from public, anon;
revoke all on function public.list_my_deck_review_notifications() from public, anon;
revoke all on function public.mark_deck_review_notification_read(uuid) from public, anon;

grant execute on function public.list_assignable_deck_reviewers(text) to authenticated;
grant execute on function public.submit_deck_review(uuid, uuid, text, jsonb, text, text, uuid) to authenticated;
grant execute on function public.list_my_deck_review_requests() to authenticated;
grant execute on function public.list_assigned_deck_review_requests() to authenticated;
grant execute on function public.get_deck_review_request(uuid) to authenticated;
grant execute on function public.decide_deck_review(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.revoke_deck_snapshot(uuid, text) to authenticated;
grant execute on function public.get_approved_deck_snapshot(uuid) to authenticated;
grant execute on function public.list_my_deck_review_notifications() to authenticated;
grant execute on function public.mark_deck_review_notification_read(uuid) to authenticated;

commit;

-- ---------------------------------------------------------------------------
-- Manual reviewer setup example (run separately after replacing values)
-- ---------------------------------------------------------------------------
-- insert into public.deck_reviewers (
--   user_id, display_name, qualification_basis, subject_scopes, is_active
-- ) values (
--   '00000000-0000-0000-0000-000000000000',
--   'Reviewer Name',
--   'Documented subject-matter qualification and review scope',
--   array['subject-scope'],
--   true
-- )
-- on conflict (user_id) do update
-- set display_name = excluded.display_name,
--     qualification_basis = excluded.qualification_basis,
--     subject_scopes = excluded.subject_scopes,
--     is_active = excluded.is_active,
--     updated_at = now();
--
-- Verification queries:
-- select table_name from information_schema.tables
-- where table_schema = 'public' and table_name like 'deck_review%'
-- order by table_name;
--
-- select routine_name from information_schema.routines
-- where routine_schema = 'public'
--   and routine_name like '%deck_review%'
-- order by routine_name;
