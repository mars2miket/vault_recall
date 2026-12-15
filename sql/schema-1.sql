-- ============================================================================
-- VAULT RECALL: POSTGRESQL SCHEMA, SECURITY (RLS) & ANTI-ABUSE QUOTAS
-- Run this entire script inside Supabase Dashboard > SQL Editor > New Query
-- ============================================================================

-- 1. CREATE TABLES
-- ----------------------------------------------------------------------------

-- Decks (formerly "lists", including '__DEFAULT_LIST__' and '__MISSED_QUESTIONS__')
CREATE TABLE public.decks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

-- Deck Rows (Two-column pairs { a, b } inside a deck)
CREATE TABLE public.list_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list_id uuid NOT NULL REFERENCES public.decks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  a text NOT NULL DEFAULT '' CHECK (char_length(a) <= 2000),
  b text NOT NULL DEFAULT '' CHECK (char_length(b) <= 2000),
  row_order int NOT NULL DEFAULT 0
);

-- Notes (Standalone notes from the Notes tab)
CREATE TABLE public.notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  content text NOT NULL DEFAULT '' CHECK (char_length(content) <= 20000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, title)
);

-- Test Results (Structured exam history for analytics.js)
CREATE TABLE public.test_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  test_title text NOT NULL CHECK (char_length(test_title) BETWEEN 1 AND 200),
  test_mode text NOT NULL CHECK (char_length(test_mode) BETWEEN 1 AND 100),
  correct_count int NOT NULL CHECK (correct_count >= 0),
  total_questions int NOT NULL CHECK (total_questions > 0 AND correct_count <= total_questions),
  score_pct numeric(5,2) NOT NULL CHECK (score_pct BETWEEN 0 AND 100),
  missed_items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(missed_items) = 'array'
    AND octet_length(missed_items::text) <= 50000
  ),
  taken_at timestamptz NOT NULL DEFAULT now()
);


-- Performance Indexes for Foreign Keys & User Lookups
CREATE INDEX idx_decks_user ON public.decks(user_id);
CREATE INDEX idx_list_rows_list ON public.list_rows(list_id);
CREATE INDEX idx_list_rows_user ON public.list_rows(user_id);
CREATE INDEX idx_notes_user ON public.notes(user_id);
CREATE INDEX idx_test_results_user ON public.test_results(user_id);


-- 2. ENABLE ZERO-TRUST ROW-LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------

ALTER TABLE public.decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.list_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_results ENABLE ROW LEVEL SECURITY;

-- Decks Policies
CREATE POLICY "Users select own decks" ON public.decks FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users insert own decks" ON public.decks FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own decks" ON public.decks FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users delete own decks" ON public.decks FOR DELETE USING (auth.uid() = user_id);

-- List Rows Policies
CREATE POLICY "Users select own rows" ON public.list_rows FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users insert own rows" ON public.list_rows FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own rows" ON public.list_rows FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users delete own rows" ON public.list_rows FOR DELETE USING (auth.uid() = user_id);

-- Notes Policies
CREATE POLICY "Users select own notes" ON public.notes FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users insert own notes" ON public.notes FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own notes" ON public.notes FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users delete own notes" ON public.notes FOR DELETE USING (auth.uid() = user_id);

-- Test Results Policies
CREATE POLICY "Users select own results" ON public.test_results FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users insert own results" ON public.test_results FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own results" ON public.test_results FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users delete own results" ON public.test_results FOR DELETE USING (auth.uid() = user_id);


-- 3. STORAGE QUOTA TRIGGERS (PROTECTS 500 MB FREE TIER)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_user_quota()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_count int;
  max_allowed int := TG_ARGV[0]::int;
BEGIN
  EXECUTE format('SELECT count(*) FROM %I.%I WHERE user_id = $1', TG_TABLE_SCHEMA, TG_TABLE_NAME)
    INTO current_count
    USING NEW.user_id;

  IF current_count >= max_allowed THEN
    RAISE EXCEPTION 'Storage quota exceeded for % (max % rows allowed)', TG_TABLE_NAME, max_allowed;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_quota_decks
  BEFORE INSERT ON public.decks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_user_quota('100');

CREATE TRIGGER trg_quota_list_rows
  BEFORE INSERT ON public.list_rows
  FOR EACH ROW EXECUTE FUNCTION public.enforce_user_quota('5000');

CREATE TRIGGER trg_quota_notes
  BEFORE INSERT ON public.notes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_user_quota('200');

CREATE TRIGGER trg_quota_test_results
  BEFORE INSERT ON public.test_results
  FOR EACH ROW EXECUTE FUNCTION public.enforce_user_quota('1000');