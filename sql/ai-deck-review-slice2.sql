-- AI deck-review slice 2. Run in Supabase SQL editor BEFORE deploying the
-- updated review-deck function / client. Safe to re-run.

-- Badge lookup key: deck title as submitted.
alter table public.ai_deck_reviews
  add column if not exists deck_title text;

-- Own latest AI review status per deck title. Returns status only:
-- never scores, flags, gap, or reviewer identity.
create or replace function public.get_my_ai_deck_review_statuses()
returns table (deck_title text, status text, priority text, created_at timestamptz)
language sql
security definer
set search_path = public, pg_temp
as $$
  select distinct on (r.deck_title)
    r.deck_title, r.status, r.priority, r.created_at
  from public.ai_deck_reviews r
  where r.submitter_id = auth.uid()
    and r.deck_title is not null
  order by r.deck_title, r.created_at desc;
$$;
revoke all on function public.get_my_ai_deck_review_statuses() from public, anon;
grant execute on function public.get_my_ai_deck_review_statuses() to authenticated;

-- Consent bump: policy 2026-12.4 discloses deck content going to three
-- independent AI providers for panel review.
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
      and policy_version = '2026-12.4'
  ) then
    raise exception 'Accept the current Privacy Policy to use deck review'
      using errcode = '42501';
  end if;

  return v_user_id;
end;
$$;
revoke all on function public.require_deck_review_consent() from public, anon, authenticated;
