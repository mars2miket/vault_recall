-- Vault Recall: block self-review (separation of duties).
-- Run once in the Supabase SQL editor.

begin;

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
      and user_id <> v_user_id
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

  if p_reviewer_id = v_user_id then
    raise exception 'You cannot review your own deck' using errcode = '42501';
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

commit;
