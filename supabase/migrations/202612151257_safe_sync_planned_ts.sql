-- ============================================================================
-- Urgent Fix 5: Make sync_planned_ts() exception-safe so malformed planned_date
-- never blocks INSERT/UPDATE of a task.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.sync_planned_ts()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.planned_date IS NULL OR trim(NEW.planned_date) = '' THEN
    NEW.planned_ts := NULL;
  ELSE
    BEGIN
      NEW.planned_ts := trim(NEW.planned_date)::timestamp;
    EXCEPTION WHEN others THEN
      NEW.planned_ts := NULL;
    END;
  END IF;
  RETURN NEW;
END;
$$;

-- ROLLBACK:
-- CREATE OR REPLACE FUNCTION public.sync_planned_ts() RETURNS trigger LANGUAGE plpgsql AS $$
-- BEGIN
--   IF NEW.planned_date IS NULL OR trim(NEW.planned_date) = '' THEN NEW.planned_ts := NULL;
--   ELSE NEW.planned_ts := trim(NEW.planned_date)::timestamp; END IF;
--   RETURN NEW;
-- END; $$;
