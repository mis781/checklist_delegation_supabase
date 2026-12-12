import React, { useState, useEffect, useMemo } from "react";
import toast from "react-hot-toast";
import {
  Plus,
  Search,
  Filter,
  Eye,
  X,
  RotateCcw,
  Trash2,
  Check,
  PackagePlus,
  Upload,
  ChevronDown,
  ChevronUp,
  FileText,
  Info,
  Boxes,
  ShoppingBag,
  Download,
} from "lucide-react";
import {
  getDivisions,
  getVendors,
  saveVendor,
  getTransportingTypes,
  getMasterItems,
  getUOMs,
  getReceivedOrders,
  saveReceivedOrder,
  deleteReceivedOrder,
  updateReceivedOrderItemsAndTotal,
  getPersons,
  getIMSStock,
  getConfirmDeliveryHistory,
  getDispatchHistory,
  getLogisticHistory,
  getInvoiceHistory,
  getPaymentHistory,
  DATA_CHANGED_EVENT,
} from "../../utils/storageManager";
import * as o2dApi from "../../services/o2dApi";
import {
  generateId,
  generateNextPiNumber,
  compressImageFile,
  validateAttachmentFile,
  isPdfDataUrl,
  ATTACHMENT_ACCEPT,
  formatDate,
  formatDateForInput,
} from "../../utils/helpers";
import ModalForm from "../../components/ModalForm";
import DataTable from "../../components/DataTable";
import SearchableDropdown from "../../components/SearchableDropdown";
import ModalAlert from "../../components/ModalAlert";
import InfoPopover from "../../components/InfoPopover";
import { TabSwitcher } from "../../components/StandardButtons";
import TatStageBadge from "../../components/TatStageBadge";
import { getTatStatusForOrder, fetchMasterTatRulesForO2D } from "../../services/o2dTatEngine";
import OrderPreviewModal from "../../components/OrderPreviewModal";
import { generatePiPdf } from "../../utils/piPdfGenerator";

const PAYMENT_TERM_PRESETS = ["30 Days", "60 Days", "90 Days"];

