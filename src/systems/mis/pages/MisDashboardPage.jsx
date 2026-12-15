import { useState, useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import {
  Users,
  Target,
  CheckCircle2,
  Clock,
  AlertTriangle,
  BarChart3,
  Download,
  Calendar,
  Search,
  Trophy,
  TrendingDown,
  Activity,
  Sparkles,
  RefreshCw,
  Edit3,
  Columns,
  ChevronDown,
  Send,
  History,
  Building2,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import {
  fetchLiveMisDashboardData,
  fetchMisUsers,
  saveMisCommitment,
  saveBulkCommitments,
  computeDashboardSummaryFromRows,
  hasFullMisAccess,
  detectPeriodKind,
  ensurePreviousPeriodSnapshots,
} from "../services/misApi";
import {
  getDefaultWeekRange,
  getDefaultMonthRange,
  formatRangeDisplay,
} from "../constants/misDefaults";
import { exportMisDashboardPdf } from "../services/misPdfExport";
import RecordCommitmentModal from "../components/RecordCommitmentModal";
import UserDetailsModal from "../components/UserDetailsModal";
import PerformanceHistoryModal from "../components/PerformanceHistoryModal";
import AutoSubmitControl from "../components/AutoSubmitControl";
import { useMagicToast } from "../../../context/MagicToastContext";

function DepartmentScoreTooltip({ active, payload }) {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 text-xs min-w-[220px] animate-fadeIn">
        <div className="font-bold text-slate-900 dark:text-white pb-2 border-b border-slate-100 dark:border-slate-800 mb-2">
          {data.department}{" "}
          <span className="text-slate-400 font-normal">
            / {data.company} · {data.peopleCount} people
          </span>
        </div>
        <div className="space-y-1.5">
          <div className="flex justify-between text-slate-600 dark:text-slate-300">
            <span>Target:</span>
            <span className="font-bold text-slate-900 dark:text-white">
              {data.target}
            </span>
          </div>
          <div className="flex justify-between text-slate-600 dark:text-slate-300">
            <span>Actual Work Done:</span>
            <span className="font-bold text-slate-900 dark:text-white">
              {data.actualWorkDone}
            </span>
          </div>
          <div className="flex justify-between text-blue-600 dark:text-blue-400">
            <span>% Done:</span>
            <span className="font-bold">{data.percentDone}%</span>
          </div>
          <div className="flex justify-between text-teal-600 dark:text-teal-400">
            <span>% Done On Time:</span>
            <span className="font-bold">{data.percentDoneOnTime}%</span>
          </div>
          <div className="flex justify-between text-slate-600 dark:text-slate-300">
            <span>Total Work Done:</span>
            <span className="font-bold text-slate-900 dark:text-white">
              {data.totalWorkDone}
            </span>
          </div>
          <div className="flex justify-between text-amber-600 dark:text-amber-400 font-semibold">
            <span>Pending (Period):</span>
            <span>{data.pending}</span>
          </div>
          <div className="flex justify-between text-rose-600 dark:text-rose-400 font-bold pt-1 border-t border-slate-100 dark:border-slate-800">
            <span>All Pending (Backlog):</span>
            <span>{data.allPending}</span>
          </div>
        </div>
      </div>
    );
  }
  return null;
}

