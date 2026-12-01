import { useState, useEffect, useMemo } from "react";
import { X, History, Camera, RefreshCw, Calendar } from "lucide-react";
import {
  fetchPeriodSnapshots,
  capturePeriodSnapshot,
  getClosedPreviousPeriodRange,
} from "../services/misApi";
import { formatRangeDisplay } from "../constants/misDefaults";
import { useMagicToast } from "../../../context/MagicToastContext";

export default function PerformanceHistoryModal({
  isOpen,
  onClose,
  canManage = false,
  initialPeriodType = "weekly",
}) {
  const { showToast } = useMagicToast();
  const [periodType, setPeriodType] = useState(initialPeriodType);
  const [snapshots, setSnapshots] = useState([]);
  const [loading, setLoading] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [selectedPeriodKey, setSelectedPeriodKey] = useState("all");

  const loadSnapshots = async (pType = periodType) => {
    try {
      setLoading(true);
      const data = await fetchPeriodSnapshots({ periodType: pType });
      setSnapshots(data);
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

  const periodKeys = useMemo(() => {
    const keys = new Set();
    snapshots.forEach((s) => {
      if (s.date_start && s.date_end) {
        keys.add(`${s.date_start}::${s.date_end}`);
      }
    });
    return Array.from(keys);
  }, [snapshots]);

  const visibleSnapshots = useMemo(() => {
    if (selectedPeriodKey === "all") return snapshots;
    const [s, e] = selectedPeriodKey.split("::");
    return snapshots.filter((row) => row.date_start === s && row.date_end === e);
  }, [snapshots, selectedPeriodKey]);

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

  const prevRange = getClosedPreviousPeriodRange(periodType);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
      <div className="relative w-full max-w-5xl max-h-[88vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <History className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Performance History (Frozen Period Snapshots)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Saved weekly (Mon–Sat) &amp; monthly snapshots that never change retroactively
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              {["weekly", "monthly"].map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => {
                    setPeriodType(pt);
                    setSelectedPeriodKey("all");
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

            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={selectedPeriodKey}
                onChange={(e) => setSelectedPeriodKey(e.target.value)}
                className="bg-transparent border-none p-0 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="all">All Saved Periods</option>
                {periodKeys.map((pk) => {
                  const [s, e] = pk.split("::");
                  return (
                    <option key={pk} value={pk}>
                      {formatRangeDisplay(s, e)}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          {canManage && (
            <button
              type="button"
              onClick={handleCapturePrevious}
              disabled={capturing}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs transition-all disabled:opacity-50 cursor-pointer"
              title={`Freeze closed ${periodType} period: ${formatRangeDisplay(prevRange.startDate, prevRange.endDate)}`}
            >
              {capturing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
              <span>
                {capturing
                  ? "Capturing..."
                  : `Capture Last ${periodType === "weekly" ? "Week (Mon–Sat)" : "Month"}`}
              </span>
            </button>
          )}
        </div>

        {/* Table */}
        <div className="flex-1 overflow-y-auto">
          <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="py-2.5 px-4">Period</th>
                <th className="py-2.5 px-3">Employee</th>
                <th className="py-2.5 px-3">Company</th>
                <th className="py-2.5 px-3 text-center">Target</th>
                <th className="py-2.5 px-3 text-center">Done</th>
                <th className="py-2.5 px-3 text-center">% Done</th>
                <th className="py-2.5 px-3 text-center">% On Time</th>
                <th className="py-2.5 px-3 text-center">Pending</th>
                <th className="py-2.5 px-3 text-center">All Pending</th>
                <th className="py-2.5 px-4">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    <RefreshCw className="w-5 h-5 mx-auto mb-2 animate-spin text-blue-500" />
                    Loading frozen snapshots...
                  </td>
                </tr>
              ) : visibleSnapshots.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    No {periodType} snapshots saved yet. Click{" "}
                    <span className="font-bold text-slate-600 dark:text-slate-200">
                      Capture Last {periodType === "weekly" ? "Week (Mon–Sat)" : "Month"}
                    </span>{" "}
                    to freeze a closed period.
                  </td>
                </tr>
              ) : (
                visibleSnapshots.map((s, idx) => (
                  <tr
                    key={s.id || `${s.user_name}-${s.date_start}-${idx}`}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-2.5 px-4 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                      {formatRangeDisplay(s.date_start, s.date_end)}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-white capitalize">
                      {s.user_name}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500">{s.company}</td>
                    <td className="py-2.5 px-3 text-center font-bold">{s.target}</td>
                    <td className="py-2.5 px-3 text-center font-bold text-emerald-600">
                      {s.actual_work_done}
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-blue-600">
                      {s.percent_done !== null && s.percent_done !== undefined
                        ? `${s.percent_done}%`
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-teal-600">
                      {s.percent_done_on_time !== null &&
                      s.percent_done_on_time !== undefined
                        ? `${s.percent_done_on_time}%`
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-amber-600">
                      {s.pending}
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-rose-600">
                      {s.all_pending}
                    </td>
                    <td className="py-2.5 px-4">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                        {s.score}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
