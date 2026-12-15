-- ============================================================================
-- MIS Performance Optimization - Phase 2: Indexes & Server-Side Aggregation RPC
-- Idempotent migration (safe to re-run)
-- ============================================================================

-- 1. Supporting indexes for fast filtering & aggregation
CREATE INDEX IF NOT EXISTS idx_checklist_owner_lower_planned
  ON public.checklist (lower(trim(coalesce(name, ''))), planned_date);

CREATE INDEX IF NOT EXISTS idx_checklist_pending_partial
  ON public.checklist (planned_date)
  WHERE submission_date IS NULL;

CREATE INDEX IF NOT EXISTS idx_checklist_division
  ON public.checklist (division);

CREATE INDEX IF NOT EXISTS idx_delegation_owner_lower_planned
  ON public.delegation (lower(trim(coalesce(name, ''))), planned_date);

CREATE INDEX IF NOT EXISTS idx_delegation_pending_partial
  ON public.delegation (planned_date)
  WHERE submission_date IS NULL;

CREATE INDEX IF NOT EXISTS idx_mis_commitments_period_dates
  ON public.mis_commitments (period_type, date_start DESC, user_name);

-- 2. Server-side aggregation RPC for task-based MIS sections
CREATE OR REPLACE FUNCTION public.mis_dashboard_stats(
  p_start date,
  p_end date,
  p_prev_start date,
  p_prev_end date,
  p_users text[] DEFAULT NULL,
  p_company text DEFAULT NULL
)
RETURNS TABLE (
  owner_lower text,
  section_key text,
  target bigint,
  done bigint,
  late bigint,
  pending bigint,
  all_pending bigint,
  prev_target bigint,
  prev_done bigint,
  prev_late bigint,
  prev_pending bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH
  -- Checklist with exact dedup key: (division, task_description, owner, planned_day)
  cl_raw AS (
    SELECT
      lower(trim(coalesce(name, ''))) AS owner_l,
      coalesce(division, '') AS div_val,
      coalesce(task_description, '') AS desc_val,
      coalesce(planned_date::date, task_start_date::date, created_at::date) AS eff_date,
      planned_date::date AS plan_day,
      submission_date::date AS sub_day,
      (
        submission_date IS NOT NULL
        OR lower(trim(coalesce(status, ''))) IN ('yes', 'done', 'approved')
        OR lower(trim(coalesce(status, ''))) LIKE '%done%'
        OR lower(trim(coalesce(status, ''))) LIKE '%completed%'
        OR lower(trim(coalesce(status, ''))) LIKE '%pending approval%'
        OR coalesce(admin_done, false) = true
      ) AS is_done,
      0 AS delay_mins
    FROM public.checklist
    WHERE (planned_date IS NOT NULL OR task_start_date IS NOT NULL OR created_at IS NOT NULL)
      AND (
        coalesce(planned_date::date, task_start_date::date, created_at::date) BETWEEN p_prev_start AND p_end
        OR (submission_date IS NULL AND coalesce(planned_date::date, task_start_date::date, created_at::date) <= CURRENT_DATE)
      )
  ),
  cl_dedup AS (
    SELECT DISTINCT ON (div_val, desc_val, owner_l, eff_date)
      owner_l,
      'checklist_task'::text AS sec_key,
      eff_date,
      is_done,
      (is_done AND (delay_mins > 0 OR (sub_day IS NOT NULL AND plan_day IS NOT NULL AND sub_day > plan_day))) AS is_late
    FROM cl_raw
    WHERE owner_l <> ''
      AND (p_users IS NULL OR owner_l = ANY(p_users))
    ORDER BY div_val, desc_val, owner_l, eff_date, is_done DESC
  ),
  del_rows AS (
    SELECT
      lower(trim(coalesce(name, ''))) AS owner_l,
      'checklist_delegation'::text AS sec_key,
      coalesce(planned_date::date, task_start_date::date, created_at::date) AS eff_date,
      (
        submission_date IS NOT NULL
        OR lower(trim(coalesce(status, ''))) IN ('yes', 'done', 'approved')
        OR lower(trim(coalesce(status, ''))) LIKE '%done%'
        OR lower(trim(coalesce(status, ''))) LIKE '%completed%'
        OR coalesce(admin_done, false) = true
      ) AS is_done,
      (
        (submission_date IS NOT NULL OR lower(trim(coalesce(status, ''))) IN ('yes', 'done', 'approved'))
        AND (0 > 0 OR (submission_date IS NOT NULL AND planned_date IS NOT NULL AND submission_date::date > planned_date::date))
      ) AS is_late
    FROM public.delegation
    WHERE (planned_date IS NOT NULL OR task_start_date IS NOT NULL OR created_at IS NOT NULL)
      AND (p_users IS NULL OR lower(trim(coalesce(name, ''))) = ANY(p_users))
  ),
  all_task_rows AS (
    SELECT * FROM cl_dedup
    UNION ALL
    SELECT * FROM del_rows WHERE owner_l <> ''
  )
  SELECT
    owner_l AS owner_lower,
    sec_key AS section_key,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_start AND p_end) AS target,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_start AND p_end AND is_done) AS done,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_start AND p_end AND is_done AND is_late) AS late,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_start AND p_end AND NOT is_done) AS pending,
    COUNT(*) FILTER (WHERE NOT is_done AND eff_date <= CURRENT_DATE) AS all_pending,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_prev_start AND p_prev_end) AS prev_target,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_prev_start AND p_prev_end AND is_done) AS prev_done,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_prev_start AND p_prev_end AND is_done AND is_late) AS prev_late,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_prev_start AND p_prev_end AND NOT is_done) AS prev_pending
  FROM all_task_rows
  GROUP BY owner_l, sec_key;
$$;
