create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null default '',
  last_name text not null default '',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles own row select" on public.profiles;
create policy "profiles own row select" on public.profiles
  for select using (auth.uid() = user_id);

drop policy if exists "profiles own row insert" on public.profiles;
create policy "profiles own row insert" on public.profiles
  for insert with check (auth.uid() = user_id);

drop policy if exists "profiles own row update" on public.profiles;
create policy "profiles own row update" on public.profiles
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
