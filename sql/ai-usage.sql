alter table public.ai_usage_logs
  add column if not exists provider text,
  add column if not exists model text,
  add column if not exists prompt_tokens integer not null default 0,
  add column if not exists completion_tokens integer not null default 0,
  add column if not exists total_tokens integer not null default 0,
  add column if not exists latency_ms integer,
  add column if not exists status text;

create index if not exists ai_usage_logs_user_created_idx
  on public.ai_usage_logs (user_id, created_at desc);
