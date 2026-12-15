-- Vault Recall Privacy Policy Consent Gate
-- Step 1: create public.user_consents and own-row RLS policies.
-- Run this once in the Supabase SQL Editor.

create table if not exists public.user_consents (
  user_id uuid primary key references auth.users(id) on delete cascade,
  privacy_accepted_at timestamptz not null default now(),
  policy_version text not null check (policy_version <> '')
);

alter table public.user_consents enable row level security;

grant select, insert, update on public.user_consents to authenticated;
revoke all on public.user_consents from anon;

drop policy if exists "user_consents_select_own" on public.user_consents;
create policy "user_consents_select_own"
  on public.user_consents
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_consents_insert_own" on public.user_consents;
create policy "user_consents_insert_own"
  on public.user_consents
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_consents_update_own" on public.user_consents;
create policy "user_consents_update_own"
  on public.user_consents
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
