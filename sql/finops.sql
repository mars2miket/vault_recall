-- FinOps guard (item 52): monthly token budget per AI provider.
-- Alert at 80% of budget, hard block at 100%. The budgets table is
-- the single source of truth: both Edge Functions read it before
-- calling a provider, and the public Usage tile reads it through
-- get_governance_aggregates below. Change a budget with one update:
--   update public.finops_budgets set monthly_token_budget = 2000000
--   where provider = 'gemini';
-- Defaults are starting guardrails, not provider quota claims;
-- tune them to the real plan limits in each provider console.
create table if not exists public.finops_budgets (
  provider text primary key check (provider in ('gemini', 'groq', 'cloudflare')),
  monthly_token_budget bigint not null check (monthly_token_budget > 0)
);
alter table public.finops_budgets enable row level security;
revoke all on public.finops_budgets from public, anon, authenticated;

insert into public.finops_budgets (provider, monthly_token_budget) values
  ('gemini', 1000000),
  ('groq', 1000000),
  ('cloudflare', 1000000)
on conflict (provider) do nothing;

-- One row per provider, month, and threshold crossed (80 or 100):
-- the admin notification record. Edge Functions insert with the
-- service role; the unique key makes repeat checks idempotent.
create table if not exists public.finops_alerts (
  id bigint generated always as identity primary key,
  provider text not null check (provider in ('gemini', 'groq', 'cloudflare')),
  month date not null,
  threshold int not null check (threshold in (80, 100)),
  pct numeric not null,
  created_at timestamptz not null default now(),
  unique (provider, month, threshold)
);
alter table public.finops_alerts enable row level security;
revoke all on public.finops_alerts from public, anon, authenticated;

-- Governance aggregates v4: v3 payload plus a finops block with
-- month-to-date tokens, budget, percent used, and status per
-- provider. Aggregates only. No user ids, no content.
create or replace function public.get_governance_aggregates()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cache public.governance_aggregate_cache%rowtype;
  v_payload jsonb;
begin
  -- Fast path: return today's capped cache without locking, so
  -- refreshes and bots cannot queue on the cache row.
  select * into v_cache from public.governance_aggregate_cache where id = 1;

  if v_cache.payload is not null
     and v_cache.refresh_day = current_date
     and v_cache.refresh_count >= 10 then
    return v_cache.payload;
  end if;

  -- Slow path: lock, then recheck in case another call filled
  -- today's cache while this call waited.
  select * into v_cache from public.governance_aggregate_cache where id = 1 for update;

  if v_cache.payload is not null
     and v_cache.refresh_day = current_date
     and v_cache.refresh_count >= 10 then
    return v_cache.payload;
  end if;

  select jsonb_build_object(
    'refreshedAt', now(),
    'providers', coalesce((
      select jsonb_object_agg(provider, jsonb_build_object(
        'calls', calls,
        'totalTokens', total_tokens,
        'avgLatencyMs', avg_latency
      ))
      from (
        select provider,
               count(*) as calls,
               coalesce(sum(total_tokens), 0) as total_tokens,
               coalesce(round(avg(latency_ms)), 0) as avg_latency
        from public.ai_usage_logs
        where provider in ('gemini', 'groq', 'cloudflare')
        group by provider
      ) p
    ), '{}'::jsonb),
    'finops', coalesce((
      select jsonb_object_agg(b.provider, jsonb_build_object(
        'monthTokens', coalesce(u.month_tokens, 0),
        'budgetTokens', b.monthly_token_budget,
        'pct', round(100.0 * coalesce(u.month_tokens, 0)
                     / b.monthly_token_budget, 1),
        'status', case
          when coalesce(u.month_tokens, 0) >= b.monthly_token_budget
            then 'blocked'
          when coalesce(u.month_tokens, 0) >= 0.8 * b.monthly_token_budget
            then 'alert'
          else 'ok'
        end
      ))
      from public.finops_budgets b
      left join (
        select provider, sum(total_tokens) as month_tokens
        from public.ai_usage_logs
        where created_at >= date_trunc('month', now())
        group by provider
      ) u on u.provider = b.provider
    ), '{}'::jsonb),
    'blockedScans', (select count(*) from public.content_security_scans where status = 'blocked'),
    'shadowCalls', (select count(*) from public.ai_shadow_evaluations),
    'shadowAgreement', (
      select round(avg(abs(score - groq_score))::numeric, 1)
      from public.ai_shadow_evaluations
      where groq_score is not null
    ),
    'panel', jsonb_build_object(
      'decksReviewed', (select count(*) from public.ai_deck_reviews
                        where status in ('shadow','ai_consensus','pending_human','decided')),
      'avgGap', (select round(avg(shadow_gap)::numeric, 1)
                 from public.ai_deck_reviews where shadow_gap is not null),
      'wideGap', (select count(*) from public.ai_deck_reviews
                  where shadow_gap > 25 or priority = 'high')
    )
  ) into v_payload;

  update public.governance_aggregate_cache
  set payload = v_payload,
      refreshed_at = now(),
      refresh_count = case when refresh_day = current_date then refresh_count + 1 else 1 end,
      refresh_day = current_date
  where id = 1;

  return v_payload;
end;
$$;

revoke all on function public.get_governance_aggregates() from public;
grant execute on function public.get_governance_aggregates() to anon, authenticated;