export default function MisDashboardPage() {
  const { showToast } = useMagicToast();

  const loggedInUser = localStorage.getItem("user-name") || "";
  const loggedInRole = localStorage.getItem("role") || "";
  const canSeeAllUsers = hasFullMisAccess(loggedInRole, loggedInUser);

  // Period filter state (Weekly = Mon-Sat, Monthly = 1st-Last)
  const [periodType, setPeriodType] = useState("weekly");
  const defaultDates = useMemo(() => getDefaultWeekRange(), []);
  const [startDate, setStartDate] = useState(defaultDates.startDate);
  const [endDate, setEndDate] = useState(defaultDates.endDate);

  // Filters
  const [allUsers, setAllUsers] = useState([]);
  const [selectedUsers, setSelectedUsers] = useState([]); // empty = All Users
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [userDropdownSearch, setUserDropdownSearch] = useState("");
  const userDropdownRef = useRef(null);

  const [companyFilter, setCompanyFilter] = useState("all");
  const [availableCompanies, setAvailableCompanies] = useState([]);
  const [selectedDesignation, setSelectedDesignation] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Display toggle only (no API call): "positive" | "negative"
  const [scoreMode, setScoreMode] = useState("positive");

  // Column visibility picker
  const [colPickerOpen, setColPickerOpen] = useState(false);
  const [showLastPeriodCols, setShowLastPeriodCols] = useState(true);
  const [showNextPeriodCols, setShowNextPeriodCols] = useState(true);

  // Data states
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [peopleRows, setPeopleRows] = useState([]);

  // Inline Next Week/Month commitment drafts keyed by user_name
  const [checkedUsers, setCheckedUsers] = useState({});
  const [nextDrafts, setNextDrafts] = useState({});

  // Modals
  const [detailModalUser, setDetailModalUser] = useState(null);
  const [activeModalUser, setActiveModalUser] = useState(null);
  const [isCommitmentModalOpen, setIsCommitmentModalOpen] = useState(false);
  const [isPerfHistoryOpen, setIsPerfHistoryOpen] = useState(false);

  // Close user multi-select popover on outside click
  useEffect(() => {
    const handler = (e) => {
      if (userDropdownRef.current && !userDropdownRef.current.contains(e.target)) {
        setUserDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Load user directory
  useEffect(() => {
    if (canSeeAllUsers) {
      fetchMisUsers().then((res) => setAllUsers(res));
    }
  }, [canSeeAllUsers]);

  // Handle Weekly / Monthly Toggle (resets dates only, keeps user filter)
  const handlePeriodToggle = (type) => {
    setPeriodType(type);
    if (type === "weekly") {
      const w = getDefaultWeekRange();
      setStartDate(w.startDate);
      setEndDate(w.endDate);
    } else {
      const m = getDefaultMonthRange();
      setStartDate(m.startDate);
      setEndDate(m.endDate);
    }
  };

  const effectivePeriodKind = useMemo(
    () => detectPeriodKind(startDate, endDate),
    [startDate, endDate],
  );

  // Main Dashboard Data Fetch
  const [loadError, setLoadError] = useState(null);

  const loadDashboard = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const data = await fetchLiveMisDashboardData({
        startDate,
        endDate,
        periodType: effectivePeriodKind,
        selectedUsers: selectedUsers.length > 0 ? selectedUsers : ["all"],
        companyFilter,
      });

      const rows = data.peopleRows || [];
      setPeopleRows(rows);
      setAvailableCompanies(data.companies || []);

      // Seed inline Next Week drafts from any saved commitment for the active period
      const drafts = {};
      rows.forEach((r) => {
        drafts[r.user_name] = {
          plannedNotDone:
            r.nextPlannedNotDoneSaved !== null && r.nextPlannedNotDoneSaved !== undefined
              ? String(r.nextPlannedNotDoneSaved)
              : "",
          plannedLate:
            r.nextPlannedLateSaved !== null && r.nextPlannedLateSaved !== undefined
              ? String(r.nextPlannedLateSaved)
              : "",
          commitment: r.nextCommitmentSaved || "",
        };
      });
      setNextDrafts(drafts);
      setCheckedUsers({});
    } catch (err) {
      console.error("Failed to load MIS dashboard:", err);
      setLoadError(err?.message || "Checklist data failed to load, numbers are incomplete.");
      showToast?.("Error fetching MIS dashboard data", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate, selectedUsers, companyFilter]);

  useEffect(() => {
    if (!canSeeAllUsers) return;
    const timer = setTimeout(() => {
      ensurePreviousPeriodSnapshots().catch(() => {});
    }, 6000);
    return () => clearTimeout(timer);
  }, [canSeeAllUsers]);

  const designations = useMemo(() => {
    const set = new Set();
    peopleRows.forEach((r) => {
      if (r.designation) set.add(r.designation);
    });
    return Array.from(set).sort();
  }, [peopleRows]);

  const filteredPeople = useMemo(() => {
    let rows = peopleRows;
    if (selectedDesignation !== "all") {
      rows = rows.filter((r) => r.designation === selectedDesignation);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      rows = rows.filter(
        (r) =>
          r.user_name.toLowerCase().includes(q) ||
          r.department.toLowerCase().includes(q) ||
          r.company.toLowerCase().includes(q) ||
          (r.commitment || "").toLowerCase().includes(q),
      );
    }
    return rows;
  }, [peopleRows, selectedDesignation, searchQuery]);

  // Section 2.2: All KPI cards & analytics computed in-browser from filteredPeople
  const summary = useMemo(
    () => computeDashboardSummaryFromRows(filteredPeople),
    [filteredPeople],
  );
  const {
    kpiCards,
    topBestPerformers,
    topPendingByUser,
    topWorstPerformers,
    departmentScores,
  } = summary;

  // Multi-select user filter helpers
  const toggleSelectedUser = (uname) => {
    setSelectedUsers((prev) =>
      prev.includes(uname)
        ? prev.filter((u) => u !== uname)
        : [...prev, uname],
    );
  };

  const filteredDirectoryUsers = useMemo(() => {
    const q = userDropdownSearch.trim().toLowerCase();
    if (!q) return allUsers;
    return allUsers.filter(
      (u) =>
        u.user_name.toLowerCase().includes(q) ||
        (u.department || "").toLowerCase().includes(q),
    );
  }, [allUsers, userDropdownSearch]);

  // Inline row selection & drafting
  const selectedRowNames = useMemo(
    () =>
      filteredPeople
        .filter((r) => checkedUsers[r.user_name])
        .map((r) => r.user_name),
    [filteredPeople, checkedUsers],
  );

  const allFilteredChecked =
    filteredPeople.length > 0 &&
    selectedRowNames.length === filteredPeople.length;

  const toggleAllFiltered = () => {
    const nextVal = !allFilteredChecked;
    const next = { ...checkedUsers };
    filteredPeople.forEach((r) => {
      next[r.user_name] = nextVal;
    });
    setCheckedUsers(next);
  };

  const updateDraftField = (userName, field, value) => {
    setNextDrafts((prev) => ({
      ...prev,
      [userName]: {
        ...(prev[userName] || { plannedNotDone: "", plannedLate: "", commitment: "" }),
        [field]: value,
      },
    }));
    setCheckedUsers((prev) => ({ ...prev, [userName]: true }));
  };

  // Submit ticked inline commitments (Section 4.2: freezes on-screen numbers, split per company)
  const handleSubmitCommitments = async () => {
    if (selectedRowNames.length === 0) {
      showToast?.("Select at least one employee row to submit", "warning");
      return;
    }
    try {
      setSubmitting(true);
      const selectedRows = filteredPeople.filter((r) =>
        checkedUsers[r.user_name],
      );

      // Split per company cleanly (Section 4.2)
      const byCompany = new Map();
      selectedRows.forEach((r) => {
        const comp = r.company || "Botivate";
        if (!byCompany.has(comp)) byCompany.set(comp, []);
        const d = nextDrafts[r.user_name] || {};
        byCompany.get(comp).push({
          ...r,
          date_start: startDate,
          date_end: endDate,
          period_type: effectivePeriodKind,
          percent_not_done:
            d.plannedNotDone !== "" && d.plannedNotDone !== undefined
              ? Number(d.plannedNotDone)
              : r.currentPercentNotDone,
          percent_not_done_on_time:
            d.plannedLate !== "" && d.plannedLate !== undefined
              ? Number(d.plannedLate)
              : r.currentPercentNotDoneOnTime,
          commitment: d.commitment || r.commitment || "",
          status: r.pending === 0 ? "achieved" : "pending",
          source: "MANUAL",
        });
      });

      let totalSaved = 0;
      for (const [, companyRows] of byCompany.entries()) {
        const res = await saveBulkCommitments(
          companyRows,
          { startDate, endDate, periodType: effectivePeriodKind },
          "MANUAL",
        );
        totalSaved += res.count || 0;
      }

      showToast?.(
        `Submitted commitments for ${totalSaved} employee(s) across ${byCompany.size} company group(s)`,
        "success",
      );
      await loadDashboard();
    } catch (err) {
      console.error(err);
      showToast?.("Failed to submit commitments", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveModalCommitment = async (updatedData) => {
    const res = await saveMisCommitment({ ...updatedData, source: "MANUAL" });
    if (res.error) {
      showToast?.("Failed to save commitment", "error");
    } else {
      showToast?.("Commitment saved successfully", "success");
      loadDashboard();
    }
  };

  const handleSnapshotAll = async () => {
    try {
      setSubmitting(true);
      const res = await saveBulkCommitments(
        filteredPeople.map((r) => ({
          ...r,
          date_start: startDate,
          date_end: endDate,
          period_type: effectivePeriodKind,
          source: "MANUAL",
        })),
        { startDate, endDate, periodType: effectivePeriodKind },
        "MANUAL",
      );
      if (res.error) {
        showToast?.("Failed to record review commitments", "error");
      } else {
        showToast?.(
          `Recorded review snapshot for ${res.count} employee(s)`,
          "success",
        );
        loadDashboard();
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportPdf = () => {
    const rangeDisplay = formatRangeDisplay(startDate, endDate);
    exportMisDashboardPdf({
      kpiCards,
      peopleRows: filteredPeople,
      dateRangeDisplay: rangeDisplay,
      periodType: effectivePeriodKind === "weekly" ? "Weekly" : "Monthly",
      scoreMode,
    });
    showToast?.("MIS PDF Report downloaded", "success");
  };

  const dateRangeDisplay = formatRangeDisplay(startDate, endDate);
  const isNeg = scoreMode === "negative";
  const periodLabelWord = effectivePeriodKind === "monthly" ? "MONTH" : "WEEK";

  const getScoreBadge = (score) => {
    if (score?.includes("Positive")) {
      return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800";
    }
    if (score?.includes("Average")) {
      return "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800";
    }
    return "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800";
  };

  const renderPctCell = (posVal, negVal, positiveColorClass) => {
    if (posVal === null || posVal === undefined) {
      return <span className="text-slate-400">—</span>;
    }
    if (isNeg) {
      const n = Number(negVal || 0);
      return (
        <span className="text-rose-600 dark:text-rose-400 font-bold tabular-nums">
          {n > 0 ? `-${n}%` : "0%"}
        </span>
      );
    }
    return (
      <span className={`${positiveColorClass} font-bold tabular-nums`}>
        {posVal}%
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 p-4 md:p-6 lg:p-8 space-y-6">
      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-200">
          <span>
            Checklist data failed to load, numbers are incomplete ({loadError})
          </span>
          <button
            type="button"
            onClick={loadDashboard}
            className="shrink-0 rounded-lg bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700"
          >
            Retry
          </button>
        </div>
      )}
      {/* 1. Header Section */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            <span>
              MIS · {effectivePeriodKind === "weekly" ? "WEEKLY" : "MONTHLY"} REVIEW
            </span>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            {canSeeAllUsers ? "Admin Dashboard" : "My MIS Dashboard"}
          </h1>
          <p className="text-xs md:text-sm text-slate-500 dark:text-slate-400">
            {dateRangeDisplay} · {kpiCards.totalEmployees} people tracked
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canSeeAllUsers && <AutoSubmitControl onSubmitted={loadDashboard} />}

          <button
            type="button"
            onClick={() => setIsPerfHistoryOpen(true)}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/40 border border-blue-200 dark:border-blue-800/60 rounded-xl transition-all cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Performance history
          </button>

          <Link
            to="/dashboard/mis/history_commitment"
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 border border-slate-200 dark:border-slate-700 rounded-xl transition-all"
          >
            <History className="w-3.5 h-3.5" />
            Commitments
          </Link>

          <button
            onClick={handleExportPdf}
            className="flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-sm hover:shadow transition-all cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Download PDF Report
          </button>
        </div>
      </div>

      {/* 2. Filter & Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* Date Picker Range */}
          <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="bg-transparent border-none p-0 focus:outline-none text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
            />
            <span className="text-slate-400 font-bold">→</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="bg-transparent border-none p-0 focus:outline-none text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
            />
          </div>

          {/* Weekly (Mon-Sat) / Monthly (1st-Last) Toggle */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => handlePeriodToggle("weekly")}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                periodType === "weekly"
                  ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-500 hover:text-slate-700 dark:text-slate-400"
              }`}
            >
              Weekly
            </button>
            <button
              type="button"
              onClick={() => handlePeriodToggle("monthly")}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                periodType === "monthly"
                  ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-500 hover:text-slate-700 dark:text-slate-400"
              }`}
            >
              Monthly
            </button>
          </div>

          {/* Multi-Select All Users Dropdown (Admins/Company only) */}
          {canSeeAllUsers && (
            <div className="relative" ref={userDropdownRef}>
              <button
                type="button"
                onClick={() => setUserDropdownOpen((o) => !o)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5 text-slate-400" />
                <span>
                  {selectedUsers.length === 0
                    ? "All Users"
                    : `${selectedUsers.length} User${selectedUsers.length > 1 ? "s" : ""}`}
                </span>
                <ChevronDown className="w-3 h-3 text-slate-400" />
              </button>

              {userDropdownOpen && (
                <div className="absolute left-0 mt-2 w-64 bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-3 z-40 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Filter Users
                    </span>
                    {selectedUsers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedUsers([])}
                        className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                      >
                        Reset to All
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    placeholder="Search user..."
                    value={userDropdownSearch}
                    onChange={(e) => setUserDropdownSearch(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                  <div className="max-h-52 overflow-y-auto space-y-1">
                    {filteredDirectoryUsers.map((u) => {
                      const checked = selectedUsers.includes(u.user_name);
                      return (
                        <label
                          key={u.id || u.user_name}
                          className="flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectedUser(u.user_name)}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span className="font-medium text-slate-800 dark:text-slate-200 capitalize truncate flex-1">
                            {u.user_name}
                          </span>
                          <span className="text-[10px] text-slate-400 truncate max-w-[70px]">
                            {u.company}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Company / Division Switcher */}
          {canSeeAllUsers && availableCompanies.length > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={companyFilter}
                onChange={(e) => setCompanyFilter(e.target.value)}
                className="bg-transparent border-none p-0 focus:outline-none text-xs cursor-pointer text-slate-800 dark:text-slate-200"
              >
                <option value="all">All Companies</option>
                {availableCompanies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Positive (+) / Negative (-) Score Display Toggle (Zero API call!) */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setScoreMode("positive")}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                scoreMode === "positive"
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "text-slate-500 hover:text-slate-700 dark:text-slate-400"
              }`}
            >
              Score: Positive (+)
            </button>
            <button
              type="button"
              onClick={() => setScoreMode("negative")}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                scoreMode === "negative"
                  ? "bg-rose-600 text-white shadow-xs"
                  : "text-slate-500 hover:text-slate-700 dark:text-slate-400"
              }`}
            >
              Negative (−)
            </button>
          </div>
        </div>

        {/* Right: Overall Score & Refresh */}
        <div className="flex items-center gap-2">
          <div
            className={`px-3 py-1 text-xs font-bold rounded-xl border flex items-center gap-1.5 ${getScoreBadge(
              kpiCards.overallScore,
            )}`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{kpiCards.overallScore}</span>
          </div>
          <button
            type="button"
            onClick={loadDashboard}
            disabled={loading}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-blue-600 cursor-pointer"
            title="Refresh live MIS calculation"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* 3. Top 6 KPI Metric Cards (Computed from filtered rows in browser) */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 md:gap-4">
        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border-l-4 border-l-blue-500 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-blue-600 dark:text-blue-400 tabular-nums">
              {kpiCards.totalEmployees}
            </span>
            <div className="w-8 h-8 rounded-xl bg-blue-50 dark:bg-blue-950/50 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mt-2">
            TOTAL EMPLOYEES
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border-l-4 border-l-indigo-500 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-indigo-600 dark:text-indigo-400 tabular-nums">
              {kpiCards.totalTarget}
            </span>
            <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
              <Target className="w-4 h-4" />
            </div>
          </div>
          <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mt-2">
            TOTAL TARGET
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border-l-4 border-l-emerald-500 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
              {kpiCards.completed}
            </span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mt-2">
            COMPLETED
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border-l-4 border-l-orange-500 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-orange-600 dark:text-orange-400 tabular-nums">
              {kpiCards.pendingPeriod}
            </span>
            <div className="w-8 h-8 rounded-xl bg-orange-50 dark:bg-orange-950/50 flex items-center justify-center text-orange-600 dark:text-orange-400">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mt-2">
            PENDING (PERIOD)
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border-l-4 border-l-rose-500 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-rose-600 dark:text-rose-400 tabular-nums">
              {kpiCards.allPending.toLocaleString()}
            </span>
            <div className="w-8 h-8 rounded-xl bg-rose-50 dark:bg-rose-950/50 flex items-center justify-center text-rose-600 dark:text-rose-400">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mt-2">
            ALL PENDING (TILL DATE)
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border-l-4 border-l-amber-500 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
              {kpiCards.completionRate}%
            </span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-950/50 flex items-center justify-center text-amber-600 dark:text-amber-400">
              <BarChart3 className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 dark:text-slate-400 mt-2">
            <span>COMPLETION RATE</span>
            <span className="text-slate-400">
              {kpiCards.completed} / {kpiCards.totalTarget}
            </span>
          </div>
        </div>
      </div>

      {/* 4. List of People Table (This Period + Last Period Commitment + Next Period Inputs) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="p-4 md:p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              List of People
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click any employee&apos;s name to inspect system-by-system breakdown and individual tasks
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search by name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <select
              value={selectedDesignation}
              onChange={(e) => setSelectedDesignation(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none cursor-pointer"
            >
              <option value="all">All Designations</option>
              {designations.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            {/* Column Picker */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setColPickerOpen((v) => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl cursor-pointer"
              >
                <Columns className="w-3.5 h-3.5" />
                Columns
              </button>
              {colPickerOpen && (
                <div className="absolute right-0 mt-2 w-52 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 p-3 z-30 space-y-2 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showLastPeriodCols}
                      onChange={(e) => setShowLastPeriodCols(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Last {periodLabelWord.toLowerCase()} commitment
                    </span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showNextPeriodCols}
                      onChange={(e) => setShowNextPeriodCols(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Next {periodLabelWord.toLowerCase()} inputs
                    </span>
                  </label>
                </div>
              )}
            </div>

            {selectedRowNames.length > 0 && (
              <button
                type="button"
                onClick={handleSubmitCommitments}
                disabled={submitting}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs transition-all disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Submit Commitments ({selectedRowNames.length})
              </button>
            )}

            <button
              type="button"
              onClick={handleSnapshotAll}
              disabled={submitting}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 rounded-xl border border-emerald-200 dark:border-emerald-800/60 transition-all disabled:opacity-50 cursor-pointer"
              title="Freeze all visible rows as manual review commitments"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Snapshot Review
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 font-extrabold uppercase tracking-wider text-[10px]">
                <th
                  colSpan={10}
                  className="py-2.5 px-4 bg-slate-50 dark:bg-slate-800/40 text-slate-500 dark:text-slate-400 border-r border-slate-200 dark:border-slate-800"
                >
                  THIS PERIOD
                </th>
                {showLastPeriodCols && (
                  <th
                    colSpan={3}
                    className="py-2.5 px-4 bg-amber-50/70 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300 font-extrabold border-r border-slate-200 dark:border-slate-800"
                  >
                    LAST {periodLabelWord} · COMMITMENT
                  </th>
                )}
                {showNextPeriodCols && (
                  <th
                    colSpan={3}
                    className="py-2.5 px-4 bg-blue-50/70 dark:bg-blue-950/20 text-blue-800 dark:text-blue-300 font-extrabold"
                  >
                    NEXT {periodLabelWord} · PLAN
                  </th>
                )}
              </tr>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                <th className="py-2.5 px-3 w-8">
                  <input
                    type="checkbox"
                    checked={allFilteredChecked}
                    onChange={toggleAllFiltered}
                    className="rounded border-slate-300 cursor-pointer"
                  />
                </th>
                <th className="py-2.5 px-3">NAME</th>
                <th className="py-2.5 px-3">DESIGNATION</th>
                <th className="py-2.5 px-3 text-center">TARGET</th>
                <th className="py-2.5 px-3 text-center">ACTUAL WORK DONE</th>
                <th className="py-2.5 px-3 text-center">
                  {isNeg ? "% NOT DONE" : "% DONE"}
                </th>
                <th className="py-2.5 px-3 text-center">
                  {isNeg ? "% LATE" : "% DONE ON TIME"}
                </th>
                <th className="py-2.5 px-3 text-center">TOTAL WORK DONE</th>
                <th className="py-2.5 px-3 text-center">PENDING</th>
                <th className="py-2.5 px-3 text-center border-r border-slate-200 dark:border-slate-800">
                  ALL PENDING
                </th>
                {showLastPeriodCols && (
                  <>
                    <th className="py-2.5 px-3 text-center bg-amber-50/40 dark:bg-amber-950/10">
                      PLANNED % NOT DONE
                    </th>
                    <th className="py-2.5 px-3 text-center bg-amber-50/40 dark:bg-amber-950/10">
                      PLANNED % LATE
                    </th>
                    <th className="py-2.5 px-3 bg-amber-50/40 dark:bg-amber-950/10 border-r border-slate-200 dark:border-slate-800">
                      COMMITMENT
                    </th>
                  </>
                )}
                {showNextPeriodCols && (
                  <>
                    <th className="py-2.5 px-3 text-center bg-blue-50/40 dark:bg-blue-950/10">
                      PLAN % NOT DONE
                    </th>
                    <th className="py-2.5 px-3 text-center bg-blue-50/40 dark:bg-blue-950/10">
                      PLAN % LATE
                    </th>
                    <th className="py-2.5 px-3 bg-blue-50/40 dark:bg-blue-950/10">
                      NEXT COMMITMENT
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td
                    colSpan={
                      10 +
                      (showLastPeriodCols ? 3 : 0) +
                      (showNextPeriodCols ? 3 : 0)
                    }
                    className="py-12 text-center text-slate-400"
                  >
                    <RefreshCw className="w-5 h-5 mx-auto mb-2 animate-spin text-blue-500" />
                    Calculating live MIS metrics across enabled systems...
                  </td>
                </tr>
              ) : filteredPeople.length === 0 ? (
                <tr>
                  <td
                    colSpan={
                      10 +
                      (showLastPeriodCols ? 3 : 0) +
                      (showNextPeriodCols ? 3 : 0)
                    }
                    className="py-8 text-center text-slate-400"
                  >
                    No employee records found matching your filters.
                  </td>
                </tr>
              ) : (
                filteredPeople.map((r) => {
                  const draft = nextDrafts[r.user_name] || {
                    plannedNotDone: "",
                    plannedLate: "",
                    commitment: "",
                  };
                  const isRowChecked = Boolean(checkedUsers[r.user_name]);

                  return (
                    <tr
                      key={r.id}
                      className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors ${
                        isRowChecked ? "bg-blue-50/30 dark:bg-blue-950/15" : ""
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <input
                          type="checkbox"
                          checked={isRowChecked}
                          onChange={(e) =>
                            setCheckedUsers((prev) => ({
                              ...prev,
                              [r.user_name]: e.target.checked,
                            }))
                          }
                          className="rounded border-slate-300 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => setDetailModalUser(r)}
                          className="flex items-center gap-2.5 text-left group cursor-pointer"
                          title="Click to view system-by-system breakdown & task drill-down"
                        >
                          {r.profile_image ? (
                            <img
                              src={r.profile_image}
                              alt={r.user_name}
                              className="w-7 h-7 shrink-0 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                            />
                          ) : (
                            <div className="w-7 h-7 shrink-0 rounded-full bg-blue-600 text-white font-bold text-xs flex items-center justify-center uppercase">
                              {r.user_name.charAt(0)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-white capitalize group-hover:text-blue-600 dark:group-hover:text-blue-400 group-hover:underline">
                              {r.user_name}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {r.company}
                              {r.misSectionsCount > 0
                                ? ` · ${r.misSectionsCount} MIS pages`
                                : ""}
                            </div>
                          </div>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                        {r.designation}
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                        {r.target}
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                        {r.actualWorkDone}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {renderPctCell(
                          r.percentDone,
                          r.weeklyWorkDone,
                          r.percentDone >= 80
                            ? "text-emerald-600"
                            : r.percentDone >= 50
                              ? "text-amber-600"
                              : "text-rose-600",
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {renderPctCell(
                          r.percentDoneOnTime,
                          r.weeklyWorkDoneOnTime,
                          r.percentDoneOnTime >= 80
                            ? "text-teal-600"
                            : "text-amber-600",
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center text-slate-700 dark:text-slate-300 font-semibold tabular-nums">
                        {r.totalWorkDone}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full font-bold text-[10px] tabular-nums ${
                            r.pending === 0
                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                              : "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                          }`}
                        >
                          {r.pending}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold text-slate-700 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800 tabular-nums">
                        {r.allPending}
                      </td>

                      {showLastPeriodCols && (
                        <>
                          <td className="py-2.5 px-3 text-center bg-amber-50/20 dark:bg-amber-950/5 text-slate-600 dark:text-slate-400 tabular-nums">
                            {r.plannedPercentNotDone}%
                          </td>
                          <td className="py-2.5 px-3 text-center bg-amber-50/20 dark:bg-amber-950/5 text-slate-600 dark:text-slate-400 tabular-nums">
                            {r.plannedPercentNotDoneOnTime}%
                          </td>
                          <td className="py-2.5 px-3 bg-amber-50/20 dark:bg-amber-950/5 border-r border-slate-200 dark:border-slate-800">
                            <div className="flex items-center justify-between gap-2 max-w-[190px]">
                              <span
                                className="text-slate-700 dark:text-slate-300 truncate"
                                title={r.commitment || "No commitment"}
                              >
                                {r.commitment || "—"}
                              </span>
                              {r.lastCommitmentSource && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase flex-shrink-0 ${
                                    r.lastCommitmentSource === "AUTO"
                                      ? "bg-purple-100 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300"
                                      : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                  }`}
                                >
                                  {r.lastCommitmentSource}
                                </span>
                              )}
                            </div>
                          </td>
                        </>
                      )}

                      {showNextPeriodCols && (
                        <>
                          <td className="py-2 px-2 text-center bg-blue-50/20 dark:bg-blue-950/5">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={draft.plannedNotDone}
                              placeholder={String(r.currentPercentNotDone)}
                              onChange={(e) =>
                                updateDraftField(
                                  r.user_name,
                                  "plannedNotDone",
                                  e.target.value,
                                )
                              }
                              className="w-16 px-2 py-1 text-center text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                          </td>
                          <td className="py-2 px-2 text-center bg-blue-50/20 dark:bg-blue-950/5">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={draft.plannedLate}
                              placeholder={String(r.currentPercentNotDoneOnTime)}
                              onChange={(e) =>
                                updateDraftField(
                                  r.user_name,
                                  "plannedLate",
                                  e.target.value,
                                )
                              }
                              className="w-16 px-2 py-1 text-center text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                          </td>
                          <td className="py-2 px-3 bg-blue-50/20 dark:bg-blue-950/5">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={draft.commitment}
                                placeholder="Enter next commitment..."
                                onChange={(e) =>
                                  updateDraftField(
                                    r.user_name,
                                    "commitment",
                                    e.target.value,
                                  )
                                }
                                className="w-40 px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveModalUser(r);
                                  setIsCommitmentModalOpen(true);
                                }}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Open full commitment modal"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Lower Analytics Section */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Trophy className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Top 5 Best Performers
                </h3>
              </div>
              <span className="text-[10px] font-semibold text-slate-400 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-lg">
                {dateRangeDisplay.split("-")[0]?.trim() || "Period"}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1 mb-3">
              % Done, then on time, work done, pending
            </p>
            <div className="space-y-3">
              {topBestPerformers.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">
                  No performer data
                </p>
              ) : (
                topBestPerformers.map((p, idx) => (
                  <div
                    key={p.user_name}
                    onClick={() => setDetailModalUser(p)}
                    className="flex items-center justify-between cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 p-1 rounded-xl"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                          idx === 0
                            ? "bg-emerald-500 text-white"
                            : "bg-slate-100 dark:bg-slate-800 text-slate-500"
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div className="w-7 h-7 rounded-full bg-slate-800 text-white font-bold text-[10px] flex items-center justify-center uppercase overflow-hidden">
                        {p.profile_image ? (
                          <img
                            src={p.profile_image}
                            alt={p.user_name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          p.user_name.charAt(0)
                        )}
                      </div>
                      <div>
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-100 capitalize">
                          {p.user_name}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {p.company}
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                        {p.percentDone !== null ? `${p.percentDone}%` : "—"}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {p.actualWorkDone}/{p.target} done ·{" "}
                        {p.percentDoneOnTime !== null
                          ? `${p.percentDoneOnTime}%`
                          : "—"}{" "}
                        on time
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="p-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-orange-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Pending Tasks by User
                </h3>
              </div>
              <span className="text-[10px] font-semibold text-slate-400 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-lg">
                {dateRangeDisplay.split("-")[0]?.trim() || "Period"}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1 mb-3">
              Total backlog (all pending) and period pending
            </p>
            <div className="space-y-3">
              {topPendingByUser.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">
                  No pending tasks
                </p>
              ) : (
                topPendingByUser.map((p, idx) => (
                  <div
                    key={p.user_name}
                    onClick={() => setDetailModalUser(p)}
                    className="space-y-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 p-1 rounded-xl"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                            idx === 0
                              ? "bg-rose-500 text-white"
                              : "bg-slate-100 dark:bg-slate-800 text-slate-500"
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <div>
                          <div className="text-xs font-bold text-slate-800 dark:text-slate-100 capitalize">
                            {p.user_name}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {p.company}
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-xs font-extrabold text-orange-600 dark:text-orange-400">
                          {p.allPending}
                        </span>
                        <span className="text-[10px] text-slate-400 ml-1">
                          all ({p.pending} period)
                        </span>
                      </div>
                    </div>
                    <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 overflow-hidden">
                      <div
                        className="bg-orange-500 h-1.5 rounded-full transition-all duration-500"
                        style={{
                          width: `${
                            p.target > 0
                              ? Math.min(100, Math.round((p.pending / p.target) * 100))
                              : p.allPending > 0
                                ? Math.min(100, Math.round((p.allPending / 20) * 100))
                                : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="p-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <TrendingDown className="w-4 h-4 text-rose-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Top 5 Worst Performers
                </h3>
              </div>
              <span className="text-[10px] font-semibold text-slate-400 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-lg">
                {dateRangeDisplay.split("-")[0]?.trim() || "Period"}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1 mb-3">
              Lowest % done first (reverse of best)
            </p>
            <div className="space-y-3">
              {topWorstPerformers.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">
                  No data
                </p>
              ) : (
                topWorstPerformers.map((p, idx) => (
                  <div
                    key={p.user_name}
                    onClick={() => setDetailModalUser(p)}
                    className="flex items-center justify-between cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 p-1 rounded-xl"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                          idx === 0
                            ? "bg-rose-500 text-white"
                            : "bg-slate-100 dark:bg-slate-800 text-slate-500"
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div>
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-100 capitalize">
                          {p.user_name}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {p.company}
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-extrabold text-rose-600 dark:text-rose-400">
                        {p.percentDone !== null ? `${p.percentDone}%` : "—"}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {p.actualWorkDone}/{p.target} done · {p.allPending} backlog
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 6. Department Scores Chart */}
      <div className="p-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Department Scores
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {departmentScores.length} departments · {kpiCards.pendingPeriod}{" "}
                pending works · {kpiCards.overallScore}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs font-semibold">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-orange-400" />
              <span className="text-slate-600 dark:text-slate-300">
                Pending works
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
              <span className="text-slate-600 dark:text-slate-300">
                Work Done %
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-teal-500" />
              <span className="text-slate-600 dark:text-slate-300">
                Done On Time %
              </span>
            </div>
          </div>
        </div>

        <div className="w-full h-72">
          {departmentScores.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              No department data available for chart
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={departmentScores}
                margin={{ top: 20, right: 30, left: 0, bottom: 20 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  opacity={0.15}
                />
                <XAxis
                  dataKey="department"
                  tick={{ fontSize: 11, fill: "#94A3B8" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "#94A3B8" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<DepartmentScoreTooltip />} />
                <Bar
                  dataKey="pending"
                  fill="#FB923C"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={45}
                />
                <Bar
                  dataKey="percentDone"
                  fill="#3B82F6"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={45}
                />
                <Bar
                  dataKey="percentDoneOnTime"
                  fill="#14B8A6"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={45}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Person System-by-System Pop-up & Drill-Down */}
      <UserDetailsModal
        isOpen={Boolean(detailModalUser)}
        onClose={() => setDetailModalUser(null)}
        userRow={detailModalUser}
        scoreMode={scoreMode}
        dateRangeDisplay={dateRangeDisplay}
      />

      {/* Frozen Period Snapshots Pop-up */}
      <PerformanceHistoryModal
        isOpen={isPerfHistoryOpen}
        onClose={() => setIsPerfHistoryOpen(false)}
        canManage={canSeeAllUsers}
        initialPeriodType={effectivePeriodKind}
      />

      {/* Full Record / Edit Commitment Modal */}
      <RecordCommitmentModal
        isOpen={isCommitmentModalOpen}
        onClose={() => setIsCommitmentModalOpen(false)}
        onSave={handleSaveModalCommitment}
        userRow={activeModalUser}
        startDate={startDate}
        endDate={endDate}
        periodType={effectivePeriodKind}
      />
    </div>
  );
}
