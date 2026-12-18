-- AI deck-review panel, slice 1 (shadow-only). Run in Supabase SQL editor.
create table if not exists public.ai_review_rotation (
  id int primary key check (id = 1),
  next_index int not null default 0
);
insert into public.ai_review_rotation (id, next_index) values (1, 0)
on conflict (id) do nothing;

create table if not exists public.ai_deck_reviews (
  id uuid primary key default gen_random_uuid(),
  deck_id uuid,
  submitter_id uuid not null,
  reviewer_provider text not null check (reviewer_provider in ('gemini','groq','cloudflare')),
  reviewer_model text,
  status text not null default 'shadow' check (status in ('shadow','ai_consensus','pending_human','blocked_deterministic','decided','superseded')),
  source text not null default 'user' check (source in ('user','qbank')),
  content_hash text,
  rubric_version text not null default '2026-12.1',
  shadow_gap int,
  priority text check (priority in ('normal','high')),
  flag_reason text,
  flags jsonb not null default '[]'::jsonb,
  summary text,
  human_status text not null default 'pending',
  created_at timestamptz not null default now()
);

create table if not exists public.ai_deck_review_evaluations (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.ai_deck_reviews(id) on delete cascade,
  evaluator_provider text not null check (evaluator_provider in ('gemini','groq','cloudflare')),
  evaluator_model text,
  score int check (score between 0 and 100),
  verdict text,
  rationale text,
  created_at timestamptz not null default now()
);

alter table public.ai_review_rotation enable row level security;
alter table public.ai_deck_reviews enable row level security;
alter table public.ai_deck_review_evaluations enable row level security;
revoke all on public.ai_review_rotation, public.ai_deck_reviews,
  public.ai_deck_review_evaluations from public, anon, authenticated;
-- Service role (Edge Function) writes; no learner access in shadow slice.

create or replace function public.next_ai_reviewer()
returns text language plpgsql security definer set search_path = public as $$
declare idx int; providers text[] := array['gemini','groq','cloudflare'];
begin
  update public.ai_review_rotation
     set next_index = next_index + 1
   where id = 1
  returning next_index - 1 into idx;
  return providers[(idx % 3) + 1];
end $$;
revoke all on function public.next_ai_reviewer() from public, anon, authenticated;
