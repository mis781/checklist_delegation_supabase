import { useState, useEffect } from "react";
import {
  X,
  ChevronRight,
  ChevronDown,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Layers,
  User,
} from "lucide-react";

function fmtDate(d) {
  if (!d) return "—";
  const dt = d instanceof Date ? d : new Date(d);
  if (isNaN(dt.getTime())) return "—";
  const datePart = dt.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timePart = dt.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
}

export default function UserDetailsModal({
  isOpen,
  onClose,
  userRow,
  scoreMode = "positive",
  dateRangeDisplay = "",
}) {
  const [expandedSection, setExpandedSection] = useState(null);
  const [itemFilter, setItemFilter] = useState("all"); // all | pending | done | late

  useEffect(() => {
    if (isOpen && userRow?.breakdownBySection?.length > 0) {
      setExpandedSection(userRow.breakdownBySection[0].sectionKey);
      setItemFilter("all");
    } else {
      setExpandedSection(null);
    }
  }, [isOpen, userRow]);

  if (!isOpen || !userRow) return null;

  const sections = userRow.breakdownBySection || [];
  const isNeg = scoreMode === "negative";

  const formatMetricPct = (posVal, negVal) => {
    if (posVal === null || posVal === undefined) return "—";
    if (isNeg) return `${negVal > 0 ? `-${negVal}` : 0}%`;
    return `${posVal}%`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
      <div className="relative w-full max-w-5xl max-h-[90vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-3 min-w-0">
            {userRow.profile_image ? (
              <img
                src={userRow.profile_image}
                alt={userRow.user_name}
                className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-blue-600 text-white font-bold text-base flex items-center justify-center uppercase">
                {userRow.user_name?.charAt(0) || <User className="w-5 h-5" />}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white capitalize truncate">
                {userRow.user_name}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {userRow.designation} · {userRow.department} · {userRow.company}
                {dateRangeDisplay ? ` · ${dateRangeDisplay}` : ""}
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

        {/* Summary Strip */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 px-6 py-3.5 bg-slate-50/50 dark:bg-slate-950/50 border-b border-slate-100 dark:border-slate-800 text-xs">
          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              Target
            </span>
            <span className="text-base font-black text-slate-900 dark:text-white">
              {userRow.target}
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              Actual Done
            </span>
            <span className="text-base font-black text-emerald-600 dark:text-emerald-400">
              {userRow.actualWorkDone}
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              {isNeg ? "% Not Done" : "% Done"}
            </span>
            <span
              className={`text-base font-black ${
                isNeg
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-blue-600 dark:text-blue-400"
              }`}
            >
              {formatMetricPct(userRow.percentDone, userRow.weeklyWorkDone)}
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              {isNeg ? "% Late" : "% On Time"}
            </span>
            <span
              className={`text-base font-black ${
                isNeg
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-teal-600 dark:text-teal-400"
              }`}
            >
              {formatMetricPct(
                userRow.percentDoneOnTime,
                userRow.weeklyWorkDoneOnTime,
              )}
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              Period Pending
            </span>
            <span className="text-base font-black text-amber-600 dark:text-amber-400">
              {userRow.pending}
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              All Pending
            </span>
            <span className="text-base font-black text-rose-600 dark:text-rose-400">
              {userRow.allPending}
            </span>
          </div>
        </div>

        {/* System-by-system Breakdown + Record Drill-Down */}
        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
              <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>
                Work Breakdown by System Page ({sections.length} pages)
              </span>
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-[11px] font-bold">
              {[
                { key: "all", label: "All Records" },
                { key: "pending", label: "Pending" },
                { key: "done", label: "Completed" },
                { key: "late", label: "Late" },
              ].map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setItemFilter(f.key)}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    itemFilter === f.key
                      ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-700"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {sections.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
              No work items found in this period or backlog for{" "}
              {userRow.user_name}.
            </div>
          ) : (
            sections.map((sec) => {
              const isExpanded = expandedSection === sec.sectionKey;
              const filteredItems = (sec.items || []).filter((it) => {
                if (itemFilter === "pending") return it.pending;
                if (itemFilter === "done") return !it.pending;
                if (itemFilter === "late") return !it.pending && it.late;
                return true;
              });

              return (
                <div
                  key={sec.sectionKey}
                  className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden bg-white dark:bg-slate-900"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedSection(isExpanded ? null : sec.sectionKey)
                    }
                    className="w-full flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-50/70 dark:bg-slate-800/40 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4 text-blue-600 flex-shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400 flex-shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                          {sec.systemLabel} ·{" "}
                          <span className="text-blue-600 dark:text-blue-400">
                            {sec.stageLabel}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {sec.sectionKey} · {sec.items.length} record(s)
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200">
                        Target: {sec.target}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-bold">
                        Actual: {sec.actualWorkDone}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg font-bold ${
                          isNeg
                            ? "bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400"
                            : "bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400"
                        }`}
                      >
                        {isNeg ? "Not done" : "Done"}:{" "}
                        {formatMetricPct(sec.percentDone, sec.percentNotDone)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg font-bold ${
                          isNeg
                            ? "bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400"
                            : "bg-teal-50 dark:bg-teal-950/40 text-teal-600 dark:text-teal-400"
                        }`}
                      >
                        {isNeg ? "Late" : "On time"}:{" "}
                        {formatMetricPct(
                          sec.percentDoneOnTime,
                          sec.percentLateOfDone,
                        )}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-bold">
                        Pending: {sec.pending}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-bold">
                        All Pending: {sec.allPending}
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="overflow-x-auto border-t border-slate-100 dark:border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50/40 dark:bg-slate-950/40 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-800">
                          <tr>
                            <th className="py-2 px-4">Item / Task</th>
                            <th className="py-2 px-3">Planned / Reached</th>
                            <th className="py-2 px-3">Done Date</th>
                            <th className="py-2 px-3">Done By</th>
                            <th className="py-2 px-3 text-center">Delay</th>
                            <th className="py-2 px-4 text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredItems.length === 0 ? (
                            <tr>
                              <td
                                colSpan={6}
                                className="py-4 text-center text-slate-400"
                              >
                                No records matching &quot;{itemFilter}&quot;.
                              </td>
                            </tr>
                          ) : (
                            filteredItems.slice(0, 100).map((it, idx) => (
                              <tr
                                key={`${it.ref || idx}-${idx}`}
                                className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
                              >
                                <td className="py-2 px-4 font-semibold text-slate-800 dark:text-slate-200 max-w-xs truncate">
                                  {it.label}
                                </td>
                                <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {fmtDate(it.plannedAt || it.date)}
                                </td>
                                <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {it.pending ? "—" : fmtDate(it.doneAt)}
                                </td>
                                <td className="py-2 px-3 text-slate-500 dark:text-slate-400 capitalize whitespace-nowrap">
                                  {it.doneBy || (it.ownerId ? it.ownerId : "Shared")}
                                </td>
                                <td className="py-2 px-3 text-center whitespace-nowrap">
                                  {it.delayDays > 0 ? (
                                    <span className="text-rose-600 dark:text-rose-400 font-bold">
                                      +{it.delayDays}d
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">0d</span>
                                  )}
                                </td>
                                <td className="py-2 px-4 text-right whitespace-nowrap">
                                  {it.pending ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300">
                                      <Clock className="w-3 h-3" /> Pending
                                    </span>
                                  ) : it.late ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300">
                                      <AlertTriangle className="w-3 h-3" /> Done Late
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">
                                      <CheckCircle2 className="w-3 h-3" /> On Time
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                      {filteredItems.length > 100 && (
                        <div className="px-4 py-2 text-[11px] text-slate-400 bg-slate-50/50 dark:bg-slate-950/40">
                          Showing first 100 of {filteredItems.length} records.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
