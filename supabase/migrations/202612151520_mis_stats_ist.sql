-- ============================================================================
-- Phase 3: Fast Server-Side MIS Aggregation using planned_ts + Drill-down RPC
-- ============================================================================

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
SET search_path = public
AS $$
  WITH
  cl_raw AS (
    SELECT
      lower(trim(coalesce(name, ''))) AS owner_l,
      coalesce(division, '') AS div_val,
      coalesce(task_description, '') AS desc_val,
      coalesce(planned_ts, task_start_date, created_at)::date AS eff_date,
      planned_ts::date AS plan_day,
      submission_date::date AS sub_day,
      (
        submission_date IS NOT NULL
        OR lower(trim(coalesce(status, ''))) IN ('yes', 'done', 'approved')
        OR lower(trim(coalesce(status, ''))) LIKE '%done%'
        OR lower(trim(coalesce(status, ''))) LIKE '%completed%'
        OR lower(trim(coalesce(status, ''))) LIKE '%pending approval%'
        OR coalesce(admin_done, false) = true
      ) AS is_done
    FROM public.checklist
    WHERE (
      (planned_ts >= p_prev_start::timestamp AND planned_ts < (p_end + 1)::timestamp)
      OR (submission_date IS NULL AND planned_ts <= (now() AT TIME ZONE 'Asia/Kolkata'))
    )
  ),
  cl_dedup AS (
    SELECT DISTINCT ON (div_val, desc_val, owner_l, eff_date)
      owner_l,
      'checklist_task'::text AS sec_key,
      eff_date,
      is_done,
      (is_done AND sub_day IS NOT NULL AND plan_day IS NOT NULL AND sub_day > plan_day) AS is_late
    FROM cl_raw
    WHERE owner_l <> ''
      AND (p_users IS NULL OR owner_l = ANY(p_users))
    ORDER BY div_val, desc_val, owner_l, eff_date, is_done DESC
  ),
  del_rows AS (
    SELECT
      lower(trim(coalesce(name, ''))) AS owner_l,
      'checklist_delegation'::text AS sec_key,
      coalesce(planned_ts, task_start_date, created_at)::date AS eff_date,
      (
        submission_date IS NOT NULL
        OR lower(trim(coalesce(status, ''))) IN ('yes', 'done', 'approved')
        OR lower(trim(coalesce(status, ''))) LIKE '%done%'
        OR lower(trim(coalesce(status, ''))) LIKE '%completed%'
        OR coalesce(admin_done, false) = true
      ) AS is_done,
      (
        (submission_date IS NOT NULL OR lower(trim(coalesce(status, ''))) IN ('yes', 'done', 'approved'))
        AND submission_date IS NOT NULL
        AND planned_ts IS NOT NULL
        AND submission_date::date > planned_ts::date
      ) AS is_late
    FROM public.delegation
    WHERE (planned_ts IS NOT NULL OR task_start_date IS NOT NULL OR created_at IS NOT NULL)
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
    COUNT(*) FILTER (WHERE NOT is_done AND eff_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date) AS all_pending,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_prev_start AND p_prev_end) AS prev_target,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_prev_start AND p_prev_end AND is_done) AS prev_done,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_prev_start AND p_prev_end AND is_done AND is_late) AS prev_late,
    COUNT(*) FILTER (WHERE eff_date BETWEEN p_prev_start AND p_prev_end AND NOT is_done) AS prev_pending
  FROM all_task_rows
  GROUP BY owner_l, sec_key;
$$;

-- Drill-down RPC for UserDetailsModal
CREATE OR REPLACE FUNCTION public.mis_user_items(
  p_user text,
  p_start date,
  p_end date,
  p_section text DEFAULT 'checklist_task'
)
RETURNS TABLE (
  task_id bigint,
  task_description text,
  division text,
  planned_date text,
  submission_date timestamptz,
  status text,
  is_done boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    c.task_id,
    c.task_description,
    c.division,
    c.planned_date,
    c.submission_date,
    c.status,
    (c.submission_date IS NOT NULL OR lower(trim(coalesce(c.status, ''))) IN ('yes', 'done', 'approved')) AS is_done
  FROM public.checklist c
  WHERE p_section = 'checklist_task'
    AND lower(trim(coalesce(c.name, ''))) = lower(trim(p_user))
    AND (
      (c.planned_ts >= p_start::timestamp AND c.planned_ts < (p_end + 1)::timestamp)
      OR (c.submission_date IS NULL AND c.planned_ts <= (now() AT TIME ZONE 'Asia/Kolkata'))
    )
  ORDER BY c.planned_ts DESC NULLS LAST
  LIMIT 500;
$$;

-- ROLLBACK:
-- DROP FUNCTION IF EXISTS public.mis_user_items(text, date, date, text);
