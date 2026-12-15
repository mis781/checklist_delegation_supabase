-- ============================================================================
-- Phase 2: Add planned_ts (timestamp) + trigger on checklist & delegation
-- Original planned_date (text) is untouched.
-- ============================================================================

ALTER TABLE public.checklist ADD COLUMN IF NOT EXISTS planned_ts timestamp;
ALTER TABLE public.delegation ADD COLUMN IF NOT EXISTS planned_ts timestamp;

CREATE OR REPLACE FUNCTION public.sync_planned_ts()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.planned_date IS NULL OR trim(NEW.planned_date) = '' THEN
    NEW.planned_ts := NULL;
  ELSE
    NEW.planned_ts := trim(NEW.planned_date)::timestamp;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_checklist_sync_planned_ts ON public.checklist;
CREATE TRIGGER trg_checklist_sync_planned_ts
  BEFORE INSERT OR UPDATE OF planned_date ON public.checklist
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_planned_ts();

DROP TRIGGER IF EXISTS trg_delegation_sync_planned_ts ON public.delegation;
CREATE TRIGGER trg_delegation_sync_planned_ts
  BEFORE INSERT OR UPDATE OF planned_date ON public.delegation
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_planned_ts();

-- Run separately (outside transaction):
-- CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_checklist_planned_ts ON public.checklist(planned_ts);
-- CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_checklist_pending_planned_ts ON public.checklist(planned_ts) WHERE submission_date IS NULL;
-- CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_delegation_planned_ts ON public.delegation(planned_ts);

-- ROLLBACK:
-- DROP TRIGGER IF EXISTS trg_checklist_sync_planned_ts ON public.checklist;
-- DROP TRIGGER IF EXISTS trg_delegation_sync_planned_ts ON public.delegation;
-- DROP FUNCTION IF EXISTS public.sync_planned_ts();
-- DROP INDEX CONCURRENTLY IF EXISTS public.idx_checklist_planned_ts;
-- DROP INDEX CONCURRENTLY IF EXISTS public.idx_checklist_pending_planned_ts;
-- DROP INDEX CONCURRENTLY IF EXISTS public.idx_delegation_planned_ts;
-- ALTER TABLE public.checklist DROP COLUMN IF EXISTS planned_ts;
-- ALTER TABLE public.delegation DROP COLUMN IF EXISTS planned_ts;