export default function PurchaseOrder() {
  const [activeTab, setActiveTab] = useState("pending");
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [showFormModal, setShowFormModal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [cancelModalOrder, setCancelModalOrder] = useState(null);
  const [cancelMode, setCancelMode] = useState("partial");
  const [cancelEditItems, setCancelEditItems] = useState([]);
  const [lastSavedOrder, setLastSavedOrder] = useState(null);
  const [paymentTermMode, setPaymentTermMode] = useState("preset");
  const [tatRules, setTatRules] = useState([]);

  const [alertConfig, setAlertConfig] = useState({
    isOpen: false,
    type: "success",
    title: "",
    message: "",
    extraAction: null,
  });

  // Master Data
  const [divisions, setDivisions] = useState([]);
  const [parties, setParties] = useState([]);
  const [transportingTypes, setTransportingTypes] = useState([]);
  const [masterItems, setMasterItems] = useState([]);
  const [uoms, setUoms] = useState([]);
  const [users, setUsers] = useState([]);
  const [orders, setOrders] = useState([]);

  // Table interaction state
  const [expandedRows, setExpandedRows] = useState(new Set());
  const [showImageModal, setShowImageModal] = useState(false);
  const [selectedImage, setSelectedImage] = useState("");

  const initialItem = {
    productName: "",
    qty: "",
    uom: "",
    priceRate: "",
    gstPercent: "0",
    totalValue: 0,
  };

  const [formData, setFormData] = useState(() => ({
    division: "",
    poNumber: generateNextPiNumber(getReceivedOrders()),
    poDate: new Date().toISOString().split("T")[0],
    partyName: "",
    partyNumber: "",
    gstNumber: "",
    responsiblePerson: "",
    expectedDeliveryDate: "",
    deliveryAddress: "",
    transportingType: "",
    paymentTerm: "",
    items: [{ ...initialItem }],
    advancePayment: "No",
    advanceAmount: "",
    orderReceivedBy: "",
    poImage: "",
    remarks: "",
  }));

  const [filters, setFilters] = useState({
    searchQuery: "",
    division: "",
    partyName: "",
  });

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(15);

  const loadOrders = () => {
    setOrders(getReceivedOrders());
  };

  useEffect(() => {
    refreshMasterData();
    loadOrders();
    fetchMasterTatRulesForO2D().then(setTatRules);

    // Directly fetch live items from Supabase to guarantee complete, fresh catalog in dropdown
    o2dApi
      .fetchLiveMasterItems()
      .then((liveMats) => {
        if (liveMats && liveMats.length > 0) {
          setMasterItems(liveMats);
        }
      })
      .catch((err) => {
        console.warn(
          "[PurchaseOrder] live master items sync note:",
          err.message,
        );
      });

    const handleDataChanged = () => {
      refreshMasterData();
      loadOrders();
    };
    window.addEventListener(DATA_CHANGED_EVENT, handleDataChanged);

    const interval = setInterval(loadOrders, 30000);
    return () => {
      clearInterval(interval);
      window.removeEventListener(DATA_CHANGED_EVENT, handleDataChanged);
    };
  }, []);

  const refreshMasterData = () => {
    setDivisions(getDivisions());
    setParties(getVendors());
    setTransportingTypes(getTransportingTypes());
    setMasterItems(getMasterItems());
    setUoms(getUOMs());
    setUsers(getPersons());
  };

  // Clean deduplicated product options for SearchableDropdown
  const productOptions = useMemo(() => {
    const list = [];
    const seen = new Set();
    (masterItems || []).forEach((m, idx) => {
      if (!m || !m.name) return;
      const skuTrim = (m.sku || "").trim();
      const nameTrim = (m.name || "").trim();
      const label =
        skuTrim && skuTrim !== nameTrim ? `${nameTrim} (${skuTrim})` : nameTrim;
      if (!label) return;
      const normKey = label.toLowerCase();
      if (seen.has(normKey)) return; // Prevent duplicate options in dropdown
      seen.add(normKey);

      list.push({
        id: `prod-${m.id || idx}-${idx}`,
        value: label,
        label: label,
        rawName: m.name,
        sku: m.sku,
      });
    });
    return list;
  }, [masterItems]);

  // Order Received By dropdown options ensuring the 4 required names are always included
  const receiverOptions = useMemo(() => {
    const map = new Map();
    ["Rohit Sir", "Pooja", "Abhishek", "Anuj Sir"].forEach((n) =>
      map.set(n.toLowerCase(), { value: n, label: n })
    );
    (users || []).forEach((u) => {
      if (u && u.name) {
        map.set(u.name.toLowerCase(), { value: u.name, label: u.name });
      }
    });
    return Array.from(map.values());
  }, [users]);

  const handleClearFilters = () => {
    setFilters({ searchQuery: "", division: "", partyName: "" });
    setCurrentPage(1);
    toast.success("Filters cleared");
  };

  const handlePartyChange = (partyName) => {
    const party = parties.find((p) => p.name === partyName);
    if (party) {
      setFormData((prev) => ({
        ...prev,
        partyName: party.name,
        partyNumber: party.phone || party.contactNo || party.partyNumber || "",
        gstNumber:
          party.gstNumber || party.gstin || party.gst_number || party.gst || "",
        responsiblePerson:
          party.responsiblePerson || party.responsible_person || "",
        deliveryAddress: party.address || party.deliveryAddress || "",
      }));
    } else {
      setFormData((prev) => ({
        ...prev,
        partyName,
        partyNumber: "",
        gstNumber: "",
        responsiblePerson: "",
        deliveryAddress: "",
      }));
    }
  };

  // "Add New" on the Party Name dropdown: no popup — just drop the typed name
  // straight into the field so the user fills GST/Contact/Address inline below,
  // like any other party. The new party itself gets saved to Party Master on submit.
  const handleAddNewParty = (typedName) => {
    handlePartyChange(typedName || "");
  };

  const calculateItemTotal = (item) => {
    const qty = parseFloat(item.qty) || 0;
    const rate = parseFloat(item.priceRate) || 0;
    const gst = parseFloat(item.gstPercent) || 0;
    const basic = qty * rate;
    const gstAmount = basic * (gst / 100);
    return basic + gstAmount;
  };

  const handleItemChange = (index, field, value) => {
    const newItems = [...formData.items];
    const item = { ...newItems[index] };
    item[field] = value;

    if (field === "productName") {
      const mi = masterItems.find((m) => {
        const full =
          m.sku && m.sku.trim() !== m.name.trim()
            ? `${m.name} (${m.sku.trim()})`
            : m.name;
        return m.name === value || full === value;
      });
      if (mi && mi.uom) item.uom = mi.uom;
      if (mi && mi.sku) item.sku = mi.sku;
      if (mi && mi.id) item.productId = mi.id;
      // Intentionally not prefilling priceRate as requested
      // Default GST to 18% once a product is picked, back to 0% if cleared —
      // still just a default, user can change it via the GST dropdown after.
      item.gstPercent = value ? "18" : "0";
    }

    if (["productName", "qty", "priceRate", "gstPercent"].includes(field)) {
      item.totalValue = calculateItemTotal(item);
    }

    newItems[index] = item;
    setFormData({ ...formData, items: newItems });
  };

  const handleAddItem = () => {
    setFormData({
      ...formData,
      items: [...formData.items, { ...initialItem }],
    });
  };

  const handleRemoveItem = (index) => {
    if (formData.items.length === 1)
      return toast.error("At least one item is required");
    setFormData({
      ...formData,
      items: formData.items.filter((_, i) => i !== index),
    });
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const sizeError = validateAttachmentFile(file);
    if (sizeError) return toast.error(sizeError);
    try {
      const base64 = await compressImageFile(file);
      setFormData((prev) => ({ ...prev, poImage: base64 }));
      toast.success("Image attached");
    } catch {
      toast.error("Error reading file");
    }
  };

  const handleDownloadPiPdf = async (order) => {
    if (!order) return;
    try {
      toast.loading("Generating Official PI PDF...", { id: "pi-pdf" });
      await generatePiPdf(order, { download: true });
      toast.success("PI PDF downloaded successfully!", { id: "pi-pdf" });
    } catch (err) {
      console.error("[PurchaseOrder] PI PDF generation error:", err);
      toast.error("Failed to generate PI PDF: " + err.message, { id: "pi-pdf" });
    }
  };

  const handleOpenPreview = () => {
    if (!formData.division) return toast.error("Division is required");
    if (!formData.partyName) return toast.error("Party Name is required");
    if (!formData.poNumber) return toast.error("PI Number is required");

    for (let i = 0; i < formData.items.length; i++) {
      const item = formData.items[i];
      if (!item.productName || !item.qty || !item.priceRate) {
        return toast.error(
          `Please fill Product Name, Qty, and Price for product ${i + 1}`,
        );
      }
    }

    setShowPreviewModal(true);
  };

  const handleOpenCreateModal = () => {
    const currentOrders = getReceivedOrders();
    const nextPi = generateNextPiNumber(currentOrders);
    setFormData((prev) => ({
      ...prev,
      poNumber: prev.poNumber && prev.poNumber.trim() ? prev.poNumber : nextPi,
    }));
    setShowFormModal(true);
  };

  const isExFactory =
    (formData.transportingType || "").toLowerCase().replace(/\s+/g, "") ===
    "ex-factory";

  const handleSubmit = (e) => {
    if (e && typeof e.preventDefault === "function") {
      e.preventDefault();
    }
    if (!formData.division) return toast.error("Division is required");
    if (!formData.partyName) return toast.error("Party Name is required");
    if (!formData.poNumber) return toast.error("PI Number is required");
    if (!isExFactory && !formData.deliveryAddress)
      return toast.error("Delivery Address is required");
    if (
      formData.advancePayment === "Yes" &&
      (!formData.advanceAmount || parseFloat(formData.advanceAmount) <= 0)
    ) {
      return toast.error("Please enter a valid Advance Amount");
    }

    // Validate items
    for (let i = 0; i < formData.items.length; i++) {
      const item = formData.items[i];
      if (!item.productName || !item.qty || !item.priceRate) {
        return toast.error(
          `Please fill Product Name, Qty, and Price for product ${i + 1}`,
        );
      }
    }

    setLoading(true);

    // If the typed Party Name isn't an existing party, register it in Party Master
    // right now using whatever GST/Contact/Address was filled in on this form —
    // no separate popup needed.
    const isNewParty = !parties.some((p) => p.name === formData.partyName);
    if (isNewParty) {
      const allVendors = getVendors();
      const newParty = {
        id: generateId(),
        timestamp: new Date().toISOString(),
        vnNo: `VN-${String(allVendors.length + 1).padStart(3, "0")}`,
        name: formData.partyName,
        gst: formData.gstNumber || "",
        gstin: formData.gstNumber || "",
        gstNumber: formData.gstNumber || "",
        gst_number: formData.gstNumber || "",
        email: "",
        phone: formData.partyNumber || "",
        address: formData.deliveryAddress || "",
        locationLink: "",
        responsiblePerson: formData.responsiblePerson || "",
      };
      saveVendor(newParty);
      setParties(getVendors());
      toast.success(`New party "${newParty.name}" added to Party Master.`);
    }

    const allOrders = getReceivedOrders();
    const nextSn = allOrders.length + 1;
    const orderId = `OR-${String(nextSn).padStart(3, "0")}`;
    const timestamp = new Date().toISOString();

    const totalPOValue = formData.items.reduce(
      (sum, item) => sum + item.totalValue,
      0,
    );

    const newOrder = {
      id: generateId(),
      orderId,
      timestamp,
      ...formData,
      totalPOValue,
    };

    saveReceivedOrder(newOrder);
    const updatedOrders = getReceivedOrders();
    setOrders(updatedOrders);
    setLastSavedOrder(newOrder);

    setAlertConfig({
      isOpen: true,
      type: "success",
      title: "Proforma Invoice (PI) Saved!",
      message: `PI Number: ${newOrder.poNumber} (Order ID: ${orderId}) has been successfully saved.`,
      extraAction: (
        <button
          type="button"
          onClick={() => handleDownloadPiPdf(newOrder)}
          className="w-full sm:w-auto px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition flex items-center justify-center gap-2 shadow-md shadow-indigo-500/20"
        >
          <Download size={16} /> Download PI PDF
        </button>
      ),
    });

    resetForm(updatedOrders);
    setShowFormModal(false);
    setLoading(false);
  };

  // Blank slate for the PI form — used both after a successful save and when
  // the user cancels out of the modal, so reopening it never shows stale
  // leftover data from whatever was typed before.
  const resetForm = (customOrders = null) => {
    const ordersList = customOrders || getReceivedOrders();
    const nextPiNo = generateNextPiNumber(ordersList);
    setFormData({
      division: "",
      poNumber: nextPiNo,
      poDate: new Date().toISOString().split("T")[0],
      partyName: "",
      partyNumber: "",
      gstNumber: "",
      responsiblePerson: "",
      expectedDeliveryDate: "",
      deliveryAddress: "",
      transportingType: "",
      paymentTerm: "",
      items: [{ ...initialItem }],
      advancePayment: "No",
      advanceAmount: "",
      orderReceivedBy: "",
      poImage: "",
      remarks: "",
    });
    setPaymentTermMode("preset");
  };

  const handleCloseForm = () => {
    resetForm();
    setShowFormModal(false);
  };

  const toggleRow = (id) => {
    const newExpanded = new Set(expandedRows);
    if (newExpanded.has(id)) {
      newExpanded.delete(id);
    } else {
      newExpanded.add(id);
    }
    setExpandedRows(newExpanded);
  };

  const handleImageView = (base64, e) => {
    e.stopPropagation();
    setSelectedImage(base64);
    setShowImageModal(true);
  };

  // Order-level Total/Delivered/Pending qty — also drives the Pending vs
  // History split: an order moves to History once its full ordered qty has
  // actually been CONFIRMED delivered (via the Confirm Delivery stage), not
  // merely dispatched. Delivered Qty = sum of dispatch qty for every dispatch
  // whose Confirm Delivery record has deliveryStatus === 'Delivered'.
  const getOrderQtySummary = (order) => {
    const totalQty = (order.items || []).reduce(
      (sum, p) => sum + (parseFloat(p.qty) || 0),
      0,
    );
    const deliveredQty = (getConfirmDeliveryHistory() || [])
      .filter(
        (c) =>
          (c.orderId === order.orderId || (order.id && c.dbOrderId === order.id)) &&
          c.deliveryStatus === "Delivered",
      )
      .reduce((sum, c) => sum + (parseFloat(c.dispatchQty) || 0), 0);
    const cancelQty = (getDispatchHistory() || [])
      .filter(
        (d) =>
          d.orderId === order.orderId || (order.id && d.dbOrderId === order.id),
      )
      .reduce((sum, d) => sum + (parseFloat(d.cancelQty) || 0), 0);
    return {
      totalQty,
      deliveredQty,
      cancelQty,
      pendingQty: Math.max(0, totalQty - deliveredQty - cancelQty),
    };
  };

  const pendingOrders = useMemo(
    () => orders.filter((o) => getOrderQtySummary(o).pendingQty > 0),
    [orders],
  );

  const historyOrders = useMemo(
    () => orders.filter((o) => getOrderQtySummary(o).pendingQty === 0),
    [orders],
  );

  const filteredOrders = useMemo(() => {
    const baseList = activeTab === "history" ? historyOrders : pendingOrders;
    return baseList
      .filter((item) => {
        if (filters.division && item.division !== filters.division)
          return false;
        if (filters.partyName && item.partyName !== filters.partyName)
          return false;

        if (filters.searchQuery) {
          const q = filters.searchQuery.toLowerCase();
          return (
            item.orderId?.toLowerCase().includes(q) ||
            item.poNumber?.toLowerCase().includes(q) ||
            item.partyName?.toLowerCase().includes(q) ||
            (item.gstNumber && item.gstNumber.toLowerCase().includes(q))
          );
        }
        return true;
      })
      .reverse();
  }, [activeTab, pendingOrders, historyOrders, filters]);

  const totalPages = Math.ceil(filteredOrders.length / itemsPerPage);
  const paginatedOrders = filteredOrders.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage,
  );

  // Per product line: Total/Dispatch/Delivery/Pending Delivered qty, plus
  // order-level payment totals — shown on row expand. Delivery Qty only
  // counts dispatches actually confirmed 'Delivered' on the Confirm Delivery
  // stage, matched by dispatchId (a delivery can be confirmed across several
  // partial dispatches).
  const buildOrderLifecycle = (order) => {
    const dispatchHistory = getDispatchHistory() || [];
    const logisticHistory = getLogisticHistory() || [];
    const invoiceHistory = getInvoiceHistory() || [];
    const confirmHistory = getConfirmDeliveryHistory() || [];
    const paymentHistory = getPaymentHistory() || [];

    const rows = (order.items || []).map((prod, idx) => {
      const productNumber = `${order.orderId}-${String(idx + 1).padStart(2, "0")}`;
      const prodDispatch = dispatchHistory.filter(
        (d) => d.orderId === order.orderId && d.productNumber === productNumber,
      );
      const dispatchIds = new Set(prodDispatch.map((d) => d.dispatchId));
      const prodConfirm = confirmHistory.filter((c) =>
        dispatchIds.has(c.dispatchId),
      );

      const qty = parseFloat(prod.qty) || 0;
      const rate = parseFloat(prod.priceRate) || 0;
      const gstPerc = parseFloat(
        prod.gstPercent || order.globalGstPercent || "0",
      );
      const basic = qty * rate;
      const grandTotal = basic + basic * (gstPerc / 100);

      const dispatchQty = prodDispatch.reduce(
        (sum, d) => sum + (parseFloat(d.dispatchQty) || 0),
        0,
      );
      const cancelQty = prodDispatch.reduce(
        (sum, d) => sum + (parseFloat(d.cancelQty) || 0),
        0,
      );
      const deliveredQty = prodConfirm
        .filter((c) => c.deliveryStatus === "Delivered")
        .reduce((sum, c) => sum + (parseFloat(c.dispatchQty) || 0), 0);

      return {
        productNumber,
        productName: prod.productName,
        qty,
        uom: prod.uom,
        dispatchQty,
        cancelQty,
        deliveredQty,
        pendingQty: Math.max(0, qty - deliveredQty - cancelQty),
        grandTotal,
      };
    });

    const advanceRequired =
      order.advancePayment === "Yes" ? parseFloat(order.advanceAmount || 0) : 0;
    const advancePaid = paymentHistory
      .filter((p) => p.orderId === order.orderId && p.paymentType === "Advance")
      .reduce((sum, p) => sum + parseFloat(p.amountPaid || 0), 0);

    const orderInvoices = invoiceHistory.filter(
      (inv) => inv.orderId === order.orderId,
    );
    const seenInvoiceNos = new Set();
    const uniqueInvoiceAmounts = [];
    orderInvoices.forEach((inv) => {
      if (inv.invoiceNumber && !seenInvoiceNos.has(inv.invoiceNumber)) {
        seenInvoiceNos.add(inv.invoiceNumber);
        uniqueInvoiceAmounts.push(parseFloat(inv.invoiceAmount || 0));
      }
    });
    const totalInvoicedValue = uniqueInvoiceAmounts.reduce(
      (sum, v) => sum + v,
      0,
    );

    // A product line confirmed with a delivery Shortage wasn't actually received
    // in full — deduct that shorted qty's value (qty × rate) from what's owed to
    // the vendor, matching the same deduction Vendor Payment applies.
    const shortageValue = orderInvoices.reduce((sum, inv) => {
      const cd = confirmHistory.find((c) => c.dispatchId === inv.dispatchId);
      if (cd?.shortage === "Yes") {
        const rate = parseFloat(inv.priceRate ?? cd.priceRate) || 0;
        return sum + (parseFloat(cd.shortageQty) || 0) * rate;
      }
      return sum;
    }, 0);

    const grossVendorValue =
      totalInvoicedValue > 0
        ? totalInvoicedValue
        : parseFloat(order.totalPOValue || 0);
    const vendorExpected = Math.max(0, grossVendorValue - shortageValue);
    const vendorPaid = paymentHistory
      .filter((p) => p.orderId === order.orderId && p.paymentType === "Vendor")
      .reduce((sum, p) => sum + parseFloat(p.amountPaid || 0), 0);

    const freightExpected = logisticHistory
      .filter((l) => l.orderId === order.orderId)
      .reduce((sum, r) => sum + parseFloat(r.transporterAmount || 0), 0);
    const freightPaid = paymentHistory
      .filter((p) => p.orderId === order.orderId && p.paymentType === "Freight")
      .reduce((sum, p) => sum + parseFloat(p.amountPaid || 0), 0);

    return {
      rows,
      totals: {
        qty: rows.reduce((sum, r) => sum + r.qty, 0),
        dispatchQty: rows.reduce((sum, r) => sum + r.dispatchQty, 0),
        cancelQty: rows.reduce((sum, r) => sum + r.cancelQty, 0),
        deliveredQty: rows.reduce((sum, r) => sum + r.deliveredQty, 0),
        pendingQty: rows.reduce((sum, r) => sum + r.pendingQty, 0),
        grandTotal: rows.reduce((sum, r) => sum + r.grandTotal, 0),
      },
      payment: {
        advanceRequired,
        advancePaid,
        vendorExpected,
        vendorPaid,
        shortageValue,
        freightExpected,
        freightPaid,
      },
    };
  };

  const tableHeaders = [
    {
      label: "Order ID",
      className:
        "sticky left-0 bg-gray-50 z-20 shadow-[1px_0_0_0_#e5e7eb] min-w-[120px]",
    },
    "Division",
    "PI-Number",
    "PI Date",
    "Party Name",
    "Party Number",
    "GST Number",
    "Responsible Person Name",
    "Expected Delivery Date",
    "Planned Date",
    "Delay",
    "Delivery Address",
    "Transporting Type",
    "Payment Terms",
    "Total Product",
    "Total Qty",
    "Delivered Qty",
    "Pending Delivery Qty",
    "Cancel Qty",
    "Total PI Value",
    "Advance Payment",
    "Advance Amount",
    "Remarks",
    {
      label: "PI Doc / Actions",
      className:
        "sticky right-0 bg-gray-50 z-20 shadow-[-1px_0_0_0_#e5e7eb] min-w-[95px]",
    },
  ];

  const renderRow = (item) => {
    const isExpanded = expandedRows.has(item.id);
    return (
      <React.Fragment key={item.id}>
        <tr
          onClick={() => toggleRow(item.id)}
          className={`group hover:bg-slate-50 transition-colors border-b border-gray-100 cursor-pointer ${isExpanded ? "bg-slate-50" : "bg-white"}`}
        >
          <td className="px-4 py-3 whitespace-nowrap sticky left-0 z-10 shadow-[1px_0_0_0_#e5e7eb] transition-colors bg-white group-hover:bg-slate-50">
            <div className="flex items-center gap-3">
              <button className="text-gray-400 hover:text-indigo-600 transition-colors focus:outline-none">
                {isExpanded ? (
                  <ChevronUp size={16} />
                ) : (
                  <ChevronDown size={16} />
                )}
              </button>
              <span className="text-xs text-indigo-600 font-bold">
                {item.orderId}
              </span>
            </div>
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-600 whitespace-nowrap">
            {item.division}
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-700 whitespace-nowrap">
            {item.poNumber}
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-600 whitespace-nowrap">
            {formatDate(item.poDate)}
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-700 whitespace-nowrap font-medium">
            {item.partyName}
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-500 whitespace-nowrap">
            {item.partyNumber || "-"}
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-500 whitespace-nowrap">
            {item.gstNumber || "-"}
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-500 whitespace-nowrap">
            {item.responsiblePerson || "-"}
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-600 whitespace-nowrap">
            {formatDate(item.expectedDeliveryDate)}
          </td>
          {(() => {
            const tatStatus = getTatStatusForOrder(item, "Received Order", tatRules, {
              isCompleted: activeTab === "history",
              dueAt: item.expectedDeliveryDate,
            });
            return (
              <>
                <td className="px-4 py-3 text-center text-[11px] font-mono text-slate-600 whitespace-nowrap">
                  {tatStatus.dueAt ? formatDate(tatStatus.dueAt) : "—"}
                </td>
                <td className="px-4 py-3 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                  <TatStageBadge tatStatus={tatStatus} isCompleted={activeTab === "history"} />
                </td>
              </>
            );
          })()}
          <td
            className="px-4 py-3 text-left text-[11px] text-gray-600 max-w-[200px] truncate"
            title={item.deliveryAddress}
          >
            {item.deliveryAddress || "-"}
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-600 whitespace-nowrap">
            {item.transportingType || "-"}
          </td>
          <td className="px-4 py-3 text-center whitespace-nowrap">
            {item.paymentTerm ? (
              <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 text-[10px] font-bold rounded border border-indigo-100 uppercase">
                {item.paymentTerm}
              </span>
            ) : (
              <span className="text-gray-300 text-[11px]">-</span>
            )}
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-gray-700 whitespace-nowrap">
            <span className="bg-indigo-50 font-bold rounded-lg px-2 py-1">
              {item.items?.length || 0}
            </span>
          </td>
          {(() => {
            const qtySummary = getOrderQtySummary(item);
            return (
              <>
                <td className="px-4 py-3 text-center text-[11px] font-bold text-gray-800 whitespace-nowrap">
                  {qtySummary.totalQty}
                </td>
                <td className="px-4 py-3 text-center text-[11px] font-bold text-emerald-600 whitespace-nowrap">
                  {qtySummary.deliveredQty}
                </td>
                <td className="px-4 py-3 text-center text-[11px] font-bold text-amber-600 whitespace-nowrap">
                  {qtySummary.pendingQty}
                </td>
                <td className="px-4 py-3 text-center text-[11px] font-bold text-red-500 whitespace-nowrap">
                  {qtySummary.cancelQty || "-"}
                </td>
              </>
            );
          })()}
          <td className="px-4 py-3 text-center text-[11px] text-emerald-600 font-bold whitespace-nowrap">
            ₹{item.totalPOValue?.toFixed(2)}
          </td>
          <td className="px-4 py-3 text-center whitespace-nowrap">
            <span
              className={`px-2 py-0.5 rounded text-[9px] uppercase ${item.advancePayment === "Yes" ? "bg-emerald-100 text-emerald-600" : "bg-gray-100 text-gray-500"}`}
            >
              {item.advancePayment}
            </span>
          </td>
          <td className="px-4 py-3 text-center text-[11px] text-emerald-600 whitespace-nowrap">
            {item.advancePayment === "Yes" && item.advanceAmount
              ? `₹${item.advanceAmount}`
              : "-"}
          </td>
          <td
            className="px-4 py-3 text-left whitespace-nowrap"
            onClick={(e) => e.stopPropagation()}
          >
            {item.remarks ? (
              <InfoPopover items={[item.remarks]} title="Remarks">
                <span className="text-[11px] text-gray-500 flex items-center gap-1 cursor-help hover:text-indigo-600">
                  <Info size={12} /> View
                </span>
              </InfoPopover>
            ) : (
              <span className="text-gray-300">-</span>
            )}
          </td>
          <td
            className="px-4 py-3 text-center whitespace-nowrap sticky right-0 z-10 shadow-[-1px_0_0_0_#e5e7eb] transition-colors bg-white group-hover:bg-slate-50"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => handleDownloadPiPdf(item)}
                className="p-1.5 text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 rounded-lg transition"
                title="Download Official PI PDF"
              >
                <Download size={15} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCancelModalOrder(item);
                  setCancelMode("partial");
                  setCancelEditItems(
                    (item.items || []).map((it) => ({
                      ...it,
                      qty: Number(it.qty) || 0,
                      rate: Number(it.rate) || 0,
                      gstPercent: Number(it.gstPercent ?? it.gst_percent) || 0,
                      totalValue: Number(it.totalValue) || 0,
                    })),
                  );
                }}
                className="px-2.5 py-1 text-[11px] font-semibold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition cursor-pointer"
                title="Cancel Order (Full or Partial)"
              >
                Cancel
              </button>
              {item.poImage ? (
                <button
                  type="button"
                  onClick={(e) => handleImageView(item.poImage, e)}
                  className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition"
                  title="View Attached File/Copy"
                >
                  <Eye size={15} />
                </button>
              ) : null}
            </div>
          </td>
        </tr>
        {/* Complete cross-stage tracking, order number wise → item number wise, with totals */}
        {isExpanded &&
          (() => {
            const { rows, totals, payment } = buildOrderLifecycle(item);
            return (
              <tr>
                <td
                  colSpan={24}
                  className="p-0 border-b border-indigo-50 bg-indigo-50/30"
                >
                  <div className="sticky left-0 w-[90vw] md:w-[80vw] lg:w-[75vw] max-w-[1300px] p-4 pl-8 md:pl-12 space-y-4 animate-in slide-in-from-top-2 duration-200">
                    <div className="bg-white rounded-xl border border-indigo-100 shadow-sm overflow-hidden overflow-x-auto">
                      <table className="w-full text-left border-collapse min-w-[1400px]">
                        <thead>
                          <tr className="bg-indigo-50/50 border-b border-indigo-100 text-[10px] text-indigo-800 uppercase tracking-wider">
                            <th className="px-3 py-3 font-bold text-center">
                              Product Number
                            </th>
                            <th className="px-3 py-3 font-bold">
                              Product Name
                            </th>
                            <th className="px-3 py-3 font-bold text-center">
                              Total Qty
                            </th>
                            <th className="px-3 py-3 font-bold text-center">
                              Dispatch Qty
                            </th>
                            <th className="px-3 py-3 font-bold text-center text-red-500">
                              Cancel Qty
                            </th>
                            <th className="px-3 py-3 font-bold text-center">
                              Delivery Qty
                            </th>
                            <th className="px-3 py-3 font-bold text-center">
                              Pending Delivered Qty
                            </th>
                            <th className="px-3 py-3 font-bold text-right text-indigo-600">
                              Grand Total
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {rows.map((r) => (
                            <tr
                              key={r.productNumber}
                              className="hover:bg-gray-50/50 transition-colors"
                            >
                              <td className="px-3 py-3 text-[11px] text-indigo-600 font-bold text-center whitespace-nowrap">
                                {r.productNumber}
                              </td>
                              <td className="px-3 py-3 text-[11px] text-gray-800 font-medium whitespace-nowrap">
                                {r.productName}
                              </td>
                              <td className="px-3 py-3 text-[11px] text-gray-700 text-center whitespace-nowrap">
                                {r.qty} {r.uom}
                              </td>
                              <td className="px-3 py-3 text-[11px] text-emerald-600 font-bold text-center whitespace-nowrap">
                                {r.dispatchQty || "-"}
                              </td>
                              <td className="px-3 py-3 text-[11px] text-red-500 font-bold text-center whitespace-nowrap">
                                {r.cancelQty || "-"}
                              </td>
                              <td className="px-3 py-3 text-[11px] text-emerald-700 font-bold text-center whitespace-nowrap">
                                {r.deliveredQty || "-"}
                              </td>
                              <td className="px-3 py-3 text-[11px] text-amber-600 font-bold text-center whitespace-nowrap">
                                {r.pendingQty}
                              </td>
                              <td className="px-3 py-3 text-[11px] text-indigo-600 text-right font-bold whitespace-nowrap">
                                ₹{r.grandTotal.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                          <tr className="bg-indigo-50/40 border-t-2 border-indigo-100">
                            <td
                              colSpan={2}
                              className="px-3 py-3 text-[11px] font-bold text-gray-700 text-right"
                            >
                              TOTAL
                            </td>
                            <td className="px-3 py-3 text-[11px] font-bold text-gray-800 text-center">
                              {totals.qty}
                            </td>
                            <td className="px-3 py-3 text-[11px] font-bold text-emerald-600 text-center">
                              {totals.dispatchQty}
                            </td>
                            <td className="px-3 py-3 text-[11px] font-bold text-red-500 text-center">
                              {totals.cancelQty}
                            </td>
                            <td className="px-3 py-3 text-[11px] font-bold text-emerald-700 text-center">
                              {totals.deliveredQty}
                            </td>
                            <td className="px-3 py-3 text-[11px] font-bold text-amber-600 text-center">
                              {totals.pendingQty}
                            </td>
                            <td className="px-3 py-3 text-[11px] font-black text-indigo-700 text-right">
                              ₹{totals.grandTotal.toFixed(2)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
                      <h4 className="text-[10px] uppercase font-bold text-gray-400 mb-3 tracking-wider">
                        Payment Summary
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <p className="text-[10px] text-gray-500 font-medium">
                            Advance
                          </p>
                          <p className="text-sm font-bold text-gray-900">
                            ₹{payment.advancePaid.toFixed(2)}{" "}
                            <span className="text-gray-400 font-normal">
                              / ₹{payment.advanceRequired.toFixed(2)}
                            </span>
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] text-gray-500 font-medium">
                            Vendor Payment
                          </p>
                          <p className="text-sm font-bold text-gray-900">
                            ₹{payment.vendorPaid.toFixed(2)}{" "}
                            <span className="text-gray-400 font-normal">
                              / ₹{payment.vendorExpected.toFixed(2)}
                            </span>
                          </p>
                          {payment.shortageValue > 0 && (
                            <p className="text-[10px] text-red-500 font-medium">
                              -₹{payment.shortageValue.toFixed(2)} shortage
                              deducted
                            </p>
                          )}
                        </div>
                        <div>
                          <p className="text-[10px] text-gray-500 font-medium">
                            Freight
                          </p>
                          <p className="text-sm font-bold text-gray-900">
                            ₹{payment.freightPaid.toFixed(2)}{" "}
                            <span className="text-gray-400 font-normal">
                              / ₹{payment.freightExpected.toFixed(2)}
                            </span>
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </td>
              </tr>
            );
          })()}
      </React.Fragment>
    );
  };

  const renderCard = (item) => {
    const isExpanded = expandedRows.has(item.id);
    return (
      <div key={item.id} className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex flex-col gap-3">
        {/* Header Badges */}
        <div className="flex justify-between items-start border-b border-gray-100 pb-2">
          <div>
            <span className="font-bold text-indigo-600 text-sm">{item.orderId}</span>
            {item.division && (
              <span className="ml-2 px-2 py-0.5 bg-blue-50 text-blue-700 rounded text-[10px] font-semibold">
                {item.division}
              </span>
            )}
          </div>
          <div className="text-right">
            <span className="text-xs font-bold text-green-600">₹{item.totalPOValue?.toFixed(2) || '0.00'}</span>
            <div className="text-[10px] text-gray-400">Total PI</div>
          </div>
        </div>

        {/* Party Details */}
        <div className="bg-slate-50/70 rounded-lg p-2.5">
          <div className="text-xs font-bold text-gray-800">{item.partyName}</div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1 text-[11px] text-gray-500">
            {item.partyNumber && (
              <span>📞 <a href={`tel:${item.partyNumber}`} className="text-indigo-600 hover:underline">{item.partyNumber}</a></span>
            )}
            {item.gstNumber && <span>GST: <span className="font-mono text-gray-700">{item.gstNumber}</span></span>}
          </div>
        </div>

        {/* 2-Column Info Grid */}
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div>
            <span className="text-gray-400 block text-[10px]">PI Number</span>
            <span className="font-medium text-gray-700">{item.poNumber || '-'}</span>
          </div>
          <div>
            <span className="text-gray-400 block text-[10px]">PI Date</span>
            <span className="font-medium text-gray-700">{formatDate(item.poDate)}</span>
          </div>
          <div>
            <span className="text-gray-400 block text-[10px]">Exp. Delivery</span>
            <span className="font-medium text-indigo-600">{formatDate(item.expectedDeliveryDate)}</span>
          </div>
          <div>
            <span className="text-gray-400 block text-[10px]">Resp. Person</span>
            <span className="font-medium text-gray-700">{item.responsiblePerson || '-'}</span>
          </div>
          <div>
            <span className="text-gray-400 block text-[10px]">Transport</span>
            <span className="font-medium text-gray-700">{item.transportingType || '-'}</span>
          </div>
          <div>
            <span className="text-gray-400 block text-[10px]">Payment Terms</span>
            <span className="font-medium text-gray-700">{item.paymentTerm || '-'}</span>
          </div>
          <div className="col-span-2">
            <span className="text-gray-400 block text-[10px]">Delivery Address</span>
            <span className="font-medium text-gray-700">{item.deliveryAddress || '-'}</span>
          </div>
          {item.advancePayment === 'Yes' && (
            <div className="col-span-2 bg-amber-50/70 p-1.5 rounded border border-amber-100 flex justify-between items-center">
              <span className="text-amber-800 text-[10px] font-semibold">Advance Payment:</span>
              <span className="text-xs font-bold text-amber-700">₹{item.advanceAmount || '0'}</span>
            </div>
          )}
        </div>

        {item.remarks && (
          <div className="text-[11px] bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-700">
            <span className="font-semibold">Remarks:</span> {item.remarks}
          </div>
        )}

        {/* Expandable Line Items Accordion */}
        <div className="border-t border-gray-100 pt-2">
          <button
            onClick={() => toggleRow(item.id)}
            className="flex items-center justify-between w-full text-xs font-bold text-gray-700 hover:text-indigo-600 py-1"
          >
            <span>Products ({item.items?.length || 0})</span>
            <span className="flex items-center gap-1 text-[11px] text-indigo-600">
              {isExpanded ? 'Hide' : 'View'} Details
              {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </span>
          </button>

          {isExpanded && (
            <div className="mt-2 space-y-2 max-h-60 overflow-y-auto pr-1">
              {item.items?.map((prod, idx) => {
                const basic = (parseFloat(prod.qty) || 0) * (parseFloat(prod.priceRate) || 0);
                const gstPerc = parseFloat(prod.gstPercent || item.globalGstPercent || '0');
                const gstValue = basic * (gstPerc / 100);
                const grandTotal = parseFloat(prod.totalValue) || (basic + gstValue);

                return (
                  <div key={idx} className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs">
                    <div className="flex justify-between items-start font-bold">
                      <span className="text-gray-800">{prod.productName}</span>
                      <span className="text-indigo-600 font-mono text-[10px]">{item.orderId}-{String(idx + 1).padStart(2, '0')}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 mt-1.5 text-[11px] text-gray-600">
                      <div>Qty: <span className="font-bold text-gray-800">{prod.qty} {prod.uom}</span></div>
                      <div>Rate: <span className="font-semibold text-gray-700">₹{parseFloat(prod.priceRate || 0).toFixed(2)}</span> ({gstPerc}% GST)</div>
                      <div>Base Val: <span className="font-semibold text-gray-700">₹{basic.toFixed(2)}</span></div>
                      <div>Grand Total: <span className="font-bold text-indigo-600">₹{grandTotal.toFixed(2)}</span></div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Actions Bar */}
        <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
          <button
            type="button"
            onClick={() => handleDownloadPiPdf(item)}
            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-xs font-semibold transition-colors"
          >
            <Download size={14} /> Download PI PDF
          </button>
          {item.poImage && (
            <button
              type="button"
              onClick={(e) => handleImageView(item.poImage, e)}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 bg-gray-50 hover:bg-gray-100 text-gray-700 rounded-lg text-xs font-semibold transition-colors"
            >
              <Eye size={14} /> View File
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="p-0 sm:p-2 md:p-6 space-y-2 md:space-y-6 flex flex-col h-full min-h-0">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-2 lg:gap-4 w-full px-2 sm:px-0">
        <div className="flex flex-col lg:flex-row w-full gap-2 lg:gap-3 items-center">
          <TabSwitcher
            activeTab={activeTab}
            onTabChange={(tab) => {
              setActiveTab(tab);
              setCurrentPage(1);
            }}
            tabs={[
              { id: "pending", label: "Pending", count: pendingOrders.length },
              { id: "history", label: "History", count: historyOrders.length },
            ]}
          />
          <div className="flex items-center gap-2 w-full lg:w-auto lg:flex-[1.5]">
            <div className="flex-1 w-full relative">
              <Search
                className="absolute left-2.5 top-[9px] lg:top-[11px] text-gray-400"
                size={14}
              />
              <input
                type="text"
                placeholder="Search Orders..."
                value={filters.searchQuery}
                onChange={(e) => {
                  setFilters({ ...filters, searchQuery: e.target.value });
                  setCurrentPage(1);
                }}
                className="w-full bg-white border border-gray-300 rounded-lg lg:rounded pl-8 pr-2 py-1.5 focus:outline-none focus:border-indigo-500 text-xs md:text-sm h-[32px] md:h-[38px]"
              />
            </div>
            <button
              onClick={() => setShowMobileFilters(!showMobileFilters)}
              className={`lg:hidden flex items-center justify-center rounded-lg shadow-sm h-[32px] w-[32px] flex-shrink-0 transition ${showMobileFilters ? "bg-indigo-100 text-indigo-700 border-indigo-200" : "bg-white border border-gray-300 text-gray-600 hover:bg-gray-50"}`}
            >
              <Filter size={14} />
            </button>
          </div>
          <div
            className={`${showMobileFilters ? "flex" : "hidden"} lg:flex flex-col lg:flex-row gap-2 w-full lg:w-auto lg:flex-[8]`}
          >
            <div className="flex-1 min-w-0 lg:min-w-[150px]">
              <SearchableDropdown
                options={divisions.map((d) => ({
                  value: d.name,
                  label: d.name,
                }))}
                value={filters.division}
                onChange={(val) => {
                  setFilters({ ...filters, division: val });
                  setCurrentPage(1);
                }}
                placeholder="All Divisions"
                className="h-[32px] md:h-[38px]"
              />
            </div>
            <div className="flex-1 min-w-0 lg:min-w-[150px]">
              <SearchableDropdown
                options={parties.map((p) => ({ value: p.name, label: p.name }))}
                value={filters.partyName}
                onChange={(val) => {
                  setFilters({ ...filters, partyName: val });
                  setCurrentPage(1);
                }}
                placeholder="All Parties"
                className="h-[32px] md:h-[38px]"
              />
            </div>
            <button
              onClick={handleClearFilters}
              className="hidden lg:flex items-center justify-center bg-gray-50 text-gray-500 border border-gray-200 rounded lg:rounded-lg w-[38px] h-[38px] hover:bg-gray-100 transition-colors shadow-sm"
              title="Clear Filters"
            >
              <RotateCcw size={16} />
            </button>
          </div>
        </div>
        <button
          onClick={handleOpenCreateModal}
          className="bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-4 py-2 text-sm font-medium items-center gap-2 transition shadow-sm h-[38px] flex-shrink-0 flex"
        >
          <Plus size={16} /> Create PI
        </button>
      </div>

      <ModalForm
        isOpen={showFormModal}
        onClose={handleCloseForm}
        title="Proforma Invoice (PI) Details"
        subtitle="Create and register a new Proforma Invoice (PI)"
        icon={ShoppingBag}
        formId="create-po-form"
        submitBtnColor="bg-indigo-600 hover:bg-indigo-700 text-white"
        onSubmit={handleSubmit}
        submitText={loading ? "Saving..." : "Save Order"}
        extraFooterAction={
          <button
            type="button"
            onClick={handleOpenPreview}
            className="px-4 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-sm transition flex items-center gap-1.5 shadow-xs"
          >
            <Eye size={16} /> Preview
          </button>
        }
        maxWidth="max-w-6xl"
      >
        <div className="space-y-6">
          {/* Header & Party Info */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Division <span className="text-blue-500">*</span>
              </label>
              <SearchableDropdown
                options={divisions.map((d) => ({
                  value: d.name,
                  label: d.name,
                }))}
                value={formData.division}
                onChange={(val) => setFormData({ ...formData, division: val })}
                placeholder="Select Division"
                className="h-[38px] text-sm"
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-medium text-slate-700">
                  PI Number <span className="text-blue-500">*</span>
                </label>
                <span className="text-[10px] font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
                  Auto-Generated
                </span>
              </div>
              <input
                type="text"
                value={formData.poNumber}
                onChange={(e) =>
                  setFormData({ ...formData, poNumber: e.target.value })
                }
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                placeholder="e.g. PI-2026-0001"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                PI Date <span className="text-blue-500">*</span>
              </label>
              <input
                type="date"
                value={formatDateForInput(formData.poDate)}
                onChange={(e) =>
                  setFormData({ ...formData, poDate: e.target.value })
                }
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Expected Delivery Date <span className="text-blue-500">*</span>
              </label>
              <input
                type="date"
                value={formatDateForInput(formData.expectedDeliveryDate)}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    expectedDeliveryDate: e.target.value,
                  })
                }
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Party Name <span className="text-blue-500">*</span>
              </label>
              <SearchableDropdown
                options={parties.map((p) => ({ value: p.name, label: p.name }))}
                value={formData.partyName}
                onChange={handlePartyChange}
                onAdd={handleAddNewParty}
                placeholder="e.g. Acme Industries"
                className="h-[38px] text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Contact No.
              </label>
              <input
                type="text"
                value={formData.partyNumber}
                onChange={(e) =>
                  setFormData({ ...formData, partyNumber: e.target.value })
                }
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                placeholder="Auto-filled, editable"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                GST Number
              </label>
              <input
                type="text"
                value={formData.gstNumber}
                onChange={(e) =>
                  setFormData({ ...formData, gstNumber: e.target.value })
                }
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                placeholder="Auto-filled, editable"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Contact Person
              </label>
              <input
                type="text"
                value={formData.responsiblePerson}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    responsiblePerson: e.target.value,
                  })
                }
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                placeholder="Auto-filled, editable"
              />
            </div>

            <div className="space-y-1 md:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Delivery Address{" "}
                {!isExFactory && <span className="text-blue-500">*</span>}
              </label>
              <textarea
                value={formData.deliveryAddress}
                onChange={(e) =>
                  setFormData({ ...formData, deliveryAddress: e.target.value })
                }
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 h-[38px] resize-none"
                placeholder={
                  isExFactory
                    ? "Optional for Ex-Factory"
                    : "Auto-filled from party, editable"
                }
                required={!isExFactory}
              />
            </div>

            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Transporting Type
              </label>
              <SearchableDropdown
                options={transportingTypes.map((t) => ({
                  value: t.name,
                  label: t.name,
                }))}
                value={formData.transportingType}
                onChange={(val) =>
                  setFormData({ ...formData, transportingType: val })
                }
                placeholder="Select Type"
                className="h-[38px] text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Order Received By
              </label>
              <SearchableDropdown
                options={receiverOptions}
                value={formData.orderReceivedBy}
                onChange={(val) =>
                  setFormData({ ...formData, orderReceivedBy: val })
                }
                placeholder="Select Receiver"
                className="h-[38px] text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Payment Terms
              </label>
              <select
                value={
                  paymentTermMode === "custom" ? "Custom" : formData.paymentTerm
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "Custom") {
                    setPaymentTermMode("custom");
                    setFormData({ ...formData, paymentTerm: "" });
                  } else {
                    setPaymentTermMode("preset");
                    setFormData({ ...formData, paymentTerm: val });
                  }
                }}
                className="w-full border border-gray-200 bg-white rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 h-[38px]"
              >
                <option value="">Select Term</option>
                {PAYMENT_TERM_PRESETS.map((term) => (
                  <option key={term} value={term}>
                    {term}
                  </option>
                ))}
                <option value="Custom">Custom (Enter Manually)</option>
              </select>
              {paymentTermMode === "custom" && (
                <input
                  type="text"
                  value={formData.paymentTerm}
                  onChange={(e) =>
                    setFormData({ ...formData, paymentTerm: e.target.value })
                  }
                  className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm mt-1.5 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  placeholder="Enter custom payment term"
                />
              )}
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Advance Payment
              </label>
              <select
                value={formData.advancePayment || "No"}
                onChange={(e) => {
                  const val = e.target.value;
                  setFormData({
                    ...formData,
                    advancePayment: val,
                    advanceAmount: val === "No" ? "" : formData.advanceAmount,
                  });
                }}
                className="w-full border border-gray-200 bg-white rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 h-[38px]"
              >
                <option value="No">No</option>
                <option value="Yes">Yes</option>
              </select>
            </div>
            {formData.advancePayment === "Yes" && (
              <div className="space-y-1 animate-in fade-in">
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Advance Amount (₹) <span className="text-blue-500">*</span>
                </label>
                <input
                  type="number"
                  value={formData.advanceAmount}
                  onChange={(e) =>
                    setFormData({ ...formData, advanceAmount: e.target.value })
                  }
                  className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 h-[38px]"
                  placeholder="0"
                  required
                />
              </div>
            )}
          </div>

          <hr className="border-gray-100" />

          {/* Dynamic Items */}
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-bold text-slate-700">
                Products ({formData.items.length})
              </h3>
              <button
                type="button"
                onClick={handleAddItem}
                className="flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700 transition-colors"
              >
                <Plus size={16} /> Add Product
              </button>
            </div>

            <div className="space-y-3">
              {formData.items.map((item, index) => (
                <div
                  key={index}
                  className="flex flex-col gap-3 relative border border-gray-100 rounded-lg p-3 bg-slate-50/50"
                >
                  {formData.items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(index)}
                      className="absolute -top-2 -right-2 bg-white text-gray-400 hover:text-red-500 rounded-full border border-gray-200 shadow-sm p-1 transition-colors"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="space-y-1 md:col-span-5">
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-sm font-medium text-slate-700">
                          Product Name <span className="text-blue-500">*</span>
                        </label>
                        {item.productName &&
                          (() => {
                            const stock = getIMSStock(item.productName);
                            const isLow = stock !== null && stock < 100;
                            return (
                              <span
                                className={`flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${isLow ? "bg-amber-50 text-amber-600" : "bg-emerald-50 text-emerald-600"}`}
                                title="Live current stock from IMS"
                              >
                                <Boxes size={11} /> IMS Stock: {stock}{" "}
                                {item.uom || ""}
                              </span>
                            );
                          })()}
                      </div>
                      <SearchableDropdown
                        options={productOptions}
                        value={item.productName}
                        onChange={(val) =>
                          handleItemChange(index, "productName", val)
                        }
                        placeholder="e.g. Steel Pipe"
                        className="h-[38px] text-sm"
                        menuClassName="min-w-full w-max max-w-[min(90vw,560px)]"
                        wrapOptions
                      />
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Quantity <span className="text-blue-500">*</span>
                      </label>
                      <input
                        type="number"
                        value={item.qty}
                        onChange={(e) =>
                          handleItemChange(index, "qty", e.target.value)
                        }
                        onWheel={(e) => e.target.blur()}
                        className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        placeholder="0"
                      />
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        UOM
                      </label>
                      <SearchableDropdown
                        options={uoms.map((u) => ({
                          value: u.name,
                          label: u.name,
                        }))}
                        value={item.uom}
                        onChange={(val) => handleItemChange(index, "uom", val)}
                        placeholder="Pcs"
                        className="h-[38px] text-sm"
                      />
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Price/Rate (₹) <span className="text-blue-500">*</span>
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={item.priceRate}
                        onChange={(e) =>
                          handleItemChange(index, "priceRate", e.target.value)
                        }
                        onWheel={(e) => e.target.blur()}
                        className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        placeholder="0.00"
                      />
                    </div>
                    <div className="space-y-1 md:col-span-1">
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        GST (%)
                      </label>
                      <select
                        value={item.gstPercent}
                        onChange={(e) =>
                          handleItemChange(index, "gstPercent", e.target.value)
                        }
                        className="w-full border border-gray-200 bg-white rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 h-[38px]"
                      >
                        <option value="0">0%</option>
                        <option value="5">5%</option>
                        <option value="12">12%</option>
                        <option value="18">18%</option>
                        <option value="28">28%</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mt-2 pt-2 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={handleAddItem}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg border border-indigo-200 transition-colors shadow-xs"
                      title="Add another product right below"
                    >
                      <Plus size={14} /> Add Product
                    </button>
                    <div className="flex items-center text-sm">
                      <span className="text-slate-500 mr-2 text-xs">Total:</span>
                      <span className="text-slate-600 mr-2 text-xs">
                        ₹
                        {(
                          (parseFloat(item.qty) || 0) *
                          (parseFloat(item.priceRate) || 0)
                        ).toFixed(2)}{" "}
                        + ₹
                        {(
                          (parseFloat(item.qty) || 0) *
                          (parseFloat(item.priceRate) || 0) *
                          ((parseFloat(item.gstPercent) || 0) / 100)
                        ).toFixed(2)}{" "}
                        (GST {item.gstPercent || 0}%) =
                      </span>
                      <span className="font-bold text-slate-800">
                        ₹{item.totalValue.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-col items-end gap-2 py-4 border-t border-gray-100">
              <div className="flex items-center justify-between w-64">
                <span className="text-sm font-medium text-slate-600">
                  Total PI Value:
                </span>
                <span className="text-sm font-bold text-slate-800">
                  ₹
                  {formData.items
                    .reduce(
                      (sum, item) =>
                        sum +
                        (parseFloat(item.qty) || 0) *
                          (parseFloat(item.priceRate) || 0),
                      0,
                    )
                    .toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between w-64">
                <span className="text-sm font-medium text-slate-600">
                  GST Value:
                </span>
                <span className="text-sm font-bold text-slate-800">
                  ₹
                  {formData.items
                    .reduce((sum, item) => {
                      const basic =
                        (parseFloat(item.qty) || 0) *
                        (parseFloat(item.priceRate) || 0);
                      return (
                        sum + basic * ((parseFloat(item.gstPercent) || 0) / 100)
                      );
                    }, 0)
                    .toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between w-64 pt-2 border-t border-gray-200">
                <span className="text-sm font-bold text-slate-800">
                  Grand Total PI Value:
                </span>
                <span className="text-lg font-black text-indigo-700">
                  ₹
                  {formData.items
                    .reduce((sum, item) => sum + item.totalValue, 0)
                    .toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          <hr className="border-gray-100" />

          {/* Footer Info */}
          <div className="space-y-4">
            <div className="space-y-1">
              <label className="block text-sm font-medium text-blue-600 mb-1">
                PI Document / Copy
              </label>
              <label className="flex items-center justify-center w-full h-24 border border-dashed border-gray-300 rounded-md hover:bg-slate-50 hover:border-blue-400 cursor-pointer transition-colors bg-white">
                <div className="text-center flex flex-col items-center">
                  {formData.poImage ? (
                    <span className="text-emerald-500 font-medium text-sm flex items-center gap-1">
                      <Check size={16} /> Document / Image Attached Successfully
                    </span>
                  ) : (
                    <>
                      <Upload size={20} className="text-blue-500 mb-2" />
                      <span className="text-sm font-medium text-blue-600">
                        Upload PI Document / Scan
                      </span>
                    </>
                  )}
                </div>
                <input
                  type="file"
                  className="hidden"
                  accept={ATTACHMENT_ACCEPT}
                  onChange={handleFileChange}
                />
              </label>
            </div>

            <div className="space-y-1">
              <label className="block text-sm font-medium text-blue-600 mb-1">
                Remarks / Instructions
              </label>
              <textarea
                value={formData.remarks}
                onChange={(e) =>
                  setFormData({ ...formData, remarks: e.target.value })
                }
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 h-24 resize-none"
                placeholder="Enter special shipping requests here..."
              ></textarea>
            </div>
          </div>
        </div>
      </ModalForm>

      {orders.length === 0 && activeTab === "pending" ? (
        <div className="flex-1 min-h-0 bg-white rounded-xl border border-gray-200 border-dashed shadow-sm flex flex-col items-center justify-center p-10 text-center">
          <div className="w-16 h-16 bg-indigo-50 text-indigo-500 rounded-full flex items-center justify-center mb-4">
            <PackagePlus size={32} />
          </div>
          <h2 className="text-xl font-bold text-gray-800 mb-2">
            Create New Proforma Invoice (PI)
          </h2>
          <p className="text-gray-500 text-sm max-w-md mb-6">
            Click the button above or below to open the form and create a new
            PI / Order. Once created, it will appear in the table below.
          </p>
          <button
            onClick={handleOpenCreateModal}
            className="bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-6 py-3 text-sm font-bold items-center gap-2 transition shadow-md flex"
          >
            <Plus size={18} /> Open PI Form
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden flex flex-col">
          <DataTable
            tableKey={activeTab === "history" ? "o2d_ro_history" : "o2d_ro_pending"}
            headers={tableHeaders}
            data={paginatedOrders}
            renderRow={renderRow}
            renderCard={renderCard}
            minWidth="1700px"
            currentPage={currentPage}
            totalPages={totalPages}
            itemsPerPage={itemsPerPage}
            onPageChange={setCurrentPage}
            onItemsPerPageChange={(val) => {
              setItemsPerPage(val);
              setCurrentPage(1);
            }}
            totalResults={filteredOrders.length}
          />
        </div>
      )}

      {showImageModal && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4"
          onClick={() => setShowImageModal(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-3xl w-full p-2 relative shadow-2xl animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowImageModal(false)}
              className="absolute -top-3 -right-3 bg-white text-gray-800 rounded-full p-1.5 shadow-lg hover:bg-gray-100 transition-colors z-10 border border-gray-200"
            >
              <X size={20} />
            </button>
            <div className="overflow-auto max-h-[85vh] rounded-xl">
              {isPdfDataUrl(selectedImage) ? (
                <iframe
                  src={selectedImage}
                  title="PDF Preview"
                  className="w-full h-[80vh] rounded-xl bg-white"
                />
              ) : selectedImage.startsWith("data:image/") ? (
                <img
                  src={selectedImage}
                  alt="Attachment"
                  className="w-full h-auto"
                />
              ) : (
                <div className="p-10 text-center">
                  <FileText
                    size={48}
                    className="mx-auto text-indigo-200 mb-4"
                  />
                  <p className="text-gray-600">
                    Document Preview Not Available
                  </p>
                  <a
                    href={selectedImage}
                    download
                    className="mt-4 inline-block bg-indigo-600 text-white px-6 py-2 rounded-lg"
                  >
                    Download File
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <OrderPreviewModal
        isOpen={showPreviewModal}
        onClose={() => setShowPreviewModal(false)}
        formData={formData}
        isSaving={loading}
        onConfirmSave={(e) => {
          setShowPreviewModal(false);
          handleSubmit(e || { preventDefault: () => {} });
        }}
        onDownloadPdf={() => generatePiPdf(formData, { download: true })}
      />

      <ModalAlert
        isOpen={alertConfig.isOpen}
        type={alertConfig.type}
        title={alertConfig.title}
        message={alertConfig.message}
        extraAction={alertConfig.extraAction}
        onClose={() => setAlertConfig({ ...alertConfig, isOpen: false, extraAction: null })}
      />

      {cancelModalOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl border border-gray-200 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 bg-gray-50">
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  Cancel / Edit Order
                </h3>
                <p className="text-xs text-gray-500">
                  {cancelModalOrder.orderId} • {cancelModalOrder.poNumber} •{" "}
                  {cancelModalOrder.partyName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCancelModalOrder(null)}
                className="p-1.5 text-gray-400 hover:text-gray-700 rounded-lg hover:bg-gray-200/60"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs">
                <div>
                  <span className="text-gray-500 block">Order ID</span>
                  <span className="font-bold text-gray-900">
                    {cancelModalOrder.orderId}
                  </span>
                </div>
                <div>
                  <span className="text-gray-500 block">Party Name</span>
                  <span className="font-semibold text-gray-900">
                    {cancelModalOrder.partyName}
                  </span>
                </div>
                <div>
                  <span className="text-gray-500 block">Current Order Value</span>
                  <span className="font-bold text-emerald-600">
                    ₹{(cancelModalOrder.totalPOValue || 0).toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setCancelMode("partial")}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    cancelMode === "partial"
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  Partial Cancel (Edit Qty / Value)
                </button>
                <button
                  type="button"
                  onClick={() => setCancelMode("full")}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    cancelMode === "full"
                      ? "bg-red-600 text-white border-red-600"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  Full Order Cancel (Remove)
                </button>
              </div>

              {cancelMode === "partial" ? (
                <div className="space-y-3">
                  <div className="border border-gray-200 rounded-xl overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-gray-50 text-gray-600 font-semibold">
                        <tr>
                          <th className="px-3 py-2 text-left">Item</th>
                          <th className="px-3 py-2 text-right">Rate</th>
                          <th className="px-3 py-2 text-right">Qty</th>
                          <th className="px-3 py-2 text-right">Item Value (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {cancelEditItems.map((it, idx) => (
                          <tr key={it.productNumber || idx}>
                            <td className="px-3 py-2 font-medium text-gray-800">
                              {it.productName || it.itemName || it.sku || `Item ${idx + 1}`}
                            </td>
                            <td className="px-3 py-2 text-right text-gray-600">
                              ₹{Number(it.rate || 0).toFixed(2)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={it.qty}
                                onChange={(e) => {
                                  const newQty = Math.max(0, Number(e.target.value) || 0);
                                  const rate = Number(it.rate) || 0;
                                  const gst = Number(it.gstPercent) || 0;
                                  const base = newQty * rate;
                                  const newTotal = base + (base * gst) / 100;
                                  setCancelEditItems((prev) =>
                                    prev.map((row, rIdx) =>
                                      rIdx === idx
                                        ? {
                                            ...row,
                                            qty: newQty,
                                            totalValue: Number(newTotal.toFixed(2)),
                                          }
                                        : row,
                                    ),
                                  );
                                }}
                                className="w-20 px-2 py-1 text-right border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={it.totalValue}
                                onChange={(e) => {
                                  const newVal = Math.max(0, Number(e.target.value) || 0);
                                  setCancelEditItems((prev) =>
                                    prev.map((row, rIdx) =>
                                      rIdx === idx ? { ...row, totalValue: newVal } : row,
                                    ),
                                  );
                                }}
                                className="w-24 px-2 py-1 text-right border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-semibold text-emerald-700"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs">
                    <span className="font-semibold text-emerald-800">
                      Updated Total Order Value
                    </span>
                    <span className="text-base font-bold text-emerald-700">
                      ₹
                      {cancelEditItems
                        .reduce((sum, it) => sum + (Number(it.totalValue) || 0), 0)
                        .toFixed(2)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                  Confirm karne par poora order{" "}
                  <span className="font-bold">{cancelModalOrder.orderId}</span>{" "}
                  system se remove ho jayega.
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-gray-100 bg-gray-50">
              <button
                type="button"
                onClick={() => setCancelModalOrder(null)}
                className="px-4 py-2 text-xs font-semibold text-gray-600 hover:text-gray-800 bg-white border border-gray-200 rounded-xl"
              >
                Close
              </button>
              {cancelMode === "partial" ? (
                <button
                  type="button"
                  onClick={() => {
                    const newTotalPOValue = cancelEditItems.reduce(
                      (sum, it) => sum + (Number(it.totalValue) || 0),
                      0,
                    );
                    const updatedOrder = {
                      ...cancelModalOrder,
                      items: cancelEditItems,
                      totalPOValue: Number(newTotalPOValue.toFixed(2)),
                    };
                    updateReceivedOrderItemsAndTotal(updatedOrder);
                    toast.success(
                      `Order ${cancelModalOrder.orderId} updated (₹${newTotalPOValue.toFixed(2)})`,
                    );
                    setCancelModalOrder(null);
                  }}
                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl cursor-pointer"
                >
                  Save Updated Order
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    deleteReceivedOrder(cancelModalOrder);
                    toast.success(
                      `Order ${cancelModalOrder.orderId || cancelModalOrder.poNumber || ""} cancelled and removed`,
                    );
                    setCancelModalOrder(null);
                  }}
                  className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl cursor-pointer"
                >
                  Confirm Full Cancel
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
