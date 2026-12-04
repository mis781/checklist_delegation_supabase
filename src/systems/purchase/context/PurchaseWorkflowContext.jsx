/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import supabase from "../../../SupabaseClient";
import {
  createIndent as apiCreateIndent,
  generateNextIndentNumber,
  delegateIndent as apiDelegateIndent,
  approveIndent as apiApproveIndent,
  submitQuotation as apiSubmitQuotation,
  selectApprovedVendor as apiSelectApprovedVendor,
  createPurchaseOrder as apiCreatePurchaseOrder,
  stageCancelRecords as apiStageCancelRecords,
  isMissingColumnError,
} from "../services/purchaseWorkflowApi";
import {
  createVendorPayment as apiCreateVendorPayment,
  saveVendorLifting as apiSaveVendorLifting,
  saveTransporterFollowup as apiSaveTransporterFollowup,
  createMaterialReceipt as apiCreateMaterialReceipt,
  createTallyBilling as apiCreateTallyBilling,
  recordOrderCancellation as apiRecordOrderCancellation,
} from "../services/purchaseLogisticsApi";
import { fetchMasterTatRules } from "../services/purchaseMasterApi";
import {
  compileTransactionTatTimeline,
  computeSystemTatMetrics,
  buildTatEntityLookupIndex,
} from "../services/purchaseTatEngine";
import { fetchCompletedPurchaseReturns } from "../../purchaseReturn/services/purchaseReturnApi";
import { toLocalIsoTimestamp } from "../utils/dateUtils";
import { getUserAllowedDivisions, isDivisionAllowed } from "../../../utils/roleUtils";

const enrichPoFromIndents = (po, indentByIdMap) => {
  const matchedIndent = indentByIdMap.get(po.indent_id);
  const matchingIndentNum =
    matchedIndent?.indent_number ||
    (po.indent_id && String(po.indent_id).startsWith("IND-")
      ? po.indent_id
      : null) ||
    po.indent_number ||
    "-";
  const resolvedResponsible =
    po.responsible_person ||
    po.responsiblePerson ||
    matchedIndent?.responsible_person ||
    matchedIndent?.responsiblePerson ||
    "";
  return {
    ...po,
    indent_number: matchingIndentNum,
    indentNumber: matchingIndentNum,
    responsible_person: resolvedResponsible,
    responsiblePerson: resolvedResponsible,
  };
};

const attachPoFromMaps = (item, poMap, poNumMap, poIndentMap, indentByIdMap) => {
  if (!item) return item;
  const matchedPo =
    (item.po_id ? poMap.get(item.po_id) || poNumMap.get(item.po_id) : null) ||
    (item.po_number ? poNumMap.get(item.po_number) : null) ||
    (item.indent_id ? poIndentMap.get(item.indent_id) : null) ||
    item.purchase_orders ||
    null;
  const matchedIndent = item.indent_id ? indentByIdMap.get(item.indent_id) : null;
  const resolvedResponsible =
    item.responsible_person ||
    item.responsiblePerson ||
    matchedPo?.responsible_person ||
    matchedPo?.responsiblePerson ||
    matchedIndent?.responsible_person ||
    matchedIndent?.responsiblePerson ||
    "";
  return {
    ...item,
    responsible_person: resolvedResponsible,
    responsiblePerson: resolvedResponsible,
    purchase_orders: matchedPo
      ? {
          ...matchedPo,
          responsible_person:
            matchedPo.responsible_person ||
            matchedPo.responsiblePerson ||
            resolvedResponsible,
        }
      : matchedPo,
    po: matchedPo,
  };
};

const PurchaseWorkflowContext = createContext(null);

// In-flight promise tracker to deduplicate concurrent workflow fetches across all components
let inFlightWorkflowPromise = null;
// Tracks whether the Postgres RPC function is installed in the Supabase project
let isRpcWorkflowBatchAvailable =
  typeof window !== "undefined"
    ? sessionStorage.getItem("rpc_purchase_workflow_batch_disabled") !== "true"
    : false;

