-- Vault Recall — review-flow fixes migration.
-- Run once in the Supabase SQL Editor AFTER review-queue-tracking.sql.
-- Safe to run with existing script-tag values in reviewer fields: this
-- migration cleans them first, then adds constraints so they cannot return.

begin;

-- 1. Clean existing invalid values.
-- Invalid qualification_basis becomes a plain placeholder (column is
-- required by the invite flow, so it is replaced, not nulled).
update public.deck_reviewers
set qualification_basis = 'Qualification basis needs to be re-entered.',
    updated_at = now()
where qualification_basis is null
   or char_length(qualification_basis) > 500
   or qualification_basis !~ '^[[:alnum:]][[:alnum:] .'',&()/-]*$';

-- Remove invalid subject_scopes entries; keep valid ones. A reviewer
-- left with no valid scope gets 'testing' so the row stays usable.
update public.deck_reviewers r
set subject_scopes = coalesce(
      (select array_agg(s) from unnest(r.subject_scopes) as s
        where s ~ '^[[:alnum:]][[:alnum:] .'',&()/-]{0,79}$'),
      array['testing']),
    updated_at = now()
where exists (
  select 1 from unnest(coalesce(r.subject_scopes, array[]::text[])) as s
  where s !~ '^[[:alnum:]][[:alnum:] .'',&()/-]{0,79}$'
) or r.subject_scopes is null or cardinality(r.subject_scopes) = 0;

-- Same cleanup for invite-tracking rows.
update public.reviewer_invites
set qualification_basis = 'Qualification basis needs to be re-entered.',
    updated_at = now()
where qualification_basis is not null
  and (char_length(qualification_basis) > 500
       or qualification_basis !~ '^[[:alnum:]][[:alnum:] .'',&()/-]*$');

update public.reviewer_invites
set subject_scope = 'testing', updated_at = now()
where subject_scope is not null
  and subject_scope !~ '^[[:alnum:]][[:alnum:] .'',&()/-]{0,79}$';

-- 2. Constraints (database backstop for client + Edge Function checks).
alter table public.deck_reviewers
  drop constraint if exists deck_reviewers_qualification_basis_safe;
alter table public.deck_reviewers
  add constraint deck_reviewers_qualification_basis_safe
  check (char_length(qualification_basis) between 1 and 500
     and qualification_basis ~ '^[[:alnum:]][[:alnum:] .'',&()/-]*$');

-- Array-element check needs a helper (check constraints cannot subquery).
create or replace function public.subject_scopes_are_safe(scopes text[])
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select scopes is not null
     and cardinality(scopes) > 0
     and not exists (
       select 1 from unnest(scopes) as s
       where s !~ '^[[:alnum:]][[:alnum:] .'',&()/-]{0,79}$'
     );
$$;

alter table public.deck_reviewers
  drop constraint if exists deck_reviewers_subject_scopes_safe;
alter table public.deck_reviewers
  add constraint deck_reviewers_subject_scopes_safe
  check (public.subject_scopes_are_safe(subject_scopes));

alter table public.reviewer_invites
  drop constraint if exists reviewer_invites_fields_safe;
alter table public.reviewer_invites
  add constraint reviewer_invites_fields_safe
  check (
    (subject_scope is null
      or subject_scope ~ '^[[:alnum:]][[:alnum:] .'',&()/-]{0,79}$')
    and (qualification_basis is null
      or (char_length(qualification_basis) between 1 and 500
          and qualification_basis ~ '^[[:alnum:]][[:alnum:] .'',&()/-]*$'))
  );

commit;
