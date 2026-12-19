-- First and last name are required on every profile.
-- Safe to re-run. Fails if any existing profile row has a blank name;
-- fix those rows first, then run again.
alter table public.profiles
  alter column first_name set not null,
  alter column last_name set not null;

alter table public.profiles
  drop constraint if exists profiles_name_required;
alter table public.profiles
  add constraint profiles_name_required
  check (length(trim(first_name)) > 0 and length(trim(last_name)) > 0);

-- Reviewer identity follows the name the user set on their own profile.
update public.deck_reviewers r
set display_name = trim(p.first_name || ' ' || p.last_name),
    updated_at = now()
from public.profiles p
where p.user_id = r.user_id
  and length(trim(p.first_name)) > 0
  and length(trim(p.last_name)) > 0
returning r.user_id, r.display_name;

-- Lets a signed-in reviewer sync their reviewer display name from
-- their own profile. deck_reviewers has no direct client access,
-- so this runs as definer and only ever touches the caller's row.
create or replace function public.sync_my_reviewer_name()
returns void
language sql
security definer
set search_path = public
as $$
  update public.deck_reviewers r
  set display_name = trim(p.first_name || ' ' || p.last_name),
      updated_at = now()
  from public.profiles p
  where p.user_id = auth.uid()
    and r.user_id = auth.uid()
    and length(trim(p.first_name)) > 0
    and length(trim(p.last_name)) > 0;
$$;
revoke all on function public.sync_my_reviewer_name() from public, anon;
grant execute on function public.sync_my_reviewer_name() to authenticated;