export function PurchaseWorkflowProvider({ children }) {
  // 1. Live Relational Workflow States
  const [indents, setIndents] = useState([]);
  const [delegations, setDelegations] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [quotations, setQuotations] = useState([]);
  const [approvedVendors, setApprovedVendors] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [vendorPayments, setVendorPayments] = useState([]);
  const [vendorLiftings, setVendorLiftings] = useState([]);
  const [transporterFollowups, setTransporterFollowups] = useState([]);
  const [materialReceipts, setMaterialReceipts] = useState([]);
  const [tallyBillings, setTallyBillings] = useState([]);
  const [orderCancellations, setOrderCancellations] = useState([]);
  const [completedReturns, setCompletedReturns] = useState([]);
  const [tatRules, setTatRules] = useState([]);
  const [tatModalIndentId, setTatModalIndentId] = useState(null);

  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [isBackgroundStreaming, setIsBackgroundStreaming] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  const streamCancelRef = useRef(false);
  const INITIAL_BATCH_SIZE = 50;
  const STREAM_BATCH_SIZE = 50;

  const purchaseOrdersRef = useRef([]);
  useEffect(() => {
    purchaseOrdersRef.current = purchaseOrders;
  }, [purchaseOrders]);

  const indentsRef = useRef([]);
  useEffect(() => {
    indentsRef.current = indents;
  }, [indents]);

  const attachPo = useCallback((item) => {
    if (!item) return item;
    const currentPOs = purchaseOrdersRef.current || [];
    const currentIndents = indentsRef.current || [];
    const matchedPo =
      (item.po_id ? currentPOs.find((p) => p.id === item.po_id || p.po_number === item.po_id) : null) ||
      (item.po_number ? currentPOs.find((p) => p.po_number === item.po_number) : null) ||
      (item.indent_id ? currentPOs.find((p) => p.indent_id === item.indent_id) : null) ||
      item.purchase_orders ||
      item.po ||
      null;
    const matchedIndent =
      (item.indent_id ? currentIndents.find((i) => i.id === item.indent_id || i.indent_number === item.indent_id) : null) ||
      (matchedPo?.indent_id ? currentIndents.find((i) => i.id === matchedPo.indent_id || i.indent_number === matchedPo.indent_id) : null) ||
      null;
    const resolvedResponsible =
      item.responsible_person ||
      item.responsiblePerson ||
      matchedPo?.responsible_person ||
      matchedPo?.responsiblePerson ||
      matchedIndent?.responsible_person ||
      matchedIndent?.responsiblePerson ||
      "";
    return {
      ...item,
      responsible_person: resolvedResponsible,
      responsiblePerson: resolvedResponsible,
      purchase_orders: matchedPo
        ? {
            ...matchedPo,
            responsible_person:
              matchedPo.responsible_person ||
              matchedPo.responsiblePerson ||
              resolvedResponsible,
          }
        : matchedPo,
      po: matchedPo,
    };
  }, []);

  // Deduplicate and merge rows by ID while preserving latest updates
  const deduplicateById = useCallback((existingList = [], newRows = [], idKey = "id") => {
    if (!newRows || newRows.length === 0) return existingList;
    const map = new Map(existingList.map((item) => [item[idKey], item]));
    newRows.forEach((item) => {
      if (item && item[idKey]) {
        map.set(item[idKey], { ...(map.get(item[idKey]) || {}), ...item });
      }
    });
    return Array.from(map.values());
  }, []);

  // Helper to normalize indent records consistently across RPC and REST pipelines
  const normalizeIndentsList = useCallback(
    (rawIndents = [], quoteRows = [], avRows = [], appRows = [], delRows = [], offset = 0) => {
      if (!rawIndents || rawIndents.length === 0) return [];

      const quotesByIndent = new Map();
      quoteRows.forEach((q) => {
        if (!q.indent_id) return;
        const list = quotesByIndent.get(q.indent_id) || [];
        list.push(q);
        quotesByIndent.set(q.indent_id, list);
      });

      const avByIndent = new Map();
      avRows.forEach((a) => {
        if (!a.indent_id) return;
        const list = avByIndent.get(a.indent_id) || [];
        list.push(a);
        avByIndent.set(a.indent_id, list);
      });

      return rawIndents.map((ind, idx) => {
        const avList = avByIndent.get(ind.id) || ind.approved_vendors || [];
        const matchingAv =
          avRows.find((a) => a.indent_id === ind.id) ||
          (avList.length > 0 ? avList[0] : null);
        const matchingApp = appRows.find((a) => a.indent_id === ind.id);
        const matchingDel = delRows.find((d) => d.indent_id === ind.id);
        const actualApprovedAt =
          matchingApp?.approved_at || matchingApp?.created_at || null;
        const actualDelegatedAt = matchingDel?.created_at || null;
        const resolvedApprover =
          matchingApp?.approver_username ||
          matchingApp?.approver_name ||
          matchingDel?.approver_name ||
          matchingDel?.approver_username ||
          ind.approver_name ||
          ind.approver_username ||
          "";

        const formattedIndentNumber =
          ind.indent_number ||
          `IND-2026-${String(offset + idx + 1).padStart(3, "0")}`;

        return {
          ...ind,
          quotation_submissions:
            quotesByIndent.get(ind.id) ||
            ind.quotation_submissions ||
            [],
          approved_vendors: avList,
          indent_number: formattedIndentNumber,
          indentNumber: formattedIndentNumber,
          selected_vendor_name:
            ind.selected_vendor_name || matchingAv?.vendor_name || "",
          final_agreed_rate:
            ind.final_agreed_rate || matchingAv?.final_agreed_rate || 0,
          approved_vendor: matchingAv || null,
          approved_at: actualApprovedAt || ind.approved_at,
          actual_date: actualApprovedAt || ind.actual_date,
          delegated_at: actualDelegatedAt || ind.delegated_at,
          approver_name: resolvedApprover,
          approverName: resolvedApprover,
          approver_username: resolvedApprover,
          lead_time:
            ind.required_date || ind.lead_time || ind.leadTime || "",
          expected_delivery_date:
            ind.required_date || ind.expected_delivery_date || "",
          vendor_type:
            matchingApp?.vendor_type ||
            ind.vendor_type ||
            ind.vendorType ||
            "regular",
          vendorType:
            matchingApp?.vendor_type ||
            ind.vendor_type ||
            ind.vendorType ||
            "regular",
          planned_date:
            ind.planned_date || ind.required_date || ind.created_at || "",
          responsible_person: ind.responsible_person || ind.responsiblePerson || "",
          responsiblePerson: ind.responsible_person || ind.responsiblePerson || "",
          attachment_url:
            ind.attachment_url ||
            ind.attachment ||
            ind.attachmentUrl ||
            null,
          remarks:
            matchingApp?.remarks ||
            matchingApp?.rejection_reason ||
            ind.remarks ||
            "",
          approval_remarks:
            matchingApp?.remarks ||
            matchingApp?.rejection_reason ||
            ind.remarks ||
            "",
          rejection_reason:
            matchingApp?.rejection_reason || ind.rejection_reason || "",
          approval_status:
            matchingApp?.approval_status ||
            (String(ind.status || "").toLowerCase() === "rejected"
              ? "rejected"
              : "approved"),
        };
      });
    },
    []
  );

  // Background streaming worker to fetch subsequent batches without blocking UI continuity
  const streamRemainingBatches = useCallback(
    async (startOffset, initialCounts, useRpc = false) => {
      streamCancelRef.current = false;
      setIsBackgroundStreaming(true);

      let currentOffset = startOffset;
      let hasMoreIndents = (initialCounts.indents || 0) >= INITIAL_BATCH_SIZE;
      let hasMorePOs = (initialCounts.pos || 0) >= INITIAL_BATCH_SIZE;
      let hasMorePayments = (initialCounts.payments || 0) >= INITIAL_BATCH_SIZE;
      let hasMoreLiftings = (initialCounts.liftings || 0) >= INITIAL_BATCH_SIZE;
      let hasMoreTf = (initialCounts.followups || 0) >= INITIAL_BATCH_SIZE;
      let hasMoreRcpt = (initialCounts.receipts || 0) >= INITIAL_BATCH_SIZE;
      let hasMoreTally = (initialCounts.billings || 0) >= INITIAL_BATCH_SIZE;
      let hasMoreQuotes = (initialCounts.quotes || 0) >= INITIAL_BATCH_SIZE * 3;

      try {
        while (!streamCancelRef.current) {
          // Yield to browser main thread so 60fps animations & typing remain responsive
          await new Promise((resolve) => setTimeout(resolve, 80));
          if (streamCancelRef.current) break;

          if (useRpc && isRpcWorkflowBatchAvailable) {
            // DATABASE-LEVEL BATCH STREAMING
            const { data: batchData, error: rpcErr } = await supabase.rpc(
              "rpc_get_purchase_workflow_batch",
              { p_offset: currentOffset, p_limit: STREAM_BATCH_SIZE }
            );

            if (rpcErr || !batchData) {
              isRpcWorkflowBatchAvailable = false;
              break;
            }

            const newIndents = batchData.indents || [];
            const newPOs = batchData.purchase_orders || [];
            const newPay = batchData.vendor_payments || [];
            const newLift = batchData.vendor_liftings || [];
            const newTf = batchData.transporter_followups || [];
            const newRcpt = batchData.material_receipts || [];
            const newTally = batchData.tally_billing || [];
            const newQuotes = batchData.quotations || [];
            const newDel = batchData.delegations || [];
            const newApp = batchData.approvals || [];
            const newAv = batchData.approved_vendors || [];
            const newCancel = batchData.order_cancellations || [];

            const totalNew =
              newIndents.length +
              newPOs.length +
              newPay.length +
              newLift.length +
              newTf.length +
              newRcpt.length +
              newTally.length +
              newQuotes.length;

            if (totalNew === 0) break;

            if (newQuotes.length > 0) setQuotations((prev) => deduplicateById(prev, newQuotes, "id"));
            if (newDel.length > 0) setDelegations((prev) => deduplicateById(prev, newDel, "id"));
            if (newApp.length > 0) setApprovals((prev) => deduplicateById(prev, newApp, "id"));
            if (newAv.length > 0) setApprovedVendors((prev) => deduplicateById(prev, newAv, "id"));

            if (newIndents.length > 0) {
              const normalized = normalizeIndentsList(newIndents, newQuotes, newAv, newApp, newDel, currentOffset);
              setIndents((prev) => {
                const merged = deduplicateById(prev, normalized, "id");
                return merged.sort(
                  (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
                );
              });
            }

            if (newPOs.length > 0) {
              setPurchaseOrders((prev) => {
                const merged = deduplicateById(prev, newPOs, "id");
                return merged.sort(
                  (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
                );
              });
            }

            if (newPay.length > 0) setVendorPayments((prev) => deduplicateById(prev, newPay.map(attachPo), "id"));
            if (newLift.length > 0) {
              setVendorLiftings((prev) => {
                const normalized = newLift.map((l, idx) => ({
                  ...attachPo(l),
                  lifting_number: l.lifting_number || `LIFT-2026-${String(currentOffset + idx + 1).padStart(3, "0")}`,
                  liftNumber: l.lifting_number || `LIFT-2026-${String(currentOffset + idx + 1).padStart(3, "0")}`,
                }));
                return deduplicateById(prev, normalized, "id");
              });
            }
            if (newTf.length > 0) setTransporterFollowups((prev) => deduplicateById(prev, newTf.map(attachPo), "id"));
            if (newRcpt.length > 0) setMaterialReceipts((prev) => deduplicateById(prev, newRcpt.map(attachPo), "id"));
            if (newTally.length > 0) setTallyBillings((prev) => deduplicateById(prev, newTally.map(attachPo), "id"));
            if (newCancel.length > 0) setOrderCancellations((prev) => deduplicateById(prev, newCancel.map(attachPo), "id"));

            if (newIndents.length < STREAM_BATCH_SIZE && newPOs.length < STREAM_BATCH_SIZE) {
              break;
            }
            currentOffset += STREAM_BATCH_SIZE;
          } else {
            // REST PROGRESSIVE STREAMING FALLBACK
            if (
              !hasMoreIndents &&
              !hasMorePOs &&
              !hasMorePayments &&
              !hasMoreLiftings &&
              !hasMoreTf &&
              !hasMoreRcpt &&
              !hasMoreTally &&
              !hasMoreQuotes
            ) {
              break;
            }

            const fromIdx = currentOffset;
            const toIdx = currentOffset + STREAM_BATCH_SIZE - 1;

            const queries = [
              hasMoreIndents
                ? supabase
                    .from("indents")
                    .select("*")
                    .order("created_at", { ascending: false })
                    .range(fromIdx, toIdx)
                : Promise.resolve({ data: [] }),
              hasMorePOs
                ? supabase
                    .from("purchase_orders")
                    .select("*")
                    .order("created_at", { ascending: false })
                    .range(fromIdx, toIdx)
                : Promise.resolve({ data: [] }),
              hasMorePayments
                ? supabase
                    .from("vendor_payments")
                    .select("*")
                    .order("created_at", { ascending: false })
                    .range(fromIdx, toIdx)
                : Promise.resolve({ data: [] }),
              hasMoreLiftings
                ? supabase
                    .from("vendor_liftings")
                    .select("*")
                    .order("updated_at", { ascending: false })
                    .range(fromIdx, toIdx)
                : Promise.resolve({ data: [] }),
              hasMoreTf
                ? supabase
                    .from("transporter_followups")
                    .select("*")
                    .order("updated_at", { ascending: false })
                    .range(fromIdx, toIdx)
                : Promise.resolve({ data: [] }),
              hasMoreRcpt
                ? supabase
                    .from("material_receipts")
                    .select("*")
                    .order("created_at", { ascending: false })
                    .range(fromIdx, toIdx)
                : Promise.resolve({ data: [] }),
              hasMoreTally
                ? supabase
                    .from("tally_billing")
                    .select("*")
                    .order("created_at", { ascending: false })
                    .range(fromIdx, toIdx)
                : Promise.resolve({ data: [] }),
              hasMoreQuotes
                ? supabase
                    .from("quotation_submissions")
                    .select("*")
                    .order("created_at", { ascending: false })
                    .range(fromIdx * 3, (toIdx + 1) * 3 - 1)
                : Promise.resolve({ data: [] }),
            ];

            const [
              nextIndRes,
              nextPoRes,
              nextPayRes,
              nextLiftRes,
              nextTfRes,
              nextRcptRes,
              nextTallyRes,
              nextQuotesRes,
            ] = await Promise.all(queries);

            const newIndents = nextIndRes.data || [];
            const newPOs = nextPoRes.data || [];
            const newPay = nextPayRes.data || [];
            const newLift = nextLiftRes.data || [];
            const newTf = nextTfRes.data || [];
            const newRcpt = nextRcptRes.data || [];
            const newTally = nextTallyRes.data || [];
            const newQuotes = nextQuotesRes.data || [];

            if (newIndents.length < STREAM_BATCH_SIZE) hasMoreIndents = false;
            if (newPOs.length < STREAM_BATCH_SIZE) hasMorePOs = false;
            if (newPay.length < STREAM_BATCH_SIZE) hasMorePayments = false;
            if (newLift.length < STREAM_BATCH_SIZE) hasMoreLiftings = false;
            if (newTf.length < STREAM_BATCH_SIZE) hasMoreTf = false;
            if (newRcpt.length < STREAM_BATCH_SIZE) hasMoreRcpt = false;
            if (newTally.length < STREAM_BATCH_SIZE) hasMoreTally = false;
            if (newQuotes.length < STREAM_BATCH_SIZE * 3) hasMoreQuotes = false;

            const totalNewCount =
              newIndents.length +
              newPOs.length +
              newPay.length +
              newLift.length +
              newTf.length +
              newRcpt.length +
              newTally.length +
              newQuotes.length;

            if (totalNewCount === 0) break;

            if (newQuotes.length > 0) {
              setQuotations((prev) => deduplicateById(prev, newQuotes, "id"));
            }

            if (newIndents.length > 0) {
              setIndents((prev) => {
                const merged = deduplicateById(prev, newIndents, "id");
                return merged.sort(
                  (a, b) =>
                    new Date(b.created_at || 0) - new Date(a.created_at || 0),
                );
              });
            }

            if (newPOs.length > 0) {
              setPurchaseOrders((prev) => {
                const merged = deduplicateById(prev, newPOs, "id");
                return merged.sort(
                  (a, b) =>
                    new Date(b.created_at || 0) - new Date(a.created_at || 0),
                );
              });
            }

            if (newPay.length > 0) {
              setVendorPayments((prev) =>
                deduplicateById(prev, newPay.map(attachPo), "id"),
              );
            }

            if (newLift.length > 0) {
              setVendorLiftings((prev) => {
                const normalized = newLift.map((l, idx) => {
                  const formattedLiftNumber =
                    l.lifting_number ||
                    (l.id && String(l.id).startsWith("LIFT-")
                      ? l.id
                      : `LIFT-2026-${String(currentOffset + idx + 1).padStart(3, "0")}`);
                  return {
                    ...attachPo(l),
                    lifting_number: formattedLiftNumber,
                    liftNumber: formattedLiftNumber,
                  };
                });
                return deduplicateById(prev, normalized, "id");
              });
            }

            if (newTf.length > 0) {
              setTransporterFollowups((prev) =>
                deduplicateById(prev, newTf.map(attachPo), "id"),
              );
            }

            if (newRcpt.length > 0) {
              setMaterialReceipts((prev) =>
                deduplicateById(prev, newRcpt.map(attachPo), "id"),
              );
            }

            if (newTally.length > 0) {
              setTallyBillings((prev) =>
                deduplicateById(prev, newTally.map(attachPo), "id"),
              );
            }

            currentOffset += STREAM_BATCH_SIZE;
          }
        }
      } catch (err) {
        console.warn("Purchase workflow background streaming note:", err);
      } finally {
        setIsBackgroundStreaming(false);
        setHasMore(false);
      }
    },
    [attachPo, deduplicateById, normalizeIndentsList],
  );

  // 2. Fetch live data with Database Batch RPC & Phased REST Fallback
  const loadData = useCallback(
    async (isSilent = false) => {
      setIndents((prev) => {
        if (prev && prev.length > 0) {
          setIsRefreshing(true);
        } else if (!isSilent) {
          setLoading(true);
        } else {
          setIsRefreshing(true);
        }
        return prev;
      });
      setError(null);

      streamCancelRef.current = true;

      if (inFlightWorkflowPromise) {
        return inFlightWorkflowPromise;
      }

      inFlightWorkflowPromise = (async () => {
        try {
          // ── STRATEGY 1: DATABASE-LEVEL BATCH (Single RPC Call <40ms) ──
          let usedRpc = false;
          let rpcBatch = null;
          if (isRpcWorkflowBatchAvailable) {
            try {
              const { data, error: rpcErr } = await supabase.rpc(
                "rpc_get_purchase_workflow_batch",
                { p_offset: 0, p_limit: INITIAL_BATCH_SIZE }
              );
              if (!rpcErr && data && Array.isArray(data.indents)) {
                rpcBatch = data;
                usedRpc = true;
              } else if (rpcErr) {
                // If RPC fails (table missing, 404, or uninstalled), disable it for this session so console stays clean
                isRpcWorkflowBatchAvailable = false;
                try {
                  sessionStorage.setItem("rpc_purchase_workflow_batch_disabled", "true");
                } catch {
                  // Ignore storage error
                }
                console.info(
                  "💡 Running with progressive Phased REST Fallback. Run the updated purchase_performance_optimization_migration.sql in your Supabase SQL Editor to enable single-call database batching."
                );
              }
            } catch {
              isRpcWorkflowBatchAvailable = false;
              try {
                sessionStorage.setItem("rpc_purchase_workflow_batch_disabled", "true");
              } catch {
                // Ignore storage write errors
              }
            }
          }

          if (usedRpc && rpcBatch) {
            const avRows = rpcBatch.approved_vendors || [];
            const appRows = rpcBatch.approvals || [];
            const delRows = rpcBatch.delegations || [];
            const quoteRows = rpcBatch.quotations || [];
            const normalizedIndents = normalizeIndentsList(
              rpcBatch.indents || [],
              quoteRows,
              avRows,
              appRows,
              delRows
            );

            const indentByIdMap = new Map(
              normalizedIndents.map((i) => [i.id, i])
            );

            const normalizedPOs = (rpcBatch.purchase_orders || []).map((po) =>
              enrichPoFromIndents(po, indentByIdMap)
            );

            const poMap = new Map();
            const poNumMap = new Map();
            const poIndentMap = new Map();
            normalizedPOs.forEach((p) => {
              if (p.id) poMap.set(p.id, p);
              if (p.po_number) poNumMap.set(p.po_number, p);
              if (p.indent_id) poIndentMap.set(p.indent_id, p);
            });

            const localAttachPo = (item) =>
              attachPoFromMaps(item, poMap, poNumMap, poIndentMap, indentByIdMap);

            setIndents(normalizedIndents);
            setDelegations(delRows);
            setApprovals(appRows);
            setQuotations(quoteRows);
            setApprovedVendors(avRows);
            setPurchaseOrders(normalizedPOs);
            setVendorPayments((rpcBatch.vendor_payments || []).map(localAttachPo));
            setVendorLiftings(
              (rpcBatch.vendor_liftings || []).map((l, idx) => ({
                ...localAttachPo(l),
                lifting_number:
                  l.lifting_number || `LIFT-2026-${String(idx + 1).padStart(3, "0")}`,
                liftNumber:
                  l.lifting_number || `LIFT-2026-${String(idx + 1).padStart(3, "0")}`,
              }))
            );
            setTransporterFollowups(
              (rpcBatch.transporter_followups || []).map(localAttachPo)
            );
            setMaterialReceipts((rpcBatch.material_receipts || []).map(localAttachPo));
            setTallyBillings((rpcBatch.tally_billing || []).map(localAttachPo));
            setOrderCancellations(
              (rpcBatch.order_cancellations || []).map(localAttachPo)
            );
            if (rpcBatch.tat_rules) setTatRules(rpcBatch.tat_rules);

            setLoading(false);
            setIsRefreshing(false);
            window.dispatchEvent(new CustomEvent("purchase-updated"));

            const initialCounts = {
              indents: (rpcBatch.indents || []).length,
              pos: normalizedPOs.length,
              payments: (rpcBatch.vendor_payments || []).length,
              liftings: (rpcBatch.vendor_liftings || []).length,
              followups: (rpcBatch.transporter_followups || []).length,
              receipts: (rpcBatch.material_receipts || []).length,
              billings: (rpcBatch.tally_billing || []).length,
              quotes: quoteRows.length,
            };

            const hasMoreRows =
              initialCounts.indents >= INITIAL_BATCH_SIZE ||
              initialCounts.pos >= INITIAL_BATCH_SIZE;

            setHasMore(hasMoreRows);
            if (hasMoreRows) {
              streamRemainingBatches(INITIAL_BATCH_SIZE, initialCounts, true);
            }
            return;
          }

          // ── STRATEGY 2: PROGRESSIVE PHASED REST FALLBACK ──
          // Phase 1: High Priority (Stages 1-5: Indents, Delegations, Approvals, Quotes, Approved Vendors)
          // Resolves in parallel (~50ms) and sets loading=false immediately so the UI is NEVER stale!
          const [indRes, delRes, appRes, quoteRes, avRes, tatData] = await Promise.all([
            supabase
              .from("indents")
              .select("*")
              .order("created_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE - 1),
            supabase
              .from("indent_delegations")
              .select("*")
              .order("created_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE * 2 - 1),
            supabase
              .from("indent_approvals")
              .select("*")
              .order("approved_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE * 2 - 1),
            supabase
              .from("quotation_submissions")
              .select("*")
              .order("created_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE * 3 - 1),
            supabase
              .from("approved_vendors")
              .select("*")
              .order("approved_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE - 1),
            fetchMasterTatRules(),
          ]);

          if (tatData) setTatRules(tatData);

          const avRows = avRes.data || [];
          const appRows = appRes.data || [];
          const delRows = delRes.data || [];
          const quoteRows = quoteRes.data || [];
          const normalizedIndents = normalizeIndentsList(
            indRes.data || [],
            quoteRows,
            avRows,
            appRows,
            delRows
          );

          setIndents(normalizedIndents);
          setDelegations(delRows);
          setApprovals(appRows);
          setQuotations(quoteRows);
          setApprovedVendors(avRows);

          // Phase 2: Downstream Execution Stages (POs, Payments, Liftings, Transporter, Receipts, Billing)
          const [
            poRes,
            payRes,
            liftRes,
            tfRes,
            rcptRes,
            tallyRes,
            cancelRes,
            completedReturnsData,
          ] = await Promise.all([
            supabase
              .from("purchase_orders")
              .select("*")
              .order("created_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE - 1),
            supabase
              .from("vendor_payments")
              .select("*")
              .order("created_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE - 1),
            supabase
              .from("vendor_liftings")
              .select("*")
              .order("updated_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE - 1),
            supabase
              .from("transporter_followups")
              .select("*")
              .order("updated_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE - 1),
            supabase
              .from("material_receipts")
              .select("*")
              .order("created_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE - 1),
            supabase
              .from("tally_billing")
              .select("*")
              .order("created_at", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE - 1),
            supabase
              .from("order_cancellations")
              .select("*")
              .order("cancellation_date", { ascending: false })
              .range(0, INITIAL_BATCH_SIZE - 1),
            fetchCompletedPurchaseReturns(),
          ]);

          if (completedReturnsData) setCompletedReturns(completedReturnsData);

          const indentByIdMap = new Map(
            normalizedIndents.map((i) => [i.id, i]),
          );

          let finalPOs = [];
          if (poRes.data) {
            const normalizedPOs = poRes.data.map((po) =>
              enrichPoFromIndents(po, indentByIdMap),
            );
            finalPOs = normalizedPOs;
            setPurchaseOrders(normalizedPOs);
          }

          const poMap = new Map();
          const poNumMap = new Map();
          const poIndentMap = new Map();
          finalPOs.forEach((p) => {
            if (p.id) poMap.set(p.id, p);
            if (p.po_number) poNumMap.set(p.po_number, p);
            if (p.indent_id) poIndentMap.set(p.indent_id, p);
          });

          const localAttachPo = (item) =>
            attachPoFromMaps(item, poMap, poNumMap, poIndentMap, indentByIdMap);

          if (payRes.data) setVendorPayments(payRes.data.map(localAttachPo));
          if (liftRes.data) {
            const normalizedLiftings = liftRes.data.map((l, idx) => {
              const formattedLiftNumber =
                l.lifting_number ||
                (l.id && String(l.id).startsWith("LIFT-")
                  ? l.id
                  : `LIFT-2026-${String(idx + 1).padStart(3, "0")}`);
              const withPo = localAttachPo(l);
              return {
                ...withPo,
                lifting_number: formattedLiftNumber,
                liftNumber: formattedLiftNumber,
              };
            });
            setVendorLiftings(normalizedLiftings);
          }
          if (tfRes.data)
            setTransporterFollowups(tfRes.data.map(localAttachPo));
          if (rcptRes.data) setMaterialReceipts(rcptRes.data.map(localAttachPo));
          if (tallyRes.data) setTallyBillings(tallyRes.data.map(localAttachPo));
          if (cancelRes.data)
            setOrderCancellations(cancelRes.data.map(localAttachPo));

          setLoading(false);
          setIsRefreshing(false);
          window.dispatchEvent(new CustomEvent("purchase-updated"));

          const initialCounts = {
            indents: indRes.data?.length || 0,
            pos: poRes.data?.length || 0,
            payments: payRes.data?.length || 0,
            liftings: liftRes.data?.length || 0,
            followups: tfRes.data?.length || 0,
            receipts: rcptRes.data?.length || 0,
            billings: tallyRes.data?.length || 0,
            quotes: quoteRes.data?.length || 0,
          };

          const hasMoreRows =
            initialCounts.indents >= INITIAL_BATCH_SIZE ||
            initialCounts.pos >= INITIAL_BATCH_SIZE;

          setHasMore(hasMoreRows);

          if (hasMoreRows) {
            streamRemainingBatches(INITIAL_BATCH_SIZE, initialCounts, false);
          }
        } catch (err) {
          console.error(
            "Error loading purchase workflow data from Supabase:",
            err,
          );
          setError(err.message || "Failed to load database records");
        } finally {
          inFlightWorkflowPromise = null;
          setLoading(false);
          setIsRefreshing(false);
        }
      })();

      return inFlightWorkflowPromise;
    },
    [normalizeIndentsList, streamRemainingBatches],
  );

  // Manual trigger for on-demand page-wise next batch loading
  const loadNextBatch = useCallback(async () => {
    if (isBackgroundStreaming) return;
    const currentMax = Math.max(
      indents.length,
      purchaseOrders.length,
      vendorPayments.length,
      vendorLiftings.length,
    );
    streamRemainingBatches(currentMax, {
      indents: INITIAL_BATCH_SIZE,
      pos: INITIAL_BATCH_SIZE,
      payments: INITIAL_BATCH_SIZE,
      liftings: INITIAL_BATCH_SIZE,
      followups: INITIAL_BATCH_SIZE,
      receipts: INITIAL_BATCH_SIZE,
      billings: INITIAL_BATCH_SIZE,
      quotes: INITIAL_BATCH_SIZE * 3,
    });
  }, [
    isBackgroundStreaming,
    indents.length,
    purchaseOrders.length,
    vendorPayments.length,
    vendorLiftings.length,
    streamRemainingBatches,
  ]);

  useEffect(() => {
    loadData();
    return () => {
      streamCancelRef.current = true;
    };
  }, [loadData]);

  // Listen for real-time purchase return updates across the application
  useEffect(() => {
    const handlePrUpdate = () => {
      fetchCompletedPurchaseReturns()
        .then((data) => {
          if (data) setCompletedReturns(data);
        })
        .catch(() => {});
    };
    window.addEventListener("purchase-return-updated", handlePrUpdate);
    return () => window.removeEventListener("purchase-return-updated", handlePrUpdate);
  }, []);

  // Helper: Get human-readable Indent Number from raw ID or record
  const getIndentNumber = useCallback(
    (indentId) => {
      if (!indentId) return "-";
      if (typeof indentId === "string" && indentId.startsWith("IND-"))
        return indentId;
      const match = indents.find(
        (i) => i.id === indentId || i.indent_number === indentId,
      );
      if (match?.indent_number) return match.indent_number;
      const poMatch = purchaseOrders.find(
        (p) => p.indent_id === indentId || p.id === indentId,
      );
      if (poMatch?.indent_number && poMatch.indent_number !== "-")
        return poMatch.indent_number;
      return typeof indentId === "string" && indentId.length > 8
        ? `IND-${indentId.slice(0, 8).toUpperCase()}`
        : String(indentId);
    },
    [indents, purchaseOrders],
  );

  // Helper: Get human-readable Lift Number from raw ID or record
  const getLiftNumber = useCallback(
    (liftId) => {
      if (!liftId) return "-";
      if (
        typeof liftId === "string" &&
        /^LIFT-\d{4}-\d{3}$/i.test(liftId.trim())
      ) {
        return liftId.trim().toUpperCase();
      }

      // Filter to actual material liftings in chronological order
      const actualLiftings = [...vendorLiftings]
        .filter(
          (l) =>
            Number(l.lifting_qty || 0) > 0 ||
            l.actual_lifting_date ||
            [
              "complete",
              "completed",
              "in-transit",
              "intransit",
              "dispatched",
              "received",
            ].includes(String(l.lifting_status || "").toLowerCase()),
        )
        .sort(
          (a, b) =>
            new Date(a.created_at || a.actual_lifting_date || 0) -
            new Date(b.created_at || b.actual_lifting_date || 0),
        );

      const strId = String(liftId).trim().toLowerCase();
      const matchIdx = actualLiftings.findIndex(
        (l) =>
          l.id === liftId ||
          l.lifting_number === liftId ||
          (l.id && String(l.id).toLowerCase().startsWith(strId)) ||
          (strId.length >= 8 &&
            String(l.id || "")
              .toLowerCase()
              .includes(strId)),
      );

      if (matchIdx !== -1) {
        return `LIFT-2026-${String(matchIdx + 1).padStart(3, "0")}`;
      }

      const anyIdx = vendorLiftings.findIndex(
        (l) =>
          l.id === liftId ||
          (l.id && String(l.id).toLowerCase().startsWith(strId)),
      );
      if (anyIdx !== -1) {
        return `LIFT-2026-${String(anyIdx + 1).padStart(3, "0")}`;
      }

      return typeof liftId === "string" && liftId.length > 8
        ? `LIFT-2026-001`
        : String(liftId);
    },
    [vendorLiftings],
  );

  // -------------------------------------------------------------
  // SURGICAL MUTATION REFRESHERS (PHASE 2 PERFORMANCE OPTIMIZATION)
  // -------------------------------------------------------------

  // 1. Refresh Indents & related stages (delegations, approvals, quotations, approved vendors)
  const refreshIndents = useCallback(async () => {
    try {
      const [indRes, delRes, appRes, quoteRes, avRes] = await Promise.all([
        supabase.from("indents").select("*").order("created_at", { ascending: false }),
        supabase.from("indent_delegations").select("*").order("created_at", { ascending: false }),
        supabase.from("indent_approvals").select("*").order("approved_at", { ascending: false }),
        supabase.from("quotation_submissions").select("*").order("created_at", { ascending: false }),
        supabase.from("approved_vendors").select("*").order("approved_at", { ascending: false }),
      ]);

      const avRows = avRes.data || [];
      const appRows = appRes.data || [];
      const delRows = delRes.data || [];
      const quoteRows = quoteRes.data || [];

      const quotesByIndent = new Map();
      quoteRows.forEach((q) => {
        if (!q.indent_id) return;
        const list = quotesByIndent.get(q.indent_id) || [];
        list.push(q);
        quotesByIndent.set(q.indent_id, list);
      });

      const avByIndent = new Map();
      avRows.forEach((a) => {
        if (!a.indent_id) return;
        const list = avByIndent.get(a.indent_id) || [];
        list.push(a);
        avByIndent.set(a.indent_id, list);
      });

      if (indRes.data) {
        const normalizedIndents = indRes.data.map((ind, idx) => {
          const avList = avByIndent.get(ind.id) || ind.approved_vendors || [];
          const matchingAv =
            avRows.find((a) => a.indent_id === ind.id) ||
            (avList.length > 0 ? avList[0] : null);
          const matchingApp = appRows.find((a) => a.indent_id === ind.id);
          const matchingDel = delRows.find((d) => d.indent_id === ind.id);
          const actualApprovedAt = matchingApp?.approved_at || matchingApp?.created_at || null;
          const actualDelegatedAt = matchingDel?.created_at || null;
          const resolvedApprover =
            matchingApp?.approver_username ||
            matchingApp?.approver_name ||
            matchingDel?.approver_name ||
            matchingDel?.approver_username ||
            ind.approver_name ||
            ind.approver_username ||
            "";

          const formattedIndentNumber =
            ind.indent_number || `IND-2026-${String(idx + 1).padStart(3, "0")}`;

          return {
            ...ind,
            quotation_submissions: quotesByIndent.get(ind.id) || ind.quotation_submissions || [],
            approved_vendors: avList,
            indent_number: formattedIndentNumber,
            indentNumber: formattedIndentNumber,
            selected_vendor_name: ind.selected_vendor_name || matchingAv?.vendor_name || "",
            final_agreed_rate: ind.final_agreed_rate || matchingAv?.final_agreed_rate || 0,
            approved_vendor: matchingAv || null,
            approved_at: actualApprovedAt || ind.approved_at,
            actual_date: actualApprovedAt || ind.actual_date,
            delegated_at: actualDelegatedAt || ind.delegated_at,
            approver_name: resolvedApprover,
            approverName: resolvedApprover,
            approver_username: resolvedApprover,
            lead_time: ind.required_date || ind.lead_time || ind.leadTime || "",
            expected_delivery_date: ind.required_date || ind.expected_delivery_date || "",
            vendor_type: matchingApp?.vendor_type || ind.vendor_type || ind.vendorType || "regular",
            vendorType: matchingApp?.vendor_type || ind.vendor_type || ind.vendorType || "regular",
            planned_date: ind.planned_date || ind.required_date || ind.created_at || "",
            attachment_url: ind.attachment_url || ind.attachment || ind.attachmentUrl || null,
            remarks: matchingApp?.remarks || matchingApp?.rejection_reason || ind.remarks || "",
            approval_remarks: matchingApp?.remarks || matchingApp?.rejection_reason || ind.remarks || "",
            rejection_reason: matchingApp?.rejection_reason || ind.rejection_reason || "",
            approval_status: matchingApp?.approval_status || (String(ind.status || "").toLowerCase() === "rejected" ? "rejected" : "approved"),
          };
        });
        setIndents(normalizedIndents);
      }

      if (delRes.data) setDelegations(delRes.data);
      if (appRes.data) setApprovals(appRes.data);
      if (quoteRes.data) setQuotations(quoteRes.data);
      if (avRes.data) setApprovedVendors(avRes.data);
      window.dispatchEvent(new CustomEvent("purchase-updated"));
    } catch (err) {
      console.error("Failed to refresh indents:", err);
    }
  }, []);

  // 2. Refresh Purchase Orders
  const refreshPurchaseOrders = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("purchase_orders")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      if (data) {
        const indentByIdMap = new Map((indentsRef.current || []).map((i) => [i.id, i]));
        const normalizedPOs = data.map((po) => enrichPoFromIndents(po, indentByIdMap));
        setPurchaseOrders(normalizedPOs);
      }
      window.dispatchEvent(new CustomEvent("purchase-updated"));
    } catch (err) {
      console.error("Failed to refresh purchase orders:", err);
    }
  }, []);

  // 3. Refresh Vendor Payments
  const refreshVendorPayments = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("vendor_payments")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      if (data) {
        setVendorPayments(data.map(attachPo));
      }
      window.dispatchEvent(new CustomEvent("purchase-updated"));
    } catch (err) {
      console.error("Failed to refresh vendor payments:", err);
    }
  }, [attachPo]);

  // 4. Refresh Vendor Liftings
  const refreshVendorLiftings = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("vendor_liftings")
        .select("*")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      if (data) {
        const normalizedLiftings = data.map((l, idx) => {
          const formattedLiftNumber =
            l.lifting_number ||
            (l.id && String(l.id).startsWith("LIFT-") ? l.id : `LIFT-2026-${String(idx + 1).padStart(3, "0")}`);
          const withPo = attachPo(l);
          return {
            ...withPo,
            lifting_number: formattedLiftNumber,
            liftNumber: formattedLiftNumber,
          };
        });
        setVendorLiftings(normalizedLiftings);
      }
      window.dispatchEvent(new CustomEvent("purchase-updated"));
    } catch (err) {
      console.error("Failed to refresh vendor liftings:", err);
    }
  }, [attachPo]);

  // 5. Refresh Transporter Followups
  const refreshTransporterFollowups = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("transporter_followups")
        .select("*")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      if (data) {
        setTransporterFollowups(data.map(attachPo));
      }
      window.dispatchEvent(new CustomEvent("purchase-updated"));
    } catch (err) {
      console.error("Failed to refresh transporter followups:", err);
    }
  }, [attachPo]);

  // 6. Refresh Material Receipts
  const refreshMaterialReceipts = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("material_receipts")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      if (data) {
        setMaterialReceipts(data.map(attachPo));
      }
      window.dispatchEvent(new CustomEvent("purchase-updated"));
    } catch (err) {
      console.error("Failed to refresh material receipts:", err);
    }
  }, [attachPo]);

  // 7. Refresh Tally Billings
  const refreshTallyBillings = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("tally_billing")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      if (data) {
        setTallyBillings(data.map(attachPo));
      }
      window.dispatchEvent(new CustomEvent("purchase-updated"));
    } catch (err) {
      console.error("Failed to refresh tally billings:", err);
    }
  }, [attachPo]);

  // 8. Refresh Order Cancellations
  const refreshOrderCancellations = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("order_cancellations")
        .select("*")
        .order("cancellation_date", { ascending: false });
      if (error) throw error;
      if (data) {
        setOrderCancellations(data.map(attachPo));
      }
      window.dispatchEvent(new CustomEvent("purchase-updated"));
    } catch (err) {
      console.error("Failed to refresh order cancellations:", err);
    }
  }, [attachPo]);

  // -------------------------------------------------------------
  // STAGE 1 : CREATE INDENT
  // -------------------------------------------------------------
  const createIndent = useCallback(
    async (newIndentData, skipRefresh = false) => {
      let indentNumber =
        newIndentData.indent_number || newIndentData.indentNumber;
      if (!indentNumber) {
        indentNumber = await generateNextIndentNumber();
      }

      const rawRequired =
        newIndentData.leadTime || newIndentData.required_date || null;
      const rawPlanned =
        newIndentData.planned_date ||
        newIndentData.leadTime ||
        newIndentData.required_date ||
        null;

      const payload = {
        indent_number: indentNumber,
        created_by:
          newIndentData.createdBy ||
          newIndentData.created_by ||
          "Purchase Officer",
        warehouse_location:
          newIndentData.warehouseLocation ||
          newIndentData.warehouse_location ||
          "",
        delivery_location:
          newIndentData.deliveryLocation ||
          newIndentData.delivery_location ||
          "",
        responsible_person:
          newIndentData.responsiblePerson ||
          newIndentData.responsible_person ||
          "",
        required_date: rawRequired ? toLocalIsoTimestamp(rawRequired) : null,
        planned_date: rawPlanned ? toLocalIsoTimestamp(rawPlanned) : null,
        category: newIndentData.category || "Raw Material",
        item_code: newIndentData.itemCode || newIndentData.item_code || null,
        item_name:
          newIndentData.itemName || newIndentData.item_name || "Material Item",
        quantity: Number(newIndentData.quantity || 1),
        uom: newIndentData.uom || "NOS",
        urgency:
          newIndentData.urgency || newIndentData.itemPriority || "Medium",
        specifications: newIndentData.specifications || "",
        attachment_url:
          newIndentData.attachment_url ||
          newIndentData.attachmentUrl ||
          newIndentData.attachment ||
          null,
        status: "Pending Approval",
        created_at: new Date().toISOString(),
      };

      const result = await apiCreateIndent(payload);
      if (!skipRefresh) {
        await refreshIndents();
      }
      return result;
    },
    [refreshIndents],
  );

  // -------------------------------------------------------------
  // STAGE 2 : DELEGATE APPROVAL
  // -------------------------------------------------------------
  const delegateIndent = useCallback(
    async (indentIds, approverName) => {
      const targetIds = Array.isArray(indentIds) ? indentIds : [indentIds];
      for (const id of targetIds) {
        await apiDelegateIndent(id, [approverName]);
      }
      await refreshIndents();
      return true;
    },
    [refreshIndents],
  );

  const removeDelegation = useCallback(
    async (delegationId) => {
      const { error } = await supabase
        .from("indent_delegations")
        .delete()
        .eq("id", delegationId);
      if (error) throw error;
      await refreshIndents();
      return true;
    },
    [refreshIndents],
  );

  // -------------------------------------------------------------
  // STAGE 3 : INDENT APPROVAL
  // -------------------------------------------------------------
  const approveIndent = useCallback(
    async (indentId, approvalData) => {
      const isApproved =
        approvalData.isApproved !== false &&
        String(approvalData.status).toLowerCase() !== "rejected";
      const approvalStatus = isApproved ? "approved" : "rejected";

      const loggedInUser =
        typeof window !== "undefined"
          ? localStorage.getItem("user-name") ||
            localStorage.getItem("username") ||
            ""
          : "";

      const resolvedApprover =
        approvalData.approverUsername ||
        approvalData.approver_username ||
        approvalData.approver_name ||
        approvalData.approverName ||
        loggedInUser ||
        "Approver";

      const payload = {
        indentId,
        approverUsername: resolvedApprover,
        approvalStatus,
        approvedQty: Number(
          approvalData.approvedQty || approvalData.approved_qty || 0,
        ),
        vendorType:
          approvalData.vendorType || approvalData.vendor_type || "regular",
        rejectionReason: approvalData.rejectionReason || null,
        remarks: approvalData.remarks || "",
        approved_at: new Date().toISOString(),
      };

      const result = await apiApproveIndent(payload);
      await refreshIndents();
      return result;
    },
    [refreshIndents],
  );

  // -------------------------------------------------------------
  // STAGE 4 : SUBMIT QUOTATIONS
  // -------------------------------------------------------------
  const submitQuotations = useCallback(
    async (indentIds, vendorList, commonQuotationNumber = null, commonQuotationDate = null) => {
      const targetIds = Array.isArray(indentIds) ? indentIds : [indentIds];
      const resolvedQuoNo =
        commonQuotationNumber ||
        vendorList.find((v) => v.quotation_number || v.quotationNumber)?.quotation_number ||
        null;
      const resolvedQuoDate =
        commonQuotationDate ||
        vendorList.find((v) => v.quotation_date || v.quotationDate)?.quotation_date ||
        new Date().toISOString();

      for (const indentId of targetIds) {
        for (const vendor of vendorList) {
          if (!vendor.vendor_name && !vendor.name) continue;
          await apiSubmitQuotation({
            indent_id: indentId,
            vendor_name: vendor.vendor_name || vendor.name,
            quoted_rate:
              vendor.quoted_rate != null && vendor.quoted_rate !== ""
                ? Number(vendor.quoted_rate)
                : 0,
            gst_percent:
              vendor.gst_percent != null && vendor.gst_percent !== ""
                ? Number(vendor.gst_percent)
                : 18,
            delivery_terms: vendor.delivery_terms || "",
            payment_terms: vendor.payment_terms || "",
            transport_type: vendor.transport_type || "",
            quotation_pdf_url: vendor.quotation_pdf_url || null,
            remarks: vendor.remarks || "",
            quotation_number:
              vendor.quotation_number ||
              vendor.quotationNumber ||
              resolvedQuoNo,
            quotation_date:
              vendor.quotation_date ||
              vendor.quotationDate ||
              resolvedQuoDate,
            terms: Array.isArray(vendor.terms)
              ? vendor.terms
              : Array.isArray(vendor.termsList)
                ? vendor.termsList
                : [],
            is_selected: false,
            created_at: new Date().toISOString(),
          });
        }

        // Also persist single shared quotation_number and quotation_date on the indent itself
        if (resolvedQuoNo) {
          try {
            const { error: indUpdErr } = await supabase
              .from("indents")
              .update({
                quotation_number: resolvedQuoNo,
                quotation_date: resolvedQuoDate,
              })
              .eq("id", indentId);

            if (indUpdErr && isMissingColumnError(indUpdErr)) {
              await supabase
                .from("indents")
                .update({
                  quotation_number: resolvedQuoNo,
                })
                .eq("id", indentId);
            }
          } catch (indentErr) {
            console.warn("Indent quotation_number update note:", indentErr);
          }
        }
      }
      await refreshIndents();
      return true;
    },
    [refreshIndents],
  );

  // -------------------------------------------------------------
  // STAGE 5 : APPROVED VENDOR SELECTION
  // -------------------------------------------------------------
  const selectApprovedVendor = useCallback(
    async (indentId, vendorDecision) => {
      const payload = {
        indentId,
        selectedQuotationId:
          vendorDecision.selected_quotation_id ||
          vendorDecision.quotation_id ||
          vendorDecision.quotationId ||
          null,
        vendorName: vendorDecision.vendor_name || vendorDecision.vendorName,
        vendorType:
          vendorDecision.vendor_type || vendorDecision.vendorType || "regular",
        finalAgreedRate: Number(
          vendorDecision.final_agreed_rate ||
            vendorDecision.finalAgreedRate ||
            vendorDecision.rate ||
            0,
        ),
        approvalRemarks:
          vendorDecision.approval_remarks || vendorDecision.remarks || "",
        approvedBy: vendorDecision.approved_by || "Purchase Committee",
        approved_at: new Date().toISOString(),
        quotationNumber:
          vendorDecision.quotation_number ||
          vendorDecision.quotationNumber ||
          vendorDecision.quotation_no ||
          null,
        quotationDate:
          vendorDecision.quotation_date ||
          vendorDecision.quotationDate ||
          null,
      };

      const result = await apiSelectApprovedVendor(payload);
      await refreshIndents();
      return result;
    },
    [refreshIndents],
  );

  // -------------------------------------------------------------
  // STAGE 6 : PURCHASE ORDER (MAKE PO & REVISE)
  // -------------------------------------------------------------
  const createPurchaseOrder = useCallback(
    async (poData) => {
      const count = purchaseOrders.length + 1;
      const poNumber =
        poData.po_number ||
        poData.poNumber ||
        `PO-2026-${String(count).padStart(3, "0")}`;
      const vendorName =
        poData.vendor_name ||
        poData.vendorName ||
        poData.supplierName ||
        "Approved Supplier";

      const payload = {
        po_number: poNumber,
        indent_id: poData.indent_id || poData.indentId || null,
        vendor_name: vendorName,
        vendor_contact:
          poData.vendor_contact ||
          poData.vendorContact ||
          poData.supplierContactPerson ||
          null,
        vendor_phone:
          poData.vendor_phone ||
          poData.vendorPhone ||
          poData.supplierPhone ||
          null,
        vendor_email:
          poData.vendor_email ||
          poData.vendorEmail ||
          poData.supplierEmail ||
          null,
        vendor_address:
          poData.vendor_address ||
          poData.vendorAddress ||
          poData.supplierAddress ||
          null,
        vendor_billing_address:
          poData.vendor_billing_address ||
          poData.vendorBillingAddress ||
          poData.supplierBillingAddress ||
          null,
        vendor_gstin:
          poData.vendor_gstin ||
          poData.vendorGstin ||
          poData.supplierGstin ||
          null,
        vendor_pan:
          poData.vendor_pan ||
          poData.vendorPan ||
          poData.supplierPan ||
          null,
        selected_contacts: Array.isArray(poData.selected_contacts)
          ? poData.selected_contacts
          : [],
        po_date: toLocalIsoTimestamp(
          poData.po_date || poData.poDate || new Date(),
        ),
        quotation_number:
          poData.quotation_number || poData.quotationNumber || null,
        quotation_date:
          poData.quotation_date || poData.quotationDate
            ? toLocalIsoTimestamp(poData.quotation_date || poData.quotationDate)
            : null,
        item_code: poData.item_code || poData.itemCode || null,
        item_name: poData.item_name || poData.itemName || "Material Item",
        quantity: Number(poData.quantity || poData.qty || 1),
        unit_rate: Number(
          poData.unit_rate || poData.unitRate || poData.rate || 0,
        ),
        total_amount: Number(poData.total_amount || poData.totalAmount || 0),
        payment_type:
          poData.payment_type ||
          poData.paymentTerms ||
          poData.paymentType ||
          "30",
        advance_amount: Number(
          poData.advance_amount || poData.advanceAmount || 0,
        ),
        freight_amount: Number(
          poData.freight_amount || poData.freightAmount || 0,
        ),
        gst_percent: String(poData.gst_percent || poData.gstRate || "18%"),
        hsn: poData.hsn || poData.hsnCode || null,
        firm_name:
          poData.firm_name || poData.firmName || "Nutech Pipes Pvt. Ltd.",
        transport_type:
          poData.transport_type || poData.transportType || "F.O.R.",
        delivery_date:
          poData.delivery_date || poData.deliveryDate
            ? toLocalIsoTimestamp(poData.delivery_date || poData.deliveryDate)
            : null,
        delivery_location:
          poData.delivery_location || poData.deliveryLocation || "",
        delivery_address:
          poData.delivery_address || poData.deliveryAddress || "",
        po_copy_url: poData.po_copy_url || poData.poCopyUrl || null,
        po_pdf_url: poData.po_pdf_url || poData.poPdfUrl || null,
        terms: Array.isArray(poData.terms || poData.termsList || poData.po_terms)
          ? (poData.terms || poData.termsList || poData.po_terms)
          : (typeof (poData.terms || poData.termsList) === "string" ? [poData.terms || poData.termsList] : []),
        created_by: poData.created_by || poData.createdBy || "Purchase Officer",
        responsible_person:
          poData.responsible_person ||
          poData.responsiblePerson ||
          (indentsRef.current || []).find(
            (i) => i.id === (poData.indent_id || poData.indentId),
          )?.responsible_person ||
          "",
        status: "PO Issued",
        created_at: new Date().toISOString(),
      };

      const result = await apiCreatePurchaseOrder(payload);
      await refreshPurchaseOrders();
      return result;
    },
    [purchaseOrders.length, refreshPurchaseOrders],
  );

  const revisePurchaseOrder = useCallback(
    async (poIdentifier, updateFields) => {
      const safeUpdates = {
        ...(updateFields.vendor_name || updateFields.vendorName
          ? { vendor_name: updateFields.vendor_name || updateFields.vendorName }
          : {}),
        ...(updateFields.vendor_contact || updateFields.vendorContact
          ? {
              vendor_contact:
                updateFields.vendor_contact || updateFields.vendorContact,
            }
          : {}),
        ...(updateFields.vendor_phone || updateFields.vendorPhone
          ? {
              vendor_phone:
                updateFields.vendor_phone || updateFields.vendorPhone,
            }
          : {}),
        ...(updateFields.vendor_email || updateFields.vendorEmail
          ? {
              vendor_email:
                updateFields.vendor_email || updateFields.vendorEmail,
            }
          : {}),
        ...(updateFields.vendor_address || updateFields.vendorAddress
          ? {
              vendor_address:
                updateFields.vendor_address || updateFields.vendorAddress,
            }
          : {}),
        ...(updateFields.vendor_billing_address ||
        updateFields.vendorBillingAddress
          ? {
              vendor_billing_address:
                updateFields.vendor_billing_address ||
                updateFields.vendorBillingAddress,
            }
          : {}),
        ...(updateFields.vendor_gstin || updateFields.vendorGstin
          ? {
              vendor_gstin:
                updateFields.vendor_gstin || updateFields.vendorGstin,
            }
          : {}),
        ...(updateFields.vendor_pan || updateFields.vendorPan
          ? { vendor_pan: updateFields.vendor_pan || updateFields.vendorPan }
          : {}),
        ...(Array.isArray(updateFields.selected_contacts)
          ? { selected_contacts: updateFields.selected_contacts }
          : {}),
        ...(updateFields.quotation_number || updateFields.quotationNumber
          ? {
              quotation_number:
                updateFields.quotation_number || updateFields.quotationNumber,
            }
          : {}),
        ...(updateFields.quotation_date || updateFields.quotationDate
          ? {
              quotation_date: toLocalIsoTimestamp(
                updateFields.quotation_date || updateFields.quotationDate,
              ),
            }
          : {}),
        ...(updateFields.unit_rate !== undefined ||
        updateFields.unitRate !== undefined
          ? {
              unit_rate: Number(
                updateFields.unit_rate ?? updateFields.unitRate,
              ),
            }
          : {}),
        ...(updateFields.total_amount !== undefined ||
        updateFields.totalAmount !== undefined
          ? {
              total_amount: Number(
                updateFields.total_amount ?? updateFields.totalAmount,
              ),
            }
          : {}),
        ...(updateFields.advance_amount !== undefined ||
        updateFields.advanceAmount !== undefined
          ? {
              advance_amount: Number(
                updateFields.advance_amount ?? updateFields.advanceAmount,
              ),
            }
          : {}),
        ...(updateFields.payment_type || updateFields.paymentTerms
          ? {
              payment_type:
                updateFields.payment_type || updateFields.paymentTerms,
            }
          : {}),
        ...(updateFields.transport_type || updateFields.transportType
          ? {
              transport_type:
                updateFields.transport_type || updateFields.transportType,
            }
          : {}),
        ...(updateFields.delivery_location || updateFields.deliveryLocation
          ? {
              delivery_location:
                updateFields.delivery_location || updateFields.deliveryLocation,
            }
          : {}),
        ...(updateFields.po_date || updateFields.poDate
          ? { po_date: updateFields.po_date || updateFields.poDate }
          : {}),
        ...(updateFields.delivery_date || updateFields.deliveryDate
          ? {
              delivery_date:
                updateFields.delivery_date || updateFields.deliveryDate,
            }
          : {}),
        ...(updateFields.terms !== undefined || updateFields.termsList !== undefined || updateFields.po_terms !== undefined
          ? {
              terms: Array.isArray(updateFields.terms || updateFields.termsList || updateFields.po_terms)
                ? (updateFields.terms || updateFields.termsList || updateFields.po_terms)
                : (typeof (updateFields.terms || updateFields.termsList || updateFields.po_terms) === "string"
                    ? [updateFields.terms || updateFields.termsList || updateFields.po_terms]
                    : []),
            }
          : {}),
        updated_at: new Date().toISOString(),
      };

      let query = supabase.from("purchase_orders").update(safeUpdates);
      if (typeof poIdentifier === "string" && poIdentifier.startsWith("PO-")) {
        query = query.eq("po_number", poIdentifier);
      } else {
        query = query.eq("id", poIdentifier);
      }

      let { data, error } = await query.select();
      if (error && safeUpdates.terms !== undefined && isMissingColumnError(error)) {
        const fallbackUpdates = { ...safeUpdates };
        delete fallbackUpdates.terms;
        let retryQuery = supabase.from("purchase_orders").update(fallbackUpdates);
        if (typeof poIdentifier === "string" && poIdentifier.startsWith("PO-")) {
          retryQuery = retryQuery.eq("po_number", poIdentifier);
        } else {
          retryQuery = retryQuery.eq("id", poIdentifier);
        }
        const retryRes = await retryQuery.select();
        data = retryRes.data;
        error = retryRes.error;
      }
      if (error) throw error;
      await refreshPurchaseOrders();
      return data;
    },
    [refreshPurchaseOrders],
  );

  // -------------------------------------------------------------
  // STAGE 7 : VENDOR PAYMENT DISBURSEMENT
  // -------------------------------------------------------------
  const disbursePayment = useCallback(
    async (paymentPayload) => {
      const payload = {
        po_id: paymentPayload.po_id || paymentPayload.poId,
        payment_type:
          paymentPayload.payment_type ||
          paymentPayload.paymentType ||
          "Advance",
        amount: Number(paymentPayload.amount || 0),
        payment_mode:
          paymentPayload.payment_mode || paymentPayload.paymentMode || "RTGS",
        transaction_utr:
          paymentPayload.transaction_utr || paymentPayload.transactionUtr || "",
        payment_date: toLocalIsoTimestamp(
          paymentPayload.payment_date ||
            paymentPayload.paymentDate ||
            new Date(),
        ),
        proof_url: paymentPayload.proof_url || null,
        paid_by: paymentPayload.paid_by || "Accountant",
        advance_status: "Paid",
        status: "Completed",
        remarks: paymentPayload.remarks || "",
        created_at: new Date().toISOString(),
      };

      const result = await apiCreateVendorPayment(payload);
      await refreshVendorPayments();
      return result;
    },
    [refreshVendorPayments],
  );

  // -------------------------------------------------------------
  // STAGE 8 : MATERIAL LIFTING (VENDOR FOLLOW-UP)
  // -------------------------------------------------------------
  const recordMaterialLifting = useCallback(
    async (liftingData) => {
      const nowIso = new Date().toISOString();
      const payload = {
        id: liftingData.id || liftingData._liftingId || undefined,
        po_id: liftingData.po_id || liftingData.poId,
        contact_person:
          liftingData.contact_person ||
          liftingData.contactPerson ||
          liftingData.transporterName ||
          liftingData.transporter_name ||
          "",
        followup_date: toLocalIsoTimestamp(
          liftingData.followup_date ||
            liftingData.last_followup_date ||
            liftingData.lastFollowUpDate ||
            nowIso,
        ),
        last_followup_date: toLocalIsoTimestamp(
          liftingData.last_followup_date ||
            liftingData.lastFollowUpDate ||
            liftingData.followup_date ||
            nowIso,
        ),
        next_followup_date:
          liftingData.next_followup_date ||
          liftingData.nextFollowUpDate ||
          liftingData.expected_lifting_date
            ? toLocalIsoTimestamp(
                liftingData.next_followup_date ||
                  liftingData.nextFollowUpDate ||
                  liftingData.expected_lifting_date,
              )
            : null,
        expected_lifting_date:
          liftingData.expected_lifting_date ||
          liftingData.next_followup_date ||
          liftingData.nextFollowUpDate
            ? toLocalIsoTimestamp(
                liftingData.expected_lifting_date ||
                  liftingData.next_followup_date ||
                  liftingData.nextFollowUpDate,
              )
            : null,
        actual_lifting_date:
          liftingData.actual_lifting_date || liftingData.actualLiftingDate
            ? toLocalIsoTimestamp(
                liftingData.actual_lifting_date ||
                  liftingData.actualLiftingDate,
              )
            : null,
        vehicle_number:
          liftingData.vehicle_number || liftingData.vehicleNumber || "",
        driver_contact:
          liftingData.driver_contact ||
          liftingData.driverContact ||
          liftingData.driver_phone ||
          liftingData.contact_number ||
          liftingData.driverPhone ||
          "",
        lifting_qty: Number(
          liftingData.lifting_qty || liftingData.liftingQty || 0,
        ),
        freight_amount: Number(
          liftingData.freight_amount || liftingData.totalFreight || 0,
        ),
        transport_rate: String(
          liftingData.transport_rate || liftingData.perKgRate || "",
        ),
        lifting_status:
          liftingData.lifting_status ||
          (Number(liftingData.lifting_qty || liftingData.liftingQty || 0) > 0
            ? "Dispatched"
            : "Follow-Up"),
        remarks: liftingData.remarks || "",
        updated_at: nowIso,
      };

      const result = await apiSaveVendorLifting(payload);
      await refreshVendorLiftings();
      return result;
    },
    [refreshVendorLiftings],
  );

  // -------------------------------------------------------------
  // STAGE 9 : TRANSPORTER FOLLOW-UP (IN-TRANSIT)
  // -------------------------------------------------------------
  const updateTransporterStatus = useCallback(
    async (transitData) => {
      const payload = {
        po_id: transitData.po_id || transitData.poId,
        lifting_id: transitData.lifting_id || null,
        transporter_name: transitData.transporter_name || "Primary Transporter",
        bilty_number: transitData.bilty_number || "",
        vehicle_number: transitData.vehicle_number || "",
        dispatch_date: transitData.dispatch_date
          ? toLocalIsoTimestamp(transitData.dispatch_date)
          : null,
        expected_arrival_date: transitData.expected_arrival_date
          ? toLocalIsoTimestamp(transitData.expected_arrival_date)
          : null,
        current_location: transitData.current_location || "",
        rate_per_kg: Number(transitData.rate_per_kg || 0),
        freight_amount: Number(transitData.freight_amount || 0),
        transport_type: transitData.transport_type || "F.O.R.",
        bilty_copy_url: transitData.bilty_copy_url || null,
        status: transitData.status || "In Transit",
        updated_at: new Date().toISOString(),
      };

      const result = await apiSaveTransporterFollowup(payload);
      await refreshTransporterFollowups();
      return result;
    },
    [refreshTransporterFollowups],
  );

  // -------------------------------------------------------------
  // STAGE 10 : MATERIAL RECEIVED & QC INSPECTION (GRN)
  // -------------------------------------------------------------
  const issueGRN = useCallback(
    async (receiptData) => {
      const count = materialReceipts.length + 1;
      const grnNumber =
        receiptData.grn_number || `GRN-2026-${String(count).padStart(3, "0")}`;

      const payload = {
        grn_number: grnNumber,
        po_id: receiptData.po_id || receiptData.poId,
        received_date: toLocalIsoTimestamp(
          receiptData.received_date || receiptData.receipt_date || new Date(),
        ),
        received_quantity: Number(
          receiptData.received_quantity || receiptData.receivedQty || 0,
        ),
        accepted_quantity: Number(
          receiptData.accepted_quantity || receiptData.acceptedQty || 0,
        ),
        rejected_quantity: Number(
          receiptData.rejected_quantity || receiptData.rejectedQty || 0,
        ),
        extra_freight: Number(receiptData.extra_freight || 0),
        received_item_image_url: receiptData.received_item_image_url || null,
        bilty_invoice_image_url: receiptData.bilty_invoice_image_url || null,
        received_by: receiptData.received_by || "Store Incharge",
        status: "Received",
        created_at: new Date().toISOString(),
      };

      const result = await apiCreateMaterialReceipt(payload, true);
      await refreshMaterialReceipts();
      return result;
    },
    [materialReceipts.length, refreshMaterialReceipts],
  );

  // -------------------------------------------------------------
  // STAGE 11 : TALLY ERP BILLING ENTRY
  // -------------------------------------------------------------
  const bookTallyInvoice = useCallback(
    async (billingData) => {
      const payload = {
        po_id: billingData.po_id || billingData.poId,
        vendor_invoice_number:
          billingData.vendor_invoice_number ||
          billingData.invoiceNumber ||
          "INV-001",
        invoice_date: toLocalIsoTimestamp(
          billingData.invoice_date || billingData.invoiceDate || new Date(),
        ),
        invoice_amount: Number(
          billingData.invoice_amount || billingData.invoiceAmount || 0,
        ),
        tally_voucher_number:
          billingData.tally_voucher_number ||
          billingData.tallyVoucher ||
          "VCH-001",
        tally_entry_date: toLocalIsoTimestamp(
          billingData.tally_entry_date || billingData.entryDate || new Date(),
        ),
        accountant_name:
          billingData.accountant_name ||
          billingData.accountant ||
          "Accounts Officer",
        tally_bill_copy_url: billingData.tally_bill_copy_url || null,
        verification_status: "Verified",
        created_at: new Date().toISOString(),
      };

      const result = await apiCreateTallyBilling(payload);
      await refreshTallyBillings();
      return result;
    },
    [refreshTallyBillings],
  );

  // -------------------------------------------------------------
  // STAGE 12 : ORDER CANCELLATION
  // -------------------------------------------------------------
  const cancelOrder = useCallback(
    async (cancelData) => {
      const payload = {
        po_id: cancelData.po_id || cancelData.poId || null,
        indent_id: cancelData.indent_id || cancelData.indentId || null,
        cancelled_by:
          cancelData.cancelled_by || cancelData.cancelledBy || "Purchase Admin",
        cancellation_reason:
          cancelData.cancellation_reason ||
          cancelData.reason ||
          "Management Request",
        financial_impact: Number(
          cancelData.financial_impact || cancelData.cancelQuantity || 0,
        ),
        status: "Cancelled",
        cancellation_date: new Date().toISOString(),
        created_at: new Date().toISOString(),
      };

      const result = await apiRecordOrderCancellation(payload);
      await Promise.all([
        refreshOrderCancellations(),
        refreshIndents(),
        refreshPurchaseOrders(),
      ]);
      return result;
    },
    [refreshOrderCancellations, refreshIndents, refreshPurchaseOrders],
  );

  const stageCancelRecords = useCallback(
    async ({ stageKey, stageName, records, reason, remarks, cancelledBy }) => {
      const result = await apiStageCancelRecords({
        stageKey,
        stageName,
        records,
        reason,
        remarks,
        cancelledBy,
      });
      await loadData(true);
      return result;
    },
    [loadData],
  );

  // TAT / SLA Management Methods
  const openTatModal = useCallback((indentId) => {
    setTatModalIndentId(indentId);
  }, []);

  const closeTatModal = useCallback(() => {
    setTatModalIndentId(null);
  }, []);

  // Cache for compiled TAT timelines to avoid recalculation on repetitive renders
  const timelineCacheRef = useRef(new Map());

  // Pre-index relational workflow entities to achieve O(1) matching across all stages
  const tatLookupIndex = useMemo(() => {
    timelineCacheRef.current.clear();
    return buildTatEntityLookupIndex({
      purchaseOrders,
      approvals,
      quotations,
      approvedVendors,
      vendorPayments,
      vendorLiftings,
      transporterFollowups,
      materialReceipts,
      tallyBillings,
      orderCancellations,
    });
  }, [
    purchaseOrders,
    approvals,
    quotations,
    approvedVendors,
    vendorPayments,
    vendorLiftings,
    transporterFollowups,
    materialReceipts,
    tallyBillings,
    orderCancellations,
  ]);

  const getTatTimelineForIndent = useCallback(
    (indentOrId) => {
      if (!indentOrId) return null;
      let targetIndent = null;
      if (typeof indentOrId === "object" && indentOrId.id) {
        targetIndent = indentOrId;
      } else {
        targetIndent = indents.find(
          (i) => i.id === indentOrId || i.indent_number === indentOrId
        );
      }
      if (!targetIndent) return null;

      const cacheKey = `${targetIndent.id}_${targetIndent.updated_at || targetIndent.status || ""}`;
      if (timelineCacheRef.current.has(cacheKey)) {
        return timelineCacheRef.current.get(cacheKey);
      }

      const timeline = compileTransactionTatTimeline({
        indent: targetIndent,
        purchaseOrders,
        approvals,
        quotations,
        approvedVendors,
        vendorPayments,
        vendorLiftings,
        transporterFollowups,
        materialReceipts,
        tallyBillings,
        orderCancellations,
        rulesList: tatRules,
        lookupIndex: tatLookupIndex,
      });

      if (cacheKey && timeline) {
        timelineCacheRef.current.set(cacheKey, timeline);
      }
      return timeline;
    },
    [
      indents,
      purchaseOrders,
      approvals,
      quotations,
      approvedVendors,
      vendorPayments,
      vendorLiftings,
      transporterFollowups,
      materialReceipts,
      tallyBillings,
      orderCancellations,
      tatRules,
      tatLookupIndex,
    ],
  );

  const getTatStatusForIndent = useCallback(
    (indentOrId, stageName) => {
      const timeline = getTatTimelineForIndent(indentOrId);
      if (!timeline) return null;
      if (!stageName) return timeline.activeStage || null;
      const cleanName = stageName.trim().toLowerCase();
      const stageMatch = timeline.stages.find(
        (s) =>
          s.stageName.toLowerCase() === cleanName ||
          s.displayName?.toLowerCase().includes(cleanName) ||
          cleanName.includes(s.stageName.toLowerCase())
      );
      return stageMatch || null;
    },
    [getTatTimelineForIndent],
  );

  const [tatMetrics, setTatMetrics] = useState(null);
  const metricsDebounceRef = useRef(null);

  useEffect(() => {
    if (metricsDebounceRef.current) {
      clearTimeout(metricsDebounceRef.current);
    }
    // Debounce metrics computation so batch streaming does not block JS execution thread
    metricsDebounceRef.current = setTimeout(() => {
      const metrics = computeSystemTatMetrics({
        indents,
        purchaseOrders,
        approvals,
        quotations,
        approvedVendors,
        vendorPayments,
        vendorLiftings,
        transporterFollowups,
        materialReceipts,
        tallyBillings,
        orderCancellations,
        rulesList: tatRules,
        lookupIndex: tatLookupIndex,
      });
      setTatMetrics(metrics);
    }, 200);

    return () => {
      if (metricsDebounceRef.current) clearTimeout(metricsDebounceRef.current);
    };
  }, [
    indents,
    purchaseOrders,
    approvals,
    quotations,
    approvedVendors,
    vendorPayments,
    vendorLiftings,
    transporterFollowups,
    materialReceipts,
    tallyBillings,
    orderCancellations,
    tatRules,
    tatLookupIndex,
  ]);

  const userAllowedDivisions = useMemo(() => getUserAllowedDivisions(), []);

  const getRecordDivision = useCallback((item) => {
    if (!item) return "";
    return (
      item.division ||
      item.warehouse_location ||
      item.warehouseLocation ||
      item.delivery_location ||
      item.deliveryLocation ||
      item.company ||
      item.purchase_orders?.division ||
      item.purchase_orders?.warehouse_location ||
      item.purchase_orders?.delivery_location ||
      item.po?.division ||
      item.po?.warehouse_location ||
      item.po?.delivery_location ||
      ""
    );
  }, []);

  const isItemAllowed = useCallback(
    (item) => {
      if (!userAllowedDivisions || userAllowedDivisions.length === 0) return true;
      const div = getRecordDivision(item);
      return isDivisionAllowed(div, userAllowedDivisions);
    },
    [userAllowedDivisions, getRecordDivision]
  );

  const allowedIndentIdSet = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return null;
    return new Set(indents.filter(isItemAllowed).map((i) => i.id));
  }, [indents, userAllowedDivisions, isItemAllowed]);

  const visibleIndents = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return indents;
    return indents.filter(isItemAllowed);
  }, [indents, userAllowedDivisions, isItemAllowed]);

  const visiblePurchaseOrders = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return purchaseOrders;
    return purchaseOrders.filter((po) => {
      if (allowedIndentIdSet && po.indent_id && !allowedIndentIdSet.has(po.indent_id)) {
        return false;
      }
      return isItemAllowed(po);
    });
  }, [purchaseOrders, userAllowedDivisions, allowedIndentIdSet, isItemAllowed]);

  const allowedPoIdSet = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return null;
    return new Set(visiblePurchaseOrders.map((p) => p.id || p.po_number).filter(Boolean));
  }, [visiblePurchaseOrders, userAllowedDivisions]);

  const visibleDelegations = useMemo(() => {
    if (!allowedIndentIdSet) return delegations;
    return delegations.filter((d) => !d.indent_id || allowedIndentIdSet.has(d.indent_id));
  }, [delegations, allowedIndentIdSet]);

  const visibleApprovals = useMemo(() => {
    if (!allowedIndentIdSet) return approvals;
    return approvals.filter((a) => !a.indent_id || allowedIndentIdSet.has(a.indent_id));
  }, [approvals, allowedIndentIdSet]);

  const visibleQuotations = useMemo(() => {
    if (!allowedIndentIdSet) return quotations;
    return quotations.filter((q) => !q.indent_id || allowedIndentIdSet.has(q.indent_id));
  }, [quotations, allowedIndentIdSet]);

  const visibleApprovedVendors = useMemo(() => {
    if (!allowedIndentIdSet) return approvedVendors;
    return approvedVendors.filter((av) => !av.indent_id || allowedIndentIdSet.has(av.indent_id));
  }, [approvedVendors, allowedIndentIdSet]);

  const isPoChildAllowed = useCallback(
    (item) => {
      if (!userAllowedDivisions || userAllowedDivisions.length === 0) return true;
      if (allowedPoIdSet) {
        const match =
          (item.po_id && allowedPoIdSet.has(item.po_id)) ||
          (item.po_number && allowedPoIdSet.has(item.po_number)) ||
          (item.indent_id && allowedIndentIdSet && allowedIndentIdSet.has(item.indent_id));
        if (match) return true;
        if (item.po_id || item.po_number || item.indent_id) return false;
      }
      return isItemAllowed(item);
    },
    [userAllowedDivisions, allowedPoIdSet, allowedIndentIdSet, isItemAllowed]
  );

  const visibleVendorPayments = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return vendorPayments;
    return vendorPayments.filter(isPoChildAllowed);
  }, [vendorPayments, userAllowedDivisions, isPoChildAllowed]);

  const visibleVendorLiftings = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return vendorLiftings;
    return vendorLiftings.filter(isPoChildAllowed);
  }, [vendorLiftings, userAllowedDivisions, isPoChildAllowed]);

  const visibleTransporterFollowups = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return transporterFollowups;
    return transporterFollowups.filter(isPoChildAllowed);
  }, [transporterFollowups, userAllowedDivisions, isPoChildAllowed]);

  const visibleMaterialReceipts = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return materialReceipts;
    return materialReceipts.filter(isPoChildAllowed);
  }, [materialReceipts, userAllowedDivisions, isPoChildAllowed]);

  const visibleTallyBillings = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return tallyBillings;
    return tallyBillings.filter(isPoChildAllowed);
  }, [tallyBillings, userAllowedDivisions, isPoChildAllowed]);

  const visibleOrderCancellations = useMemo(() => {
    if (!userAllowedDivisions || userAllowedDivisions.length === 0) return orderCancellations;
    return orderCancellations.filter(isPoChildAllowed);
  }, [orderCancellations, userAllowedDivisions, isPoChildAllowed]);

  const value = useMemo(() => ({
    indents: visibleIndents,
    rawIndents: indents,
    setIndents,
    delegations: visibleDelegations,
    setDelegations,
    approvals: visibleApprovals,
    quotations: visibleQuotations,
    approvedVendors: visibleApprovedVendors,
    purchaseOrders: visiblePurchaseOrders,
    rawPurchaseOrders: purchaseOrders,
    setPurchaseOrders,
    vendorPayments: visibleVendorPayments,
    vendorLiftings: visibleVendorLiftings,
    transporterFollowups: visibleTransporterFollowups,
    materialReceipts: visibleMaterialReceipts,
    tallyBillings: visibleTallyBillings,
    orderCancellations: visibleOrderCancellations,
    userAllowedDivisions,
    completedReturns,
    tatRules,
    tatMetrics,
    tatModalIndentId,
    openTatModal,
    closeTatModal,
    getTatTimelineForIndent,
    getTatStatusForIndent,
    loading,
    isRefreshing,
    isBackgroundStreaming,
    hasMore,
    loadNextBatch,
    error,
    refreshData: loadData,
    // Phase 2 Surgical Table Refreshers
    refreshIndents,
    refreshPurchaseOrders,
    refreshVendorPayments,
    refreshVendorLiftings,
    refreshTransporterFollowups,
    refreshMaterialReceipts,
    refreshTallyBillings,
    refreshOrderCancellations,
    // Actions
    createIndent,
    delegateIndent,
    removeDelegation,
    approveIndent,
    submitQuotations,
    selectApprovedVendor,
    createPurchaseOrder,
    revisePurchaseOrder,
    disbursePayment,
    recordMaterialLifting,
    updateTransporterStatus,
    issueGRN,
    bookTallyInvoice,
    cancelOrder,
    stageCancelRecords,
    getIndentNumber,
    getLiftNumber,
  }), [
    visibleIndents, indents, visibleDelegations, visibleApprovals, visibleQuotations,
    visibleApprovedVendors, visiblePurchaseOrders, purchaseOrders, visibleVendorPayments,
    visibleVendorLiftings, visibleTransporterFollowups, visibleMaterialReceipts,
    visibleTallyBillings, visibleOrderCancellations, userAllowedDivisions, completedReturns,
    tatRules, tatMetrics, tatModalIndentId, openTatModal, closeTatModal,
    getTatTimelineForIndent, getTatStatusForIndent, loading, isRefreshing,
    isBackgroundStreaming, hasMore, loadNextBatch, error, loadData,
    refreshIndents, refreshPurchaseOrders, refreshVendorPayments, refreshVendorLiftings,
    refreshTransporterFollowups, refreshMaterialReceipts, refreshTallyBillings,
    refreshOrderCancellations, createIndent, delegateIndent, removeDelegation,
    approveIndent, submitQuotations, selectApprovedVendor, createPurchaseOrder,
    revisePurchaseOrder, disbursePayment, recordMaterialLifting, updateTransporterStatus,
    issueGRN, bookTallyInvoice, cancelOrder, stageCancelRecords, getIndentNumber, getLiftNumber,
  ]);

  return (
    <PurchaseWorkflowContext.Provider value={value}>
      {children}
      {/* TAT SLA Timeline Modal commented out from stages as per request */}
      {/* <TatTimelineModal
        isOpen={Boolean(tatModalIndentId)}
        onClose={closeTatModal}
        timeline={activeTatTimeline}
      /> */}
    </PurchaseWorkflowContext.Provider>
  );
}


