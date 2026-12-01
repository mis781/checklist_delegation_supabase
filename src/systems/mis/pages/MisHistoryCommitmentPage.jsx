import { useState, useEffect, useMemo } from "react";
import {
  History,
  Search,
  RefreshCw,
  PlusCircle,
  Trash2,
} from "lucide-react";
import {
  fetchCommitmentHistory,
  fetchPeriodSnapshots,
  fetchMisUsers,
  saveMisCommitment,
  deleteMisCommitment,
  hasFullMisAccess,
} from "../services/misApi";
import RecordCommitmentModal from "../components/RecordCommitmentModal";
import { useMagicToast } from "../../../context/MagicToastContext";
import { getDefaultWeekRange, formatRangeDisplay } from "../constants/misDefaults";

export default function MisHistoryCommitmentPage() {
  const { showToast } = useMagicToast();

  const loggedInUser = localStorage.getItem("user-name") || "";
  const loggedInRole = localStorage.getItem("role") || "";
  const canSeeAllUsers = hasFullMisAccess(loggedInRole, loggedInUser);

  // Tabs: 'commitments' | 'rate_history'
  const [activeTab, setActiveTab] = useState("commitments");

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDateFilter, setSelectedDateFilter] = useState("all");
  const [selectedNameFilter, setSelectedNameFilter] = useState("all");
  const [selectedPeriodFilter, setSelectedPeriodFilter] = useState("all");

  // Data states
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState([]);
  const [snapshots, setSnapshots] = useState([]);
  const [allUsers, setAllUsers] = useState([]);

  // Modal for new commitment
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState(null);

  useEffect(() => {
    if (canSeeAllUsers) {
      fetchMisUsers().then((res) => setAllUsers(res));
    }
  }, [canSeeAllUsers]);

  const loadHistory = async () => {
    try {
      setLoading(true);
      const [commData, snapWeekly, snapMonthly] = await Promise.all([
        fetchCommitmentHistory({
          userName: canSeeAllUsers ? selectedNameFilter : loggedInUser || "all",
          periodType: selectedPeriodFilter,
          searchQuery,
        }),
        fetchPeriodSnapshots({ periodType: "weekly" }),
        fetchPeriodSnapshots({ periodType: "monthly" }),
      ]);
      setRecords(commData);
      setSnapshots([...snapWeekly, ...snapMonthly]);
    } catch (err) {
      console.error("Error loading commitment history:", err);
      showToast?.("Failed to load commitment history", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNameFilter, selectedPeriodFilter, searchQuery]);

  const uniqueDates = useMemo(() => {
    const dates = new Set();
    const src = activeTab === "rate_history" ? snapshots : records;
    src.forEach((r) => {
      const s = String(r.date_start || "").split("T")[0];
      const e = String(r.date_end || "").split("T")[0];
      if (s && e) {
        dates.add(`${s} to ${e}`);
      }
    });
    return Array.from(dates);
  }, [records, snapshots, activeTab]);

  const filteredRecords = useMemo(() => {
    if (selectedDateFilter === "all") return records;
    const [start, end] = selectedDateFilter.split(" to ");
    return records.filter((r) => {
      const s = String(r.date_start || "").split("T")[0];
      const e = String(r.date_end || "").split("T")[0];
      return s === start && e === end;
    });
  }, [records, selectedDateFilter]);

  const filteredSnapshots = useMemo(() => {
    let list = snapshots;
    if (canSeeAllUsers && selectedNameFilter !== "all") {
      list = list.filter((s) => s.user_name === selectedNameFilter);
    }
    if (selectedPeriodFilter !== "all") {
      list = list.filter(
        (s) =>
          String(s.period_type || "weekly").toLowerCase() ===
          selectedPeriodFilter,
      );
    }
    if (selectedDateFilter !== "all") {
      const [start, end] = selectedDateFilter.split(" to ");
      list = list.filter(
        (s) =>
          String(s.date_start || "").split("T")[0] === start &&
          String(s.date_end || "").split("T")[0] === end,
      );
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (s) =>
          s.user_name?.toLowerCase().includes(q) ||
          s.department?.toLowerCase().includes(q) ||
          s.company?.toLowerCase().includes(q),
      );
    }
    return list;
  }, [
    snapshots,
    canSeeAllUsers,
    selectedNameFilter,
    selectedPeriodFilter,
    selectedDateFilter,
    searchQuery,
  ]);

  const activeRows =
    activeTab === "rate_history" ? filteredSnapshots : filteredRecords;

  const uniquePersonsCount = useMemo(() => {
    const names = new Set(activeRows.map((r) => r.user_name));
    return names.size;
  }, [activeRows]);

  const handleSaveCommitment = async (data) => {
    const res = await saveMisCommitment({ ...data, source: "MANUAL" });
    if (res.error) {
      showToast?.("Failed to save commitment", "error");
    } else {
      showToast?.("Commitment recorded successfully", "success");
      loadHistory();
    }
  };

  const handleDelete = async (rec) => {
    const res = await deleteMisCommitment(rec);
    if (res.error) {
      showToast?.("Failed to delete commitment", "error");
    } else {
      showToast?.("Commitment deleted", "success");
      loadHistory();
    }
  };

  const handleAddNewCommitment = () => {
    const defaultUser = canSeeAllUsers
      ? allUsers[0]
      : { user_name: loggedInUser, department: "General", designation: "Employee" };
    setEditingRow({
      user_name: defaultUser?.user_name || "",
      department: defaultUser?.department || "General",
      designation: defaultUser?.designation || "Employee",
      company: defaultUser?.company || "Botivate",
      target: 0,
      actualWorkDone: 0,
      pending: 0,
      allPending: 0,
      commitment: "",
      status: "pending",
      remarks: "",
    });
    setIsModalOpen(true);
  };

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 p-4 md:p-6 lg:p-8 space-y-6">
      {/* 1. Header Section */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shadow-xs">
            <History className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
              History &amp; Commitments
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Audit trail of manual/auto commitments and frozen weekly/monthly performance snapshots
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="px-3 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs border border-slate-200 dark:border-slate-700">
            {activeRows.length} record(s)
          </span>
          {canSeeAllUsers && (
            <button
              onClick={handleAddNewCommitment}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs transition-all cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              Add Record
            </button>
          )}
        </div>
      </div>

      {/* 2. Tabs Bar (Commitments | Rate History) */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => {
            setActiveTab("commitments");
            setSelectedDateFilter("all");
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === "commitments"
              ? "bg-blue-600 text-white shadow-xs"
              : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50"
          }`}
        >
          Commitments ({filteredRecords.length})
        </button>
        <button
          onClick={() => {
            setActiveTab("rate_history");
            setSelectedDateFilter("all");
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === "rate_history"
              ? "bg-blue-600 text-white shadow-xs"
              : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50"
          }`}
        >
          Rate History / Snapshots ({filteredSnapshots.length})
        </button>
      </div>

      {/* 3. Filter Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search by name, department, company or commitment..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedPeriodFilter}
            onChange={(e) => setSelectedPeriodFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none cursor-pointer"
          >
            <option value="all">All Periods</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>

          <select
            value={selectedDateFilter}
            onChange={(e) => setSelectedDateFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none cursor-pointer"
          >
            <option value="all">All Dates</option>
            {uniqueDates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          {canSeeAllUsers && (
            <select
              value={selectedNameFilter}
              onChange={(e) => setSelectedNameFilter(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none cursor-pointer"
            >
              <option value="all">All Names</option>
              {allUsers.map((u) => (
                <option key={u.id || u.user_name} value={u.user_name}>
                  {u.user_name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* 4. Stat Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
          <div className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
            TOTAL {activeTab === "rate_history" ? "SNAPSHOTS" : "RECORDS"}
          </div>
          <div className="text-3xl font-black text-slate-900 dark:text-white mt-1">
            {activeRows.length}
          </div>
        </div>
        <div className="p-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
          <div className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
            UNIQUE PERSONS
          </div>
          <div className="text-3xl font-black text-slate-900 dark:text-white mt-1">
            {uniquePersonsCount}
          </div>
        </div>
      </div>

      {/* 5. Table View */}
      {activeTab === "commitments" ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 font-bold text-slate-900 dark:text-white text-sm">
            Commitment Records
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-3">S.NO</th>
                  <th className="py-2.5 px-3">PERIOD</th>
                  <th className="py-2.5 px-3">SOURCE</th>
                  <th className="py-2.5 px-3">NAME</th>
                  <th className="py-2.5 px-3">COMPANY</th>
                  <th className="py-2.5 px-3">DEPARTMENT</th>
                  <th className="py-2.5 px-3 text-center">TARGET</th>
                  <th className="py-2.5 px-3 text-center">ACTUAL DONE</th>
                  <th className="py-2.5 px-3 text-center">% NOT DONE</th>
                  <th className="py-2.5 px-3 text-center">LATE %</th>
                  <th className="py-2.5 px-3 text-center">PENDING</th>
                  <th className="py-2.5 px-3 text-center">ALL PENDING</th>
                  <th className="py-2.5 px-4 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300 font-extrabold">
                    COMMITMENT
                  </th>
                  {canSeeAllUsers && (
                    <th className="py-2.5 px-3 text-right">ACTION</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr>
                    <td
                      colSpan={canSeeAllUsers ? 14 : 13}
                      className="py-12 text-center text-slate-400"
                    >
                      <RefreshCw className="w-5 h-5 mx-auto mb-2 animate-spin text-blue-500" />
                      Loading commitment history...
                    </td>
                  </tr>
                ) : filteredRecords.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canSeeAllUsers ? 14 : 13}
                      className="py-12 text-center text-slate-400"
                    >
                      No commitment records found.
                    </td>
                  </tr>
                ) : (
                  filteredRecords.map((r, idx) => (
                    <tr
                      key={r.id || idx}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-3 font-semibold text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {formatRangeDisplay(r.date_start, r.date_end) ||
                            `${r.date_start} - ${r.date_end}`}
                        </div>
                        <div className="text-[10px] uppercase text-slate-400">
                          {r.period_type || "weekly"}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            String(r.source || "MANUAL").toUpperCase() === "AUTO"
                              ? "bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300"
                              : "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300"
                          }`}
                        >
                          {r.source || "MANUAL"}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-white capitalize">
                        {r.user_name}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">{r.company}</td>
                      <td className="py-2.5 px-3">{r.department}</td>
                      <td className="py-2.5 px-3 text-center font-bold text-slate-800 dark:text-slate-200">
                        {r.target}
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold text-emerald-600">
                        {r.actual_work_done}
                      </td>
                      <td className="py-2.5 px-3 text-center font-semibold text-rose-600">
                        {r.percent_not_done}%
                      </td>
                      <td className="py-2.5 px-3 text-center font-semibold text-amber-600">
                        {r.percent_not_done_on_time}%
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold text-orange-600">
                        {r.pending}
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold text-rose-600">
                        {r.all_pending}
                      </td>
                      <td className="py-2.5 px-4 bg-rose-50/40 dark:bg-rose-950/10 font-medium text-slate-800 dark:text-slate-200">
                        {r.commitment || "—"}
                      </td>
                      {canSeeAllUsers && (
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleDelete(r)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            title="Delete commitment"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 font-bold text-slate-900 dark:text-white text-sm">
            Rate History (Frozen Period Snapshots)
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-3">PERIOD</th>
                  <th className="py-2.5 px-3">TYPE</th>
                  <th className="py-2.5 px-3">NAME</th>
                  <th className="py-2.5 px-3">COMPANY</th>
                  <th className="py-2.5 px-3 text-center">TARGET</th>
                  <th className="py-2.5 px-3 text-center">ACTUAL DONE</th>
                  <th className="py-2.5 px-3 text-center">% DONE</th>
                  <th className="py-2.5 px-3 text-center">% ON TIME</th>
                  <th className="py-2.5 px-3 text-center">PENDING</th>
                  <th className="py-2.5 px-3 text-center">ALL PENDING</th>
                  <th className="py-2.5 px-3">SCORE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr>
                    <td colSpan={11} className="py-12 text-center text-slate-400">
                      <RefreshCw className="w-5 h-5 mx-auto mb-2 animate-spin text-blue-500" />
                      Loading rate history...
                    </td>
                  </tr>
                ) : filteredSnapshots.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-12 text-center text-slate-400">
                      No snapshots captured yet. Use &quot;Performance history&quot; on the MIS Dashboard to capture a period snapshot.
                    </td>
                  </tr>
                ) : (
                  filteredSnapshots.map((s, idx) => (
                    <tr
                      key={s.id || idx}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-slate-800 dark:text-slate-200">
                        {formatRangeDisplay(s.date_start, s.date_end)}
                      </td>
                      <td className="py-2.5 px-3 uppercase text-[10px] font-bold text-slate-400">
                        {s.period_type}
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
                      <td className="py-2.5 px-3">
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
      )}

      {/* Modal to record commitment */}
      <RecordCommitmentModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSaveCommitment}
        userRow={editingRow}
        startDate={editingRow?.date_start || getDefaultWeekRange().startDate}
        endDate={editingRow?.date_end || getDefaultWeekRange().endDate}
        periodType="weekly"
        usersList={canSeeAllUsers ? allUsers : []}
      />
    </div>
  );
}
