import supabase from "../../../SupabaseClient";
import { fetchAllRows, pick } from "../../../services/pendingSummary/helpers";
import { fetchChecklistPending } from "../../../services/pendingSummary/checklistPending";
import { readO2DStore, computeO2DPending } from "../../../services/pendingSummary/o2dPending";
import { refreshO2DDataFromSupabase } from "../../orderDelivery/utils/storageManager";
import { fetchPurchasePendingItems } from "../../purchase/services/purchaseWorkflowApi";
import { fetchInventoryDataApi } from "../../../redux/api/inventoryApi";
import { fetchTransfersApi } from "../../../redux/api/transferApi";
import {
  fetchPurchaseReturns,
  fetchPurchaseReturnPendingItems,
} from "../../purchaseReturn/services/purchaseReturnApi";
import { fetchOrderReturns } from "../../orderReturn/services/orderReturnApi";
import { cust, fmsSteps } from "../../orderReturn/constants/orderReturnData";
import { parsePageAccess } from "../../../utils/pagePermissionUtils";
import {
  isAdministrator,
  isDivisionAllowed,
  normalizeDivisionName,
} from "../../../utils/roleUtils";

/**
 * Robust local/IST date parser supporting YYYY-MM-DD, DD/MM/YYYY, ISO, and Date objects.
 * Never uses Date.prototype.toISOString() for local calendar days.
 */
const _parseDateCache = new Map();
export function parseDateSafe(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  const str = String(val).trim();
  if (!str) return null;
  if (_parseDateCache.has(str)) return _parseDateCache.get(str);
  let result = null;

  // DD/MM/YYYY or DD/MM/YYYY HH:mm:ss
  const dmy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmy) {
    const d = new Date(
      Number(dmy[3]),
      Number(dmy[2]) - 1,
      Number(dmy[1]),
      Number(dmy[4] || 0),
      Number(dmy[5] || 0),
      Number(dmy[6] || 0),
    );
    result = isNaN(d.getTime()) ? null : d;
  } else {
    // Bare YYYY-MM-DD (treat as local/IST calendar date, NOT UTC midnight)
    const ymdOnly = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (ymdOnly) {
      const d = new Date(Number(ymdOnly[1]), Number(ymdOnly[2]) - 1, Number(ymdOnly[3]));
      result = isNaN(d.getTime()) ? null : d;
    } else {
      // ISO timestamp or YYYY-MM-DDTHH:mm:ss
      const d = new Date(str);
      result = isNaN(d.getTime()) ? null : d;
    }
  }

  if (_parseDateCache.size > 10000) _parseDateCache.clear();
  _parseDateCache.set(str, result);
  return result;
}

export function startOfDayMs(val) {
  const d = parseDateSafe(val);
  if (!d) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
}

