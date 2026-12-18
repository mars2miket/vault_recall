-- Public governance aggregates v3: panel metrics added; cached payload
-- readable on page open (no recompute), Refresh recomputes capped 10/day.
-- Returns aggregates only. No user ids, no content.
create table if not exists public.governance_aggregate_cache (
  id int primary key check (id = 1),
  payload jsonb,
  refreshed_at timestamptz,
  refresh_day date,
  refresh_count int not null default 0
);
alter table public.governance_aggregate_cache enable row level security;
revoke all on public.governance_aggregate_cache from public, anon, authenticated;
insert into public.governance_aggregate_cache (id) values (1)
on conflict (id) do nothing;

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

-- Read-only cached payload for page open: never recomputes, so the
-- Last refreshed stamp is server-persisted and identical for all visitors.
create or replace function public.get_cached_governance_aggregates()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select payload from public.governance_aggregate_cache where id = 1;
$$;

revoke all on function public.get_cached_governance_aggregates() from public;
grant execute on function public.get_cached_governance_aggregates() to anon, authenticated;
