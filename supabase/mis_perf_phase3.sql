-- ============================================================================
-- MIS Performance Optimization - Phase 3: Precomputed Stats Table & Cron
-- Idempotent migration (safe to re-run)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.mis_user_period_stats (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_lower text NOT NULL,
  period_type text NOT NULL,
  date_start date NOT NULL,
  date_end date NOT NULL,
  section_key text NOT NULL,
  target bigint NOT NULL DEFAULT 0,
  done bigint NOT NULL DEFAULT 0,
  late bigint NOT NULL DEFAULT 0,
  pending bigint NOT NULL DEFAULT 0,
  all_pending bigint NOT NULL DEFAULT 0,
  prev_target bigint NOT NULL DEFAULT 0,
  prev_done bigint NOT NULL DEFAULT 0,
  prev_late bigint NOT NULL DEFAULT 0,
  prev_pending bigint NOT NULL DEFAULT 0,
  computed_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mis_user_period_stats
  ON public.mis_user_period_stats (owner_lower, period_type, date_start, date_end, section_key);

ALTER TABLE public.mis_user_period_stats ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'mis_user_period_stats'
      AND policyname = 'mis_user_period_stats_read'
  ) THEN
    CREATE POLICY mis_user_period_stats_read
      ON public.mis_user_period_stats
      FOR SELECT
      USING (true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.refresh_mis_stats(
  p_period_type text DEFAULT 'weekly',
  p_start date DEFAULT NULL,
  p_end date DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_start date;
  v_end date;
  v_prev_start date;
  v_prev_end date;
  v_count integer := 0;
BEGIN
  IF p_start IS NOT NULL AND p_end IS NOT NULL THEN
    v_start := p_start;
    v_end := p_end;
  ELSIF p_period_type = 'monthly' THEN
    v_start := date_trunc('month', CURRENT_DATE)::date;
    v_end := (date_trunc('month', CURRENT_DATE) + interval '1 month - 1 day')::date;
  ELSE
    -- Weekly: Monday to Sunday
    v_start := date_trunc('week', CURRENT_DATE)::date;
    v_end := (v_start + interval '6 days')::date;
  END IF;

  IF p_period_type = 'monthly' THEN
    v_prev_start := (v_start - interval '1 month')::date;
    v_prev_end := (v_start - interval '1 day')::date;
  ELSE
    v_prev_start := (v_start - interval '7 days')::date;
    v_prev_end := (v_start - interval '1 day')::date;
  END IF;

  INSERT INTO public.mis_user_period_stats (
    owner_lower, period_type, date_start, date_end, section_key,
    target, done, late, pending, all_pending,
    prev_target, prev_done, prev_late, prev_pending, computed_at
  )
  SELECT
    s.owner_lower, p_period_type, v_start, v_end, s.section_key,
    s.target, s.done, s.late, s.pending, s.all_pending,
    s.prev_target, s.prev_done, s.prev_late, s.prev_pending, now()
  FROM public.mis_dashboard_stats(v_start, v_end, v_prev_start, v_prev_end) s
  ON CONFLICT (owner_lower, period_type, date_start, date_end, section_key)
  DO UPDATE SET
    target = EXCLUDED.target,
    done = EXCLUDED.done,
    late = EXCLUDED.late,
    pending = EXCLUDED.pending,
    all_pending = EXCLUDED.all_pending,
    prev_target = EXCLUDED.prev_target,
    prev_done = EXCLUDED.prev_done,
    prev_late = EXCLUDED.prev_late,
    prev_pending = EXCLUDED.prev_pending,
    computed_at = now();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
