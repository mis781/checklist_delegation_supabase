import supabase from "../../../SupabaseClient";
import { DEFAULT_ENTERPRISE_SYSTEMS } from "../constants/misDefaults";
import { isAdminOrSuperAdmin } from "../../../utils/roleUtils";
import {
  parseDateSafe,
  startOfDayMs,
  endOfDayMs,
  formatLocalDateYmd,
  fetchAllMisWorkItems,
  fetchStageOnlyMisWorkItems,
  countWorkForUser,
  getUserMisProfile,
} from "./misWorkEngine";

export { parseDateSafe };

const MIS_LOCAL_STORAGE_KEY = "botivate_mis_commitments_v1";
const MIS_SNAPSHOTS_STORAGE_KEY = "botivate_mis_snapshots_v1";
const MIS_AUTOSUBMIT_STORAGE_KEY = "botivate_mis_autosubmit_v1";

/**
 * Roles with full MIS visibility across all employees (Section 5).
 */
export function hasFullMisAccess(role = "", username = "") {
  const r = String(role || "").trim().toLowerCase();
  return r === "company" || isAdminOrSuperAdmin(r, username);
}

/**
 * Period kind helper (Section 4.2): > 8 days is treated as monthly.
 */
export function detectPeriodKind(startDate, endDate) {
  const s = parseDateSafe(startDate);
  const e = parseDateSafe(endDate);
  if (!s || !e) return "weekly";
  const days = Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return days > 8 ? "monthly" : "weekly";
}

/**
 * Returns the previous closed period range (Monday-Saturday for weekly, 1st-last day for monthly).
 */
export function getClosedPreviousPeriodRange(periodType = "weekly") {
  const now = new Date();
  if (String(periodType).toLowerCase() === "monthly") {
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    return {
      periodType: "monthly",
      startDate: formatLocalDateYmd(first),
      endDate: formatLocalDateYmd(last),
    };
  }
  const day = now.getDay(); // 0 = Sun
  const diffToThisMonday = day === 0 ? -6 : 1 - day;
  const prevMonday = new Date(now);
  prevMonday.setDate(now.getDate() + diffToThisMonday - 7);
  const prevSaturday = new Date(prevMonday);
  prevSaturday.setDate(prevMonday.getDate() + 5);
  return {
    periodType: "weekly",
    startDate: formatLocalDateYmd(prevMonday),
    endDate: formatLocalDateYmd(prevSaturday),
  };
}

/**
 * Fetch active users from users master table
 */
const MIS_USERS_CACHE_TTL_MS = 300_000;
let _misUsersCache = null; // { ts, data }
let _misUsersInFlight = null;

export async function fetchMisUsers() {
  if (_misUsersCache && Date.now() - _misUsersCache.ts < MIS_USERS_CACHE_TTL_MS) {
    return _misUsersCache.data;
  }
  try {
    const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("mis_users_cache_v2") : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.ts && Date.now() - parsed.ts < MIS_USERS_CACHE_TTL_MS && Array.isArray(parsed.data)) {
        _misUsersCache = parsed;
        return parsed.data;
      }
    }
  } catch {
    // ignore storage errors
  }
  if (_misUsersInFlight) return _misUsersInFlight;

  _misUsersInFlight = (async () => {
    try {
      const { data, error } = await supabase
        .from("users")
        .select('id,user_name,email_id,role,department,division,page_access,status,employee_id,"Designation",profile_image,reported_by,number,location')
        .not("user_name", "is", null)
        .neq("user_name", "");

      if (error) {
        console.warn("Error fetching users for MIS:", error);
        return [];
      }

      const activeUsers = (data || []).filter(
        (u) => String(u.status || "active").toLowerCase() !== "inactive",
      );

      const map = new Map();
      activeUsers.forEach((u) => {
        const name = (u.user_name || "").trim();
        if (name && !map.has(name.toLowerCase())) {
          map.set(name.toLowerCase(), {
            ...u,
            user_name: name,
            designation: u.Designation || u.designation || u.role || "Employee",
            company: u.division || u.company || "Botivate",
            department: u.department || "General",
          });
        }
      });

      const sorted = Array.from(map.values()).sort((a, b) =>
        a.user_name.localeCompare(b.user_name),
      );
      _misUsersCache = { ts: Date.now(), data: sorted };
      try {
        if (typeof sessionStorage !== "undefined") {
          sessionStorage.setItem("mis_users_cache_v2", JSON.stringify(_misUsersCache));
        }
      } catch {
        // ignore storage errors
      }
      return sorted;
    } catch (err) {
      console.error("fetchMisUsers unexpected error:", err);
      return [];
    } finally {
      _misUsersInFlight = null;
    }
  })();

  return _misUsersInFlight;
}

