create table if not exists public.folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('deck','note')),
  name text not null check (char_length(trim(name)) between 1 and 80),
  parent_id uuid references public.folders(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  created_at timestamptz not null default now(),
  unique(user_id, name)
);
alter table public.decks add column if not exists folder_id uuid references public.folders(id) on delete set null;
alter table public.decks add column if not exists is_favorite boolean not null default false;
alter table public.decks add column if not exists archived_at timestamptz;
alter table public.notes add column if not exists folder_id uuid references public.folders(id) on delete set null;
alter table public.notes add column if not exists is_favorite boolean not null default false;
alter table public.notes add column if not exists archived_at timestamptz;
create table if not exists public.deck_tags (
  deck_id uuid not null references public.decks(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key(deck_id, tag_id)
);
create table if not exists public.note_tags (
  note_id uuid not null references public.notes(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key(note_id, tag_id)
);
alter table public.folders enable row level security;
alter table public.tags enable row level security;
alter table public.deck_tags enable row level security;
alter table public.note_tags enable row level security;
do $$
declare t text;
begin
  foreach t in array array['folders','tags','deck_tags','note_tags'] loop
    execute format('drop policy if exists "%s own rows" on public.%I', t, t);
    execute format('create policy "%s own rows" on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id)', t, t);
  end loop;
end $$;
