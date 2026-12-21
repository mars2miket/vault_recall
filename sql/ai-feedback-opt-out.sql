-- Item 51: AI quiz feedback opt-out. Safe to rerun.
-- Run before deploying the updated analyze-test Edge Function and
-- before installing the client files (client falls back if missing,
-- but the setting cannot save until this column exists).
alter table public.profiles
  add column if not exists ai_feedback_opt_out boolean not null default false;

comment on column public.profiles.ai_feedback_opt_out is
  'When true, analyze-test refuses AI quiz feedback for this user (403 ai_feedback_opted_out).';
