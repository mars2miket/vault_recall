-- Privacy policy change email notification.
-- One notification run per policy version; one delivery row per
-- recipient per version. The unique keys are the duplicate guard:
-- a completed version cannot be sent again, and a resumed partial
-- run skips recipients already marked sent.
-- Tables are service-role only (Edge Function). Admins read status
-- through the RPC below; nobody else can read recipient data.
create table if not exists public.privacy_policy_notifications (
  policy_version text primary key,
  status text not null default 'sending'
    check (status in ('sending', 'completed', 'partial')),
  recipient_count int not null default 0,
  sent_count int not null default 0,
  failed_count int not null default 0,
  triggered_by uuid,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.privacy_policy_notifications enable row level security;
revoke all on public.privacy_policy_notifications from public, anon, authenticated;

create table if not exists public.privacy_policy_deliveries (
  policy_version text not null
    references public.privacy_policy_notifications (policy_version),
  user_id uuid not null,
  email text not null,
  status text not null check (status in ('sent', 'failed')),
  error text,
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (policy_version, user_id)
);
alter table public.privacy_policy_deliveries enable row level security;
revoke all on public.privacy_policy_deliveries from public, anon, authenticated;

-- Admin-only status for the Admin actions screen. Returns the most
-- recent notification run, or null if none has run yet.
create or replace function public.get_privacy_policy_notification_status()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.privacy_policy_notifications%rowtype;
begin
  if auth.uid() is null or not exists (
    select 1 from public.reviewer_invite_admins
    where user_id = auth.uid()
  ) then
    raise exception 'Only an administrator can view privacy notification status.';
  end if;

  select * into v_row
  from public.privacy_policy_notifications
  order by started_at desc
  limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'policyVersion', v_row.policy_version,
    'status', v_row.status,
    'recipientCount', v_row.recipient_count,
    'sentCount', v_row.sent_count,
    'failedCount', v_row.failed_count,
    'startedAt', v_row.started_at,
    'completedAt', v_row.completed_at
  );
end;
$$;

revoke all on function public.get_privacy_policy_notification_status() from public, anon;
grant execute on function public.get_privacy_policy_notification_status() to authenticated;
