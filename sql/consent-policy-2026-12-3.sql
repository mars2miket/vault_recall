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
      and policy_version = '2026-12.3'
  ) then
    raise exception 'Accept the current Privacy Policy to use deck review'
      using errcode = '42501';
  end if;

  return v_user_id;
end;
$$;

revoke all on function public.require_deck_review_consent() from public, anon, authenticated;