export function endOfDayMs(val) {
  const d = parseDateSafe(val);
  if (!d) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

export function formatLocalDateYmd(val) {
  const d = parseDateSafe(val);
  if (!d) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function cleanUser(val) {
  if (!val) return "";
  if (typeof val === "object") {
    return cleanUser(val.name || val.user_name || val.username || val.given_by || "");
  }
  const str = String(val).trim();
  if (str.startsWith("{")) {
    try {
      const parsed = JSON.parse(str);
      return cleanUser(parsed.name || parsed.user_name || parsed.username || "");
    } catch {
      return str.toLowerCase();
    }
  }
  return str.toLowerCase();
}

/**
 * Common MisWorkItem shape (Section 3 of AutoRocket MIS Architecture).
 */
export function makeWorkItem({
  sectionKey,
  systemKey,
  systemLabel,
  stageLabel,
  label,
  ref = "",
  plannedAt = null,
  reachedAt = null,
  doneAt = null,
  pending = true,
  doneBy = null,
  ownerId = null,
  division = "",
  storedDelayMins = null,
  raw = null,
}) {
  const planned = parseDateSafe(plannedAt);
  const reached = parseDateSafe(reachedAt);
  const done = parseDateSafe(doneAt);
  const effectiveDate = planned || reached || done;
  if (!effectiveDate) return null;

  let late = false;
  let delayDays = 0;

  if (!pending) {
    if (storedDelayMins !== null && storedDelayMins !== undefined && !isNaN(Number(storedDelayMins))) {
      const mins = Number(storedDelayMins);
      late = mins > 0;
      delayDays = mins > 0 ? Math.max(1, Math.round(mins / (60 * 24))) : 0;
    } else if (planned && done) {
      const doneDay = new Date(done.getFullYear(), done.getMonth(), done.getDate()).getTime();
      const planDay = new Date(planned.getFullYear(), planned.getMonth(), planned.getDate()).getTime();
      if (doneDay > planDay) {
        late = true;
        delayDays = Math.max(1, Math.round((doneDay - planDay) / (1000 * 60 * 60 * 24)));
      }
    }
  } else if (planned) {
    const nowDay = new Date();
    const todayStart = new Date(nowDay.getFullYear(), nowDay.getMonth(), nowDay.getDate()).getTime();
    const planDay = new Date(planned.getFullYear(), planned.getMonth(), planned.getDate()).getTime();
    if (planDay < todayStart) {
      delayDays = Math.max(1, Math.round((todayStart - planDay) / (1000 * 60 * 60 * 24)));
    }
  }

  return {
    sectionKey,
    systemKey,
    systemLabel,
    stageLabel,
    label: String(label || ref || "Task").trim(),
    ref: ref ? String(ref) : "",
    date: effectiveDate,
    dateMs: effectiveDate.getTime(),
    plannedAt: planned,
    reachedAt: reached,
    doneAt: done,
    pending: Boolean(pending),
    late,
    delayDays,
    doneBy: doneBy ? cleanUser(doneBy) : null,
    ownerId: ownerId ? cleanUser(ownerId) : null,
    division: division ? String(division).trim() : "",
    raw,
  };
}

/**
 * Section 3.1 Creditability rule:
 * - Assigned work (ownerId set): pending belongs to ownerId only.
 * - Stage/page work (ownerId = null): pending is shared across everyone with .mis on that page.
 * - Finished work: credited only to doneBy (or everyone on the page if doneBy is unknown/null).
 */
export function creditable(item, usernameLower) {
  if (item.pending) {
    return !item.ownerId || item.ownerId === usernameLower;
  }
  return item.doneBy === null || item.doneBy === usernameLower;
}

/**
 * Parse a user's `users.page_access` once to get their `.mis` sections + allowed divisions.
 */
const _userProfileCache = new Map();
export function getUserMisProfile(user) {
  const cacheKey = `${user?.user_name || ""}|${user?.role || ""}|${user?.division || ""}|${user?.page_access || ""}`;
  if (_userProfileCache.has(cacheKey)) return _userProfileCache.get(cacheKey);
  const { all, map } = parsePageAccess(user.page_access || "");
  const misSections = new Set();
  Object.entries(map).forEach(([pageId, entry]) => {
    if (entry?.mis) misSections.add(pageId);
  });

  const rawDiv = typeof user.division === "string" ? user.division.trim() : "";
  let allowedDivisions = null; // null = unrestricted (all)
  if (rawDiv && rawDiv.toLowerCase() !== "all" && rawDiv.toLowerCase() !== "management") {
    const parsed = Array.from(
      new Set(
        rawDiv
          .split(",")
          .map((d) => normalizeDivisionName(d))
          .filter(Boolean),
      ),
    );
    if (parsed.length > 0) allowedDivisions = parsed;
  }

  const profile = {
    usernameLower: cleanUser(user.user_name),
    isAdmin: isAdministrator(user.role, user.user_name),
    hasAllAccessToken: all,
    misSections,
    allowedDivisions,
  };
  if (_userProfileCache.size > 500) _userProfileCache.clear();
  _userProfileCache.set(cacheKey, profile);
  return profile;
}

const ALWAYS_INCLUDED_SECTIONS = new Set([
  "checklist_task",
  "checklist_delegation",
  "maintenance_task",
  "repair_task",
  "ea_task",
]);

export function isSectionIncludedForUser(sectionKey, profile) {
  if (ALWAYS_INCLUDED_SECTIONS.has(sectionKey)) return true;
  return profile.misSections.has(sectionKey);
}

// ============================================================================
// PER-SYSTEM WORK EXTRACTORS
// ============================================================================

async function fetchTasksSafe(primaryTable, fallbackTable = null, columns = "*", orderBy = "task_id") {
  let primaryErr = null;
  try {
    const rows = await fetchAllRows(() =>
      supabase.from(primaryTable).select(columns, { count: "exact" }).order(orderBy, { ascending: true })
    );
    if (rows && rows.length > 0) return rows;
  } catch (err) {
    primaryErr = err;
    console.warn(`MIS Engine: could not read ${primaryTable}:`, err?.message || err);
  }
  if (fallbackTable) {
    try {
      return await fetchAllRows(() =>
        supabase.from(fallbackTable).select(columns, { count: "exact" }).order(orderBy, { ascending: true })
      );
    } catch (fbErr) {
      console.warn(`MIS Engine: fallback ${fallbackTable} failed:`, fbErr?.message || fbErr);
    }
  }
  if (primaryErr) {
    throw new Error(`MIS_FETCH_ERROR: ${primaryTable} failed to load (${primaryErr?.message || primaryErr})`);
  }
  return [];
}

function isTaskCompletedRow(t) {
  if (t.submission_date) return true;
  const s = String(t.status || "").toLowerCase().trim();
  if (
    s === "yes" ||
    s === "done" ||
    s === "approved" ||
    s.includes("done") ||
    s.includes("completed") ||
    s.includes("pending approval") ||
    s.includes("approved")
  ) {
    return true;
  }
  return t.admin_done === true;
}

async function buildChecklistAndAssignedWork(includeApprovalStage, skipChecklistDelegation = false) {
  const [clRows, delRows, mtRows, rpRows, eaRows, approvalPendingRes, delDoneRes] =
    await Promise.allSettled([
      skipChecklistDelegation ? Promise.resolve([]) : fetchTasksSafe("checklist"),
      skipChecklistDelegation ? Promise.resolve([]) : fetchTasksSafe("delegation"),
      fetchTasksSafe("maintenance_tasks", "maintenance", "*", "id"),
      fetchTasksSafe("repair_tasks", "repair", "*", "id"),
      fetchTasksSafe("ea_tasks"),
      includeApprovalStage
        ? fetchChecklistPending({ scope: "all", username: "", role: "admin" })
        : Promise.resolve(null),
      includeApprovalStage
        ? supabase
            .from("delegation_done")
            .select("*")
            .eq("admin_done", true)
        : Promise.resolve({ data: [] }),
    ]);

  const items = [];

  // 1. Checklist occurrences (Deduplicate recurring checklist rows identically to AllTasks / checklistPending)
  const seenCl = new Set();
  (clRows.status === "fulfilled" ? clRows.value : []).forEach((t) => {
    const owner = t.assigned_person || t.name || t.doer_name || t.doer || t.user_name || "";
    const planned = t.planned_date || t.task_start_date || t.created_at;
    const pDay = parseDateSafe(planned);
    const dayKey = pDay ? formatLocalDateYmd(pDay) : "";
    const dedupKey = `${t.division || ""}::${t.task_description || ""}::${owner}::${dayKey}`;
    if (dayKey && seenCl.has(dedupKey)) return;
    if (dayKey) seenCl.add(dedupKey);

    const done = isTaskCompletedRow(t);
    const item = makeWorkItem({
      sectionKey: "checklist_task",
      systemKey: "checklist",
      systemLabel: "Checklist & Delegation",
      stageLabel: "Checklist Task",
      label: t.task_description || t.task_id || "Checklist Task",
      ref: t.task_id || t.id,
      plannedAt: t.planned_date,
      reachedAt: t.task_start_date || t.created_at,
      doneAt: done ? t.submission_date || t.updated_at || t.planned_date : null,
      pending: !done,
      doneBy: done ? owner : null,
      ownerId: owner,
      division: t.division || "",
      raw: t,
    });
    if (item) items.push(item);
  });

  // 2. Delegation tasks
  (delRows.status === "fulfilled" ? delRows.value : []).forEach((t) => {
    const owner = t.assigned_person || t.name || t.doer_name || t.doer || t.user_name || "";
    const done = isTaskCompletedRow(t);
    const item = makeWorkItem({
      sectionKey: "checklist_delegation",
      systemKey: "checklist",
      systemLabel: "Checklist & Delegation",
      stageLabel: "Delegation",
      label: t.task_description || t.task_id || "Delegation Task",
      ref: t.task_id || t.id,
      plannedAt: t.planned_date,
      reachedAt: t.task_start_date || t.created_at,
      doneAt: done ? t.submission_date || t.updated_at || t.planned_date : null,
      pending: !done,
      doneBy: done ? owner : null,
      ownerId: owner,
      division: t.division || "",
      raw: t,
    });
    if (item) items.push(item);
  });

  // 3. Maintenance, Repair, EA personal assigned tasks
  const addAssignedList = (rows, sectionKey, systemKey, systemLabel, stageLabel) => {
    (rows || []).forEach((t) => {
      const owner = t.assigned_person || t.name || t.doer_name || t.doer || t.filled_by || t.user_name || "";
      const done = isTaskCompletedRow(t);
      const item = makeWorkItem({
        sectionKey,
        systemKey,
        systemLabel,
        stageLabel,
        label: t.task_description || t.issue_description || t.description || t.task_id || stageLabel,
        ref: t.task_id || t.id,
        plannedAt: t.planned_date || t.task_start_date,
        reachedAt: t.task_start_date || t.created_at,
        doneAt: done ? t.submission_date || t.updated_at || t.planned_date : null,
        pending: !done,
        doneBy: done ? owner : null,
        ownerId: owner,
        division: t.division || "",
        raw: t,
      });
      if (item) items.push(item);
    });
  };

  addAssignedList(
    mtRows.status === "fulfilled" ? mtRows.value : [],
    "maintenance_task",
    "maintenance",
    "MaintenancePro",
    "Maintenance Task",
  );
  addAssignedList(
    rpRows.status === "fulfilled" ? rpRows.value : [],
    "repair_task",
    "repair",
    "Repair System",
    "Repair Task",
  );
  addAssignedList(
    eaRows.status === "fulfilled" ? eaRows.value : [],
    "ea_task",
    "ea",
    "EA Tasks",
    "EA Task",
  );

  // 4. Checklist Admin Approval (shared stage work, requires checklist_approval.mis)
  if (includeApprovalStage) {
    const pendingApps =
      approvalPendingRes.status === "fulfilled"
        ? approvalPendingRes.value?.approval || []
        : [];
    pendingApps.forEach((p) => {
      const item = makeWorkItem({
        sectionKey: "checklist_approval",
        systemKey: "checklist",
        systemLabel: "Checklist & Delegation",
        stageLabel: "Admin Approval",
        label: p.title || p.ref || "Approval Pending",
        ref: p.ref,
        plannedAt: p.plannedAt,
        reachedAt: p.createdAt,
        pending: true,
        ownerId: null, // shared page work
        division: p.division || "",
        raw: p.raw || p,
      });
      if (item) items.push(item);
    });

    const doneApps =
      delDoneRes.status === "fulfilled" ? delDoneRes.value?.data || [] : [];
    doneApps.forEach((d) => {
      const item = makeWorkItem({
        sectionKey: "checklist_approval",
        systemKey: "checklist",
        systemLabel: "Checklist & Delegation",
        stageLabel: "Admin Approval",
        label: d.task_description || `Task #${d.task_id}`,
        ref: d.task_id || d.id,
        plannedAt: d.created_at,
        reachedAt: d.created_at,
        doneAt: d.updated_at || d.created_at,
        pending: false,
        doneBy: d.approved_by || null,
        ownerId: null,
        division: d.division || "",
        raw: d,
      });
      if (item) items.push(item);
    });
  }

  return items;
}

async function buildPurchaseWork() {
  const { stages, lookups } = await fetchPurchasePendingItems();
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

  const items = [];
  const indentById = new Map(indents.map((i) => [i.id, i]));
  const poById = new Map();
  purchaseOrders.forEach((p) => {
    if (p.id) poById.set(p.id, p);
    if (p.po_number) poById.set(p.po_number, p);
  });

  const stageDefs = [
    { key: "delegateApproval", pageId: "purchase_delegate", label: "Delegate Approvers" },
    { key: "indentApproval", pageId: "purchase_approval", label: "Indent Approval" },
    { key: "quotation", pageId: "purchase_quotation", label: "Quotation" },
    { key: "approvedVendor", pageId: "purchase_approved_vendor", label: "Approved Vendor" },
    { key: "poEntry", pageId: "purchase_po", label: "PO Entry" },
    { key: "payment", pageId: "purchase_payment", label: "Payment" },
    { key: "followUpVendor", pageId: "purchase_lifting", label: "Follow-up Vendor (Lifting)" },
    { key: "transporterFollowUp", pageId: "purchase_transporter", label: "Transporter Follow-up" },
    { key: "materialReceived", pageId: "purchase_grn", label: "Material Received (GRN)" },
    { key: "tallyBilling", pageId: "purchase_tally", label: "Receipt in Tally" },
  ];

  // Pending items directly from canonical stage queues
  stageDefs.forEach((sd) => {
    (stages[sd.key] || []).forEach((r) => {
      const po = r.po_id ? poById.get(r.po_id) : null;
      const div = r.division || r.firm || r.firm_name || po?.division || po?.firm_name || "";
      const ref = r.indent_number || r.po_number || po?.po_number || r.grn_number || r.id;
      const title = r.item_name || po?.item_name || sd.label;
      const item = makeWorkItem({
        sectionKey: sd.pageId,
        systemKey: "purchase",
        systemLabel: "Purchase System",
        stageLabel: sd.label,
        label: `${ref ? `${ref} · ` : ""}${title}`,
        ref,
        plannedAt: r.required_date || r.expected_delivery_date || r.delivery_date || po?.expected_delivery_date || null,
        reachedAt: r.actual_lifting_date || r.invoice_date || r.created_at || po?.created_at,
        pending: true,
        ownerId: null,
        division: div,
        raw: r,
      });
      if (item) items.push(item);
    });
  });

  // Completed items per stage
  const seenDel = new Set();
  delegations.forEach((d) => {
    if (!d.indent_id || seenDel.has(d.indent_id)) return;
    seenDel.add(d.indent_id);
    const ind = indentById.get(d.indent_id);
    const item = makeWorkItem({
      sectionKey: "purchase_delegate",
      systemKey: "purchase",
      systemLabel: "Purchase System",
      stageLabel: "Delegate Approvers",
      label: `${ind?.indent_number || d.indent_id} · ${ind?.item_name || "Delegated"}`,
      ref: ind?.indent_number || d.indent_id,
      plannedAt: ind?.required_date || null,
      reachedAt: ind?.created_at || d.created_at,
      doneAt: d.created_at,
      pending: false,
      doneBy: d.created_by || ind?.created_by || null,
      ownerId: null,
      division: ind?.division || ind?.firm_name || "",
      raw: d,
    });
    if (item) items.push(item);
  });

  const seenApp = new Set();
  approvals.forEach((a) => {
    if (!a.indent_id || seenApp.has(a.indent_id)) return;
    seenApp.add(a.indent_id);
    const ind = indentById.get(a.indent_id);
    const item = makeWorkItem({
      sectionKey: "purchase_approval",
      systemKey: "purchase",
      systemLabel: "Purchase System",
      stageLabel: "Indent Approval",
      label: `${ind?.indent_number || a.indent_id} · ${ind?.item_name || "Approved"}`,
      ref: ind?.indent_number || a.indent_id,
      plannedAt: ind?.required_date || null,
      reachedAt: ind?.created_at || a.created_at,
      doneAt: a.approved_at || a.created_at,
      pending: false,
      doneBy: a.approver_username || a.approved_by || null,
      ownerId: null,
      division: ind?.division || ind?.firm_name || "",
      raw: a,
    });
    if (item) items.push(item);
  });

  const seenQuotes = new Set();
  quotations.forEach((q) => {
    if (!q.indent_id || seenQuotes.has(q.indent_id)) return;
    seenQuotes.add(q.indent_id);
    const ind = indentById.get(q.indent_id);
    const item = makeWorkItem({
      sectionKey: "purchase_quotation",
      systemKey: "purchase",
      systemLabel: "Purchase System",
      stageLabel: "Quotation",
      label: `${ind?.indent_number || q.quotation_number || q.indent_id} · ${ind?.item_name || q.vendor_name || "Quoted"}`,
      ref: ind?.indent_number || q.quotation_number,
      plannedAt: ind?.required_date || null,
      reachedAt: ind?.created_at || q.created_at,
      doneAt: q.created_at,
      pending: false,
      doneBy: q.created_by || null,
      ownerId: null,
      division: ind?.division || ind?.firm_name || "",
      raw: q,
    });
    if (item) items.push(item);
  });

  approvedVendors.forEach((av) => {
    const ind = indentById.get(av.indent_id);
    const item = makeWorkItem({
      sectionKey: "purchase_approved_vendor",
      systemKey: "purchase",
      systemLabel: "Purchase System",
      stageLabel: "Approved Vendor",
      label: `${ind?.indent_number || av.indent_id} · ${av.vendor_name || ind?.item_name || "Vendor Selected"}`,
      ref: ind?.indent_number || av.indent_id,
      plannedAt: ind?.required_date || null,
      reachedAt: ind?.created_at || av.created_at,
      doneAt: av.approved_at || av.created_at,
      pending: false,
      doneBy: av.approved_by || av.created_by || null,
      ownerId: null,
      division: ind?.division || ind?.firm_name || "",
      raw: av,
    });
    if (item) items.push(item);
  });

  purchaseOrders.forEach((po) => {
    const ind = indentById.get(po.indent_id);
    const item = makeWorkItem({
      sectionKey: "purchase_po",
      systemKey: "purchase",
      systemLabel: "Purchase System",
      stageLabel: "PO Entry",
      label: `${po.po_number || po.id} · ${po.item_name || po.vendor_name || "PO Issued"}`,
      ref: po.po_number || po.id,
      plannedAt: ind?.required_date || null,
      reachedAt: ind?.created_at || po.created_at,
      doneAt: po.created_at,
      pending: false,
      doneBy: pick(po, ["created_by", "prepared_by"]) || null,
      ownerId: null,
      division: po.division || po.firm_name || ind?.division || "",
      raw: po,
    });
    if (item) items.push(item);
  });

  payments.forEach((pay) => {
    const po = poById.get(pay.po_id);
    const item = makeWorkItem({
      sectionKey: "purchase_payment",
      systemKey: "purchase",
      systemLabel: "Purchase System",
      stageLabel: "Payment",
      label: `${po?.po_number || pay.po_id || "Payment"} · ${pay.payment_type || "Settled"}`,
      ref: po?.po_number || pay.id,
      plannedAt: po?.expected_delivery_date || null,
      reachedAt: po?.created_at || pay.created_at,
      doneAt: pay.payment_date || pay.created_at,
      pending: false,
      doneBy: pay.created_by || pay.paid_by || null,
      ownerId: null,
      division: po?.division || po?.firm_name || "",
      raw: pay,
    });
    if (item) items.push(item);
  });

  liftings.forEach((lift) => {
    const po = poById.get(lift.po_id);
    const item = makeWorkItem({
      sectionKey: "purchase_lifting",
      systemKey: "purchase",
      systemLabel: "Purchase System",
      stageLabel: "Follow-up Vendor (Lifting)",
      label: `${po?.po_number || lift.po_id} · ${po?.item_name || "Lifted"}`,
      ref: po?.po_number || lift.id,
      plannedAt: po?.expected_delivery_date || po?.delivery_date || null,
      reachedAt: po?.created_at || lift.created_at,
      doneAt: lift.actual_lifting_date || lift.created_at,
      pending: false,
      doneBy: lift.created_by || null,
      ownerId: null,
      division: po?.division || po?.firm_name || lift.division || "",
      raw: lift,
    });
    if (item) items.push(item);
  });

  followups
    .filter((f) =>
      ["received", "delivered", "completed", "complete"].includes(
        String(f.status || "").toLowerCase(),
      ),
    )
    .forEach((f) => {
      const po = poById.get(f.po_id);
      const item = makeWorkItem({
        sectionKey: "purchase_transporter",
        systemKey: "purchase",
        systemLabel: "Purchase System",
        stageLabel: "Transporter Follow-up",
        label: `${po?.po_number || f.po_id || f.id} · Delivered`,
        ref: po?.po_number || f.id,
        plannedAt: f.expected_delivery_date || po?.expected_delivery_date || null,
        reachedAt: f.created_at,
        doneAt: f.updated_at || f.created_at,
        pending: false,
        doneBy: f.created_by || f.updated_by || null,
        ownerId: null,
        division: po?.division || po?.firm_name || "",
        raw: f,
      });
      if (item) items.push(item);
    });

  receipts.forEach((rc) => {
    const po = poById.get(rc.po_id);
    const item = makeWorkItem({
      sectionKey: "purchase_grn",
      systemKey: "purchase",
      systemLabel: "Purchase System",
      stageLabel: "Material Received (GRN)",
      label: `${rc.grn_number || po?.po_number || rc.id} · ${po?.item_name || "GRN"}`,
      ref: rc.grn_number || po?.po_number || rc.id,
      plannedAt: po?.expected_delivery_date || null,
      reachedAt: rc.created_at,
      doneAt: rc.received_date || rc.created_at,
      pending: false,
      doneBy: pick(rc, ["received_by", "created_by"]) || null,
      ownerId: null,
      division: po?.division || po?.firm_name || rc.division || "",
      raw: rc,
    });
    if (item) items.push(item);
  });

  billings
    .filter((b) => b.verification_status === "Verified")
    .forEach((b) => {
      const po = poById.get(b.po_id);
      const item = makeWorkItem({
        sectionKey: "purchase_tally",
        systemKey: "purchase",
        systemLabel: "Purchase System",
        stageLabel: "Receipt in Tally",
        label: `${b.vendor_invoice_number || po?.po_number || b.id} · Tally Verified`,
        ref: b.vendor_invoice_number || po?.po_number || b.id,
        plannedAt: null,
        reachedAt: b.invoice_date || b.created_at,
        doneAt: b.verified_at || b.updated_at || b.created_at,
        pending: false,
        doneBy: b.verified_by || b.created_by || null,
        ownerId: null,
        division: po?.division || po?.firm_name || b.division || "",
        raw: b,
      });
      if (item) items.push(item);
    });

  return items;
}

async function buildO2DWork() {
  try {
    await refreshO2DDataFromSupabase();
  } catch (err) {
    console.warn("MIS O2D refresh note:", err?.message || err);
  }
  const store = readO2DStore();
  const stages = computeO2DPending(store);
  const items = [];
  const orderById = new Map((store.receivedOrders || []).map((o) => [o.orderId, o]));

  const stageMeta = [
    { key: "receivedOrder", pageId: "o2d_purchase_order", label: "Received Order" },
    { key: "checkAndValidation", pageId: "o2d_check_validation", label: "Check & Validation" },
    { key: "checkForDelivery", pageId: "o2d_check_delivery", label: "Check for Delivery" },
    { key: "productionPlanning", pageId: "o2d_production", label: "Production Planning" },
    { key: "dispatchPlanning", pageId: "o2d_dispatch", label: "Dispatch Planning" },
    { key: "packaging", pageId: "o2d_packaging", label: "Packaging" },
    { key: "vehicleLogistic", pageId: "o2d_logistic", label: "Vehicle Logistic" },
    { key: "makeCallan", pageId: "o2d_callan", label: "Make Challan" },
    { key: "makeInvoice", pageId: "o2d_invoice", label: "Make Invoice" },
    { key: "confirmDelivery", pageId: "o2d_confirm_delivery", label: "Confirm Delivery" },
    { key: "payment", pageId: "o2d_payment", label: "Payment" },
  ];

  // Pending items
  stageMeta.forEach((sm) => {
    (stages[sm.key] || []).forEach((o) => {
      const item = makeWorkItem({
        sectionKey: sm.pageId,
        systemKey: "o2d",
        systemLabel: "Order Management (O2D)",
        stageLabel: sm.label,
        label: `${o.orderId || ""} · ${o.partyName || sm.label}`,
        ref: o.orderId,
        plannedAt: o.expectedDeliveryDate || null,
        reachedAt: o.poTimestamp || o.timestamp,
        pending: true,
        ownerId: null,
        division: o.division || o.firm || o.firm_name || "",
        raw: o,
      });
      if (item) items.push(item);
    });
  });

  // Completed history entries
  const addDoneList = (list, pageId, label, doneDateKeys, doneByKeys) => {
    (list || []).forEach((h) => {
      const ord = orderById.get(h.orderId);
      const item = makeWorkItem({
        sectionKey: pageId,
        systemKey: "o2d",
        systemLabel: "Order Management (O2D)",
        stageLabel: label,
        label: `${h.orderId || ""} · ${ord?.partyName || h.partyName || label}`,
        ref: h.orderId || h.dispatchId,
        plannedAt: ord?.expectedDeliveryDate || null,
        reachedAt: ord?.poTimestamp || ord?.timestamp || h.timestamp || h.created_at,
        doneAt: pick(h, doneDateKeys) || h.timestamp || h.created_at,
        pending: false,
        doneBy: pick(h, doneByKeys) || null,
        ownerId: null,
        division: ord?.division || ord?.firm || h.division || "",
        raw: h,
      });
      if (item) items.push(item);
    });
  };

  (store.receivedOrders || [])
    .filter((o) => o.isChecked)
    .forEach((o) => {
      const item = makeWorkItem({
        sectionKey: "o2d_check_validation",
        systemKey: "o2d",
        systemLabel: "Order Management (O2D)",
        stageLabel: "Check & Validation",
        label: `${o.orderId || ""} · ${o.partyName || "Validated"}`,
        ref: o.orderId,
        plannedAt: o.expectedDeliveryDate || null,
        reachedAt: o.poTimestamp || o.timestamp,
        doneAt: o.checkedAt || o.timestamp,
        pending: false,
        doneBy: o.checkedBy || o.responsiblePerson || null,
        ownerId: null,
        division: o.division || o.firm || "",
        raw: o,
      });
      if (item) items.push(item);
    });

  addDoneList(store.deliveryHistory, "o2d_check_delivery", "Check for Delivery", ["timestamp", "created_at"], ["approvedBy", "checkedBy", "createdBy"]);
  addDoneList(store.dispatchHistory, "o2d_dispatch", "Dispatch Planning", ["dispatchDate", "timestamp", "created_at"], ["dispatchedBy", "createdBy"]);
  addDoneList(
    (store.packagingHistory || []).filter((p) => p.packagingStatus === "Yes"),
    "o2d_packaging",
    "Packaging",
    ["packagingDate", "timestamp", "created_at"],
    ["packagedBy", "createdBy"],
  );
  addDoneList(store.logisticHistory, "o2d_logistic", "Vehicle Logistic", ["logisticDate", "timestamp", "created_at"], ["arrangedBy", "createdBy"]);
  addDoneList(store.callanHistory, "o2d_callan", "Make Challan", ["callanDate", "timestamp", "created_at"], ["createdBy"]);
  addDoneList(store.invoiceHistory, "o2d_invoice", "Make Invoice", ["invoiceDate", "timestamp", "created_at"], ["createdBy"]);
  addDoneList(
    (store.confirmHistory || []).filter((c) => c.deliveryStatus === "Delivered"),
    "o2d_confirm_delivery",
    "Confirm Delivery",
    ["deliveryDate", "timestamp", "created_at"],
    ["confirmedBy", "createdBy"],
  );
  addDoneList(store.paymentHistory, "o2d_payment", "Payment", ["paymentDate", "timestamp", "created_at"], ["recordedBy", "createdBy"]);

  return items;
}

async function buildInventoryWork() {
  const [inv, trf] = await Promise.all([fetchInventoryDataApi(), fetchTransfersApi()]);
  const physicalStocks = inv.data?.physicalStocks || [];
  const indents = inv.data?.indents || [];
  const transfers = trf.data || [];
  const items = [];

  physicalStocks.forEach((p) => {
    const isPend = (p.status || "").toLowerCase() === "pending";
    const item = makeWorkItem({
      sectionKey: "inventory_physical_stock",
      systemKey: "inventory",
      systemLabel: "Inventory System",
      stageLabel: "Physical Stock",
      label: `${p.sku || ""} · ${p.name || "Stock Count"}`,
      ref: p.sku || p.id,
      plannedAt: null,
      reachedAt: p.countedDate || p.createdAt,
      doneAt: !isPend ? p.reviewedAt || p.updatedAt || p.countedDate : null,
      pending: isPend,
      doneBy: !isPend ? p.reviewedBy || p.countedBy || null : null,
      ownerId: null,
      division: p.division || p.firm || "",
      raw: p,
    });
    if (item) items.push(item);
  });

  indents.forEach((i) => {
    const isPend = i.status === "Pending";
    const item = makeWorkItem({
      sectionKey: "inventory_indent",
      systemKey: "inventory",
      systemLabel: "Inventory System",
      stageLabel: "Indent Management",
      label: `${i.indentNo || ""} · ${i.name || "Indent"}`,
      ref: i.indentNo || i.sku,
      plannedAt: null,
      reachedAt: i.date || i.createdAt,
      doneAt: !isPend ? i.approvedAt || i.updatedAt || i.date : null,
      pending: isPend,
      doneBy: !isPend ? i.approvedBy || i.requestedBy || null : null,
      ownerId: null,
      division: i.firm || i.division || "",
      raw: i,
    });
    if (item) items.push(item);
  });

  transfers.forEach((t) => {
    const isPend = t.status === "Pending";
    const item = makeWorkItem({
      sectionKey: "inventory_transfer_approval",
      systemKey: "inventory",
      systemLabel: "Inventory System",
      stageLabel: "Approve Transfer",
      label: `${t.skuCode || ""} · ${t.skuName || "Transfer"}`,
      ref: t.skuCode || t.id,
      plannedAt: null,
      reachedAt: t.submittedAt || t.transferDate,
      doneAt: !isPend ? t.approvedAt || t.updatedAt || t.submittedAt : null,
      pending: isPend,
      doneBy: !isPend ? t.approvedBy || t.operatorName || null : null,
      ownerId: null,
      division: t.fromDivision || t.division || "",
      raw: t,
    });
    if (item) items.push(item);
  });

  return items;
}

async function buildPurchaseReturnWork() {
  const [returns, stages] = await Promise.all([
    fetchPurchaseReturns(),
    fetchPurchaseReturnPendingItems(),
  ]);
  const list = Array.isArray(returns) ? returns : [];
  const items = [];

  const stageMeta = [
    { key: "approval", pageId: "purchase_return_approval", label: "Approval", doneField: "approval" },
    { key: "credit", pageId: "purchase_return_credit", label: "Credit Note", doneField: "creditNote" },
    { key: "logistics", pageId: "purchase_return_logistics", label: "Logistics", doneField: "logistics" },
    { key: "debitNote", pageId: "purchase_return_debit_note", label: "Debit Note", doneField: "debitNote" },
    { key: "plantReturn", pageId: "purchase_return_plant_return", label: "Plant Return", doneField: "dispatch" },
  ];

  stageMeta.forEach((sm) => {
    const pendingList = stages[sm.key] || [];
    const pendingIds = new Set(pendingList.map((r) => r.id));

    pendingList.forEach((r) => {
      const item = makeWorkItem({
        sectionKey: sm.pageId,
        systemKey: "purchaseReturn",
        systemLabel: "Purchase Return",
        stageLabel: sm.label,
        label: `${r.returnNumber || r.id} · ${r.supplier || sm.label}`,
        ref: r.returnNumber || r.id,
        plannedAt: null,
        reachedAt: r.requestDate || r.createdAt,
        pending: true,
        ownerId: null,
        division: r.division || "",
        raw: r,
      });
      if (item) items.push(item);
    });

    list.forEach((r) => {
      if (pendingIds.has(r.id)) return;
      const doneObj = r[sm.doneField];
      if (!doneObj) return;
      const item = makeWorkItem({
        sectionKey: sm.pageId,
        systemKey: "purchaseReturn",
        systemLabel: "Purchase Return",
        stageLabel: sm.label,
        label: `${r.returnNumber || r.id} · ${r.supplier || sm.label}`,
        ref: r.returnNumber || r.id,
        plannedAt: null,
        reachedAt: r.requestDate || r.createdAt,
        doneAt:
          doneObj.approvalDate ||
          doneObj.askedDate ||
          doneObj.arrangedDate ||
          doneObj.issuedDate ||
          doneObj.dispatchedDate ||
          r.requestDate,
        pending: false,
        doneBy:
          doneObj.approvedBy ||
          doneObj.askedBy ||
          doneObj.arrangedBy ||
          doneObj.issuedBy ||
          doneObj.dispatchedBy ||
          null,
        ownerId: null,
        division: r.division || "",
        raw: r,
      });
      if (item) items.push(item);
    });
  });

  return items;
}

async function buildOrderReturnWork() {
  const { returns } = await fetchOrderReturns();
  const list = Array.isArray(returns) ? returns : [];
  const items = [];
  const isOpen = (r) => !["Rejected", "Cancelled", "Completed"].includes(r.status);

  const stageDefs = [
    { idx: 0, pageId: "order_return_request", label: "Return Request", matchPending: (r) => r.status === "Draft", doneObj: null },
    { idx: 1, pageId: "order_return_approval", label: "Approval", matchPending: (r) => (Number(r.stage) === 2 || r.stage === "Approval") && isOpen(r), doneObj: "approval" },
    { idx: 2, pageId: "order_return_debit_note", label: "Debit Note", matchPending: (r) => (Number(r.stage) === 3 || r.stage === "Ask for Debit Note") && isOpen(r), doneObj: "debit" },
    { idx: 3, pageId: "order_return_vehicle", label: "Vehicle Arrangement", matchPending: (r) => (Number(r.stage) === 4 || r.stage === "Vehicle Arrangement") && isOpen(r), doneObj: "transport" },
    { idx: 4, pageId: "order_return_receipt_qc", label: "Receipt & QC", matchPending: (r) => (Number(r.stage) === 5 || r.stage === "Material Receipt & QC") && isOpen(r), doneObj: "receipt" },
    { idx: 5, pageId: "order_return_credit_note", label: "Credit Note", matchPending: (r) => (Number(r.stage) === 6 || r.stage === "Issue Credit Note") && isOpen(r), doneObj: "credit" },
  ];

  list.forEach((r) => {
    const cname = r.customer_name || cust(r.customerId || r.customer_id)?.name || "Customer";
    let steps = [];
    try {
      steps = fmsSteps(r) || [];
    } catch {
      steps = [];
    }

    stageDefs.forEach((sd) => {
      const isPend = sd.matchPending(r);
      const doneData = sd.doneObj ? r[sd.doneObj] : r.status !== "Draft" ? r : null;
      if (!isPend && !doneData) return;

      const plannedAt = steps[sd.idx]?.planned || null;
      const item = makeWorkItem({
        sectionKey: sd.pageId,
        systemKey: "orderReturn",
        systemLabel: "Order Return",
        stageLabel: sd.label,
        label: `${r.no || r.return_no || r.id} · ${cname}`,
        ref: r.no || r.return_no || r.id,
        plannedAt,
        reachedAt: r.date || r.created_at,
        doneAt: !isPend ? doneData?.date || doneData?.approvedAt || r.date : null,
        pending: isPend,
        doneBy: !isPend ? doneData?.by || doneData?.approvedBy || r.createdBy || null : null,
        ownerId: null,
        division: r.company || "",
        raw: r,
      });
      if (item) items.push(item);
    });
  });

  return items;
}

async function buildLeadsWork() {
  const [leadsRes, quotesRes] = await Promise.allSettled([
    fetchAllRows(() => supabase.from("leads").select("*")),
    fetchAllRows(() => supabase.from("leads_quotations").select("*")),
  ]);

  const items = [];
  const leads = leadsRes.status === "fulfilled" ? leadsRes.value : [];
  const quotes = quotesRes.status === "fulfilled" ? quotesRes.value : [];

  leads.forEach((l) => {
    const isPend = String(l.status || "pending").toLowerCase() === "pending";
    const item = makeWorkItem({
      sectionKey: "leads_followup_tracker",
      systemKey: "leads",
      systemLabel: "Leads & CRM",
      stageLabel: "Follow-up Tracker",
      label: `${l.lead_number || l.id} · ${l.company_name || l.customer_name || "Lead"}`,
      ref: l.lead_number || l.id,
      plannedAt: l.next_call_date || null,
      reachedAt: l.created_at,
      doneAt: !isPend ? l.updated_at || l.created_at : null,
      pending: isPend,
      doneBy: !isPend ? l.salesperson_name || l.assigned_to || null : null,
      ownerId: null,
      division: l.division || "",
      raw: l,
    });
    if (item) items.push(item);
  });

  quotes.forEach((q) => {
    const statusLower = String(q.approval_status || q.status || "pending").toLowerCase();
    const isAppPend = statusLower === "pending" || statusLower === "pending approval";
    const appItem = makeWorkItem({
      sectionKey: "leads_quotation_approval",
      systemKey: "leads",
      systemLabel: "Leads & CRM",
      stageLabel: "Quotation Approval",
      label: `${q.quotation_no || q.id} · ${q.consignee_name || q.company_name || "Quotation"}`,
      ref: q.quotation_no || q.id,
      plannedAt: null,
      reachedAt: q.created_at,
      doneAt: !isAppPend ? q.approved_at || q.updated_at || q.created_at : null,
      pending: isAppPend,
      doneBy: !isAppPend ? q.approved_by || q.prepared_by || null : null,
      ownerId: null,
      division: q.division || "",
      raw: q,
    });
    if (appItem) items.push(appItem);

    const trackerPend = !["won", "closed", "converted", "lost", "cancelled", "order received"].includes(
      String(q.status || "").toLowerCase(),
    );
    const trkItem = makeWorkItem({
      sectionKey: "leads_quotation_tracker",
      systemKey: "leads",
      systemLabel: "Leads & CRM",
      stageLabel: "Quotation Tracker",
      label: `${q.quotation_no || q.id} · ${q.consignee_name || q.company_name || "Tracker"}`,
      ref: q.quotation_no || q.id,
      plannedAt: q.next_followup_date || null,
      reachedAt: q.created_at,
      doneAt: !trackerPend ? q.updated_at || q.created_at : null,
      pending: trackerPend,
      doneBy: !trackerPend ? q.salesperson_name || q.prepared_by || null : null,
      ownerId: null,
      division: q.division || "",
      raw: q,
    });
    if (trkItem) items.push(trkItem);
  });

  return items;
}

async function buildDocsWork() {
  const [docsRes, subsRes, loansRes, fcRes] = await Promise.allSettled([
    supabase.from("docs_documents").select("*"),
    supabase.from("docs_subscriptions").select("*"),
    supabase.from("docs_loans").select("*"),
    supabase.from("docs_loan_foreclosures").select("*"),
  ]);

  const items = [];
  const docs = docsRes.status === "fulfilled" ? docsRes.value.data || [] : [];
  const subs = subsRes.status === "fulfilled" ? subsRes.value.data || [] : [];
  const loans = loansRes.status === "fulfilled" ? loansRes.value.data || [] : [];
  const fcs = fcRes.status === "fulfilled" ? fcRes.value.data || [] : [];

  docs.forEach((d) => {
    const isPend = d.needs_renewal === "Yes";
    const item = makeWorkItem({
      sectionKey: "docs_renewal",
      systemKey: "docs",
      systemLabel: "Docs & Subscriptions",
      stageLabel: "Document Renewal",
      label: `${d.sn || d.id} · ${d.document_name || "Document"}`,
      ref: d.sn || d.id,
      plannedAt: d.renewal_date || null,
      reachedAt: d.created_at,
      doneAt: !isPend ? d.updated_at || d.created_at : null,
      pending: isPend,
      doneBy: !isPend ? d.person_name || null : null,
      ownerId: null,
      division: d.division || d.company_name || "",
      raw: d,
    });
    if (item) items.push(item);
  });

  subs.forEach((s) => {
    const isAppPend = s.status === "Pending";
    const appItem = makeWorkItem({
      sectionKey: "docs_sub_approval",
      systemKey: "docs",
      systemLabel: "Docs & Subscriptions",
      stageLabel: "Subscription Approval",
      label: `${s.sn || s.id} · ${s.subscription_name || "Subscription"}`,
      ref: s.sn || s.id,
      plannedAt: s.requested_date || null,
      reachedAt: s.created_at,
      doneAt: !isAppPend ? s.updated_at || s.created_at : null,
      pending: isAppPend,
      doneBy: !isAppPend ? s.approved_by || s.subscriber_name || null : null,
      ownerId: null,
      division: s.division || s.company_name || "",
      raw: s,
    });
    if (appItem) items.push(appItem);

    const isPayPend = s.status === "Approved";
    if (isPayPend || s.status === "Paid") {
      const payItem = makeWorkItem({
        sectionKey: "docs_sub_payment",
        systemKey: "docs",
        systemLabel: "Docs & Subscriptions",
        stageLabel: "Subscription Payment",
        label: `${s.sn || s.id} · ${s.subscription_name || "Payment"}`,
        ref: s.sn || s.id,
        plannedAt: s.payment_due_date || null,
        reachedAt: s.created_at,
        doneAt: !isPayPend ? s.updated_at || s.created_at : null,
        pending: isPayPend,
        doneBy: !isPayPend ? s.subscriber_name || null : null,
        ownerId: null,
        division: s.division || s.company_name || "",
        raw: s,
      });
      if (payItem) items.push(payItem);
    }
  });

  fcs.forEach((f) => {
    const isPend = f.status !== "Settled";
    const item = makeWorkItem({
      sectionKey: "docs_loan_foreclosure",
      systemKey: "docs",
      systemLabel: "Docs & Subscriptions",
      stageLabel: "Loan Foreclosure",
      label: `${f.sn || f.id} · ${f.loan_name || "Foreclosure"}`,
      ref: f.sn || f.id,
      plannedAt: null,
      reachedAt: f.requested_date || f.created_at,
      doneAt: !isPend ? f.updated_at || f.created_at : null,
      pending: isPend,
      doneBy: !isPend ? f.requested_by || null : null,
      ownerId: null,
      division: f.division || f.company_name || "",
      raw: f,
    });
    if (item) items.push(item);
  });

  loans.forEach((l) => {
    const isPend = l.collect_noc_status !== "Yes";
    const item = makeWorkItem({
      sectionKey: "docs_loan_noc",
      systemKey: "docs",
      systemLabel: "Docs & Subscriptions",
      stageLabel: "Loan NOC",
      label: `${l.sn || l.id} · ${l.loan_name || "Loan NOC"}`,
      ref: l.sn || l.id,
      plannedAt: l.end_date || l.maturity_date || null,
      reachedAt: l.created_at,
      doneAt: !isPend ? l.updated_at || l.created_at : null,
      pending: isPend,
      doneBy: !isPend ? l.noc_collected_by || null : null,
      ownerId: null,
      division: l.division || l.company_name || "",
      raw: l,
    });
    if (item) items.push(item);
  });

  return items;
}

/**
 * Loads all MisWorkItems across enabled systems.
 * Only fetches stage-based systems that at least one user in `users` has switched `.mis` on.
 */
const misWorkCache = new Map(); // key -> { ts, promise, data }
const MIS_WORK_CACHE_TTL_MS = 60_000;
const _workIndexCache = new WeakMap();

function getWorkIndex(allItems) {
  let idx = _workIndexCache.get(allItems);
  if (idx) return idx;
  const byOwner = new Map();
  const sharedBySection = new Map();
  for (const item of allItems) {
    if (item.ownerId) {
      let arr = byOwner.get(item.ownerId);
      if (!arr) {
        arr = [];
        byOwner.set(item.ownerId, arr);
      }
      arr.push(item);
    } else {
      let arr = sharedBySection.get(item.sectionKey);
      if (!arr) {
        arr = [];
        sharedBySection.set(item.sectionKey, arr);
      }
      arr.push(item);
    }
  }
  idx = { byOwner, sharedBySection };
  _workIndexCache.set(allItems, idx);
  return idx;
}

export async function fetchStageOnlyMisWorkItems(users = []) {
  const activePrefixes = new Set();
  users.forEach((u) => {
    const profile = getUserMisProfile(u);
    profile.misSections.forEach((sec) => {
      if (sec.startsWith("purchase_return_")) activePrefixes.add("purchaseReturn");
      else if (sec.startsWith("purchase_")) activePrefixes.add("purchase");
      else if (sec.startsWith("o2d_")) activePrefixes.add("o2d");
      else if (sec.startsWith("inventory_")) activePrefixes.add("inventory");
      else if (sec.startsWith("order_return_")) activePrefixes.add("orderReturn");
      else if (sec.startsWith("leads_")) activePrefixes.add("leads");
      else if (sec.startsWith("docs_")) activePrefixes.add("docs");
      else if (sec === "checklist_approval") activePrefixes.add("checklist_approval");
    });
  });

  const cacheKey = "stage|" + (Array.from(activePrefixes).sort().join("|") || "none");
  const cached = misWorkCache.get(cacheKey);
  if (cached) {
    if (cached.data && Date.now() - cached.ts < MIS_WORK_CACHE_TTL_MS) return cached.data;
    if (cached.promise) return cached.promise;
  }

  const tasks = [
    activePrefixes.has("purchase") ? buildPurchaseWork() : Promise.resolve([]),
    activePrefixes.has("o2d") ? buildO2DWork() : Promise.resolve([]),
    activePrefixes.has("inventory") ? buildInventoryWork() : Promise.resolve([]),
    activePrefixes.has("purchaseReturn") ? buildPurchaseReturnWork() : Promise.resolve([]),
    activePrefixes.has("orderReturn") ? buildOrderReturnWork() : Promise.resolve([]),
    activePrefixes.has("leads") ? buildLeadsWork() : Promise.resolve([]),
    activePrefixes.has("docs") ? buildDocsWork() : Promise.resolve([]),
    // RPC covers checklist+delegation only; maintenance/repair/EA/approval stay client-side (small tables)
    buildChecklistAndAssignedWork(activePrefixes.has("checklist_approval"), true),
  ];

  const promise = Promise.allSettled(tasks).then((results) => {
    const flat = results.flatMap((r) => (r.status === "fulfilled" && Array.isArray(r.value) ? r.value : []));
    misWorkCache.set(cacheKey, { ts: Date.now(), data: flat, promise: null });
    return flat;
  }).catch((err) => {
    misWorkCache.delete(cacheKey);
    throw err;
  });

  misWorkCache.set(cacheKey, { ts: Date.now(), data: null, promise });
  return promise;
}

export async function fetchAllMisWorkItems(users = []) {
  const activePrefixes = new Set();
  users.forEach((u) => {
    const profile = getUserMisProfile(u);
    profile.misSections.forEach((sec) => {
      if (sec === "checklist_approval") activePrefixes.add("checklist_approval");
      else if (sec.startsWith("purchase_return_")) activePrefixes.add("purchaseReturn");
      else if (sec.startsWith("purchase_")) activePrefixes.add("purchase");
      else if (sec.startsWith("o2d_")) activePrefixes.add("o2d");
      else if (sec.startsWith("inventory_")) activePrefixes.add("inventory");
      else if (sec.startsWith("order_return_")) activePrefixes.add("orderReturn");
      else if (sec.startsWith("leads_")) activePrefixes.add("leads");
      else if (sec.startsWith("docs_")) activePrefixes.add("docs");
    });
  });

  const cacheKey = Array.from(activePrefixes).sort().join("|") || "none";
  const cached = misWorkCache.get(cacheKey);
  if (cached) {
    if (cached.data && Date.now() - cached.ts < MIS_WORK_CACHE_TTL_MS) {
      return cached.data;
    }
    if (cached.promise) {
      return cached.promise;
    }
  }

  const tasks = [
    buildChecklistAndAssignedWork(activePrefixes.has("checklist_approval")),
    activePrefixes.has("purchase") ? buildPurchaseWork() : Promise.resolve([]),
    activePrefixes.has("o2d") ? buildO2DWork() : Promise.resolve([]),
    activePrefixes.has("inventory") ? buildInventoryWork() : Promise.resolve([]),
    activePrefixes.has("purchaseReturn") ? buildPurchaseReturnWork() : Promise.resolve([]),
    activePrefixes.has("orderReturn") ? buildOrderReturnWork() : Promise.resolve([]),
    activePrefixes.has("leads") ? buildLeadsWork() : Promise.resolve([]),
    activePrefixes.has("docs") ? buildDocsWork() : Promise.resolve([]),
  ];

  const promise = Promise.allSettled(tasks).then((results) => {
    const rejected = results.find((r) => r.status === "rejected");
    if (rejected) {
      misWorkCache.delete(cacheKey);
      throw rejected.reason || new Error("MIS_FETCH_ERROR: One or more MIS builders failed");
    }
    const flat = results.flatMap((r) => (r.status === "fulfilled" && Array.isArray(r.value) ? r.value : []));
    misWorkCache.set(cacheKey, { ts: Date.now(), data: flat, promise: null });
    return flat;
  }).catch((err) => {
    misWorkCache.delete(cacheKey);
    throw err;
  });

  misWorkCache.set(cacheKey, { ts: Date.now(), data: null, promise });
  return promise;
}

/**
 * Section 3.2: Count work items for one user and one date range [startMs, endMs],
 * returning both aggregate counts and per-page breakdown + drill-down items.
 */
export function countWorkForUser(allItems, user, { startMs, endMs, nowMs }) {
  const profile = getUserMisProfile(user);
  let total = 0;
  let done = 0;
  let late = 0;
  let pending = 0;
  let allPending = 0;

  const sectionMap = new Map();
  const { byOwner, sharedBySection } = getWorkIndex(allItems);

  const buckets = [];
  const ownItems = byOwner.get(profile.usernameLower);
  if (ownItems) buckets.push(ownItems);
  for (const [secKey, secItems] of sharedBySection) {
    if (isSectionIncludedForUser(secKey, profile)) {
      buckets.push(secItems);
    }
  }

  for (const bucket of buckets) {
    for (const item of bucket) {
      if (!isSectionIncludedForUser(item.sectionKey, profile)) continue;

      // For shared stage items, enforce user's division boundary if restricted
      if (!item.ownerId && profile.allowedDivisions && item.division) {
        if (!isDivisionAllowed(item.division, profile.allowedDivisions)) continue;
      }

      if (!creditable(item, profile.usernameLower)) continue;

    const inPeriod = item.dateMs >= startMs && item.dateMs <= endMs;
    const isBacklogPending = item.pending && item.dateMs <= nowMs;

    if (!inPeriod && !isBacklogPending) continue;

    let sec = sectionMap.get(item.sectionKey);
    if (!sec) {
      sec = {
        sectionKey: item.sectionKey,
        systemKey: item.systemKey,
        systemLabel: item.systemLabel,
        stageLabel: item.stageLabel,
        target: 0,
        actualWorkDone: 0,
        pending: 0,
        late: 0,
        allPending: 0,
        items: [],
      };
      sectionMap.set(item.sectionKey, sec);
    }

    if (isBacklogPending) {
      allPending += 1;
      sec.allPending += 1;
    }

    if (inPeriod) {
      total += 1;
      sec.target += 1;
      if (item.pending) {
        pending += 1;
        sec.pending += 1;
      } else {
        done += 1;
        sec.actualWorkDone += 1;
        if (item.late) {
          late += 1;
          sec.late += 1;
        }
      }
    }

    sec.items.push(item);
    }
  }

  const percentDone = total > 0 ? Math.round((done / total) * 100) : null;
  const percentNotDone = total > 0 ? Math.round(((total - done) / total) * 100) : 0;
  const percentLateOfDone = done > 0 ? Math.round((late / done) * 100) : 0;
  const percentDoneOnTime =
    done > 0 ? Math.round(((done - late) / done) * 100) : null;
  const score = total > 0 ? Math.round((done / total) * 100) : 0;

  const breakdownBySection = Array.from(sectionMap.values())
    .map((sec) => {
      const secPctNotDone =
        sec.target > 0 ? Math.round(((sec.target - sec.actualWorkDone) / sec.target) * 100) : null;
      const secPctDone =
        sec.target > 0 ? Math.round((sec.actualWorkDone / sec.target) * 100) : null;
      const secPctLate =
        sec.actualWorkDone > 0 ? Math.round((sec.late / sec.actualWorkDone) * 100) : null;
      const secPctOnTime =
        sec.actualWorkDone > 0
          ? Math.round(((sec.actualWorkDone - sec.late) / sec.actualWorkDone) * 100)
          : null;
      return {
        ...sec,
        percentDone: secPctDone,
        percentNotDone: secPctNotDone,
        percentDoneOnTime: secPctOnTime,
        percentLateOfDone: secPctLate,
        items: sec.items.sort((a, b) => b.dateMs - a.dateMs),
      };
    })
    .sort((a, b) => b.target + b.allPending - (a.target + a.allPending));

  return {
    target: total,
    actualWorkDone: done,
    totalWorkDone: done,
    pending,
    lateCount: late,
    allPending,
    score,
    percentDone,
    percentDoneOnTime,
    // Guide's naming (Section 2.3): weeklyWorkDone = % NOT done, weeklyWorkDoneOnTime = % late of done
    weeklyWorkDone: percentNotDone,
    weeklyWorkDoneOnTime: percentLateOfDone,
    currentPercentNotDone: percentNotDone,
    currentPercentNotDoneOnTime: percentLateOfDone,
    misSectionsCount: profile.misSections.size,
    breakdownBySection,
  };
}