export function getLocalCommitments() {
  if (typeof window === "undefined" || !window.localStorage) return [];
  try {
    const raw = localStorage.getItem(MIS_LOCAL_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveLocalCommitments(records) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    localStorage.setItem(MIS_LOCAL_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore storage quota errors
  }
}

function getLocalSnapshots() {
  if (typeof window === "undefined" || !window.localStorage) return [];
  try {
    const raw = localStorage.getItem(MIS_SNAPSHOTS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLocalSnapshots(records) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    localStorage.setItem(MIS_SNAPSHOTS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Returns previous period bounds (7 days prior for weekly, prev month for monthly)
 */
export function getPreviousPeriodRange(startDate, endDate, periodType = "weekly") {
  const startD = parseDateSafe(startDate) || new Date();
  const endD = parseDateSafe(endDate) || new Date();

  if (periodType === "weekly") {
    const prevStart = new Date(
      startD.getFullYear(),
      startD.getMonth(),
      startD.getDate() - 7,
    );
    const prevEnd = new Date(
      endD.getFullYear(),
      endD.getMonth(),
      endD.getDate() - 7,
    );
    return {
      startDate: formatLocalDateYmd(prevStart),
      endDate: formatLocalDateYmd(prevEnd),
      startMs: startOfDayMs(prevStart),
      endMs: endOfDayMs(prevEnd),
    };
  }
  const prevMonthEnd = new Date(startD.getFullYear(), startD.getMonth(), 0);
  const prevMonthStart = new Date(
    prevMonthEnd.getFullYear(),
    prevMonthEnd.getMonth(),
    1,
  );
  return {
    startDate: formatLocalDateYmd(prevMonthStart),
    endDate: formatLocalDateYmd(prevMonthEnd),
    startMs: startOfDayMs(prevMonthStart),
    endMs: endOfDayMs(prevMonthEnd),
  };
}

export function getDefaultRoleCommitment(u, allPending = 0, target = 0) {
  const dept = String(u.department || "").toLowerCase();
  const desig = String(u.designation || "").toLowerCase();

  if (allPending > 15) {
    return `Prioritize clearing backlog of ${allPending} overdue tasks and avoid new delays`;
  }
  if (allPending > 0) {
    return `Resolve ${allPending} pending items and adhere to 100% daily checklist submission`;
  }
  if (dept.includes("sales") || dept.includes("lead") || desig.includes("sales")) {
    return "Speed up quotation turnaround and follow up high-priority client leads";
  }
  if (dept.includes("purchase") || dept.includes("procurement")) {
    return "Close vendor RFQ comparisons and expedite outstanding purchase indents";
  }
  if (dept.includes("account") || dept.includes("finance")) {
    return "Complete daily ledger reconciliations and verify supplier payments on schedule";
  }
  if (dept.includes("maintenance") || dept.includes("repair")) {
    return "Execute preventive maintenance tasks strictly on schedule within TAT";
  }
  if (dept.includes("dispatch") || dept.includes("logistic") || dept.includes("order")) {
    return "Ensure 100% on-time dispatch validation and transporter coordination";
  }
  if (dept.includes("hr") || dept.includes("admin")) {
    return "Track team task compliance, attendance logs, and resolve blockers daily";
  }
  if (target > 0) {
    return `Maintain 100% on-time delivery across scheduled ${target} tasks`;
  }
  return "Clear scheduled operational tasks and support department commitments on time";
}

function commitmentKey(r) {
  return `${String(r.user_name || "").trim().toLowerCase()}:::${String(r.date_start || "").split("T")[0]}:::${String(r.date_end || "").split("T")[0]}:::${String(r.period_type || "weekly").toLowerCase()}`;
}

/**
 * Fetch commitments history with optional filters and role scoping
 */
export async function fetchCommitmentHistory({
  startDate = null,
  endDate = null,
  userName = "all",
  department = "all",
  periodType = "all",
  searchQuery = "",
  page = null,
  limit = null,
} = {}) {
  const isPaginated = typeof page === "number" && typeof limit === "number";
  const loggedUser = localStorage.getItem("user-name") || "";
  const loggedRole = localStorage.getItem("role") || "";
  const fullAccess = hasFullMisAccess(loggedRole, loggedUser);

  let records = [];
  try {
    let query = supabase
      .from("mis_commitments")
      .select("id,user_name,department,period_type,date_start,date_end,planned_not_done,planned_late,commitment_text,source,updated_at,created_at")
      .order("date_start", { ascending: false });

    if (isPaginated) {
      const from = (page - 1) * limit;
      query = query.range(from, from + limit - 1);
    }

    if (startDate) query = query.gte("date_start", startDate);
    if (endDate) query = query.lte("date_end", endDate);
    if (!fullAccess && loggedUser) {
      query = query.eq("user_name", loggedUser);
    } else if (userName && userName !== "all") {
      query = query.eq("user_name", userName);
    }
    if (department && department !== "all") {
      query = query.eq("department", department);
    }
    if (periodType && periodType !== "all") {
      query = query.eq("period_type", periodType);
    }

    const { data, error } = await query;
    if (!error && Array.isArray(data)) {
      records = data;
    }
  } catch (err) {
    console.warn("fetchCommitmentHistory Supabase note:", err?.message || err);
  }

  // Merge localStorage cache; MANUAL always beats AUTO for same key
  const localList = getLocalCommitments();
  const map = new Map();
  const mergeRecord = (r) => {
    const k = commitmentKey(r);
    const existing = map.get(k);
    if (!existing) {
      map.set(k, r);
      return;
    }
    const rSrc = String(r.source || "MANUAL").toUpperCase();
    const eSrc = String(existing.source || "MANUAL").toUpperCase();
    if (rSrc === "MANUAL" && eSrc === "AUTO") {
      map.set(k, r);
    }
  };
  records.forEach(mergeRecord);
  localList.forEach(mergeRecord);
  records = Array.from(map.values());

  if (!fullAccess && loggedUser) {
    const targetLower = loggedUser.trim().toLowerCase();
    records = records.filter(
      (r) => String(r.user_name || "").trim().toLowerCase() === targetLower,
    );
  }

  if (startDate) {
    records = records.filter((r) => String(r.date_start).split("T")[0] >= startDate);
  }
  if (endDate) {
    records = records.filter((r) => String(r.date_end).split("T")[0] <= endDate);
  }
  if (userName && userName !== "all") {
    records = records.filter((r) => r.user_name === userName);
  }
  if (department && department !== "all") {
    records = records.filter((r) => r.department === department);
  }
  if (periodType && periodType !== "all") {
    records = records.filter(
      (r) =>
        String(r.period_type || "weekly").toLowerCase() ===
        String(periodType).toLowerCase(),
    );
  }
  if (searchQuery && searchQuery.trim()) {
    const q = searchQuery.toLowerCase().trim();
    records = records.filter(
      (r) =>
        r.user_name?.toLowerCase().includes(q) ||
        r.department?.toLowerCase().includes(q) ||
        r.company?.toLowerCase().includes(q) ||
        r.commitment?.toLowerCase().includes(q) ||
        r.designation?.toLowerCase().includes(q),
    );
  }

  return records.sort((a, b) =>
    String(b.date_start || "").localeCompare(String(a.date_start || "")),
  );
}

/**
 * Save or upsert a single commitment record.
 * Section 4.3 rule: Manual always wins — saving MANUAL replaces any AUTO row for that period.
 */
export async function saveMisCommitment(record) {
  try {
    const source = String(record.source || "MANUAL").toUpperCase();
    const periodType = String(
      record.period_type ||
        detectPeriodKind(record.date_start, record.date_end) ||
        "weekly",
    ).toLowerCase();

    const payload = {
      period_type: periodType,
      date_start: String(record.date_start).split("T")[0],
      date_end: String(record.date_end).split("T")[0],
      user_name: record.user_name,
      company: record.company || "Botivate",
      department: record.department || "General",
      designation: record.designation || "Employee",
      target: Number(record.target) || 0,
      actual_work_done:
        Number(record.actual_work_done ?? record.actualWorkDone) || 0,
      percent_done: Number(record.percent_done ?? record.percentDone) || 0,
      percent_done_on_time:
        Number(record.percent_done_on_time ?? record.percentDoneOnTime) || 0,
      percent_not_done:
        Number(
          record.percent_not_done ??
            record.plannedPercentNotDone ??
            record.nextPlannedPercentNotDone ??
            record.currentPercentNotDone,
        ) || 0,
      percent_not_done_on_time:
        Number(
          record.percent_not_done_on_time ??
            record.plannedPercentNotDoneOnTime ??
            record.nextPlannedPercentNotDoneOnTime ??
            record.currentPercentNotDoneOnTime,
        ) || 0,
      total_work_done:
        Number(record.total_work_done ?? record.totalWorkDone) || 0,
      pending: Number(record.pending) || 0,
      all_pending: Number(record.all_pending ?? record.allPending) || 0,
      score: record.score || "Positive (+)",
      commitment: record.commitment || "",
      status: record.status || "pending",
      remarks: record.remarks || "",
      source,
      recorded_by:
        record.recorded_by || localStorage.getItem("user-name") || "Admin",
      updated_at: new Date().toISOString(),
    };

    // 1. Local cache update with manual-always-wins guard
    const localList = getLocalCommitments();
    const key = commitmentKey(payload);
    const idx = localList.findIndex((c) => commitmentKey(c) === key);
    if (idx >= 0) {
      const existingSrc = String(localList[idx].source || "MANUAL").toUpperCase();
      if (source === "AUTO" && existingSrc === "MANUAL") {
        return { data: localList[idx], error: null, skippedManual: true };
      }
      localList[idx] = { ...localList[idx], ...payload };
    } else {
      localList.unshift({
        id: record.id || `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        ...payload,
      });
    }
    saveLocalCommitments(localList);

    // 2. Supabase upsert (try with source column, fallback without if schema lacks it)
    let supabaseData = null;
    try {
      const { data, error } = await supabase
        .from("mis_commitments")
        .upsert(payload, {
          onConflict: "user_name,date_start,date_end,period_type",
        })
        .select()
        .maybeSingle();

      if (error && /column .*source.* does not exist/i.test(error.message || "")) {
        const legacyPayload = { ...payload };
        delete legacyPayload.source;
        const retry = await supabase
          .from("mis_commitments")
          .upsert(legacyPayload, {
            onConflict: "user_name,date_start,date_end,period_type",
          })
          .select()
          .maybeSingle();
        if (!retry.error && retry.data) supabaseData = retry.data;
      } else if (!error && data) {
        supabaseData = data;
      }
    } catch (sbErr) {
      console.warn("Supabase saveMisCommitment note:", sbErr?.message || sbErr);
    }

    return { data: supabaseData || payload, error: null };
  } catch (err) {
    console.error("saveMisCommitment unexpected error:", err);
    return { data: null, error: err };
  }
}

/**
 * Bulk save commitments (Section 4.2: split per company/tenant when needed, freeze on-screen numbers).
 */
export async function saveBulkCommitments(
  records = [],
  defaultDates = {},
  source = "MANUAL",
) {
  if (!records.length) return { success: true, count: 0 };
  try {
    const normalized = records.map((r) => ({
      user_name: r.user_name,
      department: r.department || "General",
      date_start: String(r.date_start || defaultDates.startDate || "").split("T")[0],
      date_end: String(r.date_end || defaultDates.endDate || "").split("T")[0],
      period_type: r.period_type || defaultDates.periodType || "weekly",
      planned_not_done: Number(r.planned_not_done ?? 0),
      planned_late: Number(r.planned_late ?? 0),
      commitment_text: r.commitment_text || "",
      source: r.source || source,
      updated_at: new Date().toISOString(),
    }));

    // Merge into localStorage respecting MANUAL-beats-AUTO
    const localList = getLocalCommitments();
    const localMap = new Map(localList.map((c) => [commitmentKey(c), c]));
    const toUpsert = [];
    for (const item of normalized) {
      const k = commitmentKey(item);
      const existing = localMap.get(k);
      if (existing && existing.source === "MANUAL" && item.source === "AUTO") {
        continue;
      }
      localMap.set(k, { ...existing, ...item, id: existing?.id || `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` });
      toUpsert.push(item);
    }
    saveLocalCommitments(Array.from(localMap.values()));

    if (toUpsert.length > 0) {
      const { error } = await supabase
        .from("mis_commitments")
        .upsert(toUpsert, { onConflict: "user_name,date_start,date_end,period_type" });
      if (error) {
        console.warn("saveBulkCommitments Supabase upsert warning:", error.message);
      }
    }

    return { success: true, count: toUpsert.length, error: null };
  } catch (err) {
    console.error("saveBulkCommitments error:", err);
    return { success: false, count: 0, error: err };
  }
}

/**
 * Delete a commitment record (Section 5: DELETE /mis/commitments/:id)
 */
export async function deleteMisCommitment(record) {
  try {
    const localList = getLocalCommitments();
    const key = typeof record === "object" ? commitmentKey(record) : null;
    const id = typeof record === "object" ? record.id : record;

    const filteredLocal = localList.filter((c) => {
      if (id && c.id === id) return false;
      if (key && commitmentKey(c) === key) return false;
      return true;
    });
    saveLocalCommitments(filteredLocal);

    if (id && !String(id).startsWith("local-") && !String(id).startsWith("seed-")) {
      await supabase.from("mis_commitments").delete().eq("id", id);
    } else if (typeof record === "object" && record.user_name && record.date_start) {
      await supabase
        .from("mis_commitments")
        .delete()
        .eq("user_name", record.user_name)
        .eq("date_start", String(record.date_start).split("T")[0])
        .eq("date_end", String(record.date_end).split("T")[0]);
    }
    return { error: null };
  } catch (err) {
    console.error("deleteMisCommitment error:", err);
    return { error: err };
  }
}

// ============================================================================
// PERIOD SNAPSHOTS (Section 4.1) & AUTO-SUBMIT SETTINGS (Section 4.3)
// ============================================================================

export async function fetchPeriodSnapshots({
  periodType = "weekly",
  fromDate = null,
  toDate = null,
} = {}) {
  const loggedUser = localStorage.getItem("user-name") || "";
  const loggedRole = localStorage.getItem("role") || "";
  const fullAccess = hasFullMisAccess(loggedRole, loggedUser);
  const pType = String(periodType || "weekly").toLowerCase();

  let rows = [];
  try {
    let q = supabase
      .from("mis_snapshots")
      .select("*")
      .eq("period_type", pType)
      .order("date_start", { ascending: false });
    if (fromDate) q = q.gte("date_start", fromDate);
    if (toDate) q = q.lte("date_end", toDate);
    if (!fullAccess && loggedUser) q = q.eq("user_name", loggedUser);
    const { data, error } = await q;
    if (!error && Array.isArray(data)) rows = data;
  } catch {
    // Table may not exist yet; local cache handles seamlessly
  }

  const local = getLocalSnapshots().filter(
    (s) => String(s.period_type || "weekly").toLowerCase() === pType,
  );
  const map = new Map();
  const snapKey = (s) =>
    `${String(s.company || "Botivate").toLowerCase()}:::${String(s.user_name || "").toLowerCase()}:::${String(s.period_type || "weekly").toLowerCase()}:::${String(s.date_start || "").split("T")[0]}`;

  [...rows, ...local].forEach((s) => {
    const k = snapKey(s);
    if (!map.has(k)) map.set(k, s);
  });

  let merged = Array.from(map.values());
  if (!fullAccess && loggedUser) {
    const uLower = loggedUser.trim().toLowerCase();
    merged = merged.filter(
      (s) => String(s.user_name || "").trim().toLowerCase() === uLower,
    );
  }
  if (fromDate) merged = merged.filter((s) => s.date_start >= fromDate);
  if (toDate) merged = merged.filter((s) => s.date_end <= toDate);

  return merged.sort((a, b) =>
    String(b.date_start || "").localeCompare(String(a.date_start || "")),
  );
}

/**
 * Freeze a closed period snapshot using the exact same live dashboard function (Section 4.1).
 */
export async function capturePeriodSnapshot({
  periodType = "weekly",
  startDate,
  endDate,
  companyFilter = "all",
} = {}) {
  const pType = String(periodType || "weekly").toLowerCase();
  const range =
    startDate && endDate
      ? { startDate, endDate, periodType: pType }
      : getClosedPreviousPeriodRange(pType);

  const live = await fetchLiveMisDashboardData({
    startDate: range.startDate,
    endDate: range.endDate,
    periodType: pType,
    selectedUsers: ["all"],
    companyFilter,
  });

  const snapshotRows = (live.peopleRows || []).map((r) => ({
    id: `snap-${pType}-${range.startDate}-${r.user_name}`,
    period_type: pType,
    date_start: range.startDate,
    date_end: range.endDate,
    user_name: r.user_name,
    company: r.company || "Botivate",
    department: r.department || "General",
    designation: r.designation || "Employee",
    target: r.target,
    actual_work_done: r.actualWorkDone,
    total_work_done: r.totalWorkDone,
    percent_done: r.percentDone,
    percent_done_on_time: r.percentDoneOnTime,
    percent_not_done: r.currentPercentNotDone,
    percent_not_done_on_time: r.currentPercentNotDoneOnTime,
    pending: r.pending,
    all_pending: r.allPending,
    score: r.score,
    captured_at: new Date().toISOString(),
  }));

  // Upsert local cache
  const existing = getLocalSnapshots();
  const snapKey = (s) =>
    `${String(s.company || "Botivate").toLowerCase()}:::${String(s.user_name || "").toLowerCase()}:::${String(s.period_type || "weekly").toLowerCase()}:::${String(s.date_start || "").split("T")[0]}`;
  const map = new Map(existing.map((s) => [snapKey(s), s]));
  snapshotRows.forEach((s) => map.set(snapKey(s), s));
  saveLocalSnapshots(Array.from(map.values()));

  // Best-effort Supabase persistence
  try {
    if (snapshotRows.length > 0) {
      const dbRows = snapshotRows.map((row) => {
        const copy = { ...row };
        delete copy.id;
        return copy;
      });
      await supabase
        .from("mis_snapshots")
        .upsert(dbRows, {
          onConflict: "company,user_name,period_type,date_start",
        });
    }
  } catch {
    // Graceful local persistence if table not created yet
  }

  return { count: snapshotRows.length, range, rows: snapshotRows };
}

/**
 * Automatically capture the previous closed weekly and monthly snapshots
 * if they are not already stored in mis_snapshots.
 * Guarded per browser session so it only runs once.
 */
export async function ensurePreviousPeriodSnapshots() {
  const guardKey = "botivate_mis_auto_snapshot_checked_v1";
  try {
    if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(guardKey)) {
      return;
    }
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(guardKey, "1");
    }
  } catch {
    // ignore storage errors
  }

  for (const pType of ["weekly", "monthly"]) {
    try {
      const range = getClosedPreviousPeriodRange(pType);
      const existing = await fetchPeriodSnapshots({
        periodType: pType,
        fromDate: range.startDate,
        toDate: range.endDate,
      });
      const hasPeriod = existing.some(
        (s) =>
          String(s.date_start || "").split("T")[0] === range.startDate &&
          String(s.date_end || "").split("T")[0] === range.endDate,
      );
      if (!hasPeriod) {
        await capturePeriodSnapshot({
          periodType: pType,
          startDate: range.startDate,
          endDate: range.endDate,
        });
      }
    } catch (err) {
      console.warn(`Auto-capture ${pType} snapshot skipped:`, err);
    }
  }
}

export async function fetchAutoSubmitSetting() {
  try {
    const { data, error } = await supabase
      .from("mis_auto_submit_settings")
      .select("*")
      .limit(1)
      .maybeSingle();
    if (!error && data) {
      return {
        enabled: Boolean(data.enabled),
        period: String(data.period || "weekly").toLowerCase(),
      };
    }
  } catch {
    // ignore if table absent
  }

  try {
    const raw = localStorage.getItem(MIS_AUTOSUBMIT_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore parse errors
  }

  return { enabled: false, period: "weekly" };
}

export async function saveAutoSubmitSetting({ enabled, period = "weekly" }) {
  const payload = {
    enabled: Boolean(enabled),
    period: String(period || "weekly").toLowerCase(),
    updated_at: new Date().toISOString(),
  };
  try {
    localStorage.setItem(MIS_AUTOSUBMIT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
  try {
    await supabase
      .from("mis_auto_submit_settings")
      .upsert({ id: 1, ...payload }, { onConflict: "id" });
  } catch {
    // ignore if table absent
  }
  return payload;
}

/**
 * Section 4.3: Auto-submit closed period commitments with source="AUTO".
 * Skips target=0 and never overwrites existing MANUAL commitments.
 */
export async function runAutoSubmitForPreviousPeriod({ period = "weekly" } = {}) {
  const range = getClosedPreviousPeriodRange(period);
  const live = await fetchLiveMisDashboardData({
    startDate: range.startDate,
    endDate: range.endDate,
    periodType: range.periodType,
    selectedUsers: ["all"],
  });

  const eligible = (live.peopleRows || []).filter((r) => r.target > 0);
  const records = eligible.map((r) => ({
    ...r,
    date_start: range.startDate,
    date_end: range.endDate,
    period_type: range.periodType,
    percent_not_done: r.currentPercentNotDone,
    percent_not_done_on_time: r.currentPercentNotDoneOnTime,
    commitment:
      r.commitment || getDefaultRoleCommitment(r, r.allPending, r.target),
    status: r.pending === 0 ? "achieved" : "pending",
    source: "AUTO",
  }));

  const res = await saveBulkCommitments(records, range, "AUTO");
  return { ...res, range };
}

// ============================================================================
// KPI/KRA & ENTERPRISE TOOLS
// ============================================================================

export async function fetchUserKpiKra(username) {
  try {
    if (!username) return null;
    const { data, error } = await supabase
      .from("mis_kpi_kra")
      .select("*")
      .eq("user_name", username)
      .maybeSingle();

    if (error && error.code !== "PGRST116") {
      console.warn("fetchUserKpiKra error:", error);
    }

    if (data) return data;

    const { data: uData } = await supabase
      .from("users")
      .select("user_name, role, department, division, Designation, reported_by, page_access")
      .eq("user_name", username)
      .maybeSingle();

    return {
      user_name: username,
      official_designation: uData?.Designation || uData?.role || "Employee",
      primary_role: `Core operational responsibilities for ${uData?.department || "assigned operations"}`,
      task_velocity: 6.0,
      task_velocity_unit: "daily tasks",
      methodology: "Daily standup review & end-of-day checklist submission",
      key_reporting_person: uData?.reported_by || "N/A",
      collaborative_team: [],
      scoring_notes: "Standard performance scoring matrix applies.",
      _misSections: uData ? Array.from(getUserMisProfile(uData).misSections) : [],
    };
  } catch (err) {
    console.error("fetchUserKpiKra error:", err);
    return null;
  }
}

export async function saveUserKpiKra(data) {
  try {
    const payload = {
      user_name: data.user_name,
      official_designation: data.official_designation || "Employee",
      primary_role: data.primary_role || "No role description available",
      task_velocity: Number(data.task_velocity) || 0,
      task_velocity_unit: data.task_velocity_unit || "daily tasks",
      methodology: data.methodology || "Protocol not defined",
      key_reporting_person: data.key_reporting_person || "N/A",
      collaborative_team: data.collaborative_team || [],
      scoring_notes: data.scoring_notes || "",
      updated_at: new Date().toISOString(),
    };

    const { data: res, error } = await supabase
      .from("mis_kpi_kra")
      .upsert(payload, { onConflict: "user_name" })
      .select()
      .maybeSingle();

    if (error) throw error;
    return { data: res, error: null };
  } catch (err) {
    console.error("saveUserKpiKra error:", err);
    return { data: null, error: err };
  }
}

export async function fetchSystemsResources() {
  try {
    const { data, error } = await supabase
      .from("mis_systems_resources")
      .select("*")
      .order("sort_order", { ascending: true });

    if (error || !data || data.length === 0) {
      return DEFAULT_ENTERPRISE_SYSTEMS;
    }
    return data;
  } catch (err) {
    console.error("fetchSystemsResources error:", err);
    return DEFAULT_ENTERPRISE_SYSTEMS;
  }
}

// ============================================================================
// LIVE MIS DASHBOARD ENGINE (Section 2, 3, 4, 5)
// ============================================================================

export async function fetchLiveMisDashboardData({
  startDate,
  endDate,
  periodType = null,
  selectedUser = "all",
  selectedUsers = null,
  companyFilter = "all",
  department = "all",
} = {}) {
  try {
    const loggedUser = localStorage.getItem("user-name") || "";
    const loggedRole = localStorage.getItem("role") || "";
    const fullAccess = hasFullMisAccess(loggedRole, loggedUser);

    const effectivePeriodType =
      periodType || detectPeriodKind(startDate, endDate);

    const allUsers = await fetchMisUsers();

    // Enforce role scoping (Section 5: restricted users only ever see themselves)
    let scopedUsers = allUsers;
    if (!fullAccess && loggedUser) {
      const targetLower = loggedUser.trim().toLowerCase();
      scopedUsers = allUsers.filter(
        (u) => u.user_name.trim().toLowerCase() === targetLower,
      );
    } else {
      if (Array.isArray(selectedUsers) && selectedUsers.length > 0 && !selectedUsers.includes("all")) {
        const wanted = new Set(selectedUsers.map((n) => String(n).toLowerCase()));
        scopedUsers = scopedUsers.filter((u) =>
          wanted.has(u.user_name.toLowerCase()),
        );
      } else if (selectedUser && selectedUser !== "all") {
        scopedUsers = scopedUsers.filter((u) => u.user_name === selectedUser);
      }
      if (companyFilter && companyFilter !== "all") {
        const targetCompany = companyFilter.trim().toLowerCase();
        scopedUsers = scopedUsers.filter((u) =>
          String(u.company || "")
            .split(",")
            .map((c) => c.trim().toLowerCase())
            .includes(targetCompany),
        );
      }
      if (department && department !== "all") {
        scopedUsers = scopedUsers.filter((u) => u.department === department);
      }
    }

    const startMs = startOfDayMs(startDate) ?? startOfDayMs(new Date());
    const endMs = endOfDayMs(endDate) ?? endOfDayMs(new Date());
    const nowMs = Date.now();

    const fastMode =
      typeof localStorage !== "undefined" &&
      localStorage.getItem("mis_fast_mode") === "true";
    const compareMode =
      typeof window !== "undefined" &&
      window.location?.search?.includes("misCompare=1");

    const [allWorkItems, allCommitments] = await Promise.all([
      fastMode && !compareMode
        ? fetchStageOnlyMisWorkItems(scopedUsers)
        : fetchAllMisWorkItems(scopedUsers),
      fetchCommitmentHistory({ periodType: effectivePeriodType }),
    ]);

    let rpcStatsByOwner = null;
    if (fastMode || compareMode) {
      const prev = getPreviousPeriodRange(startDate, endDate, effectivePeriodType);
      const { data: rpcRows, error: rpcErr } = await supabase.rpc("mis_dashboard_stats", {
        p_start: startDate,
        p_end: endDate,
        p_prev_start: prev.startDate,
        p_prev_end: prev.endDate,
      });
      if (!rpcErr && Array.isArray(rpcRows)) {
        rpcStatsByOwner = new Map();
        rpcRows.forEach((r) => {
          const k = String(r.owner_lower || "").trim().toLowerCase();
          if (!rpcStatsByOwner.has(k)) rpcStatsByOwner.set(k, []);
          rpcStatsByOwner.get(k).push(r);
        });
      }
    }

    // Latest commitment of the same period kind strictly BEFORE or matching current window
    const lastCommitmentByUser = new Map();
    const currentCommitmentByUser = new Map();

    allCommitments.forEach((c) => {
      const uLower = String(c.user_name || "").trim().toLowerCase();
      if (!uLower) return;
      const cStart = String(c.date_start || "").split("T")[0];
      const cEnd = String(c.date_end || "").split("T")[0];

      if (cStart === startDate && cEnd === endDate) {
        if (!currentCommitmentByUser.has(uLower)) {
          currentCommitmentByUser.set(uLower, c);
        }
      } else if (cStart < startDate) {
        const existing = lastCommitmentByUser.get(uLower);
        if (!existing || cStart > String(existing.date_start || "").split("T")[0]) {
          lastCommitmentByUser.set(uLower, c);
        }
      }
    });

    const prevRange = getPreviousPeriodRange(
      startDate,
      endDate,
      effectivePeriodType,
    );

    const peopleRows = scopedUsers.map((u) => {
      const uName = u.user_name.trim();
      const uLower = uName.toLowerCase();

      const stats = countWorkForUser(allWorkItems, u, {
        startMs,
        endMs,
        nowMs,
      });

      if (fastMode && !compareMode && rpcStatsByOwner) {
        const rpcList = rpcStatsByOwner.get(uLower) || [];
        for (const r of rpcList) {
          const t = Number(r.target || 0);
          const d = Number(r.done || 0);
          const l = Number(r.late || 0);
          const p = Number(r.pending || 0);
          const ap = Number(r.all_pending || 0);
          stats.target += t;
          stats.actualWorkDone += d;
          stats.late += l;
          stats.pending += p;
          stats.allPending += ap;
        }
        stats.percentDone = stats.target > 0 ? Math.round((stats.actualWorkDone / stats.target) * 100) : null;
        stats.percentNotDone = stats.target > 0 ? Math.round(((stats.target - stats.actualWorkDone) / stats.target) * 100) : 0;
        stats.percentLateOfDone = stats.actualWorkDone > 0 ? Math.round((stats.late / stats.actualWorkDone) * 100) : 0;
        stats.percentDoneOnTime = stats.actualWorkDone > 0 ? Math.round(((stats.actualWorkDone - stats.late) / stats.actualWorkDone) * 100) : null;
        stats.score = stats.target > 0 ? Math.round((stats.actualWorkDone / stats.target) * 100) : 0;
      }

      const lastC = lastCommitmentByUser.get(uLower);
      const currC = currentCommitmentByUser.get(uLower);

      // Previous period fallback if no saved commitment yet
      let fallbackNotDone = 0;
      let fallbackLate = 0;
      if (!lastC) {
        const prevStats = countWorkForUser(allWorkItems, u, {
          startMs: prevRange.startMs,
          endMs: prevRange.endMs,
          nowMs,
        });
        fallbackNotDone = prevStats.weeklyWorkDone;
        fallbackLate = prevStats.weeklyWorkDoneOnTime;
      }

      const plannedPercentNotDone =
        lastC?.percent_not_done !== undefined && lastC?.percent_not_done !== null
          ? Number(lastC.percent_not_done)
          : fallbackNotDone;

      const plannedPercentNotDoneOnTime =
        lastC?.percent_not_done_on_time !== undefined &&
        lastC?.percent_not_done_on_time !== null
          ? Number(lastC.percent_not_done_on_time)
          : fallbackLate;

      const commitmentText =
        lastC?.commitment ||
        currC?.commitment ||
        "";

      let scoreCategory = "Positive (+)";
      if (stats.percentDone !== null) {
        if (stats.percentDone < 50) scoreCategory = "Needs Improvement (-)";
        else if (stats.percentDone < 80) scoreCategory = "Average (~ )";
      }

      return {
        id: u.id || uName,
        user_name: uName,
        company: u.company || "Botivate",
        department: u.department || "General",
        designation: u.designation || "Employee",
        profile_image: u.profile_image || null,
        target: stats.target,
        actualWorkDone: stats.actualWorkDone,
        totalWorkDone: stats.totalWorkDone,
        percentDone: stats.percentDone,
        percentDoneOnTime: stats.percentDoneOnTime,
        weeklyWorkDone: stats.weeklyWorkDone,
        weeklyWorkDoneOnTime: stats.weeklyWorkDoneOnTime,
        currentPercentNotDone: stats.currentPercentNotDone,
        currentPercentNotDoneOnTime: stats.currentPercentNotDoneOnTime,
        pending: stats.pending,
        lateCount: stats.lateCount,
        allPending: stats.allPending,
        scoreNum: stats.score,
        score: scoreCategory,
        plannedPercentNotDone: Math.round(plannedPercentNotDone),
        plannedPercentNotDoneOnTime: Math.round(plannedPercentNotDoneOnTime),
        commitment: commitmentText,
        lastCommitmentSource: lastC?.source || null,
        nextCommitmentSaved: currC?.commitment || "",
        nextPlannedNotDoneSaved: currC?.percent_not_done ?? null,
        nextPlannedLateSaved: currC?.percent_not_done_on_time ?? null,
        misSectionsCount: stats.misSectionsCount,
        breakdownBySection: stats.breakdownBySection,
      };
    });

    const summary = computeDashboardSummaryFromRows(peopleRows);

    return {
      ...summary,
      peopleRows,
      companies: (() => {
        const byLower = new Map();
        allUsers.forEach((u) => {
          String(u.company || "")
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean)
            .forEach((c) => {
              const key = c.toLowerCase();
              if (!byLower.has(key)) byLower.set(key, c);
            });
        });
        return Array.from(byLower.values()).sort((a, b) =>
          a.localeCompare(b, undefined, { sensitivity: "base" }),
        );
      })(),
    };
  } catch (err) {
    console.error("fetchLiveMisDashboardData unexpected error:", err);
    return {
      kpiCards: {
        totalEmployees: 0,
        totalTarget: 0,
        completed: 0,
        pendingPeriod: 0,
        allPending: 0,
        completionRate: 0,
        overallScore: "Positive (+)",
      },
      peopleRows: [],
      topBestPerformers: [],
      topPendingByUser: [],
      topWorstPerformers: [],
      departmentScores: [],
      companies: [],
    };
  }
}

/**
 * Section 2.2: Computes KPI cards + analytics directly from currently filtered rows in browser.
 */
export function computeDashboardSummaryFromRows(rows = []) {
  const totalEmployees = rows.length;
  const totalTarget = rows.reduce((sum, r) => sum + (r.target || 0), 0);
  const completed = rows.reduce((sum, r) => sum + (r.actualWorkDone || 0), 0);
  const pendingPeriod = rows.reduce((sum, r) => sum + (r.pending || 0), 0);
  const allPending = rows.reduce((sum, r) => sum + (r.allPending || 0), 0);
  const completionRate =
    totalTarget > 0 ? Math.round((completed / totalTarget) * 100) : 0;

  let overallScore = "Positive (+)";
  if (totalTarget > 0 && completionRate < 50) {
    overallScore = "Needs Improvement (-)";
  } else if (totalTarget > 0 && completionRate < 75) {
    overallScore = "Average (~ )";
  }

  const topBestPerformers = [...rows]
    .sort((a, b) => {
      const pDoneA = a.percentDone ?? -1;
      const pDoneB = b.percentDone ?? -1;
      if (pDoneB !== pDoneA) return pDoneB - pDoneA;
      const onTimeA = a.percentDoneOnTime ?? -1;
      const onTimeB = b.percentDoneOnTime ?? -1;
      if (onTimeB !== onTimeA) return onTimeB - onTimeA;
      return (b.actualWorkDone || 0) - (a.actualWorkDone || 0);
    })
    .slice(0, 5);

  const topPendingByUser = [...rows]
    .sort((a, b) => (b.allPending || 0) - (a.allPending || 0) || (b.pending || 0) - (a.pending || 0))
    .slice(0, 5);

  const topWorstPerformers = [...rows]
    .sort((a, b) => {
      const pDoneA = a.percentDone ?? 101;
      const pDoneB = b.percentDone ?? 101;
      if (pDoneA !== pDoneB) return pDoneA - pDoneB;
      return (b.allPending || 0) - (a.allPending || 0);
    })
    .slice(0, 5);

  const deptMap = new Map();
  rows.forEach((r) => {
    const d = r.department || "General";
    if (!deptMap.has(d)) {
      deptMap.set(d, {
        department: d,
        company: r.company || "Botivate",
        peopleCount: 0,
        target: 0,
        actualWorkDone: 0,
        totalWorkDone: 0,
        pending: 0,
        allPending: 0,
        onTimeCount: 0,
      });
    }
    const entry = deptMap.get(d);
    entry.peopleCount += 1;
    entry.target += r.target || 0;
    entry.actualWorkDone += r.actualWorkDone || 0;
    entry.totalWorkDone += r.totalWorkDone || 0;
    entry.pending += r.pending || 0;
    entry.allPending += r.allPending || 0;
    if (r.actualWorkDone > 0) {
      entry.onTimeCount += Math.max(0, r.actualWorkDone - (r.lateCount || 0));
    }
  });

  const departmentScores = Array.from(deptMap.values()).map((d) => {
    const pctDone = d.target > 0 ? (d.actualWorkDone / d.target) * 100 : 0;
    const pctOnTime =
      d.actualWorkDone > 0 ? (d.onTimeCount / d.actualWorkDone) * 100 : 0;
    return {
      ...d,
      percentDone: Number(pctDone.toFixed(1)),
      percentDoneOnTime: Number(pctOnTime.toFixed(1)),
    };
  });

  return {
    kpiCards: {
      totalEmployees,
      totalTarget,
      completed,
      pendingPeriod,
      allPending,
      completionRate,
      overallScore,
    },
    topBestPerformers,
    topPendingByUser,
    topWorstPerformers,
    departmentScores,
  };
}
