# Performance, Stability & Security Notes

## 1. What Was Done
- **Phase 0**: Baseline snapshots saved to `scratch/baseline_counts_2026-12-15.json`, `scratch/baseline_policies_2026-12-15.json`, `scratch/mis_baseline_2026-12-15.json`.
- **Phase 1**:
  - Added `idx_leads_contact_persons_lead_id` + 48 missing FK covering indexes (`supabase/migrations/202612151248_fk_indexes.sql`).
  - Unscheduled broken duplicate cron job `4` (`whatsapp_recurring_broadcast_cron`, backup in `scratch/cron_backup_2026-12-15.sql`); kept job `5`.
  - Cleaned `374,560` old rows from `cron.job_run_details`, ran `VACUUM`, and scheduled nightly retention job (`jobid: 7`).
  - Frontend: parallelized `fetchAllRows` (concurrency 3 + 2 retries), owner-indexed `countWorkForUser`, memoized `getUserMisProfile`, cached `parseDateSafe`, cached `fetchMisUsers` (`mis_users_cache_v2`), deferred `ensurePreviousPeriodSnapshots()`, and added error banner + Retry on `MisDashboardPage`.
- **Phase 2**:
  - Added `planned_ts timestamp` + exception-safe `sync_planned_ts()` trigger + batched backfill + concurrent indexes on `checklist` & `delegation` (`supabase/migrations/202612151251_planned_ts.sql`, `202612151257_safe_sync_planned_ts.sql`).
  - Created logical backups `*_backup_20261215` for 7 tables, locked with `ENABLE ROW LEVEL SECURITY` + `REVOKE ALL FROM anon, authenticated`.
- **Phase 3**:
  - Created `public.mis_dashboard_stats(...)` v2 (using `planned_ts`) & `public.mis_user_items(...)` (`supabase/migrations/202612151253_mis_dashboard_stats_v2.sql`).
  - Created `public.mis_user_period_stats` + `public.refresh_mis_stats(...)` (`supabase/mis_perf_phase3.sql`).
- **Phase 4**:
  - Removed 6 unused tables from `supabase_realtime` (12 remain: `docs_*` ×8, `whatsapp_*` ×4).
  - Replaced dead `users` realtime channels in `RealtimeLogoutListener.jsx` with 60s visibility-aware polling + focus check; removed dead channels in `GlobalSettings.jsx`, `Setting.jsx`, `InventoryPage.jsx`, `OrderMasterSettingsView.jsx`.
- **Phase 5**:
  - Batched `saveBulkCommitments` into a single `.upsert(...)` and trimmed `fetchCommitmentHistory` `select("*")` columns.
- **Phase 6**:
  - Added `<link rel="preconnect">` for Supabase in `index.html` and `esbuild: { pure: ["console.log"] }` in `vite.config.js`.

## 2. Rollback
- **Frontend**: `git revert <commit>` on any individual phase commit.
- **Database**: Each migration in `supabase/migrations/` includes a `-- ROLLBACK:` section in comments.
- **Realtime publication**: `ALTER PUBLICATION supabase_realtime ADD TABLE ...` for the 6 dropped tables.

## 3. Pending Approvals
- **Phase 9 (Security)**: `74` tables have RLS ON, `65` have RLS OFF; `users` currently returns HTTP 200 with `password` column to the anon key. Needs decision on Supabase Auth vs custom JWT Edge Function before enabling strict RLS.
- **Junk files cleanup** (`inventory_system.zip`, `leads_system.zip`, etc.): awaiting approval before `git rm`.