export function usePurchaseWorkflow() {
  const context = useContext(PurchaseWorkflowContext);
  if (!context) {
    return {
      loading: false,
      isRefreshing: false,
      isBackgroundStreaming: false,
      hasMore: false,
      loadNextBatch: async () => {},
      error: null,
      indents: [],
      delegations: [],
      approvals: [],
      quotations: [],
      approvedVendors: [],
      purchaseOrders: [],
      vendorPayments: [],
      vendorLiftings: [],
      transporterFollowups: [],
      materialReceipts: [],
      tallyBillings: [],
      orderCancellations: [],
      completedReturns: [],
      tatRules: [],
      tatMetrics: null,
      loadData: async () => {},
      refreshData: async () => {},
      createIndent: async () => {},
      delegateIndent: async () => {},
      approveIndent: async () => {},
      submitQuotation: async () => {},
      selectApprovedVendor: async () => {},
      createPurchaseOrder: async () => {},
      revisePurchaseOrder: async () => {},
      disbursePayment: async () => {},
      createLifting: async () => {},
      updateTransporterStatus: async () => {},
      recordMaterialReceipt: async () => {},
      recordTallyBilling: async () => {},
      cancelOrder: async () => {},
      getIndentNumber: (id) =>
        id && String(id).startsWith("IND-")
          ? id
          : `IND-${String(id || "001")
              .slice(0, 8)
              .toUpperCase()}`,
      getLiftNumber: (id) =>
        id && String(id).startsWith("LFT-")
          ? id
          : `LFT-${String(id || "001")
              .slice(0, 8)
              .toUpperCase()}`,
    };
  }
  return context;
}
