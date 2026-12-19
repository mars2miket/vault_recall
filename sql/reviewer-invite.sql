-- Vault Recall — reviewer invite admins.
-- Run once in the Supabase SQL Editor. Safe to re-run.
--
-- Only accounts listed here can invite reviewers (checked again inside
-- the invite-reviewer Edge Function with the service role). The RPC
-- below only tells the UI whether to show the invite form.

begin;

create table if not exists public.reviewer_invite_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.reviewer_invite_admins enable row level security;
revoke all on public.reviewer_invite_admins from anon, authenticated;

-- Mike's two accounts.
insert into public.reviewer_invite_admins (user_id) values
  ('a822ccd6-9ea8-4987-b6d3-0509fc15764a'),
  ('ca86b1e2-35f8-4a85-a537-75710da6b35e')
on conflict (user_id) do nothing;

create or replace function public.is_reviewer_invite_admin()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1 from public.reviewer_invite_admins
    where user_id = auth.uid()
  );
$$;

revoke all on function public.is_reviewer_invite_admin() from public, anon;
grant execute on function public.is_reviewer_invite_admin() to authenticated;

commit;
