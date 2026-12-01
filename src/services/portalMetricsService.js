import supabase from "../SupabaseClient";
import { fetchAllRows, toDate } from "./pendingSummary/helpers";
import { fetchPurchasePendingItems } from "../systems/purchase/services/purchaseWorkflowApi";
import { fetchInventoryDataApi } from "../redux/api/inventoryApi";
import { fetchTransfersApi } from "../redux/api/transferApi";
import { fetchPurchaseReturns } from "../systems/purchaseReturn/services/purchaseReturnApi";
import { fetchOrderReturns } from "../systems/orderReturn/services/orderReturnApi";
import { readO2DStore } from "./pendingSummary/o2dPending";
import {
  getUserAllowedDepartments,
  getUserAllowedDivisions,
  isAdminOrSuperAdmin,
  isAdministrator,
  isDivisionAllowed,
} from "../utils/roleUtils";

function localDateKey(val) {
  const d = toDate(val);
  if (!d) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function isTodayLocal(val) {
  if (!val) return false;
  return localDateKey(val) === localDateKey(new Date());
}

function isOnOrBeforeDate(actualVal, plannedVal) {
  if (!actualVal) return false;
  if (!plannedVal) return true;
  const aKey = localDateKey(actualVal);
  const pKey = localDateKey(plannedVal);
  if (!aKey || !pKey) return true;
  return aKey <= pKey;
}

function buildPendingStageStats(pendingSystem, stageKey, filterFn = null) {
  const stage = pendingSystem?.stages?.find((st) => st.key === stageKey);
  let items = Array.isArray(stage?.items) ? stage.items : [];
  if (filterFn) items = items.filter(filterFn);
  const pending = items.length;
  const overdue = items.filter((i) => i.isOverdue).length;
  const today = items.filter((i) => isTodayLocal(i.plannedAt || i.createdAt)).length;
  return { pending, overdue, today, items };
}

async function fetchChecklistAndDelegationMetrics({ username, role, allowedDivisions }) {
  const isSuperAdmin = isAdministrator(role, username);
  const isFullAdmin = isAdminOrSuperAdmin(role, username);
  const isHOD = role === "hod";
  const allowedDepartments = getUserAllowedDepartments({ role, username });

  const nowIST = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const todayEndIST = nowIST.toISOString().split("T")[0] + "T23:59:59";
  const pastDate = new Date();
  pastDate.setFullYear(pastDate.getFullYear() - 1);
  const pastDateStr = pastDate.toISOString().split("T")[0] + "T00:00:00";

  let reportingUsers = null;
  if (!isSuperAdmin && isHOD && (!allowedDepartments || allowedDepartments.length === 0) && username) {
    const { data: reports } = await supabase
      .from("users")
      .select("user_name")
      .eq("reported_by", username);
    reportingUsers = [username, ...(reports?.map((r) => r.user_name) || [])];
  }

  const applyScope = (q, useIlike = false) => {
    if (isSuperAdmin) return q;
    if (isHOD) {
      if (allowedDepartments && allowedDepartments.length > 0) {
        return q.in("department", allowedDepartments);
      }
      if (reportingUsers) {
        return q.in("name", reportingUsers);
      }
    }
    if (username && !isFullAdmin) {
      return useIlike ? q.ilike("name", username) : q.eq("name", username);
    }
    return q;
  };

  const [checklistRes, delegationRes, approvalDoneRes] = await Promise.allSettled([
    fetchAllRows(() =>
      applyScope(
        supabase
          .from("checklist")
          .select("planned_date, submission_date, status, division")
          .gte("planned_date", pastDateStr)
          .lte("planned_date", todayEndIST),
      ),
    ),
    fetchAllRows(() =>
      applyScope(
        supabase.from("delegation").select("planned_date, submission_date, status, division"),
        true,
      ),
    ),
    isFullAdmin || isHOD
      ? supabase
          .from("delegation_done")
          .select("id", { count: "exact", head: true })
          .eq("admin_done", true)
      : Promise.resolve({ count: 0 }),
  ]);

  const checklistRows =
    checklistRes.status === "fulfilled" ? checklistRes.value || [] : [];
  const filteredChecklist =
    allowedDivisions && allowedDivisions.length > 0
      ? checklistRows.filter((r) => isDivisionAllowed(r.division, allowedDivisions))
      : checklistRows;

  const clDoneRows = filteredChecklist.filter(
    (r) => r.submission_date !== null && String(r.submission_date).trim() !== "",
  );
  const clOnTime = clDoneRows.filter((r) =>
    isOnOrBeforeDate(r.submission_date, r.planned_date),
  ).length;

  const delegationRows =
    delegationRes.status === "fulfilled" ? delegationRes.value || [] : [];
  const filteredDelegation =
    allowedDivisions && allowedDivisions.length > 0
      ? delegationRows.filter((r) => isDivisionAllowed(r.division, allowedDivisions))
      : delegationRows;

  const delDoneRows = filteredDelegation.filter(
    (r) =>
      r.submission_date !== null &&
      String(r.submission_date).trim() !== "" &&
      String(r.status || "").toLowerCase() === "done",
  );
  const delOnTime = delDoneRows.filter((r) =>
    isOnOrBeforeDate(r.submission_date, r.planned_date),
  ).length;

  const approvalDone =
    approvalDoneRes.status === "fulfilled" ? Number(approvalDoneRes.value?.count || 0) : 0;

  return {
    task: { done: clDoneRows.length, onTime: clOnTime },
    delegation: { done: delDoneRows.length, onTime: delOnTime },
    approval: { done: approvalDone, onTime: approvalDone },
  };
}

async function fetchPurchaseMetrics() {
  const { lookups } = await fetchPurchasePendingItems();
  const {
    indents,
    delegations,
    approvals,
    quotations,
    approvedVendors,
    purchaseOrders,
    payments,
    liftings,
    followups,
    receipts,
    billings,
  } = lookups;

  const indentById = new Map(indents.map((i) => [i.id, i]));
  const poById = new Map();
  purchaseOrders.forEach((p) => {
    if (p.id) poById.set(p.id, p);
    if (p.po_number) poById.set(p.po_number, p);
  });

  const delegatedIds = new Set(delegations.map((d) => d.indent_id).filter(Boolean));
  const approvedIds = new Set(approvals.map((a) => a.indent_id).filter(Boolean));
  const quotedIds = new Set(quotations.map((q) => q.indent_id).filter(Boolean));

  const approvalOnTime = approvals.filter((a) => {
    const ind = indentById.get(a.indent_id);
    return isOnOrBeforeDate(a.approved_at || a.created_at, ind?.required_date);
  }).length;

  const deliveredFollowups = followups.filter((f) =>
    ["received", "delivered", "completed", "complete"].includes(
      String(f.status || "").toLowerCase(),
    ),
  );

  const liftedOnTime = liftings.filter((l) => {
    const po = poById.get(l.po_id);
    return isOnOrBeforeDate(
      l.actual_lifting_date || l.created_at,
      po?.expected_delivery_date || po?.delivery_date,
    );
  }).length;

  const verifiedBillings = billings.filter(
    (b) => b.verification_status === "Verified",
  );

  return {
    delegateApproval: { done: delegatedIds.size, onTime: delegatedIds.size },
    indentApproval: {
      done: approvedIds.size,
      onTime: Math.min(approvedIds.size, approvalOnTime),
    },
    quotation: { done: quotedIds.size, onTime: quotedIds.size },
    approvedVendor: { done: approvedVendors.length, onTime: approvedVendors.length },
    poEntry: { done: purchaseOrders.length, onTime: purchaseOrders.length },
    payment: { done: payments.length, onTime: payments.length },
    followUpVendor: {
      totalOverride: purchaseOrders.length,
      onTime: Math.min(purchaseOrders.length, liftedOnTime),
    },
    transporterFollowUp: {
      done: deliveredFollowups.length,
      onTime: deliveredFollowups.length,
    },
    materialReceived: { done: receipts.length, onTime: receipts.length },
    tallyBilling: { done: verifiedBillings.length, onTime: verifiedBillings.length },
  };
}

async function fetchInventoryMetrics() {
  const [inv, trf] = await Promise.all([fetchInventoryDataApi(), fetchTransfersApi()]);
  const materials = inv.data?.materials || [];
  const indents = inv.data?.indents || [];
  const physicalStocks = inv.data?.physicalStocks || [];
  const transfers = trf.data || [];

  return {
    physicalStock: { total: physicalStocks.length },
    reorder: { total: materials.filter((m) => m.status === "Active").length },
    indent: { total: indents.length },
    transferApproval: { total: transfers.length },
  };
}

async function fetchPurchaseReturnMetrics(allowedDivisions) {
  const returns = await fetchPurchaseReturns();
  const list = Array.isArray(returns) ? returns : [];
  const scoped =
    allowedDivisions && allowedDivisions.length > 0
      ? list.filter((r) => isDivisionAllowed(r.division, allowedDivisions))
      : list;
  return { total: scoped.length };
}

async function fetchOrderReturnMetrics(allowedDivisions) {
  const { returns } = await fetchOrderReturns();
  const list = Array.isArray(returns) ? returns : [];
  const scoped =
    allowedDivisions && allowedDivisions.length > 0
      ? list.filter((r) => isDivisionAllowed(r.company, allowedDivisions))
      : list;
  return { total: scoped.length };
}

async function fetchLeadsMetrics({ allowedDivisions }) {
  const [leadsRes, quotesRes] = await Promise.allSettled([
    supabase.from("leads").select("id, status, division"),
    supabase.from("leads_quotations").select("id, status, division"),
  ]);
  const leads = leadsRes.status === "fulfilled" ? leadsRes.value.data || [] : [];
  const quotes = quotesRes.status === "fulfilled" ? quotesRes.value.data || [] : [];
  const filterDiv = (rows) =>
    allowedDivisions && allowedDivisions.length > 0
      ? rows.filter((r) => isDivisionAllowed(r.division, allowedDivisions))
      : rows;
  return {
    leadsTotal: filterDiv(leads).length,
    quotesTotal: filterDiv(quotes).length,
  };
}

async function fetchDocsMetrics() {
  const [docsRes, subsRes, loansRes, fcRes] = await Promise.allSettled([
    supabase.from("docs_documents").select("id", { count: "exact", head: true }),
    supabase.from("docs_subscriptions").select("id", { count: "exact", head: true }),
    supabase.from("docs_loans").select("id", { count: "exact", head: true }),
    supabase.from("docs_loan_foreclosures").select("id", { count: "exact", head: true }),
  ]);
  const docsCount = docsRes.status === "fulfilled" ? Number(docsRes.value.count || 0) : 0;
  const subsCount = subsRes.status === "fulfilled" ? Number(subsRes.value.count || 0) : 0;
  const loansCount = loansRes.status === "fulfilled" ? Number(loansRes.value.count || 0) : 0;
  const fcCount = fcRes.status === "fulfilled" ? Number(fcRes.value.count || 0) : 0;
  return { docsCount, subsCount, loansCount, fcCount: fcCount || loansCount };
}

async function fetchWhatsappMetrics() {
  const { data, error } = await supabase
    .from("vw_whatsapp_chat_inbox")
    .select("conversation_id, unread_count, last_message_at");
  if (error || !Array.isArray(data)) {
    return { total: 0, pending: 0, today: 0, overdue: 0, done: 0, onTime: 0 };
  }
  const total = data.length;
  const pending = data.filter((r) => Number(r.unread_count || 0) > 0).length;
  const today = data.filter((r) => isTodayLocal(r.last_message_at)).length;
  const done = Math.max(0, total - pending);
  return { total, pending, today, overdue: 0, done, onTime: done };
}

async function fetchGlobalSettingsMetrics() {
  const { data, error } = await supabase
    .from("users")
    .select("id, status, created_at");
  if (error || !Array.isArray(data)) {
    return { total: 0, pending: 0, today: 0, overdue: 0, done: 0, onTime: 0 };
  }
  const total = data.length;
  const done = data.filter(
    (u) => String(u.status || "active").toLowerCase() === "active",
  ).length;
  const pending = Math.max(0, total - done);
  const today = data.filter((u) => isTodayLocal(u.created_at)).length;
  return { total, pending, today, overdue: 0, done, onTime: done };
}

export async function fetchPortalCompletionStats({
  username,
  role,
  allowedModules = [],
}) {
  const allowedDivisions = getUserAllowedDivisions();
  const has = (id) => allowedModules.includes(id);

  const [
    checklistRes,
    purchaseRes,
    inventoryRes,
    purchaseReturnRes,
    orderReturnRes,
    leadsRes,
    docsRes,
    whatsappRes,
    settingsRes,
  ] = await Promise.allSettled([
    has("checklist")
      ? fetchChecklistAndDelegationMetrics({ username, role, allowedDivisions })
      : Promise.resolve(null),
    has("purchase") ? fetchPurchaseMetrics() : Promise.resolve(null),
    has("inventory") ? fetchInventoryMetrics() : Promise.resolve(null),
    has("purchase_return")
      ? fetchPurchaseReturnMetrics(allowedDivisions)
      : Promise.resolve(null),
    has("order_return")
      ? fetchOrderReturnMetrics(allowedDivisions)
      : Promise.resolve(null),
    has("leads") ? fetchLeadsMetrics({ allowedDivisions }) : Promise.resolve(null),
    has("docs") ? fetchDocsMetrics() : Promise.resolve(null),
    has("whatsapp") ? fetchWhatsappMetrics() : Promise.resolve(null),
    has("global_settings") ? fetchGlobalSettingsMetrics() : Promise.resolve(null),
  ]);

  const o2dStore = has("order_delivery") ? readO2DStore() : null;

  return {
    checklist: checklistRes.status === "fulfilled" ? checklistRes.value : null,
    purchase: purchaseRes.status === "fulfilled" ? purchaseRes.value : null,
    inventory: inventoryRes.status === "fulfilled" ? inventoryRes.value : null,
    purchase_return:
      purchaseReturnRes.status === "fulfilled" ? purchaseReturnRes.value : null,
    order_delivery: o2dStore
      ? { total: (o2dStore.receivedOrders || []).length }
      : null,
    order_return:
      orderReturnRes.status === "fulfilled" ? orderReturnRes.value : null,
    leads: leadsRes.status === "fulfilled" ? leadsRes.value : null,
    docs: docsRes.status === "fulfilled" ? docsRes.value : null,
    whatsapp: whatsappRes.status === "fulfilled" ? whatsappRes.value : null,
    global_settings:
      settingsRes.status === "fulfilled" ? settingsRes.value : null,
  };
}

/**
 * Merges live pending summary data (from usePendingSummary) with completion metrics
 * to produce House of Sansa style { total, pending, today, overdue, done, onTime, steps }
 * for each visible system module.
 */
export function buildPortalSystemMetrics({
  pendingSystems = [],
  completionStats = {},
  username = "",
  role = "",
}) {
  const allowedDivisions = getUserAllowedDivisions();
  const isSuperAdmin = isAdministrator(role, username);
  const isFullAdmin = isAdminOrSuperAdmin(role, username);
  const isHOD = String(role || "").toLowerCase() === "hod";
  const clean = (str) => String(str || "").replace(/\s+/g, "").toLowerCase();
  const targetUser = clean(username);

  const byKey = new Map(pendingSystems.map((s) => [s.key, s]));
  const divFilter = (item) =>
    !allowedDivisions ||
    allowedDivisions.length === 0 ||
    isDivisionAllowed(item.division, allowedDivisions);

  const parsePerson = (item) =>
    clean(
      item?.person ||
        item?.raw?.name ||
        item?.raw?.user_name ||
        item?.raw?.doer ||
        item?.raw?.assigned_person ||
        item?.raw?.doer_name ||
        "",
    );

  const sumSteps = (steps) =>
    steps.reduce(
      (acc, st) => ({
        total: acc.total + st.total,
        pending: acc.pending + st.pending,
        today: acc.today + st.today,
        overdue: acc.overdue + st.overdue,
        done: acc.done + st.done,
        onTime: acc.onTime + st.onTime,
      }),
      { total: 0, pending: 0, today: 0, overdue: 0, done: 0, onTime: 0 },
    );

  const result = {};

  // 1. Checklist & Delegation
  {
    const sys = byKey.get("checklist");
    const clStats = completionStats?.checklist || {};
    const personalFilter = (item) =>
      divFilter(item) && (isSuperAdmin || !targetUser || parsePerson(item) === targetUser);

    const taskP = buildPendingStageStats(sys, "task", personalFilter);
    const delP = buildPendingStageStats(sys, "delegation", personalFilter);
    const appP = buildPendingStageStats(sys, "approval", divFilter);

    const steps = [
      {
        key: "task",
        name: "Checklist Tasks",
        link: "/dashboard/task",
        pending: taskP.pending,
        today: taskP.today,
        overdue: taskP.overdue,
        done: clStats.task?.done || 0,
        onTime: clStats.task?.onTime || 0,
        total: (clStats.task?.done || 0) + taskP.pending,
      },
      {
        key: "delegation",
        name: "Delegation",
        link: "/dashboard/delegation",
        pending: delP.pending,
        today: delP.today,
        overdue: delP.overdue,
        done: clStats.delegation?.done || 0,
        onTime: clStats.delegation?.onTime || 0,
        total: (clStats.delegation?.done || 0) + delP.pending,
      },
    ];

    if (isFullAdmin || isHOD) {
      steps.push({
        key: "approval",
        name: "Admin Approval",
        link: "/dashboard/admin-approval",
        pending: appP.pending,
        today: appP.today,
        overdue: appP.overdue,
        done: clStats.approval?.done || 0,
        onTime: clStats.approval?.onTime || 0,
        total: (clStats.approval?.done || 0) + appP.pending,
      });
    }

    result.checklist = { ...sumSteps(steps), steps };
  }

  // 2. Purchase System
  {
    const sys = byKey.get("purchase");
    const purStats = completionStats?.purchase || {};
    const stepDefs = [
      { key: "delegateApproval", name: "Delegate Approvers", link: "/dashboard/purchase/delegate-approval" },
      { key: "indentApproval", name: "Indent Approval", link: "/dashboard/purchase/indent-approval" },
      { key: "quotation", name: "Quotation", link: "/dashboard/purchase/quotation" },
      { key: "approvedVendor", name: "Approved Vendor", link: "/dashboard/purchase/approved-vendor" },
      { key: "poEntry", name: "PO Entry", link: "/dashboard/purchase/po-entry" },
      { key: "payment", name: "Payment", link: "/dashboard/purchase/payment" },
      { key: "followUpVendor", name: "Lift / Follow-up", link: "/dashboard/purchase/follow-up-vendor" },
      { key: "transporterFollowUp", name: "Transporter", link: "/dashboard/purchase/transporter-follow-up" },
      { key: "materialReceived", name: "Receiving (GRN)", link: "/dashboard/purchase/material-received" },
      { key: "tallyBilling", name: "Tally Billing", link: "/dashboard/purchase/receipt-in-tally" },
    ];
    const steps = stepDefs.map((sd) => {
      const p = buildPendingStageStats(sys, sd.key, divFilter);
      const stData = purStats[sd.key] || {};
      const total =
        stData.totalOverride !== undefined
          ? Math.max(stData.totalOverride, p.pending)
          : (stData.done || 0) + p.pending;
      const done =
        stData.totalOverride !== undefined
          ? Math.max(0, total - p.pending)
          : stData.done || 0;
      const onTime = Math.min(done, stData.onTime ?? done);
      return {
        key: sd.key,
        name: sd.name,
        link: sd.link,
        total,
        pending: p.pending,
        today: p.today,
        overdue: p.overdue,
        done,
        onTime,
      };
    });
    result.purchase = { ...sumSteps(steps), steps };
  }

  // 3. Inventory Management
  {
    const sys = byKey.get("inventory");
    const invStats = completionStats?.inventory || {};
    const stepDefs = [
      { key: "physicalStock", name: "Physical Stock", link: "/dashboard/inventory/physical-stock" },
      { key: "reorder", name: "Reorder Alerts", link: "/dashboard/inventory/reorder" },
      { key: "indent", name: "Indent Management", link: "/dashboard/inventory/indent" },
      { key: "transferApproval", name: "Approve Transfer", link: "/dashboard/inventory/transfer-approval" },
    ];
    const steps = stepDefs.map((sd) => {
      const p = buildPendingStageStats(sys, sd.key, divFilter);
      const rawTotal = invStats[sd.key]?.total ?? p.pending;
      const total = Math.max(rawTotal, p.pending);
      const done = Math.max(0, total - p.pending);
      return {
        key: sd.key,
        name: sd.name,
        link: sd.link,
        total,
        pending: p.pending,
        today: p.today,
        overdue: p.overdue,
        done,
        onTime: done,
      };
    });
    result.inventory = { ...sumSteps(steps), steps };
  }

  // 4. Purchase Return
  {
    const sys = byKey.get("purchaseReturn");
    const baseTotal = completionStats?.purchase_return?.total || 0;
    const stepDefs = [
      { key: "approval", name: "Approval", link: "/dashboard/purchase-return/approval" },
      { key: "credit", name: "Credit Note", link: "/dashboard/purchase-return/credit" },
      { key: "logistics", name: "Logistics", link: "/dashboard/purchase-return/logistics" },
      { key: "debitNote", name: "Debit Note", link: "/dashboard/purchase-return/debit-note" },
      { key: "plantReturn", name: "Plant Return", link: "/dashboard/purchase-return/plant-return" },
    ];
    const steps = stepDefs.map((sd) => {
      const p = buildPendingStageStats(sys, sd.key, divFilter);
      const total = Math.max(baseTotal, p.pending);
      const done = Math.max(0, total - p.pending);
      return {
        key: sd.key,
        name: sd.name,
        link: sd.link,
        total,
        pending: p.pending,
        today: p.today,
        overdue: p.overdue,
        done,
        onTime: done,
      };
    });
    result.purchase_return = { ...sumSteps(steps), steps };
  }

  // 5. Order Management (O2D)
  {
    const sys = byKey.get("o2d");
    const baseTotal = completionStats?.order_delivery?.total || 0;
    const stepDefs = [
      { key: "receivedOrder", name: "Received Order", link: "/dashboard/order-delivery/purchase-order" },
      { key: "checkAndValidation", name: "Check & Validation", link: "/dashboard/order-delivery/check-and-validation" },
      { key: "checkForDelivery", name: "Check for Delivery", link: "/dashboard/order-delivery/check-for-delivery" },
      { key: "productionPlanning", name: "Production Planning", link: "/dashboard/order-delivery/production-planning" },
      { key: "dispatchPlanning", name: "Dispatch Planning", link: "/dashboard/order-delivery/dispatch-planning" },
      { key: "packaging", name: "Packaging", link: "/dashboard/order-delivery/packaging" },
      { key: "vehicleLogistic", name: "Vehicle Logistic", link: "/dashboard/order-delivery/vehicle-logistic" },
      { key: "makeCallan", name: "Make Challan", link: "/dashboard/order-delivery/make-callan" },
      { key: "makeInvoice", name: "Make Invoice", link: "/dashboard/order-delivery/make-invoice" },
      { key: "confirmDelivery", name: "Confirm Delivery", link: "/dashboard/order-delivery/confirm-delivery" },
      { key: "payment", name: "Payment", link: "/dashboard/order-delivery/payment" },
    ];
    const steps = stepDefs.map((sd) => {
      const p = buildPendingStageStats(sys, sd.key, divFilter);
      const total = Math.max(baseTotal, p.pending);
      const done = Math.max(0, total - p.pending);
      return {
        key: sd.key,
        name: sd.name,
        link: sd.link,
        total,
        pending: p.pending,
        today: p.today,
        overdue: p.overdue,
        done,
        onTime: done,
      };
    });
    result.order_delivery = { ...sumSteps(steps), steps };
  }

  // 6. Order Return (Customer Return)
  {
    const sys = byKey.get("orderReturn");
    const baseTotal = completionStats?.order_return?.total || 0;
    const stepDefs = [
      { key: "request", name: "Return Request", link: "/dashboard/order-return/request" },
      { key: "approval", name: "Approval", link: "/dashboard/order-return/approval" },
      { key: "debitNote", name: "Debit Note", link: "/dashboard/order-return/debit-note" },
      { key: "vehicle", name: "Vehicle Arrangement", link: "/dashboard/order-return/vehicle" },
      { key: "receiptQc", name: "Receipt & QC", link: "/dashboard/order-return/receipt-qc" },
      { key: "creditNote", name: "Credit Note", link: "/dashboard/order-return/credit-note" },
    ];
    const steps = stepDefs.map((sd) => {
      const p = buildPendingStageStats(sys, sd.key, divFilter);
      const total = Math.max(baseTotal, p.pending);
      const done = Math.max(0, total - p.pending);
      return {
        key: sd.key,
        name: sd.name,
        link: sd.link,
        total,
        pending: p.pending,
        today: p.today,
        overdue: p.overdue,
        done,
        onTime: done,
      };
    });
    result.order_return = { ...sumSteps(steps), steps };
  }

  // 7. Leads & CRM
  {
    const sys = byKey.get("leads");
    const leadStats = completionStats?.leads || {};
    const stepDefs = [
      { key: "followupTracker", name: "Follow-up Tracker", link: "/dashboard/leads/followup-tracker", totalBase: leadStats.leadsTotal || 0 },
      { key: "quotationApproval", name: "Quotation Approval", link: "/dashboard/leads/quotation-approval", totalBase: leadStats.quotesTotal || 0 },
      { key: "quotationTracker", name: "Quotation Tracker", link: "/dashboard/leads/quotation-tracker", totalBase: leadStats.quotesTotal || 0 },
    ];
    const steps = stepDefs.map((sd) => {
      const p = buildPendingStageStats(sys, sd.key, divFilter);
      const total = Math.max(sd.totalBase, p.pending);
      const done = Math.max(0, total - p.pending);
      return {
        key: sd.key,
        name: sd.name,
        link: sd.link,
        total,
        pending: p.pending,
        today: p.today,
        overdue: p.overdue,
        done,
        onTime: done,
      };
    });
    result.leads = { ...sumSteps(steps), steps };
  }

  // 8. Docs & Subscriptions
  {
    const sys = byKey.get("docs");
    const dStats = completionStats?.docs || {};
    const stepDefs = [
      { key: "documentRenewal", name: "Document Renewal", link: "/dashboard/docs/renewal", totalBase: dStats.docsCount || 0 },
      { key: "subscriptionApproval", name: "Sub Approval", link: "/dashboard/docs/subscription/approval", totalBase: dStats.subsCount || 0 },
      { key: "subscriptionPayment", name: "Sub Payment", link: "/dashboard/docs/subscription/payment", totalBase: dStats.subsCount || 0 },
      { key: "subscriptionRenewal", name: "Sub Renewal", link: "/dashboard/docs/subscription/renewal", totalBase: dStats.subsCount || 0 },
      { key: "loanForeclosure", name: "Loan Foreclosure", link: "/dashboard/docs/loan/foreclosure", totalBase: dStats.fcCount || 0 },
      { key: "loanNoc", name: "Loan NOC", link: "/dashboard/docs/loan/noc", totalBase: dStats.loansCount || 0 },
    ];
    const steps = stepDefs.map((sd) => {
      const p = buildPendingStageStats(sys, sd.key, divFilter);
      const total = Math.max(sd.totalBase, p.pending);
      const done = Math.max(0, total - p.pending);
      return {
        key: sd.key,
        name: sd.name,
        link: sd.link,
        total,
        pending: p.pending,
        today: p.today,
        overdue: p.overdue,
        done,
        onTime: done,
      };
    });
    result.docs = { ...sumSteps(steps), steps };
  }

  // 9. WhatsApp CRM (single card, no steps)
  result.whatsapp = completionStats?.whatsapp || {
    total: 0,
    pending: 0,
    today: 0,
    overdue: 0,
    done: 0,
    onTime: 0,
  };

  // 10. Global Enterprise Settings (single card, no steps)
  result.global_settings = completionStats?.global_settings || {
    total: 0,
    pending: 0,
    today: 0,
    overdue: 0,
    done: 0,
    onTime: 0,
  };

  return result;
}
