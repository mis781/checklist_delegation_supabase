import { useState, useEffect, useMemo } from "react";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Search,
  Building2,
  Users,
  Target,
  CheckCircle2,
  Clock,
  AlertTriangle,
  BarChart3,
  Crown,
  Camera,
  RefreshCw,
} from "lucide-react";
import {
  fetchPeriodSnapshots,
  capturePeriodSnapshot,
} from "../services/misApi";
import { formatRangeDisplay } from "../constants/misDefaults";
import { useMagicToast } from "../../../context/MagicToastContext";

function getInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

const AVATAR_COLORS = [
  "bg-blue-600",
  "bg-rose-600",
  "bg-violet-600",
  "bg-emerald-600",
  "bg-amber-600",
  "bg-cyan-600",
  "bg-indigo-600",
];

function getAvatarColor(name) {
  let hash = 0;
  const s = String(name || "");
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function formatPeriodHeading(startStr, endStr, periodType) {
  if (!startStr) return "No Period Selected";
  if (periodType === "monthly") {
    const d = new Date(`${String(startStr).split("T")[0]}T00:00:00`);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    }
  }
  return formatRangeDisplay(startStr, endStr);
}

export default function PerformanceHistoryModal({
  isOpen,
  onClose,
  canManage = false,
  initialPeriodType = "monthly",
}) {
  const { showToast } = useMagicToast();
  const [periodType, setPeriodType] = useState(initialPeriodType);
  const [snapshots, setSnapshots] = useState([]);
  const [loading, setLoading] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [periodIndex, setPeriodIndex] = useState(0);
  const [companyFilter, setCompanyFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const loadSnapshots = async (pType = periodType) => {
    try {
      setLoading(true);
      const data = await fetchPeriodSnapshots({ periodType: pType });
      setSnapshots(data);
      setPeriodIndex(0);
    } catch (err) {
      console.error("Failed to fetch snapshots:", err);
      showToast?.("Failed to load performance history", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadSnapshots(periodType);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, periodType]);

  // Distinct periods sorted newest first
  const periodKeys = useMemo(() => {
    const map = new Map();
    snapshots.forEach((s) => {
      if (s.date_start && s.date_end) {
        const key = `${s.date_start}::${s.date_end}`;
        if (!map.has(key)) {
          map.set(key, { key, start: s.date_start, end: s.date_end });
        }
      }
    });
    return Array.from(map.values()).sort((a, b) =>
      String(b.start).localeCompare(String(a.start)),
    );
  }, [snapshots]);

  const currentPeriod = periodKeys[periodIndex] || null;

  const periodRows = useMemo(() => {
    if (!currentPeriod) return [];
    return snapshots.filter(
      (row) =>
        row.date_start === currentPeriod.start &&
        row.date_end === currentPeriod.end,
    );
  }, [snapshots, currentPeriod]);

  // Split comma-separated companies cleanly
  const availableCompanies = useMemo(() => {
    const byLower = new Map();
    periodRows.forEach((r) => {
      String(r.company || "")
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
  }, [periodRows]);

  const filteredRows = useMemo(() => {
    let rows = periodRows;
    if (companyFilter && companyFilter !== "all") {
      const target = companyFilter.trim().toLowerCase();
      rows = rows.filter((r) =>
        String(r.company || "")
          .split(",")
          .map((c) => c.trim().toLowerCase())
          .includes(target),
      );
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          String(r.user_name || "").toLowerCase().includes(q) ||
          String(r.designation || "").toLowerCase().includes(q) ||
          String(r.company || "").toLowerCase().includes(q),
      );
    }
    return [...rows].sort((a, b) => {
      if ((b.percent_done ?? 0) !== (a.percent_done ?? 0)) {
        return (b.percent_done ?? 0) - (a.percent_done ?? 0);
      }
      if ((b.percent_done_on_time ?? 0) !== (a.percent_done_on_time ?? 0)) {
        return (b.percent_done_on_time ?? 0) - (a.percent_done_on_time ?? 0);
      }
      if ((b.total_work_done ?? 0) !== (a.total_work_done ?? 0)) {
        return (b.total_work_done ?? 0) - (a.total_work_done ?? 0);
      }
      if ((a.pending ?? 0) !== (b.pending ?? 0)) {
        return (a.pending ?? 0) - (b.pending ?? 0);
      }
      return (a.all_pending ?? 0) - (b.all_pending ?? 0);
    });
  }, [periodRows, companyFilter, searchQuery]);

  const kpi = useMemo(() => {
    const totalEmployees = filteredRows.length;
    const totalTarget = filteredRows.reduce((s, r) => s + Number(r.target || 0), 0);
    const completed = filteredRows.reduce(
      (s, r) => s + Number(r.actual_work_done || 0),
      0,
    );
    const pendingPeriod = filteredRows.reduce(
      (s, r) => s + Number(r.pending || 0),
      0,
    );
    const allPending = filteredRows.reduce(
      (s, r) => s + Number(r.all_pending || 0),
      0,
    );
    const completionRate =
      totalTarget > 0 ? Math.round((completed / totalTarget) * 100) : 0;
    return {
      totalEmployees,
      totalTarget,
      completed,
      pendingPeriod,
      allPending,
      completionRate,
    };
  }, [filteredRows]);

  const handleCapturePrevious = async () => {
    try {
      setCapturing(true);
      const res = await capturePeriodSnapshot({ periodType });
      showToast?.(
        `Captured ${periodType} snapshot (${formatRangeDisplay(res.range.startDate, res.range.endDate)}) for ${res.count} people`,
        "success",
      );
      await loadSnapshots(periodType);
    } catch (err) {
      console.error("Capture snapshot failed:", err);
      showToast?.("Failed to capture period snapshot", "error");
    } finally {
      setCapturing(false);
    }
  };

  if (!isOpen) return null;

  const periodLabel = currentPeriod
    ? formatPeriodHeading(currentPeriod.start, currentPeriod.end, periodType)
    : "No Saved Period";
  const top1 = filteredRows[0] || null;
  const runnersUp = filteredRows.slice(1, 4);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm animate-fadeIn">
      <div className="relative w-full max-w-6xl max-h-[92vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
              MIS · PERFORMANCE HISTORY
            </p>
            <h3 className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">
              Performance History
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {periodLabel} · {filteredRows.length} people · saved when the period closed, never recalculated
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-6 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
          <div className="flex flex-wrap items-center gap-2">
            {/* Weekly / Monthly Toggle */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              {["weekly", "monthly"].map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => {
                    setPeriodType(pt);
                    setCompanyFilter("all");
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold capitalize transition-all cursor-pointer ${
                    periodType === pt
                      ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {pt}
                </button>
              ))}
            </div>

            {/* Period Navigator */}
            <div className="flex items-center gap-1 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs">
              <button
                type="button"
                disabled={periodIndex >= periodKeys.length - 1}
                onClick={() =>
                  setPeriodIndex((i) => Math.min(periodKeys.length - 1, i + 1))
                }
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                title="Previous saved period"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 font-bold text-slate-800 dark:text-slate-200 min-w-[110px] text-center">
                {periodLabel}
              </span>
              <button
                type="button"
                disabled={periodIndex <= 0}
                onClick={() => setPeriodIndex((i) => Math.max(0, i - 1))}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                title="Next saved period"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Company Filter */}
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={companyFilter}
                onChange={(e) => setCompanyFilter(e.target.value)}
                className="bg-transparent border-none p-0 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="all">All Companies</option>
                {availableCompanies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {/* Search */}
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs">
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name..."
                className="bg-transparent border-none p-0 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none w-36 sm:w-44"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
              Saved snapshot - never changes
            </span>
            {canManage && (
              <button
                type="button"
                disabled={capturing}
                onClick={handleCapturePrevious}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold transition-all cursor-pointer"
                title={`Capture last closed ${periodType} snapshot`}
              >
                {capturing ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Camera className="w-3.5 h-3.5" />
                )}
                {capturing ? "Capturing..." : "Capture"}
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 bg-slate-50/30 dark:bg-slate-950/30">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-400">
              Loading saved performance history...
            </div>
          ) : periodKeys.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">
              No {periodType} snapshots saved yet.
              {canManage ? ' Click "Capture" above to save the last closed period.' : ""}
            </div>
          ) : (
            <>
              {/* 6 KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-3.5 border-l-4 border-l-blue-500">
                  <div className="flex items-center justify-between">
                    <span className="text-2xl font-extrabold text-blue-600 dark:text-blue-400">
                      {kpi.totalEmployees}
                    </span>
                    <Users className="w-4 h-4 text-blue-400" />
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                    Total Employees
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-3.5 border-l-4 border-l-indigo-500">
                  <div className="flex items-center justify-between">
                    <span className="text-2xl font-extrabold text-indigo-600 dark:text-indigo-400">
                      {kpi.totalTarget}
                    </span>
                    <Target className="w-4 h-4 text-indigo-400" />
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                    Total Target
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-3.5 border-l-4 border-l-emerald-500">
                  <div className="flex items-center justify-between">
                    <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
                      {kpi.completed}
                    </span>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                    Completed
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-3.5 border-l-4 border-l-amber-500">
                  <div className="flex items-center justify-between">
                    <span className="text-2xl font-extrabold text-amber-600 dark:text-amber-400">
                      {kpi.pendingPeriod}
                    </span>
                    <Clock className="w-4 h-4 text-amber-400" />
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                    Pending (Period)
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-3.5 border-l-4 border-l-rose-500">
                  <div className="flex items-center justify-between">
                    <span className="text-2xl font-extrabold text-rose-600 dark:text-rose-400">
                      {kpi.allPending}
                    </span>
                    <AlertTriangle className="w-4 h-4 text-rose-400" />
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                    All Pending (Till Date)
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-3.5 border-l-4 border-l-amber-400">
                  <div className="flex items-center justify-between">
                    <span className="text-2xl font-extrabold text-amber-600 dark:text-amber-400">
                      {kpi.completionRate}%
                    </span>
                    <BarChart3 className="w-4 h-4 text-amber-400" />
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                    Completion Rate ({kpi.completed} / {kpi.totalTarget})
                  </p>
                </div>
              </div>

              {/* Employee of the Month / Week + Top 2-4 */}
              {top1 && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* #1 Highlight Card */}
                  <div className="lg:col-span-7 bg-gradient-to-br from-amber-50/80 via-white to-white dark:from-amber-950/20 dark:via-slate-900 dark:to-slate-900 border border-amber-200/80 dark:border-amber-800/60 rounded-2xl p-5 flex flex-col justify-between">
                    <div className="flex items-center justify-end mb-2">
                      <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                        <Crown className="w-3.5 h-3.5" />
                        {periodType === "monthly"
                          ? "Employee of the Month"
                          : "Employee of the Week"}
                      </span>
                    </div>

                    <div className="flex items-center gap-4">
                      <div
                        className={`w-14 h-14 rounded-full ${getAvatarColor(top1.user_name)} text-white font-extrabold text-lg flex items-center justify-center shrink-0 ring-4 ring-amber-200/70 dark:ring-amber-800/50`}
                      >
                        {getInitials(top1.user_name)}
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-lg font-extrabold text-slate-900 dark:text-white truncate">
                          {top1.user_name}
                        </h4>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {top1.company || "Botivate"} · {top1.designation || "Employee"} · Ranked #1 of {filteredRows.length}
                        </p>
                        <div className="flex flex-wrap gap-2 mt-3">
                          <div className="px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-slate-800 text-center">
                            <p className="text-[10px] text-slate-400">% Done</p>
                            <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                              {top1.percent_done ?? 0}%
                            </p>
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-slate-800 text-center">
                            <p className="text-[10px] text-slate-400">% Done On Time</p>
                            <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                              {top1.percent_done_on_time ?? 0}%
                            </p>
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-slate-800 text-center">
                            <p className="text-[10px] text-slate-400">Total Work Done</p>
                            <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                              {top1.total_work_done ?? 0}
                            </p>
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-slate-800 text-center">
                            <p className="text-[10px] text-slate-400">Pending</p>
                            <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                              {top1.pending ?? 0}
                            </p>
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-slate-800 text-center">
                            <p className="text-[10px] text-slate-400">All Pending</p>
                            <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                              {top1.all_pending ?? 0}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-400 mt-4">
                      Highest % Done this {periodType === "monthly" ? "month" : "week"} ({top1.percent_done ?? 0}% of {top1.target ?? 0} tasks).
                    </p>
                  </div>

                  {/* #2, #3, #4 Runners-Up */}
                  <div className="lg:col-span-5 flex flex-col gap-2.5 justify-between">
                    {runnersUp.map((r, idx) => (
                      <div
                        key={`${r.user_name}-${idx}`}
                        className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-800 text-xs font-extrabold text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                            {idx + 2}
                          </span>
                          <div
                            className={`w-9 h-9 rounded-full ${getAvatarColor(r.user_name)} text-white text-xs font-bold flex items-center justify-center shrink-0`}
                          >
                            {getInitials(r.user_name)}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {r.user_name}
                            </p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {r.company || "Botivate"} · {r.designation || "Employee"} · {r.actual_work_done ?? 0}/{r.target ?? 0} done
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-extrabold text-rose-600 dark:text-rose-400">
                            {r.percent_done ?? 0}%
                          </p>
                          <p className="text-[10px] text-slate-400">
                            {r.actual_work_done ? `${r.percent_done_on_time ?? 0}% on time` : "no work done"}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Ranking Table */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
                  <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Ranking
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Ranked by % Done, then % Done On Time and Total Work Done (higher is better), then Pending and All Pending (lower is better).
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-4">#</th>
                        <th className="py-2.5 px-4">Person</th>
                        <th className="py-2.5 px-3">Designation</th>
                        <th className="py-2.5 px-3 text-right">Target</th>
                        <th className="py-2.5 px-3 text-right">Done</th>
                        <th className="py-2.5 px-3 text-right">% Done</th>
                        <th className="py-2.5 px-3 text-right">% Done On Time</th>
                        <th className="py-2.5 px-3 text-right">Total Work Done</th>
                        <th className="py-2.5 px-3 text-right">Pending</th>
                        <th className="py-2.5 px-4 text-right">All Pending</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredRows.map((row, idx) => (
                        <tr
                          key={`${row.user_name}-${idx}`}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2.5 px-4 font-bold text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2.5">
                              <div
                                className={`w-7 h-7 rounded-full ${getAvatarColor(row.user_name)} text-white text-[10px] font-bold flex items-center justify-center shrink-0`}
                              >
                                {getInitials(row.user_name)}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-slate-800 dark:text-slate-100 truncate">
                                  {row.user_name}
                                </p>
                                <p className="text-[10px] text-slate-400 truncate max-w-[180px]">
                                  {row.company || "Botivate"}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                            {row.designation || "—"}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-slate-700 dark:text-slate-300">
                            {row.target ?? 0}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-slate-700 dark:text-slate-300">
                            {row.actual_work_done ?? 0}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <div className="w-12 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-rose-500 rounded-full"
                                  style={{
                                    width: `${Math.min(100, row.percent_done ?? 0)}%`,
                                  }}
                                />
                              </div>
                              <span className="font-bold text-rose-600 dark:text-rose-400 w-8 text-right">
                                {row.percent_done ?? 0}%
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {row.actual_work_done ? (
                              <div className="inline-flex items-center gap-2">
                                <div className="w-12 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-500 rounded-full"
                                    style={{
                                      width: `${Math.min(100, row.percent_done_on_time ?? 0)}%`,
                                    }}
                                  />
                                </div>
                                <span className="font-bold text-emerald-600 dark:text-emerald-400 w-8 text-right">
                                  {row.percent_done_on_time ?? 0}%
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-700 dark:text-slate-300">
                            {row.total_work_done ?? 0}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <span className="inline-block px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-bold">
                              {row.pending ?? 0}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right font-bold text-slate-800 dark:text-slate-200">
                            {row.all_pending ?? 0}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
