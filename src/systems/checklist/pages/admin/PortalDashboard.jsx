import { useState, useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Mail,
  Phone,
  ShieldCheck,
  ClipboardList,
  ArrowRight,
  Sparkles,
  Layers,
  CheckCircle2,
  Boxes,
  MessageCircle,
  ShoppingBag,
  RotateCcw,
  PackageCheck,
  Settings,
  TrendingUp,
  Files,
  RefreshCw,
  ChevronUp,
  ChevronDown,
  Building2,
} from "lucide-react";
import AdminLayout from "../../components/layout/AdminLayout";
import supabase from "../../../../SupabaseClient";
import { isAdministrator } from "../../../../utils/roleUtils";
import {
  getReadablePageIds,
  setStoredPageAccess,
} from "../../../../utils/pagePermissionUtils";
import { usePendingSummary } from "../../../../hooks/usePendingSummary";
import {
  fetchPortalCompletionStats,
  buildPortalSystemMetrics,
} from "../../../../services/portalMetricsService";

const pct = (a, b) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);

function formatJoinedDate(val) {
  if (!val) return "";
  const d = new Date(val);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function MetricRing({ percent, label, strokeClass = "stroke-blue-600 dark:stroke-blue-400" }) {
  const safePct = Math.max(0, Math.min(100, Number(percent) || 0));
  return (
    <div className="bg-gray-50 dark:bg-slate-950 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-3.5 flex items-center gap-3.5">
      <svg
        viewBox="0 0 80 80"
        className="w-16 h-16 flex-none -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx="40"
          cy="40"
          r="34"
          fill="none"
          strokeWidth="6"
          className="stroke-gray-200 dark:stroke-slate-800"
        />
        <circle
          cx="40"
          cy="40"
          r="34"
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          className={`${strokeClass} transition-all duration-500`}
          strokeDasharray={`${(safePct * 2.1363).toFixed(1)} 213.63`}
        />
      </svg>
      <div className="min-w-0">
        <b className="block text-2xl font-black text-gray-900 dark:text-white leading-none tabular-nums">
          {safePct}%
        </b>
        <span className="block text-xs font-medium text-gray-500 dark:text-slate-400 mt-1 leading-tight">
          {label}
        </span>
      </div>
    </div>
  );
}

function ProgressBar({
  label,
  percent,
  barClass = "bg-blue-600 dark:bg-blue-500",
}) {
  const safePct = Math.max(0, Math.min(100, Number(percent) || 0));
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-gray-500 dark:text-slate-400 font-medium">
          {label}
        </span>
        <span className="font-bold text-gray-900 dark:text-white tabular-nums">
          {safePct}%
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-gray-200 dark:bg-slate-800 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${barClass}`}
          style={{ width: `${safePct}%` }}
        />
      </div>
    </div>
  );
}

export default function PortalDashboard() {
  const [imgFailed, setImgFailed] = useState(false);
  const [collapsedSteps, setCollapsedSteps] = useState({});

  const [userInfo, setUserInfo] = useState({
    username: localStorage.getItem("user-name") || "Admin User",
    role: (localStorage.getItem("role") || "admin").toUpperCase(),
    designation: "",
    status: "Active",
    employeeId: "",
    department: localStorage.getItem("department") || "",
    division: localStorage.getItem("division") || "",
    reportedBy: "",
    email:
      localStorage.getItem("email_id") ||
      localStorage.getItem("email") ||
      "Not provided",
    phone:
      localStorage.getItem("phone") ||
      localStorage.getItem("contact") ||
      localStorage.getItem("number") ||
      "Not provided",
    profileImage: localStorage.getItem("profile_image") || "",
    createdAt: "",
  });

  useEffect(() => {
    const fetchUserProfile = async () => {
      const storedUsername = localStorage.getItem("user-name");
      const storedUserId = localStorage.getItem("user-id");
      const storedEmail = localStorage.getItem("email_id");

      if (!storedUsername && !storedUserId && !storedEmail) return;

      try {
        let query = supabase.from("users").select("*");
        if (storedUserId) {
          query = query.eq("id", storedUserId);
        } else if (storedUsername) {
          query = query.eq("user_name", storedUsername);
        } else if (storedEmail) {
          query = query.eq("email_id", storedEmail);
        }

        const { data, error } = await query.maybeSingle();

        if (data && !error) {
          const fetchedEmail = data.email_id || data.email || userInfo.email;
          const fetchedPhone =
            data.number || data.phone || data.mobile || userInfo.phone;
          const fetchedRole = (data.role || userInfo.role).toUpperCase();
          const fetchedUsername =
            data.user_name || data.username || userInfo.username;
          const fetchedImg = data.profile_image || userInfo.profileImage;

          setUserInfo({
            username: fetchedUsername,
            role: fetchedRole,
            designation: data.Designation || data.designation || "",
            status: data.status || "Active",
            employeeId: data.employee_id || "",
            department: data.department || "",
            division: data.division || "",
            reportedBy: data.reported_by || "",
            email: fetchedEmail || "Not provided",
            phone: fetchedPhone ? String(fetchedPhone) : "Not provided",
            profileImage: fetchedImg || "",
            createdAt: data.created_at || "",
          });
          setImgFailed(false);

          localStorage.setItem("user-name", fetchedUsername);
          if (data.email_id || data.email)
            localStorage.setItem("email_id", data.email_id || data.email);
          if (data.number || data.phone || data.mobile) {
            const num = data.number || data.phone || data.mobile;
            localStorage.setItem("phone", String(num));
            localStorage.setItem("contact", String(num));
          }
          if (data.role) localStorage.setItem("role", data.role);
          if (data.department !== undefined)
            localStorage.setItem("department", data.department || "");
          if (data.division !== undefined)
            localStorage.setItem("division", data.division || "");
          if (data.page_access) setStoredPageAccess(data.page_access);
          if (data.profile_image)
            localStorage.setItem("profile_image", data.profile_image);
        }
      } catch (err) {
        console.error("Error fetching user profile in PortalDashboard:", err);
      }
    };

    fetchUserProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  const storedRole = localStorage.getItem("role") || "";
  const storedUsername = localStorage.getItem("user-name") || "";
  const isSuperAdmin = isAdministrator(storedRole, storedUsername);
  const rawPageAccess = localStorage.getItem("page_access") || "";
  const allowedPages = useMemo(
    () => (rawPageAccess ? getReadablePageIds(rawPageAccess) : []),
    [rawPageAccess],
  );

  const ALL_SYSTEM_MODULES = useMemo(
    () => [
      {
        id: "checklist",
        name: "Checklist & Delegation Module",
        subtitle: "Operational checklists & delegation",
        link: "/dashboard/admin",
        btnText: "Launch Module",
        icon: ClipboardList,
        colorClass: "from-blue-600 to-indigo-600",
        borderHover: "hover:border-blue-500/70 dark:hover:border-blue-500/70",
        btnColor: "bg-blue-600 hover:bg-blue-700",
        isAllowed:
          isSuperAdmin ||
          allowedPages === "all" ||
          allowedPages.some((p) => p.startsWith("checklist_")),
      },
      {
        id: "inventory",
        name: "Inventory Management Module",
        subtitle: "Stock, reorders & transfers",
        link: "/dashboard/inventory",
        btnText: "Launch IMS Module",
        icon: Boxes,
        colorClass: "from-indigo-600 to-blue-600",
        borderHover: "hover:border-indigo-500/70 dark:hover:border-indigo-500/70",
        btnColor: "bg-indigo-600 hover:bg-indigo-700",
        isAllowed:
          isSuperAdmin ||
          allowedPages === "all" ||
          allowedPages.some((p) => p.startsWith("inventory_")),
      },
      {
        id: "purchase",
        name: "Purchase System Module",
        subtitle: "Indents, POs, lifting & GRN",
        link: "/dashboard/purchase",
        btnText: "Launch Purchase System",
        icon: ShoppingBag,
        colorClass: "from-blue-600 to-cyan-600",
        borderHover: "hover:border-blue-500/70 dark:hover:border-blue-500/70",
        btnColor: "bg-blue-600 hover:bg-blue-700",
        isAllowed:
          isSuperAdmin ||
          allowedPages === "all" ||
          allowedPages.some(
            (p) => p.startsWith("purchase_") && !p.startsWith("purchase_return_"),
          ),
      },
      {
        id: "purchase_return",
        name: "Purchase Return (ReturnTrack)",
        subtitle: "Reverse logistics & debit notes",
        link: "/dashboard/purchase-return",
        btnText: "Launch ReturnTrack",
        icon: RotateCcw,
        colorClass: "from-rose-600 to-amber-600",
        borderHover: "hover:border-rose-500/70 dark:hover:border-rose-500/70",
        btnColor: "bg-rose-600 hover:bg-rose-700",
        isAllowed:
          isSuperAdmin ||
          allowedPages === "all" ||
          allowedPages.some((p) => p.startsWith("purchase_return_")),
      },
      {
        id: "leads",
        name: "Leads & CRM System",
        subtitle: "Follow-ups & quotation pipeline",
        link: (() => {
          if (
            isSuperAdmin ||
            allowedPages === "all" ||
            allowedPages.includes("leads_dashboard")
          )
            return "/dashboard/leads";
          if (
            allowedPages.includes("leads_new_lead") ||
            allowedPages.includes("leads_entry")
          )
            return "/dashboard/leads/new-lead";
          if (
            allowedPages.includes("leads_followup_tracker") ||
            allowedPages.includes("leads_followup")
          )
            return "/dashboard/leads/followup-tracker";
          if (
            allowedPages.includes("leads_pending_quotation") ||
            allowedPages.includes("leads_quotation")
          )
            return "/dashboard/leads/pending-quotation";
          if (allowedPages.includes("leads_quotation_approval"))
            return "/dashboard/leads/quotation-approval";
          if (
            allowedPages.includes("leads_quotation_tracker") ||
            allowedPages.includes("leads_advance_payment")
          )
            return "/dashboard/leads/quotation-tracker";
          if (allowedPages.includes("leads_contacts"))
            return "/dashboard/leads/contacts";
          if (allowedPages.includes("leads_calendar"))
            return "/dashboard/leads/calendar";
          if (
            allowedPages.includes("settings_leads") ||
            allowedPages.includes("leads_settings")
          )
            return "/dashboard/global-settings?tab=leads_master";
          return "/dashboard/leads";
        })(),
        btnText: "Launch Leads System",
        icon: TrendingUp,
        colorClass: "from-sky-600 to-blue-600",
        borderHover: "hover:border-sky-500/70 dark:hover:border-sky-500/70",
        btnColor: "bg-sky-600 hover:bg-sky-700",
        isAllowed:
          isSuperAdmin ||
          allowedPages === "all" ||
          allowedPages.some((p) => p.startsWith("leads_") || p === "settings_leads"),
      },
      {
        id: "order_delivery",
        name: "Order Management (O2D)",
        subtitle: "Orders, dispatch & delivery",
        link: "/dashboard/order-delivery",
        btnText: "Launch Order Management",
        icon: PackageCheck,
        colorClass: "from-amber-600 to-orange-600",
        borderHover: "hover:border-amber-500/70 dark:hover:border-amber-500/70",
        btnColor: "bg-amber-600 hover:bg-amber-700",
        isAllowed:
          isSuperAdmin ||
          allowedPages === "all" ||
          allowedPages.some((p) => p.startsWith("o2d_")),
      },
      {
        id: "order_return",
        name: "Order Return (Customer Return)",
        subtitle: "Customer returns & credit notes",
        link: "/dashboard/order-return",
        btnText: "Launch Order Return",
        icon: RotateCcw,
        colorClass: "from-rose-600 to-pink-600",
        borderHover: "hover:border-rose-500/70 dark:hover:border-rose-500/70",
        btnColor: "bg-rose-600 hover:bg-rose-700",
        isAllowed: true,
      },
      {
        id: "docs",
        name: "Docs & Subscriptions",
        subtitle: "Vault, renewals & loans",
        link: (() => {
          if (
            isSuperAdmin ||
            allowedPages === "all" ||
            allowedPages.includes("docs_dashboard")
          )
            return "/dashboard/docs/dashboard";
          if (allowedPages.includes("docs_resources"))
            return "/dashboard/docs/resources";
          if (allowedPages.includes("docs_all")) return "/dashboard/docs/all";
          if (allowedPages.includes("docs_renewal"))
            return "/dashboard/docs/renewal";
          if (allowedPages.includes("docs_shared"))
            return "/dashboard/docs/shared";
          if (allowedPages.includes("docs_sub_all"))
            return "/dashboard/docs/subscription/all";
          if (allowedPages.includes("docs_sub_approval"))
            return "/dashboard/docs/subscription/approval";
          if (allowedPages.includes("docs_sub_payment"))
            return "/dashboard/docs/subscription/payment";
          if (allowedPages.includes("docs_sub_renewal"))
            return "/dashboard/docs/subscription/renewal";
          if (allowedPages.includes("docs_loan_all"))
            return "/dashboard/docs/loan/all";
          if (allowedPages.includes("docs_loan_foreclosure"))
            return "/dashboard/docs/loan/foreclosure";
          if (allowedPages.includes("docs_loan_noc"))
            return "/dashboard/docs/loan/noc";
          return "/dashboard/docs/dashboard";
        })(),
        btnText: "Launch Docs & Subscriptions",
        icon: Files,
        colorClass: "from-blue-600 to-indigo-600",
        borderHover: "hover:border-blue-500/70 dark:hover:border-blue-500/70",
        btnColor: "bg-blue-600 hover:bg-blue-700",
        isAllowed:
          isSuperAdmin ||
          allowedPages === "all" ||
          allowedPages.some((p) => p.startsWith("docs_")),
      },
      {
        id: "whatsapp",
        name: "WhatsApp CRM Module",
        subtitle: "Conversations & broadcasts",
        link: "/dashboard/whatsapp/inbox",
        btnText: "Open Chat Inbox",
        icon: MessageCircle,
        colorClass: "from-emerald-600 to-teal-600",
        borderHover: "hover:border-emerald-500/70 dark:hover:border-emerald-500/70",
        btnColor: "bg-emerald-600 hover:bg-emerald-700",
        isAllowed:
          isSuperAdmin ||
          allowedPages === "all" ||
          allowedPages.some((p) => p.startsWith("whatsapp_")),
      },
      {
        id: "global_settings",
        name: "Global Enterprise Settings",
        subtitle: "Users, roles & master catalogs",
        link: "/dashboard/global-settings",
        btnText: "Open Settings",
        icon: Settings,
        colorClass: "from-slate-700 to-slate-900",
        borderHover: "hover:border-slate-500/70 dark:hover:border-slate-500/70",
        btnColor: "bg-slate-700 hover:bg-slate-800",
        isAllowed:
          isSuperAdmin ||
          allowedPages === "all" ||
          allowedPages.some(
            (p) => p.startsWith("settings_") || p === "checklist_settings",
          ),
      },
    ],
    [isSuperAdmin, allowedPages],
  );

  const visibleModules = useMemo(
    () => ALL_SYSTEM_MODULES.filter((m) => m.isAllowed),
    [ALL_SYSTEM_MODULES],
  );

  const allowedModuleIds = useMemo(
    () => visibleModules.map((m) => m.id),
    [visibleModules],
  );

  const {
    systems: pendingSystems,
    isFetching: pendingFetching,
    refetch: refetchPending,
  } = usePendingSummary();

  const {
    data: completionStats,
    isFetching: completionFetching,
    refetch: refetchCompletion,
  } = useQuery({
    queryKey: [
      "portal-completion-stats",
      storedUsername,
      storedRole,
      allowedModuleIds.join(","),
    ],
    queryFn: () =>
      fetchPortalCompletionStats({
        username: storedUsername,
        role: storedRole.toLowerCase(),
        allowedModules: allowedModuleIds,
      }),
    staleTime: 90 * 1000,
    refetchOnWindowFocus: false,
  });

  const portalMetrics = useMemo(
    () =>
      buildPortalSystemMetrics({
        pendingSystems,
        completionStats: completionStats || {},
        username: storedUsername,
        role: storedRole,
      }),
    [pendingSystems, completionStats, storedUsername, storedRole],
  );

  const isSyncing = pendingFetching || completionFetching;

  const handleRefresh = () => {
    refetchPending();
    refetchCompletion();
  };

  const toggleSteps = (id) => {
    setCollapsedSteps((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const joinedLabel = formatJoinedDate(userInfo.createdAt);

  const profileRows = [
    userInfo.employeeId ? ["Employee ID", userInfo.employeeId] : null,
    userInfo.department ? ["Department", userInfo.department] : null,
    ["Division", userInfo.division || "All Divisions"],
    userInfo.reportedBy ? ["Reporting to", userInfo.reportedBy] : null,
    [
      "Clearance",
      isSuperAdmin
        ? "Super Admin"
        : `${visibleModules.length} System${visibleModules.length === 1 ? "" : "s"}`,
    ],
    joinedLabel ? ["Joined", joinedLabel] : null,
  ].filter(Boolean);

  return (
    <AdminLayout>
      <div className="max-w-7xl mx-auto p-4 md:p-8 space-y-8 theme-transition">
        {/* --- Header Banner --- */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 dark:border-slate-800 pb-6">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2.5 bg-blue-600/10 dark:bg-blue-500/20 rounded-xl text-blue-600 dark:text-blue-400">
                <Layers size={28} />
              </div>
              <h1 className="text-3xl md:text-4xl font-black text-gray-900 dark:text-white tracking-tight">
                Portal{" "}
                <span className="text-blue-600 dark:text-blue-400">
                  Dashboard
                </span>
              </h1>
            </div>
            <p className="text-gray-500 dark:text-slate-400 font-medium text-sm md:text-base">
              Unified enterprise ecosystem for authorized system modules, live
              task metrics, and staff profile overview.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 rounded-xl text-gray-700 dark:text-slate-200 text-xs font-bold uppercase tracking-wider shadow-sm transition-all cursor-pointer"
              title="Sync live system metrics"
            >
              <RefreshCw
                size={15}
                className={`text-blue-600 dark:text-blue-400 ${
                  isSyncing ? "animate-spin" : ""
                }`}
              />
              <span>{isSyncing ? "Syncing..." : "Refresh Stats"}</span>
            </button>

            <div className="flex items-center gap-2 px-4 py-2 bg-blue-50 dark:bg-slate-900 border border-blue-100 dark:border-blue-900/50 rounded-xl text-blue-700 dark:text-blue-300 text-xs font-bold uppercase tracking-wider">
              <ShieldCheck
                size={18}
                className="text-blue-600 dark:text-blue-400"
              />
              <span>Authenticated Portal Access</span>
            </div>
          </div>
        </div>

        {/* --- Two-Column Staff Profile + Systems Layout (Original Theme) --- */}
        <div className="grid grid-cols-1 lg:grid-cols-[330px_1fr] gap-6 xl:gap-8 items-start">
          {/* Sticky Left Staff Profile Card */}
          <aside className="lg:sticky lg:top-6 bg-white dark:bg-slate-900 rounded-3xl border border-gray-200 dark:border-slate-800/80 p-6 md:p-7 shadow-sm text-center">
            <div className="relative w-36 h-36 mx-auto mb-5">
              <div className="w-full h-full rounded-full p-1.5 border-2 border-blue-500/30 dark:border-blue-400/40 bg-white dark:bg-slate-950 shadow-lg">
                <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center bg-gradient-to-br from-blue-600 to-indigo-700 text-white font-black text-4xl">
                  {userInfo.profileImage && !imgFailed ? (
                    <img
                      src={userInfo.profileImage}
                      alt={userInfo.username}
                      className="w-full h-full object-cover"
                      onError={() => setImgFailed(true)}
                    />
                  ) : (
                    userInfo.username.slice(0, 2).toUpperCase()
                  )}
                </div>
              </div>
              <div
                className="absolute bottom-1 right-1 w-8 h-8 bg-emerald-500 border-4 border-white dark:border-slate-900 rounded-full flex items-center justify-center text-white shadow-sm"
                title={userInfo.status || "Active Account"}
              >
                <CheckCircle2 size={14} strokeWidth={3} />
              </div>
            </div>

            <h2 className="text-2xl font-black text-gray-900 dark:text-white tracking-tight mb-1">
              {userInfo.username}
            </h2>
            <p className="text-sm font-medium text-gray-500 dark:text-slate-400 mb-3">
              {userInfo.designation || `${userInfo.role} Role`}
            </p>
            <div className="inline-flex items-center gap-1.5 px-3.5 py-1 bg-blue-100 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300 rounded-full text-xs font-bold uppercase tracking-widest mb-6">
              <Sparkles size={12} />
              <span>{userInfo.status || "Active"}</span>
            </div>

            {/* Quick Contact Pills */}
            <div className="space-y-2.5 text-left mb-5">
              <div className="bg-gray-50 dark:bg-slate-950 p-3 rounded-2xl border border-gray-100 dark:border-slate-800/70 flex items-center gap-3">
                <div className="p-2 bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-xl flex-shrink-0">
                  <Mail size={16} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-slate-500">
                    Email Address
                  </p>
                  <p
                    className="text-xs font-semibold text-gray-900 dark:text-white truncate"
                    title={userInfo.email}
                  >
                    {userInfo.email}
                  </p>
                </div>
              </div>

              <div className="bg-gray-50 dark:bg-slate-950 p-3 rounded-2xl border border-gray-100 dark:border-slate-800/70 flex items-center gap-3">
                <div className="p-2 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-xl flex-shrink-0">
                  <Phone size={16} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-slate-500">
                    Contact Number
                  </p>
                  <p className="text-xs font-semibold text-gray-900 dark:text-white truncate">
                    {userInfo.phone}
                  </p>
                </div>
              </div>
            </div>

            {/* Staff Metadata Definition List */}
            <dl className="text-left border-t border-gray-100 dark:border-slate-800">
              {profileRows.map(([label, val]) => (
                <div
                  key={label}
                  className="flex items-center justify-between gap-3 py-2.5 border-b border-gray-100 dark:border-slate-800 text-xs"
                >
                  <dt className="font-semibold text-gray-500 dark:text-slate-400 flex-shrink-0">
                    {label}
                  </dt>
                  <dd
                    className="font-bold text-gray-900 dark:text-white text-right truncate"
                    title={String(val)}
                  >
                    {val}
                  </dd>
                </div>
              ))}
            </dl>

            {/* Permissioned System Summary */}
            <div className="mt-5 bg-blue-50/60 dark:bg-slate-950/80 p-3.5 rounded-2xl border border-blue-100 dark:border-blue-900/40 text-left">
              <p className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 mb-1">
                Permissioned System Logic
              </p>
              <p className="text-xs text-gray-600 dark:text-slate-300 leading-relaxed">
                {isSuperAdmin
                  ? "Unrestricted Super Administrator authority across all enterprise modules."
                  : `${visibleModules.length} operational module(s) enabled for your role & page clearance.`}
              </p>
            </div>
          </aside>

          {/* Right Main Section: Authorized System Modules with Live Metrics & Steps */}
          <main className="space-y-5 min-w-0">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-xl md:text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <Building2
                    size={22}
                    className="text-blue-600 dark:text-blue-400"
                  />
                  <span>Systems I Work In</span>
                </h2>
                <p className="text-xs md:text-sm text-gray-500 dark:text-slate-400 mt-0.5">
                  {visibleModules.length} active system
                  {visibleModules.length === 1 ? "" : "s"} · Live tasks,
                  on-time performance, and stage breakdown
                </p>
              </div>
            </div>

            {visibleModules.length > 0 ? (
              <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                {visibleModules.map((mod) => {
                  const IconComponent = mod.icon;
                  const m = portalMetrics[mod.id] || {
                    total: 0,
                    pending: 0,
                    today: 0,
                    overdue: 0,
                    done: 0,
                    onTime: 0,
                    steps: null,
                  };
                  const steps = Array.isArray(m.steps) ? m.steps : null;
                  const hasSteps = Boolean(steps && steps.length > 0);
                  const donePct = pct(m.done, m.total);
                  const onTimePct = pct(m.onTime, m.total);
                  const isStepsCollapsed = Boolean(collapsedSteps[mod.id]);

                  return (
                    <article
                      key={mod.id}
                      className={`group bg-white dark:bg-slate-900 rounded-3xl border-2 border-slate-200 dark:border-slate-800 shadow-lg shadow-blue-500/5 hover:shadow-blue-500/15 ${mod.borderHover} transition-all duration-300 flex flex-col overflow-hidden ${
                        hasSteps ? "xl:col-span-2" : ""
                      }`}
                    >
                      {/* Card Header */}
                      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5 border-b border-gray-100 dark:border-slate-800">
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div
                            className={`w-12 h-12 bg-gradient-to-br ${mod.colorClass} text-white rounded-2xl flex items-center justify-center shadow-md shadow-blue-500/20 flex-shrink-0`}
                          >
                            <IconComponent size={24} />
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-lg md:text-xl font-bold text-gray-900 dark:text-white truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                              {mod.name}
                            </h3>
                            <p className="text-xs text-gray-500 dark:text-slate-400 font-medium">
                              {hasSteps
                                ? `${steps.length} workflow steps · ${mod.subtitle}`
                                : mod.subtitle}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {hasSteps && steps.length > 4 && (
                            <button
                              type="button"
                              onClick={() => toggleSteps(mod.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-700 dark:text-slate-200 text-xs font-semibold hover:border-blue-500 transition-colors cursor-pointer"
                            >
                              <span>
                                {isStepsCollapsed
                                  ? `Show steps (${steps.length})`
                                  : "Hide steps"}
                              </span>
                              {isStepsCollapsed ? (
                                <ChevronDown size={14} />
                              ) : (
                                <ChevronUp size={14} />
                              )}
                            </button>
                          )}

                          <span className="px-3 py-1 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 rounded-full text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                            Active
                          </span>
                        </div>
                      </div>

                      {/* Card Body: Stats + Rings + Steps */}
                      <div className="p-6 space-y-5 flex-1">
                        {/* 4 Stat Boxes */}
                        <div
                          className={`grid grid-cols-2 ${
                            hasSteps ? "sm:grid-cols-4" : "sm:grid-cols-2"
                          } gap-3`}
                        >
                          <div className="bg-gray-50 dark:bg-slate-950 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-3.5">
                            <span className="block text-[11px] font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider">
                              Total task
                            </span>
                            <b className="block text-2xl font-black text-gray-900 dark:text-white mt-1 tabular-nums">
                              {m.total}
                            </b>
                          </div>

                          <div className="bg-gray-50 dark:bg-slate-950 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-3.5">
                            <span className="block text-[11px] font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider">
                              Total pending
                            </span>
                            <b className="block text-2xl font-black text-blue-600 dark:text-blue-400 mt-1 tabular-nums">
                              {m.pending}
                            </b>
                          </div>

                          <div className="bg-gray-50 dark:bg-slate-950 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-3.5">
                            <span className="block text-[11px] font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider">
                              Today pending
                            </span>
                            <b className="block text-2xl font-black text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
                              {m.today}
                            </b>
                          </div>

                          <div
                            className={`rounded-2xl p-3.5 border ${
                              m.overdue > 0
                                ? "bg-rose-50/70 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800"
                                : "bg-gray-50 dark:bg-slate-950 border-gray-200/80 dark:border-slate-800"
                            }`}
                          >
                            <span
                              className={`block text-[11px] font-semibold uppercase tracking-wider ${
                                m.overdue > 0
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-gray-500 dark:text-slate-400"
                              }`}
                            >
                              Overdue pending
                            </span>
                            <b
                              className={`block text-2xl font-black mt-1 tabular-nums ${
                                m.overdue > 0
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-gray-900 dark:text-white"
                              }`}
                            >
                              {m.overdue}
                            </b>
                          </div>
                        </div>

                        {/* 2 Circular Percentage Rings */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <MetricRing
                            percent={donePct}
                            label="Total done %"
                            strokeClass="stroke-blue-600 dark:stroke-blue-400"
                          />
                          <MetricRing
                            percent={onTimePct}
                            label="Total done % on time"
                            strokeClass="stroke-emerald-600 dark:stroke-emerald-400"
                          />
                        </div>

                        {/* Steps Breakdown */}
                        {hasSteps && !isStepsCollapsed && (
                          <div className="border-t border-gray-100 dark:border-slate-800 pt-5 space-y-3">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400">
                              Steps in this system ({steps.length})
                            </h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3.5">
                              {steps.map((step) => (
                                <div
                                  key={step.key}
                                  className="bg-gray-50 dark:bg-slate-950 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-4 flex flex-col gap-3"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <b className="text-sm font-bold text-gray-900 dark:text-white truncate">
                                      {step.name}
                                    </b>
                                    {step.link && (
                                      <Link
                                        to={step.link}
                                        className="text-[11px] font-bold text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 hover:bg-blue-600 hover:text-white dark:hover:bg-blue-500 dark:hover:text-white rounded-full px-2.5 py-0.5 whitespace-nowrap transition-colors"
                                      >
                                        Open step
                                      </Link>
                                    )}
                                  </div>

                                  <div className="grid grid-cols-4 gap-1.5 text-center">
                                    <div className="bg-white dark:bg-slate-900 border border-gray-200/70 dark:border-slate-800 rounded-xl py-1.5 px-1">
                                      <span className="block text-[10px] font-semibold text-gray-400 dark:text-slate-500">
                                        Total
                                      </span>
                                      <b className="text-sm font-extrabold text-gray-900 dark:text-white tabular-nums">
                                        {step.total}
                                      </b>
                                    </div>
                                    <div className="bg-white dark:bg-slate-900 border border-gray-200/70 dark:border-slate-800 rounded-xl py-1.5 px-1">
                                      <span className="block text-[10px] font-semibold text-gray-400 dark:text-slate-500">
                                        Pending
                                      </span>
                                      <b className="text-sm font-extrabold text-blue-600 dark:text-blue-400 tabular-nums">
                                        {step.pending}
                                      </b>
                                    </div>
                                    <div className="bg-white dark:bg-slate-900 border border-gray-200/70 dark:border-slate-800 rounded-xl py-1.5 px-1">
                                      <span className="block text-[10px] font-semibold text-gray-400 dark:text-slate-500">
                                        Today
                                      </span>
                                      <b className="text-sm font-extrabold text-amber-600 dark:text-amber-400 tabular-nums">
                                        {step.today}
                                      </b>
                                    </div>
                                    <div
                                      className={`rounded-xl py-1.5 px-1 border ${
                                        step.overdue > 0
                                          ? "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800"
                                          : "bg-white dark:bg-slate-900 border-gray-200/70 dark:border-slate-800"
                                      }`}
                                    >
                                      <span
                                        className={`block text-[10px] font-semibold ${
                                          step.overdue > 0
                                            ? "text-rose-600 dark:text-rose-400"
                                            : "text-gray-400 dark:text-slate-500"
                                        }`}
                                      >
                                        Overdue
                                      </span>
                                      <b
                                        className={`text-sm font-extrabold tabular-nums ${
                                          step.overdue > 0
                                            ? "text-rose-600 dark:text-rose-400"
                                            : "text-gray-900 dark:text-white"
                                        }`}
                                      >
                                        {step.overdue}
                                      </b>
                                    </div>
                                  </div>

                                  <div className="space-y-2">
                                    <ProgressBar
                                      label="Done %"
                                      percent={pct(step.done, step.total)}
                                      barClass="bg-blue-600 dark:bg-blue-500"
                                    />
                                    <ProgressBar
                                      label="Done % on time"
                                      percent={pct(step.onTime, step.total)}
                                      barClass="bg-emerald-600 dark:bg-emerald-500"
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Card Footer */}
                      <div className="px-6 pb-6 mt-auto">
                        <Link
                          to={mod.link}
                          className={`w-full py-3.5 px-6 ${mod.btnColor} text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-md shadow-blue-500/20 active:scale-[0.99] cursor-pointer`}
                        >
                          <span>{mod.btnText}</span>
                          <ArrowRight size={18} />
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </section>
            ) : (
              <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-3xl border border-gray-200 dark:border-slate-800">
                <p className="text-sm font-bold text-gray-600 dark:text-slate-400">
                  No active system modules assigned. Please contact an
                  Administrator.
                </p>
              </div>
            )}
          </main>
        </div>
      </div>
    </AdminLayout>
  );
}
