create table if not exists public.content_security_scans(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 source text not null, risk_score int not null check(risk_score between 0 and 100),
 highest_severity text not null, status text not null check(status in('clean','flagged','blocked')),
 findings jsonb not null default '[]'::jsonb, created_at timestamptz not null default now());
create table if not exists public.ai_shadow_evaluations(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 provider text not null, model text not null, score int not null check(score between 0 and 100),
 verdict text not null check(verdict in('supported','mixed','unsupported')),
 root_cause_tags jsonb not null default '[]'::jsonb, rationale text, suggested_fix text,
 groq_score int, human_status text not null default 'pending' check(human_status in('pending','accepted','rejected')),
 created_at timestamptz not null default now());
alter table public.content_security_scans enable row level security;
alter table public.ai_shadow_evaluations enable row level security;
revoke all on public.content_security_scans,public.ai_shadow_evaluations from anon,authenticated;
create index if not exists content_security_scans_user_created_idx on public.content_security_scans(user_id,created_at desc);
create index if not exists ai_shadow_evaluations_user_created_idx on public.ai_shadow_evaluations(user_id,created_at desc);
