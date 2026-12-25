// src/systems/inventory/components/TransactionsView.jsx
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { isAdministrator, isAdminOrSuperAdmin, getUserAllowedDivisions, isDivisionAllowed } from '../../../utils/roleUtils';
import {
  Search,
  SlidersHorizontal,
  FileSpreadsheet,
  ArrowDownLeft,
  ArrowUpRight,
  Layers,
  BarChart2,
  X,
  Boxes,
  Calendar,
  Package,
  Edit3,
  Trash2,
  ChevronDown,
  ChevronRight,
  Plus,
  Check,
} from 'lucide-react';
import Papa from 'papaparse';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
} from 'recharts';
import {
  saveSettings,
  updateTransaction,
  deleteTransaction,
  bulkDeleteTransactions,
  updateJobCardBatch,
  addJobCardBatch,
} from '../../../redux/slice/inventorySlice';
import { useMagicToast } from '../../../context/MagicToastContext';
import { formatDateTime } from '../../purchase/utils/dateUtils';
import { usePagePermission, READ_ONLY_TOOLTIP } from '../../../utils/pagePermissionUtils';
import ReadOnlyBanner from '../../../components/ReadOnlyBanner';

// Inline searchable SKU select for batch row editing
function BatchSkuSelect({ value, onChange, materials = [] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = React.useRef(null);

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const rmMaterials = useMemo(() => {
    const seen = new Set();
    return materials.filter((m) => {
      if (seen.has(m.sku)) return false;
      seen.add(m.sku);
      return true;
    });
  }, [materials]);

  const filtered = useMemo(() => {
    if (!query.trim()) return rmMaterials;
    const q = query.toLowerCase();
    return rmMaterials.filter((m) =>
      (m.sku || '').toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q)
    );
  }, [rmMaterials, query]);

  const selected = rmMaterials.find((m) => m.sku === value);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => { setOpen((o) => !o); setQuery(''); }}
        className="w-full min-w-[180px] px-2 py-1 border border-blue-300 dark:border-blue-700 rounded-lg text-xs font-mono font-bold text-amber-700 dark:text-amber-400 bg-white dark:bg-slate-900 text-left flex items-center justify-between focus:outline-none focus:ring-1 focus:ring-blue-500"
      >
        <span className="truncate">{selected ? selected.sku : value || 'Select SKU...'}</span>
        <ChevronDown size={12} className={`shrink-0 ml-1 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-72 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden">
          <div className="p-2 border-b border-gray-100 dark:border-slate-800">
            <div className="relative">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                autoFocus
                type="text"
                placeholder="Search SKU or name..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full pl-7 pr-3 py-1.5 text-xs bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>
          <div className="max-h-52 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-gray-400">No matching materials</div>
            ) : filtered.map((m) => (
              <button
                key={m.sku}
                type="button"
                onClick={() => { onChange(m.sku, m); setOpen(false); }}
                className={`w-full text-left px-3 py-2 text-xs hover:bg-indigo-50 dark:hover:bg-slate-800 transition-colors cursor-pointer ${m.sku === value ? 'bg-indigo-50 dark:bg-indigo-950/40 font-bold text-indigo-700 dark:text-indigo-300' : 'text-gray-800 dark:text-slate-200'}`}
              >
                <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{m.sku}</span>
                {m.name && m.name !== m.sku && <span className="text-gray-500 dark:text-slate-400 ml-2">— {m.name}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function TransactionsView({ activeUser }) {
  const dispatch = useDispatch();
  const { showToast } = useMagicToast();
  const { isReadOnly, canWrite } = usePagePermission('inventory_transactions');

  const [editingTxn, setEditingTxn] = useState(null);
  const [editingBatch, setEditingBatch] = useState(null); // { id, sku, materialName, batchQty, numBatches, remainingBatches, remainingMaterial }
  const [savingBatchId, setSavingBatchId] = useState(null);
  const [addingBatch, setAddingBatch] = useState(null); // { txnId, sku, materialName, batchQty, numBatches, remainingBatches, remainingMaterial, unit, date, firm, ref, user }
  const [savingNewBatch, setSavingNewBatch] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [editFormData, setEditFormData] = useState({
    id: '',
    date: '',
    sku: '',
    name: '',
    firm: '',
    qty: 0,
    type: 'IN',
    ref: '',
    user: '',
    remarks: '',
  });
  const [isUpdating, setIsUpdating] = useState(false);

  const handleOpenEditModal = (t) => {
    if (!canWrite) return;
    setEditingTxn(t);
    setEditFormData({
      id: t.id,
      date: t.date || new Date().toISOString().slice(0, 10),
      sku: t.sku || '',
      name: t.name || '',
      firm: t.firm || '',
      qty: t.qty || 0,
      type: t.type || 'IN',
      ref: t.ref || '',
      user: t.user || activeUser?.name || 'Admin',
      remarks: t.remarks || '',
      materialType: t.materialType || 'RM',
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!canWrite) return;
    const isJobCard = editFormData.type === 'Job Card' || editFormData.isJobCard;
    const numericQty = Number(editFormData.qty);
    if (!editFormData.sku || isNaN(numericQty) || (isJobCard ? numericQty < 0 : numericQty <= 0)) {
      showToast('Please provide valid SKU and Quantity.', 'error');
      return;
    }
    setIsUpdating(true);
    const result = await dispatch(
      updateTransaction({
        transaction: editFormData,
        currentUser: activeUser?.name || 'Admin',
      })
    );
    setIsUpdating(false);
    if (updateTransaction.fulfilled.match(result)) {
      showToast(`Transaction ${editFormData.id} updated successfully!`, 'success');
      setEditingTxn(null);
    } else {
      showToast(result.payload || 'Failed to update transaction.', 'error');
    }
  };

  const handleDeleteTxn = async (t) => {
    if (!canWrite) return;
    const confirmDelete = window.confirm(
      `Are you sure you want to delete transaction ${t.id} (${t.sku})?`
    );
    if (!confirmDelete) return;

    const result = await dispatch(
      deleteTransaction({ id: t.id, currentUser: activeUser?.name || 'Admin' })
    );
    if (deleteTransaction.fulfilled.match(result)) {
      showToast(`Transaction ${t.id} deleted successfully!`, 'success');
    } else {
      showToast(result.payload || 'Failed to delete transaction.', 'error');
    }
  };

  const handleBulkDelete = async () => {
    if (!canWrite) return;
    if (selectedIds.length === 0) return;

    const count = selectedIds.length;
    const confirmDelete = window.confirm(
      `Are you sure you want to delete ${count} selected transaction${count > 1 ? 's' : ''}? This action cannot be undone.`
    );
    if (!confirmDelete) return;

    setIsBulkDeleting(true);
    const result = await dispatch(
      bulkDeleteTransactions({
        ids: selectedIds,
        currentUser: activeUser?.name || 'Admin',
      })
    );
    setIsBulkDeleting(false);

    if (bulkDeleteTransactions.fulfilled.match(result)) {
      showToast(`Successfully deleted ${count} transaction${count > 1 ? 's' : ''}!`, 'success');
      setSelectedIds([]);
    } else {
      showToast(result.payload || 'Failed to delete selected transactions.', 'error');
    }
  };

  const {
    materials,
    transactions,
    settings,
    masterMaterials = [], // Phase 4 — needed for live name lookup
    divisions = [],
    jobCardBatches = [],
    categories = [],
  } = useSelector((state) => state.inventory);

  const isAdmin =
    isAdminOrSuperAdmin(activeUser?.role, activeUser?.user_name || activeUser?.name) ||
    isAdminOrSuperAdmin(localStorage.getItem('role'), localStorage.getItem('user-name'));

  const allowedDivisions = useMemo(() => {
    return getUserAllowedDivisions(activeUser);
  }, [activeUser]);

  // Phase 4 — Live master material lookup map { [id]: masterMaterialRecord }
  // Allows the transactions table to always show the current material name
  // from the master catalog, even after the client renames it.
  const masterMaterialMap = useMemo(() => {
    const map = {};
    (masterMaterials || []).forEach((m) => {
      if (m.id) map[m.id] = m;
    });
    return map;
  }, [masterMaterials]);

  // Fast materials lookup map by SKU and by Name
  const materialsMap = useMemo(() => {
    const map = new Map();
    (materials || []).forEach((m) => {
      if (m.sku) map.set(m.sku.trim().toLowerCase(), m);
      if (m.name) map.set(m.name.trim().toLowerCase(), m);
    });
    return map;
  }, [materials]);

  // Helpers to resolve metadata for any transaction or batch
  // Wrapped in useCallback (stable, deps-free) so they can be safely listed as
  // useMemo dependencies below without recomputing on every render.
  const getMaterialType = useCallback((item, mat) => {
    if (item?.materialType) return item.materialType.toUpperCase();
    if (item?.material_type) return item.material_type.toUpperCase();
    if (mat?.materialType) return mat.materialType.toUpperCase();
    if (mat?.material_type) return mat.material_type.toUpperCase();
    if (mat?.category && mat.category.toLowerCase() !== 'raw material') return 'FG';
    if (item?.fgSku || item?.isJobCard) return 'FG';
    return 'RM';
  }, []);

  const getCategory = useCallback((item, mat) => {
    if (mat?.category && mat.category.trim()) return mat.category;
    if (item?.fgCategory && item.fgCategory !== '—' && item.fgCategory.trim()) return item.fgCategory;
    const matType = getMaterialType(item, mat);
    return matType === 'FG' ? 'Finished Goods' : 'Raw Material';
  }, [getMaterialType]);

  const getFirm = (item, mat) => {
    if (item?.firm && item.firm !== '—' && item.firm.trim()) return item.firm;
    if (mat?.division && mat.division.trim()) return mat.division;
    return '—';
  };

  // Active Tab: 'ALL' | 'IN' | 'OUT' | 'JOB CARD'
  const [activeTab, setActiveTab] = useState('ALL');
  const [search, setSearch] = useState('');
  const [firmFilter, setFirmFilter] = useState('');
  const [materialTypeFilter, setMaterialTypeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [materialFilter, setMaterialFilter] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Row selection & Stats modal state
  const [selectedIds, setSelectedIds] = useState([]);
  const [isStatsModalOpen, setIsStatsModalOpen] = useState(false);

  // Expandable Job Card Sub-Rows state
  const [expandedJobCardIds, setExpandedJobCardIds] = useState(new Set());
  const toggleExpandJobCard = (id) => {
    setExpandedJobCardIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Pagination & Sorting state
  const [currentPage, setCurrentPage] = useState(1);
  const [sortKey, setSortKey] = useState('date');
  const [sortDir, setSortDir] = useState(-1);

  // Clear selections when tab or filters change
  useEffect(() => {
    setSelectedIds([]);
  }, [activeTab, search, firmFilter, materialTypeFilter, categoryFilter, materialFilter, fromDate, toDate]);

  // Indexed Raw Material Batches consumed per Job Card transaction_id
  const batchesByTxnId = useMemo(() => {
    const map = new Map();
    (jobCardBatches || []).forEach((batch) => {
      const txnId = batch.transaction_id;
      if (!txnId) return;
      if (!map.has(txnId)) map.set(txnId, []);
      const mat = materialsMap.get((batch.sku || '').trim().toLowerCase()) ||
                  materialsMap.get((batch.material_name || '').trim().toLowerCase());
      const numB = Number(batch.num_batches) > 0 ? Number(batch.num_batches) : 1;
      const consumedQty = (Number(batch.qty) || 0) * numB;
      map.get(txnId).push({
        id: batch.id,
        batchNumber: batch.batch_number || 1,
        sku: batch.sku,
        materialName: batch.material_name || mat?.name || batch.sku,
        batchQty: Number(batch.qty) || 0,
        qty: consumedQty,
        unit: mat?.unit || 'NOS',
        category: mat?.category || 'Raw Material',
        materialType: 'RM',
        numBatches: batch.num_batches != null ? batch.num_batches : '',
        remainingBatches: batch.remaining_batches != null ? batch.remaining_batches : '',
        remainingMaterial: batch.remaining_material != null ? batch.remaining_material : '',
        createdAt: batch.created_at,
      });
    });
    return map;
  }, [jobCardBatches, materialsMap]);

  // Grouped Job Cards representing Finished Goods and their consumed Raw Material allocations
  const jobCardRows = useMemo(() => {
    const jcTxns = transactions.filter((t) => {
      // Must be a Job Card Finished Goods production header, not an individual Raw Material OUT stock deduction
      if (t.type === 'Job Card') return true;
      if (t.id && String(t.id).startsWith('JC-')) return true;
      // If tagged as isJobCard, only include if it's the FG production entry or has batches linked
      if (t.isJobCard && t.type !== 'OUT' && (t.materialType === 'FG' || t.fgCategory || batchesByTxnId.has(t.id))) return true;
      if (batchesByTxnId.has(t.id)) return true;
      return false;
    });
    const seenTxnIds = new Set(jcTxns.map((t) => t.id));

    const standaloneTxnIds = new Set();
    (jobCardBatches || []).forEach((b) => {
      if (b.transaction_id && !seenTxnIds.has(b.transaction_id)) {
        standaloneTxnIds.add(b.transaction_id);
      }
    });

    const combined = jcTxns.map((t) => {
      const mat = materialsMap.get((t.sku || '').trim().toLowerCase()) ||
                  materialsMap.get((t.name || '').trim().toLowerCase());
      const fgMat = t.fgSku ? materialsMap.get(t.fgSku.trim().toLowerCase()) : null;
      const batches = batchesByTxnId.get(t.id) || [];
      const totalRmQty = batches.reduce((sum, b) => sum + (Number(b.qty) || 0), 0);
      const firm = getFirm(t, mat);
      const cat = getCategory(t, mat);

      return {
        id: t.id,
        transactionId: t.id,
        date: t.date || (t.created_at ? t.created_at.slice(0, 10) : ''),
        createdAt: t.createdAt || t.created_at || null,
        created_at: t.created_at || t.createdAt || null,
        firm: firm || '',
        fgSku: t.fgSku || t.sku || '',
        fgName: t.name || fgMat?.name || mat?.name || t.fgSku || t.sku || '',
        materialType: 'FG',
        category: cat || '',
        qty: Number(t.qty) || 0,
        unit: fgMat?.unit || mat?.unit || 'Units',
        user: t.user || '',
        ref: t.ref || '',
        remarks: t.remarks || '',
        type: 'Job Card',
        batches,
        rmCount: batches.length,
        totalRmQty,
      };
    });

    standaloneTxnIds.forEach((sId) => {
      const batches = batchesByTxnId.get(sId) || [];
      const firstB = batches[0] || {};
      const totalRmQty = batches.reduce((sum, b) => sum + (Number(b.qty) || 0), 0);

      combined.push({
        id: sId,
        transactionId: sId,
        date: firstB.createdAt ? firstB.createdAt.slice(0, 10) : '',
        createdAt: firstB.createdAt || null,
        created_at: firstB.createdAt || null,
        firm: '',
        fgSku: sId,
        fgName: `Unmatched Job Card (${sId})`,
        materialType: 'FG',
        category: 'Finished Goods',
        qty: totalRmQty,
        unit: 'Units',
        user: '',
        ref: '',
        remarks: 'Job Card Batch Execution',
        type: 'Job Card',
        batches,
        rmCount: batches.length,
        totalRmQty,
      });
    });

    return combined;
  }, [transactions, jobCardBatches, batchesByTxnId, materialsMap, getCategory]);

  // Correlate jobCardBatches with parent transaction data (date, firm, user) for filters & fallback
  const correlatedJobCardBatches = useMemo(() => {
    const parentMap = new Map();
    transactions.forEach((t) => {
      parentMap.set(t.id, t);
    });

    return (jobCardBatches || []).map((batch) => {
      const parent = parentMap.get(batch.transaction_id) || {};
      const mat = materialsMap.get((batch.sku || '').trim().toLowerCase()) ||
                  materialsMap.get((batch.material_name || '').trim().toLowerCase());
      const mType = getMaterialType(parent, mat);
      const cat = getCategory(parent, mat);
      const firm = parent.firm || mat?.division || '';

      const numB = Number(batch.num_batches) > 0 ? Number(batch.num_batches) : 1;
      const consumedQty = (Number(batch.qty) || 0) * numB;

      return {
        id: batch.id,
        transactionId: batch.transaction_id,
        batchNumber: batch.batch_number,
        sku: batch.sku || '',
        materialName: batch.material_name || '',
        materialType: mType,
        category: cat,
        batchQty: Number(batch.qty) || 0,
        qty: consumedQty,
        numBatches: batch.num_batches != null ? batch.num_batches : '',
        remainingBatches: batch.remaining_batches != null ? batch.remaining_batches : '',
        remainingMaterial: batch.remaining_material != null ? batch.remaining_material : '',
        date: parent.date || (batch.created_at ? batch.created_at.slice(0, 10) : ''),
        createdAt: batch.created_at || parent.createdAt || parent.created_at || null,
        created_at: batch.created_at || parent.created_at || parent.createdAt || null,
        firm: firm,
        user: parent.user || '',
        ref: parent.ref || '',
        remarks: parent.remarks || '',
        type: 'Job Card',
      };
    });
  }, [jobCardBatches, transactions, materialsMap, getCategory, getMaterialType]);

  // Unique firms list
  const uniqueFirms = useMemo(() => {
    const firmSet = new Set();
    (divisions || []).forEach((d) => {
      const name = typeof d === 'string' ? d : d?.name;
      if (name) firmSet.add(name);
    });
    (materials || []).forEach((m) => {
      if (m.division) firmSet.add(m.division);
    });
    (transactions || []).forEach((t) => {
      if (t.firm && t.firm !== '—') firmSet.add(t.firm);
    });
    (correlatedJobCardBatches || []).forEach((b) => {
      if (b.firm && b.firm !== '—') firmSet.add(b.firm);
    });
    const list = Array.from(firmSet).sort((a, b) => a.localeCompare(b));
    if (allowedDivisions && allowedDivisions.length > 0) {
      return list.filter((f) => isDivisionAllowed(f, allowedDivisions));
    }
    return list;
  }, [divisions, materials, transactions, correlatedJobCardBatches, allowedDivisions]);

  // Unique categories list strictly cascaded by firmFilter and materialTypeFilter
  const uniqueCategories = useMemo(() => {
    const catSet = new Set();

    const checkFirm = (itemFirm) => {
      if (!firmFilter) return true;
      if (!itemFirm || itemFirm === '—') return false;
      return itemFirm.trim().toLowerCase() === firmFilter.trim().toLowerCase();
    };

    const checkType = (itemType) => {
      if (!materialTypeFilter) return true;
      if (!itemType) return false;
      return itemType.trim().toUpperCase() === materialTypeFilter.trim().toUpperCase();
    };

    // 1. From Materials master
    (materials || []).forEach((m) => {
      const mType = getMaterialType(null, m);
      if (!checkFirm(m.division)) return;
      if (!checkType(mType)) return;
      if (m.category && m.category.trim() && m.category !== '—') {
        catSet.add(m.category.trim());
      }
    });

    // 2. From DB categories
    (categories || []).forEach((c) => {
      const name = typeof c === 'string' ? c : c?.name;
      const catDiv = typeof c === 'object' ? c?.division : null;
      const catType = typeof c === 'object' ? c?.materialType : 'ALL';
      if (catDiv && !checkFirm(catDiv)) return;
      if (catType && catType !== 'ALL' && !checkType(catType)) return;
      if (name && name.trim()) catSet.add(name.trim());
    });

    // 3. From Transactions
    (transactions || []).forEach((t) => {
      const mat = materialsMap.get((t.sku || '').trim().toLowerCase()) ||
                  materialsMap.get((t.name || '').trim().toLowerCase());
      const mType = getMaterialType(t, mat);
      const firm = getFirm(t, mat);
      const cat = getCategory(t, mat);
      if (!checkFirm(firm)) return;
      if (!checkType(mType)) return;
      if (cat && cat.trim() && cat !== '—') catSet.add(cat.trim());
    });

    // 4. From Job Card Batches
    (correlatedJobCardBatches || []).forEach((b) => {
      if (!checkFirm(b.firm)) return;
      if (!checkType(b.materialType)) return;
      if (b.category && b.category.trim() && b.category !== '—') catSet.add(b.category.trim());
    });

    return Array.from(catSet).sort((a, b) => a.localeCompare(b));
  }, [categories, materials, transactions, correlatedJobCardBatches, materialTypeFilter, firmFilter, materialsMap, getCategory, getMaterialType]);

  // Auto-reset categoryFilter if no longer valid under active firm/materialType filters
  useEffect(() => {
    if (categoryFilter && !uniqueCategories.some((c) => c.toLowerCase() === categoryFilter.toLowerCase())) {
      setCategoryFilter('');
    }
  }, [uniqueCategories, categoryFilter]);

  // Unique Materials dropdown options strictly cascaded by firmFilter, materialTypeFilter, and categoryFilter
  const materialDropdownOptions = useMemo(() => {
    const itemMap = new Map();

    const checkFirm = (itemFirm) => {
      if (!firmFilter) return true;
      if (!itemFirm || itemFirm === '—') return false;
      return itemFirm.trim().toLowerCase() === firmFilter.trim().toLowerCase();
    };

    const checkType = (itemType) => {
      if (!materialTypeFilter) return true;
      if (!itemType) return false;
      return itemType.trim().toUpperCase() === materialTypeFilter.trim().toUpperCase();
    };

    const checkCategory = (itemCat) => {
      if (!categoryFilter) return true;
      if (!itemCat || itemCat === '—') return false;
      return itemCat.trim().toLowerCase() === categoryFilter.trim().toLowerCase();
    };

    // Helper to register an option
    const registerOption = (rawSku, rawName, mType, category, firm) => {
      if (!checkFirm(firm)) return;
      if (!checkType(mType)) return;
      if (!checkCategory(category)) return;

      const name = (rawName || '').trim() || (rawSku || '').trim();
      if (!name) return;

      const key = name.toLowerCase();
      if (!itemMap.has(key)) {
        itemMap.set(key, {
          name,
          materialType: mType,
          category: category || '',
          firm: firm || '',
        });
      }
    };

    // 1. Scan Materials Master
    (materials || []).forEach((m) => {
      const mType = getMaterialType(null, m);
      const name = (m.masterMaterialId && masterMaterialMap[m.masterMaterialId]?.name) || m.name || m.sku;
      registerOption(m.sku, name, mType, m.category || (mType === 'FG' ? 'Finished Goods' : 'Raw Material'), m.division);
    });

    // 2. Scan transactions involved in stock movements
    (transactions || []).forEach((t) => {
      const mat = materialsMap.get((t.sku || '').trim().toLowerCase()) ||
                  materialsMap.get((t.name || '').trim().toLowerCase());
      const mType = getMaterialType(t, mat);
      const cat = getCategory(t, mat);
      const firm = getFirm(t, mat);
      const name = (t.materialId && masterMaterialMap[t.materialId]?.name) || t.materialName || t.name || mat?.name || t.sku;
      registerOption(t.sku, name, mType, cat, firm);

      // If transaction has an associated Finished Goods SKU
      if (t.fgSku && t.fgSku.trim()) {
        const fgMat = materialsMap.get(t.fgSku.trim().toLowerCase());
        const fgName = (fgMat?.masterMaterialId && masterMaterialMap[fgMat.masterMaterialId]?.name) || fgMat?.name || t.fgName || t.fgSku;
        registerOption(t.fgSku, fgName, 'FG', t.fgCategory || fgMat?.category || 'Finished Goods', firm);
      }
    });

    // 3. Scan Job Card batches
    (correlatedJobCardBatches || []).forEach((b) => {
      const mat = materialsMap.get((b.sku || '').trim().toLowerCase()) ||
                  materialsMap.get((b.materialName || '').trim().toLowerCase());
      const mType = getMaterialType(b, mat);
      const cat = getCategory(b, mat);
      const name = b.materialName || mat?.name || b.sku;
      registerOption(b.sku, name, mType, cat, b.firm);
    });

    return Array.from(itemMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [transactions, correlatedJobCardBatches, materials, materialsMap, masterMaterialMap, materialTypeFilter, firmFilter, categoryFilter, getCategory, getMaterialType]);

  // Auto-reset materialFilter if no longer valid under active parent filters
  useEffect(() => {
    if (materialFilter) {
      const exists = materialDropdownOptions.some(
        (opt) => opt.name.toLowerCase() === materialFilter.toLowerCase()
      );
      if (!exists) {
        setMaterialFilter('');
      }
    }
  }, [materialDropdownOptions, materialFilter]);

  // Filter rows based on activeTab, search, firm, materialType, category, material, and date filters
  const filteredRows = useMemo(() => {
    const normSearchText = (val) =>
      (val || '').replace(/['’"”]+/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

    if (activeTab === 'JOB CARD') {
      let rows = jobCardRows.slice();

      if (search) {
        const q = normSearchText(search);
        rows = rows.filter((r) =>
          normSearchText(r.id).includes(q) ||
          normSearchText(r.transactionId).includes(q) ||
          normSearchText(r.fgSku).includes(q) ||
          normSearchText(r.fgName).includes(q) ||
          normSearchText(r.firm).includes(q) ||
          normSearchText(r.category).includes(q) ||
          normSearchText(r.user).includes(q) ||
          normSearchText(r.ref).includes(q) ||
          normSearchText(r.remarks).includes(q) ||
          (r.batches || []).some(
            (b) =>
              normSearchText(b.sku).includes(q) ||
              normSearchText(b.materialName).includes(q)
          )
        );
      }
      if (allowedDivisions && allowedDivisions.length > 0) {
        rows = rows.filter((r) => isDivisionAllowed(r.firm, allowedDivisions));
      }
      if (firmFilter) {
        rows = rows.filter((r) => (r.firm || '').trim().toLowerCase() === firmFilter.trim().toLowerCase());
      }
      if (materialTypeFilter) {
        if (materialTypeFilter === 'FG') {
          rows = rows.filter((r) => r.materialType === 'FG');
        } else if (materialTypeFilter === 'RM') {
          rows = rows.filter((r) => (r.batches || []).some((b) => b.materialType === 'RM'));
        }
      }
      if (categoryFilter) {
        const cf = categoryFilter.trim().toLowerCase();
        rows = rows.filter((r) =>
          (r.category || '').trim().toLowerCase() === cf ||
          (r.batches || []).some((b) => (b.category || '').trim().toLowerCase() === cf)
        );
      }
      if (materialFilter) {
        const mf = materialFilter.trim().toLowerCase();
        rows = rows.filter((r) =>
          (r.fgName || '').trim().toLowerCase() === mf ||
          (r.name || '').trim().toLowerCase() === mf ||
          (r.fgSku || '').trim().toLowerCase() === mf ||
          (r.sku || '').trim().toLowerCase() === mf ||
          (materialsMap.get((r.fgSku || '').trim().toLowerCase())?.name || '').trim().toLowerCase() === mf ||
          (r.batches || []).some(
            (b) =>
              (b.materialName || '').trim().toLowerCase() === mf ||
              (b.sku || '').trim().toLowerCase() === mf ||
              (materialsMap.get((b.sku || '').trim().toLowerCase())?.name || '').trim().toLowerCase() === mf
          )
        );
      }
      if (fromDate) {
        rows = rows.filter((r) => r.date >= fromDate);
      }
      if (toDate) {
        rows = rows.filter((r) => r.date <= toDate);
      }

      return rows.sort((a, b) => {
        let va = a[sortKey] ?? a.date, vb = b[sortKey] ?? b.date;
        if (typeof va === 'string') va = va.toLowerCase();
        if (typeof vb === 'string') vb = vb.toLowerCase();
        if (va < vb) return -1 * sortDir;
        if (va > vb) return 1 * sortDir;
        return 0;
      });
    }

    // ALL, IN, and OUT tabs
    let rows = (activeTab === 'ALL'
      ? transactions.slice()
      : transactions.filter((t) =>
          t.type === activeTab &&
          // OUT tab = dispatched/issued stock only; RM consumption auto-created by Job Cards lives in the JOB CARD tab
          !(activeTab === 'OUT' && (t.isJobCard || String(t.ref || '').startsWith('JC-')))
        )
    ).map((t) => {
      const mat = materialsMap.get((t.sku || '').trim().toLowerCase()) ||
                  materialsMap.get((t.name || '').trim().toLowerCase());
      const mType = getMaterialType(t, mat);
      const cat = getCategory(t, mat);
      const resolvedFirm = getFirm(t, mat);
      const resolvedName = t.name || mat?.name || t.sku;

      return {
        ...t,
        materialType: mType,
        category: cat,
        firm: resolvedFirm,
        materialName: resolvedName,
      };
    });

    if (activeUser.location) {
      const locationSkus = new Set(materials.filter((m) => m.location === activeUser.location).map((m) => m.sku));
      rows = rows.filter((t) => locationSkus.has(t.sku));
    }

    if (search) {
      const q = normSearchText(search);
      rows = rows.filter((r) =>
        normSearchText(r.id).includes(q) ||
        normSearchText(r.sku).includes(q) ||
        normSearchText(r.materialName || r.name).includes(q) ||
        normSearchText(r.materialType).includes(q) ||
        normSearchText(r.category).includes(q) ||
        normSearchText(r.firm).includes(q) ||
        normSearchText(r.fgSku).includes(q) ||
        normSearchText(r.ref).includes(q) ||
        normSearchText(r.user).includes(q) ||
        normSearchText(r.remarks).includes(q)
      );
    }
    if (allowedDivisions && allowedDivisions.length > 0) {
      rows = rows.filter((r) => isDivisionAllowed(r.firm, allowedDivisions));
    }
    if (firmFilter) {
      rows = rows.filter((r) => (r.firm || '').trim().toLowerCase() === firmFilter.trim().toLowerCase());
    }
    if (materialTypeFilter) {
      rows = rows.filter((r) => r.materialType === materialTypeFilter);
    }
    if (categoryFilter) {
      rows = rows.filter((r) => (r.category || '').trim().toLowerCase() === categoryFilter.trim().toLowerCase());
    }
    if (materialFilter) {
      const mf = materialFilter.trim().toLowerCase();
      rows = rows.filter((r) =>
        (r.materialName || r.name || '').trim().toLowerCase() === mf ||
        (r.materialId && masterMaterialMap[r.materialId]?.name || '').trim().toLowerCase() === mf ||
        (materialsMap.get((r.sku || '').trim().toLowerCase())?.name || '').trim().toLowerCase() === mf ||
        (r.sku || '').trim().toLowerCase() === mf ||
        (r.fgSku || '').trim().toLowerCase() === mf ||
        (r.fgSku && materialsMap.get((r.fgSku || '').trim().toLowerCase())?.name || '').trim().toLowerCase() === mf
      );
    }
    if (fromDate) {
      rows = rows.filter((r) => r.date >= fromDate);
    }
    if (toDate) {
      rows = rows.filter((r) => r.date <= toDate);
    }

    return rows.sort((a, b) => {
      let va = a[sortKey], vb = b[sortKey];
      if (typeof va === 'string') va = va.toLowerCase();
      if (typeof vb === 'string') vb = vb.toLowerCase();
      if (va < vb) return -1 * sortDir;
      if (va > vb) return 1 * sortDir;
      return 0;
    });
  }, [activeTab, jobCardRows, transactions, materialsMap, search, firmFilter, materialTypeFilter, categoryFilter, materialFilter, fromDate, toDate, sortKey, sortDir, materials, activeUser, getCategory, getMaterialType, allowedDivisions]);

  // Selection handlers
  const handleToggleSelectAll = () => {
    const currentViewIds = filteredRows.map((r) => r.id);
    const allSelected = currentViewIds.length > 0 && currentViewIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !currentViewIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...currentViewIds])));
    }
  };

  const handleToggleSelectRow = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  // Compute Statistics for selected items
  const selectedStats = useMemo(() => {
    if (selectedIds.length === 0) return null;

    const selectedSet = new Set(selectedIds);
    const items = filteredRows.filter((r) => selectedSet.has(r.id));

    const totalCount = items.length;
    const totalQty = items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0);

    // Type Breakdown
    const typeMap = {};
    items.forEach((item) => {
      const type = item.type || (item.batchNumber ? 'Job Card' : 'Standard');
      if (!typeMap[type]) typeMap[type] = { count: 0, qty: 0 };
      typeMap[type].count += 1;
      typeMap[type].qty += Number(item.qty) || 0;
    });

    // Material Type Breakdown (RM vs FG)
    const matTypeMap = { RM: { count: 0, qty: 0 }, FG: { count: 0, qty: 0 } };
    items.forEach((item) => {
      const mType = item.materialType === 'FG' ? 'FG' : 'RM';
      matTypeMap[mType].count += 1;
      matTypeMap[mType].qty += Number(item.qty) || 0;
    });

    // Category Breakdown
    const categoryMap = {};
    items.forEach((item) => {
      const cat = item.category || 'Uncategorized';
      if (!categoryMap[cat]) categoryMap[cat] = { count: 0, qty: 0 };
      categoryMap[cat].count += 1;
      categoryMap[cat].qty += Number(item.qty) || 0;
    });
    const categorySummary = Object.entries(categoryMap).map(([category, data]) => ({ category, ...data }));

    // Material Aggregation
    const matMap = {};
    items.forEach((item) => {
      const name = item.fgName || item.materialName || item.name || item.sku;
      const sku = item.fgSku || item.sku || 'N/A';
      const mType = item.materialType || 'RM';
      const cat = item.category || '—';
      if (!matMap[name]) matMap[name] = { sku, name, materialType: mType, category: cat, count: 0, qty: 0 };
      matMap[name].count += 1;
      matMap[name].qty += Number(item.qty) || 0;
    });
    const materialSummary = Object.values(matMap).sort((a, b) => b.qty - a.qty);

    // Firm Distribution
    const firmMap = {};
    items.forEach((item) => {
      const firm = item.firm || 'Unspecified';
      if (!firmMap[firm]) firmMap[firm] = { count: 0, qty: 0 };
      firmMap[firm].count += 1;
      firmMap[firm].qty += Number(item.qty) || 0;
    });
    const firmSummary = Object.entries(firmMap).map(([firm, data]) => ({ firm, ...data }));

    // Date Range
    const dates = items.map((i) => i.date).filter(Boolean).sort();
    const minDate = dates[0] || '—';
    const maxDate = dates[dates.length - 1] || '—';

    return {
      totalCount,
      totalQty,
      typeMap,
      matTypeMap,
      categorySummary,
      materialSummary,
      firmSummary,
      minDate,
      maxDate,
      items,
    };
  }, [selectedIds, filteredRows]);

  // Pagination details
  const pageSize = settings?.pageSize?.txn || 6;
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, currentPage, pageSize]);

  const handlePageSizeChange = (e) => {
    const newSize = Number(e.target.value);
    dispatch(
      saveSettings({
        settings: {
          ...settings,
          pageSize: {
            ...settings?.pageSize,
            txn: newSize,
          },
        },
        currentUser: activeUser.name,
      })
    );
    setCurrentPage(1);
  };

  // Handle sort request
  const requestSort = (key) => {
    if (sortKey === key) {
      setSortDir((prev) => -prev);
    } else {
      setSortKey(key);
      setSortDir(1);
    }
    setCurrentPage(1);
  };

  // Export CSV
  const handleExport = () => {
    let exportData = [];
    const rowsToExport = selectedIds.length > 0
      ? filteredRows.filter((r) => selectedIds.includes(r.id))
      : filteredRows;

    const cleanCell = (v) => {
      if (v === null || v === undefined) return '';
      const s = String(v).trim();
      if (
        s === '' ||
        s === '—' ||
        s === '–' ||
        s === 'â€"' ||
        s === 'â€' ||
        s === 'undefined' ||
        s === 'null'
      ) {
        return '';
      }
      return v;
    };

    if (activeTab === 'JOB CARD') {
      exportData = [];
      rowsToExport.forEach((jc) => {
        const batches = jc.batches || batchesByTxnId.get(jc.id) || [];
        if (batches.length > 0) {
          batches.forEach((b) => {
            exportData.push({
              'Job Card ID': cleanCell(jc.transactionId || jc.id),
              'Date': cleanCell(jc.date),
              'Firm': cleanCell(jc.firm),
              'Finished Good SKU': cleanCell(jc.fgSku),
              'Finished Good Name': cleanCell(jc.fgName),
              'FG Output Qty': cleanCell(jc.qty),
              'RM Batch #': cleanCell(b.batchNumber),
              'RM SKU Code': cleanCell(b.sku),
              'RM Material Name': cleanCell(b.materialName),
              'RM Batch Qty': cleanCell(b.batchQty != null ? b.batchQty : b.qty),
              'Total Batches': cleanCell(b.numBatches),
              'RM Consumed Qty': cleanCell(b.qty),
              'RM Unit': cleanCell(b.unit) || 'NOS',
              'Remaining Batches': cleanCell(b.remainingBatches),
              'Remaining Material': cleanCell(b.remainingMaterial),
              'Operator': cleanCell(jc.user),
              'Remarks': cleanCell(jc.remarks),
            });
          });
        } else {
          exportData.push({
            'Job Card ID': cleanCell(jc.transactionId || jc.id),
            'Date': cleanCell(jc.date),
            'Created At': cleanCell(formatDateTime(jc.createdAt || jc.created_at)),
            'Firm': cleanCell(jc.firm),
            'Finished Good SKU': cleanCell(jc.fgSku),
            'Finished Good Name': cleanCell(jc.fgName),
            'FG Output Qty': cleanCell(jc.qty),
            'RM Batch #': '',
            'RM SKU Code': '',
            'RM Material Name': '',
            'RM Consumed Qty': '',
            'RM Unit': '',
            'Total Batches': '',
            'Remaining Batches': '',
            'Remaining Material': '',
            'Operator': cleanCell(jc.user),
            'Remarks': cleanCell(jc.remarks),
          });
        }
      });
    } else {
      exportData = rowsToExport.map((t) => ({
        'Transaction ID': cleanCell(t.id),
        'Date': cleanCell(t.date),
        'Created At': cleanCell(formatDateTime(t.createdAt || t.created_at)),
        'Firm': cleanCell(t.firm),
        'Material Type': t.materialType === 'FG' ? 'Finished Goods (FG)' : 'Raw Material (RM)',
        'Category': cleanCell(t.category),
        'Material Name': cleanCell(t.materialName || t.name),
        'SKU Code': cleanCell(t.sku),
        'FG SKU Code': cleanCell(t.fgSku),
        'Quantity': cleanCell(t.qty),
        'Transaction Type': cleanCell(t.type),
        'Reference Number': cleanCell(t.ref),
        'Party Name': cleanCell(t.partyName),
        'Destination': cleanCell(t.destination),
        'Challan Number': cleanCell(t.challanNo),
        'Invoice Number': cleanCell(t.invoiceNo),
        'Vehicle Number': cleanCell(t.vehicleNo),
        'Remarks': cleanCell(t.remarks),
        'Operator': cleanCell(t.user),
      }));
    }

    const csv = Papa.unparse(exportData);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Stock_Transactions_${activeTab}_${new Date().toISOString().slice(0, 10)}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Helper to render the Sub-Row Tabular breakdown of Raw Materials used for a Finished Good
  const renderJobCardSubRow = (row, colSpanCount) => {
    const batches = row.batches || batchesByTxnId.get(row.id) || [];
    const fgSku = row.fgSku || row.sku || '—';
    const fgName = row.fgName || row.materialName || row.name || 'Finished Good';
    const totalQty = batches.reduce((sum, b) => sum + (Number(b.qty) || 0), 0);

    return (
      <tr className="bg-slate-50/90 dark:bg-slate-950/70 border-b border-indigo-100 dark:border-indigo-950/60 animate-fade-in">
        <td colSpan={colSpanCount} className="p-3 sm:p-4">
          <div className="p-4 rounded-2xl border border-indigo-200/80 dark:border-indigo-900/50 bg-white dark:bg-slate-900 shadow-sm space-y-3">
            {/* Header info banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-gray-150 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 rounded-xl border border-indigo-200/60 dark:border-indigo-800/40">
                  <Package size={18} />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] uppercase font-black text-gray-400 tracking-wider">
                      Finished Good Output:
                    </span>
                    <span className="font-mono font-bold text-xs px-2.5 py-0.5 rounded-lg bg-purple-50 text-purple-700 dark:bg-purple-950/70 dark:text-purple-300 border border-purple-200 dark:border-purple-800/60">
                      {fgSku}
                    </span>
                    <span className="font-bold text-xs text-gray-900 dark:text-white">
                      {fgName}
                    </span>
                  </div>
                  <div className="text-[11px] text-gray-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2">
                    <span>
                      Target Output Qty: <strong className="text-gray-900 dark:text-white font-semibold">{row.qty?.toLocaleString() || 0} {row.unit || 'Units'}</strong>
                    </span>
                    {row.firm && row.firm !== '—' && (
                      <>
                        <span>•</span>
                        <span>Firm: <strong className="text-gray-900 dark:text-white font-semibold">{row.firm}</strong></span>
                      </>
                    )}
                    {row.date && row.date !== '—' && (
                      <>
                        <span>•</span>
                        <span>Date: <strong className="text-gray-900 dark:text-white font-semibold">{row.date}</strong></span>
                      </>
                    )}
                    {row.user && row.user !== '—' && (
                      <>
                        <span>•</span>
                        <span>Operator: <strong className="text-gray-900 dark:text-white font-semibold">{row.user}</strong></span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60 shadow-2xs">
                  <Boxes size={14} className="text-amber-600 dark:text-amber-400" />
                  <span>{batches.length} Raw Material{batches.length === 1 ? '' : 's'} Consumed (Total: {totalQty.toLocaleString()})</span>
                </span>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => {
                      const defaultNumBatches = batches[0]?.numBatches ?? '';
                      setEditingBatch(null);
                      setAddingBatch({
                        txnId: row.id,
                        sku: '',
                        materialName: '',
                        batchQty: '',
                        numBatches: defaultNumBatches,
                        remainingBatches: '',
                        remainingMaterial: '',
                        unit: 'NOS',
                        date: row.date,
                        firm: row.firm,
                        ref: row.ref || row.id,
                        user: row.user,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition-colors cursor-pointer"
                    title="Add missed raw material to this Job Card"
                  >
                    <Plus size={14} />
                    <span>Add Material</span>
                  </button>
                )}
              </div>
            </div>

            {/* Tabular List of Raw Materials Consumed */}
            {batches.length === 0 && addingBatch?.txnId !== row.id ? (
              <div className="text-center py-5 text-xs text-gray-400 dark:text-slate-500 font-medium">
                No individual raw material batch allocations recorded for this Job Card.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-gray-200/80 dark:border-slate-800 bg-gray-50/40 dark:bg-slate-950/40">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-gray-100/90 dark:bg-slate-800/80 border-b border-gray-200 dark:border-slate-800 text-gray-600 dark:text-slate-400 font-bold uppercase tracking-wider">
                      <th className="w-10 px-3.5 py-2.5 text-center">#</th>
                      <th className="w-14 px-3.5 py-2.5 text-center">Action</th>
                      <th className="px-3.5 py-2.5 font-mono">Raw Material SKU</th>
                      <th className="px-3.5 py-2.5">Sub Category</th>
                      <th className="px-3.5 py-2.5 text-center">Batch Qty</th>
                      <th className="px-3.5 py-2.5 text-right">Consumed Qty</th>
                      <th className="px-3.5 py-2.5">Unit</th>
                      <th className="px-3.5 py-2.5 text-center">No. of Batches</th>
                      <th className="px-3.5 py-2.5 text-center">Remaining Batches</th>
                      <th className="px-3.5 py-2.5 text-center">Remaining Material</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200/60 dark:divide-slate-800/60 text-gray-700 dark:text-slate-350 font-medium">
                    {batches.map((b, idx) => {
                      const isEditing = editingBatch?.id === b.id;
                      const isSaving = savingBatchId === b.id;
                      const numB = Number(editingBatch?.numBatches || b.numBatches) > 0 ? Number(editingBatch?.numBatches || b.numBatches) : 1;
                      const consumedDisplay = isEditing
                        ? ((Number(editingBatch.batchQty) || 0) * numB).toLocaleString()
                        : Number(b.qty).toLocaleString();

                      return isEditing ? (
                        <tr key={b.id || idx} className="bg-blue-50/60 dark:bg-blue-950/30">
                          <td className="px-3.5 py-2 text-center text-gray-400 font-mono">{idx + 1}</td>
                          {/* Save / Cancel */}
                          <td className="px-3.5 py-2 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={async () => {
                                  if (!editingBatch.sku || !editingBatch.batchQty) return;
                                  setSavingBatchId(b.id);
                                  try {
                                    await dispatch(updateJobCardBatch({
                                      batchId: b.id,
                                      fields: {
                                        sku: editingBatch.sku,
                                        materialName: editingBatch.materialName,
                                        batchQty: editingBatch.batchQty,
                                        numBatches: editingBatch.numBatches,
                                        remainingBatches: editingBatch.remainingBatches,
                                        remainingMaterial: editingBatch.remainingMaterial,
                                      },
                                      currentUser: activeUser?.name || 'Admin',
                                    })).unwrap();
                                    showToast('Batch row updated successfully', 'success');
                                    setEditingBatch(null);
                                  } catch (err) {
                                    showToast(err || 'Failed to update batch row', 'error');
                                  } finally {
                                    setSavingBatchId(null);
                                  }
                                }}
                                className="p-1 text-emerald-600 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/30 rounded-md cursor-pointer transition-colors"
                                title="Save"
                              >
                                {isSaving ? <span className="text-[10px] font-bold">...</span> : <Edit3 size={12} />}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingBatch(null)}
                                className="p-1 text-gray-400 hover:text-gray-600 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 rounded-md cursor-pointer transition-colors"
                                title="Cancel"
                              >
                                <X size={12} />
                              </button>
                            </div>
                          </td>
                          {/* SKU — searchable dropdown */}
                          <td className="px-2 py-1.5">
                            <BatchSkuSelect
                              value={editingBatch.sku}
                              materials={materials}
                              onChange={(sku, mat) => setEditingBatch((p) => ({ ...p, sku, materialName: mat?.name || p.materialName }))}
                            />
                          </td>
                          {/* Sub Category (materialName) */}
                          <td className="px-2 py-1.5">
                            <input
                              className="w-full px-2 py-1 border border-blue-300 dark:border-blue-700 rounded-lg text-xs text-gray-800 dark:text-slate-200 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                              value={editingBatch.materialName}
                              onChange={(e) => setEditingBatch((p) => ({ ...p, materialName: e.target.value }))}
                            />
                          </td>
                          {/* Batch Qty */}
                          <td className="px-2 py-1.5">
                            <input
                              type="number" min="0" step="any"
                              className="w-20 px-2 py-1 border border-blue-300 dark:border-blue-700 rounded-lg text-xs text-center font-bold text-indigo-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                              value={editingBatch.batchQty}
                              onChange={(e) => setEditingBatch((p) => ({ ...p, batchQty: e.target.value }))}
                            />
                          </td>
                          {/* Consumed Qty (computed, read-only) */}
                          <td className="px-3.5 py-2 text-right font-black text-rose-600 dark:text-rose-400 text-xs">
                            {consumedDisplay}
                          </td>
                          {/* Unit (read-only) */}
                          <td className="px-3.5 py-2 text-gray-500 dark:text-slate-400 text-xs">{b.unit || 'NOS'}</td>
                          {/* No. of Batches */}
                          <td className="px-2 py-1.5">
                            <input
                              type="number" min="0"
                              className="w-16 px-2 py-1 border border-blue-300 dark:border-blue-700 rounded-lg text-xs text-center text-gray-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                              value={editingBatch.numBatches}
                              onChange={(e) => setEditingBatch((p) => ({ ...p, numBatches: e.target.value }))}
                            />
                          </td>
                          {/* Remaining Batches */}
                          <td className="px-2 py-1.5">
                            <input
                              type="number" min="0"
                              className="w-16 px-2 py-1 border border-blue-300 dark:border-blue-700 rounded-lg text-xs text-center text-gray-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                              value={editingBatch.remainingBatches}
                              onChange={(e) => setEditingBatch((p) => ({ ...p, remainingBatches: e.target.value }))}
                            />
                          </td>
                          {/* Remaining Material */}
                          <td className="px-2 py-1.5">
                            <input
                              type="number" min="0" step="any"
                              className="w-20 px-2 py-1 border border-blue-300 dark:border-blue-700 rounded-lg text-xs text-center text-gray-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                              value={editingBatch.remainingMaterial}
                              onChange={(e) => setEditingBatch((p) => ({ ...p, remainingMaterial: e.target.value }))}
                            />
                          </td>
                        </tr>
                      ) : (
                        <tr
                          key={b.id || idx}
                          className="hover:bg-indigo-50/40 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-3.5 py-2.5 text-center text-gray-400 font-mono">{idx + 1}</td>
                          {/* Edit button */}
                          <td className="px-3.5 py-2.5 text-center">
                            {canWrite && b.id && (
                              <button
                                type="button"
                                onClick={() => setEditingBatch({
                                  id: b.id,
                                  sku: b.sku,
                                  materialName: b.materialName,
                                  batchQty: b.batchQty,
                                  numBatches: b.numBatches ?? '',
                                  remainingBatches: b.remainingBatches ?? '',
                                  remainingMaterial: b.remainingMaterial ?? '',
                                })}
                                className="p-1.5 text-indigo-500 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/30 dark:hover:bg-indigo-950/60 rounded-lg cursor-pointer transition-colors"
                                title="Edit row"
                              >
                                <Edit3 size={13} />
                              </button>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono font-bold text-amber-600 dark:text-amber-400">
                            {b.sku}
                          </td>
                          <td className="px-3.5 py-2.5 font-semibold text-gray-900 dark:text-white">
                            {b.materialName}
                          </td>
                          <td className="px-3.5 py-2.5 text-center font-bold text-indigo-600 dark:text-indigo-400" title={`Batch #${b.batchNumber}`}>
                            {Number(b.batchQty != null ? b.batchQty : b.qty).toLocaleString()}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-black text-rose-600 dark:text-rose-400">
                            {Number(b.qty).toLocaleString()}
                          </td>
                          <td className="px-3.5 py-2.5 text-gray-500 dark:text-slate-400">
                            {b.unit || 'NOS'}
                          </td>
                          <td className="px-3.5 py-2.5 text-center text-gray-600 dark:text-slate-400">
                            {b.numBatches}
                          </td>
                          <td className="px-3.5 py-2.5 text-center text-gray-600 dark:text-slate-400">
                            {b.remainingBatches}
                          </td>
                          <td className="px-3.5 py-2.5 text-center text-gray-600 dark:text-slate-400">
                            {b.remainingMaterial}
                          </td>
                        </tr>
                      );
                    })}
                    {addingBatch?.txnId === row.id && (() => {
                      const addNumB = Number(addingBatch.numBatches) > 0 ? Number(addingBatch.numBatches) : 1;
                      const addConsumedDisplay = ((Number(addingBatch.batchQty) || 0) * addNumB).toLocaleString();
                      return (
                        <tr className="bg-emerald-50/70 dark:bg-emerald-950/30 border-t-2 border-emerald-200 dark:border-emerald-800">
                          <td className="px-3.5 py-2 text-center text-emerald-600 font-mono font-bold">+</td>
                          <td className="px-3.5 py-2 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                disabled={savingNewBatch}
                                onClick={async () => {
                                  if (!addingBatch.sku) {
                                    showToast('Please select a Raw Material SKU', 'error');
                                    return;
                                  }
                                  if (!addingBatch.batchQty || Number(addingBatch.batchQty) <= 0) {
                                    showToast('Please enter a valid Batch Qty', 'error');
                                    return;
                                  }
                                  setSavingNewBatch(true);
                                  try {
                                    await dispatch(addJobCardBatch({
                                      transactionId: row.id,
                                      fields: {
                                        ...addingBatch,
                                        batchNumber: batches[0]?.batchNumber || 1,
                                      },
                                      currentUser: activeUser?.name || 'Admin',
                                    })).unwrap();
                                    showToast('Raw material added to Job Card', 'success');
                                    setAddingBatch(null);
                                  } catch (err) {
                                    showToast(err || 'Failed to add raw material', 'error');
                                  } finally {
                                    setSavingNewBatch(false);
                                  }
                                }}
                                className="p-1 text-emerald-600 hover:text-emerald-800 bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-900/40 rounded-md cursor-pointer transition-colors"
                                title="Save new material"
                              >
                                {savingNewBatch ? <span className="text-[10px] font-bold">...</span> : <Check size={13} />}
                              </button>
                              <button
                                type="button"
                                disabled={savingNewBatch}
                                onClick={() => setAddingBatch(null)}
                                className="p-1 text-gray-400 hover:text-gray-600 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 rounded-md cursor-pointer transition-colors"
                                title="Cancel"
                              >
                                <X size={13} />
                              </button>
                            </div>
                          </td>
                          <td className="px-2 py-1.5">
                            <BatchSkuSelect
                              value={addingBatch.sku}
                              materials={materials}
                              onChange={(sku, mat) => setAddingBatch((p) => ({
                                ...p,
                                sku,
                                materialName: mat?.name || p.materialName || sku,
                                unit: mat?.unit || 'NOS',
                              }))}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              className="w-full px-2 py-1 border border-emerald-300 dark:border-emerald-700 rounded-lg text-xs text-gray-800 dark:text-slate-200 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                              placeholder="Sub category / name"
                              value={addingBatch.materialName}
                              onChange={(e) => setAddingBatch((p) => ({ ...p, materialName: e.target.value }))}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="number" min="0" step="any"
                              placeholder="0"
                              className="w-20 px-2 py-1 border border-emerald-300 dark:border-emerald-700 rounded-lg text-xs text-center font-bold text-indigo-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                              value={addingBatch.batchQty}
                              onChange={(e) => setAddingBatch((p) => ({ ...p, batchQty: e.target.value }))}
                            />
                          </td>
                          <td className="px-3.5 py-2 text-right font-black text-rose-600 dark:text-rose-400 text-xs">
                            {addConsumedDisplay}
                          </td>
                          <td className="px-3.5 py-2 text-gray-500 dark:text-slate-400 text-xs">
                            {addingBatch.unit || 'NOS'}
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="number" min="0"
                              placeholder="1"
                              className="w-16 px-2 py-1 border border-emerald-300 dark:border-emerald-700 rounded-lg text-xs text-center text-gray-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                              value={addingBatch.numBatches}
                              onChange={(e) => setAddingBatch((p) => ({ ...p, numBatches: e.target.value }))}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="number" min="0"
                              placeholder="0"
                              className="w-16 px-2 py-1 border border-emerald-300 dark:border-emerald-700 rounded-lg text-xs text-center text-gray-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                              value={addingBatch.remainingBatches}
                              onChange={(e) => setAddingBatch((p) => ({ ...p, remainingBatches: e.target.value }))}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="number" min="0" step="any"
                              placeholder="0"
                              className="w-20 px-2 py-1 border border-emerald-300 dark:border-emerald-700 rounded-lg text-xs text-center text-gray-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                              value={addingBatch.remainingMaterial}
                              onChange={(e) => setAddingBatch((p) => ({ ...p, remainingMaterial: e.target.value }))}
                            />
                          </td>
                        </tr>
                      );
                    })()}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-6">
      {isReadOnly && <ReadOnlyBanner className="mb-3" />}
      {/* Toolbar */}
      <div className="flex flex-col gap-4 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-3xl p-4 shadow-xs">
        {/* Top Row: Switcher Tabs, Search & Action Buttons */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          {/* Tabs + Search */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 flex-1">
            {/* Switcher Header Tabs */}
            <div className="flex items-center p-1 bg-gray-100 dark:bg-slate-950 rounded-2xl border border-gray-200 dark:border-slate-800 shrink-0">
              {['ALL', 'IN', 'OUT', 'JOB CARD'].map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab);
                    setCurrentPage(1);
                  }}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeTab === tab
                      ? 'bg-indigo-600 text-white shadow-md'
                      : 'text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            {/* Search Box */}
            <div className="relative flex-1 min-w-[200px] w-full">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500" size={17} />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search Txn ID, SKU, material, category, firm, ref, user..."
                className="w-full pl-10 pr-4 py-2 border border-gray-200 dark:border-slate-800 rounded-xl bg-gray-50 dark:bg-slate-950 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 outline-hidden"
              />
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 shrink-0">
            {selectedIds.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setIsStatsModalOpen(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md cursor-pointer active:scale-95 transition-all animate-in fade-in zoom-in duration-200"
                >
                  <BarChart2 size={16} />
                  <span>View Stats ({selectedIds.length})</span>
                </button>

                <button
                  type="button"
                  onClick={handleBulkDelete}
                  disabled={!canWrite || isBulkDeleting}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white rounded-xl text-xs font-bold shadow-md hover:shadow-rose-600/20 cursor-pointer active:scale-95 transition-all animate-in fade-in zoom-in duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                  title={!canWrite ? READ_ONLY_TOOLTIP : `Delete ${selectedIds.length} selected transaction${selectedIds.length > 1 ? 's' : ''}`}
                >
                  <Trash2 size={15} />
                  <span>{isBulkDeleting ? 'Deleting...' : `Delete Selected (${selectedIds.length})`}</span>
                </button>
              </>
            )}

            <button
              onClick={() => setShowFilters((prev) => !prev)}
              className={`flex items-center gap-1.5 px-3.5 py-2 border rounded-xl text-sm font-bold transition-all cursor-pointer ${
                showFilters || fromDate || toDate
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-400'
                  : 'border-gray-200 dark:border-slate-800 text-gray-700 dark:text-slate-350 hover:border-indigo-500 hover:text-indigo-600'
              }`}
            >
              <Calendar size={16} />
              <span>Date Filter</span>
              {(fromDate || toDate) && (
                <span className="w-2 h-2 rounded-full bg-indigo-600 dark:bg-indigo-400 ml-0.5"></span>
              )}
            </button>

            <button
              onClick={handleExport}
              className="flex items-center gap-1.5 px-3.5 py-2 border border-gray-200 dark:border-slate-800 rounded-xl text-sm font-bold text-gray-700 dark:text-slate-355 bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-850 cursor-pointer"
            >
              <FileSpreadsheet size={16} />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Bottom Row: Filter Dropdowns */}
        <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-gray-100 dark:border-slate-800/60">
          <div className="flex items-center gap-1.5 text-xs font-bold text-gray-400 uppercase tracking-wider shrink-0 mr-1">
            <SlidersHorizontal size={14} className="text-gray-400" />
            <span>Filters:</span>
          </div>

          {/* Firm Filter */}
          <select
            value={firmFilter}
            onChange={(e) => {
              setFirmFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3.5 py-2 border border-gray-200 dark:border-slate-800 rounded-xl bg-gray-50 dark:bg-slate-950 text-gray-900 dark:text-white text-sm cursor-pointer flex-1 sm:flex-initial min-w-[130px]"
          >
            <option value="">All Firms</option>
            {uniqueFirms.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>

          {/* Material Type Filter */}
          <select
            value={materialTypeFilter}
            onChange={(e) => {
              setMaterialTypeFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3.5 py-2 border border-gray-200 dark:border-slate-800 rounded-xl bg-gray-50 dark:bg-slate-950 text-gray-900 dark:text-white text-sm cursor-pointer flex-1 sm:flex-initial min-w-[145px]"
          >
            <option value="">All Material Types</option>
            <option value="RM">Raw Material (RM)</option>
            <option value="FG">Finished Goods (FG)</option>
          </select>

          {/* Category Filter */}
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3.5 py-2 border border-gray-200 dark:border-slate-800 rounded-xl bg-gray-50 dark:bg-slate-950 text-gray-900 dark:text-white text-sm cursor-pointer flex-1 sm:flex-initial min-w-[140px] max-w-[200px]"
          >
            <option value="">All Categories</option>
            {uniqueCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          {/* Subcategory / Material Filter */}
          <select
            value={materialFilter}
            onChange={(e) => {
              setMaterialFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3.5 py-2 border border-gray-200 dark:border-slate-800 rounded-xl bg-gray-50 dark:bg-slate-950 text-gray-900 dark:text-white text-sm cursor-pointer flex-1 sm:flex-initial min-w-[180px] max-w-[260px]"
          >
            <option value="">All Subcategories</option>
            {materialDropdownOptions.map((opt) => (
              <option key={opt.name} value={opt.name}>
                {opt.name}
              </option>
            ))}
          </select>

          {/* Active Filter Clear Button */}
          {(firmFilter || materialTypeFilter || categoryFilter || materialFilter || search || fromDate || toDate) && (
            <button
              onClick={() => {
                setSearch('');
                setFirmFilter('');
                setMaterialTypeFilter('');
                setCategoryFilter('');
                setMaterialFilter('');
                setFromDate('');
                setToDate('');
                setCurrentPage(1);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 dark:hover:bg-rose-950/50 dark:text-rose-400 border border-rose-200/60 dark:border-rose-900/40 rounded-xl transition-all cursor-pointer ml-auto"
            >
              <X size={14} />
              <span>Reset All</span>
            </button>
          )}
        </div>
      </div>

      {/* Expanded Date Filters */}
      {showFilters && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-gray-50 dark:bg-slate-955/40 border border-dashed border-gray-200 dark:border-slate-800 p-4 rounded-2xl animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex flex-col gap-1.5 w-full">
            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3.5 py-2 border border-gray-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 text-sm text-gray-955 dark:text-white outline-hidden focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div className="flex flex-col gap-1.5 w-full">
            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3.5 py-2 border border-gray-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 text-sm text-gray-955 dark:text-white outline-hidden focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div className="flex items-end gap-2 w-full">
            <button
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="w-full sm:w-auto px-5 py-2 text-xs font-bold text-indigo-650 bg-indigo-50 dark:bg-indigo-950/20 dark:text-indigo-400 rounded-xl cursor-pointer justify-center text-center flex items-center hover:bg-indigo-100 dark:hover:bg-indigo-900/30 transition-colors"
            >
              Clear Dates
            </button>
          </div>
        </div>
      )}

      {/* Grid Ledger Table */}
      <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-sm">
        {/* Desktop View Table */}
        <div className="hidden lg:block overflow-x-auto">
          {activeTab === 'JOB CARD' ? (
            /* JOB CARD Grouped Finished Goods & Sub-row Raw Materials Table */
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-gray-50 dark:bg-slate-955 border-b border-gray-200 dark:border-slate-800 text-gray-500 dark:text-slate-400 text-xs font-bold uppercase tracking-wider select-none">
                  <th className="w-10 px-3 py-4 text-center"></th>
                  <th className="w-10 px-3 py-4 text-center">
                    <input
                      type="checkbox"
                      checked={
                        filteredRows.length > 0 &&
                        filteredRows.every((r) => selectedIds.includes(r.id))
                      }
                      onChange={handleToggleSelectAll}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('transactionId')}>
                    Job Card ID
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('date')}>
                    Date
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500 whitespace-nowrap" onClick={() => requestSort('createdAt')}>
                    Created At
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('firm')}>
                    Firm
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('fgSku')}>
                    Finished Good SKU
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('fgName')}>
                    Finished Good Name
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('qty')}>
                    Output Qty
                  </th>
                  <th className="px-4 py-4">
                    Raw Materials Consumed
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('user')}>
                    Operator
                  </th>
                  <th className="px-4 py-4">Remarks</th>
                  {isAdmin && <th className="px-4 py-4 text-center">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-150 dark:divide-slate-800/60 text-gray-700 dark:text-slate-350">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 13 : 12} className="text-center py-12 text-gray-400 font-medium">
                      No Job Card records found.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((row) => {
                    const isChecked = selectedIds.includes(row.id);
                    const isExpanded = expandedJobCardIds.has(row.id);
                    const batches = row.batches || batchesByTxnId.get(row.id) || [];

                    return (
                      <React.Fragment key={row.id}>
                        <tr
                          className={`transition-colors ${
                            isChecked
                              ? 'bg-indigo-50/60 dark:bg-indigo-950/20'
                              : isExpanded
                              ? 'bg-slate-50/80 dark:bg-slate-850/40 font-semibold'
                              : 'hover:bg-gray-50/50 dark:hover:bg-slate-850/20'
                          }`}
                        >
                          {/* Expand Sub-row Chevron */}
                          <td className="px-3 py-4 text-center">
                            <button
                              type="button"
                              onClick={() => toggleExpandJobCard(row.id)}
                              className="p-1 rounded-lg text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                              title={isExpanded ? 'Collapse Raw Materials' : 'Expand Raw Materials'}
                            >
                              {isExpanded ? (
                                <ChevronDown size={17} className="text-indigo-600 dark:text-indigo-400" />
                              ) : (
                                <ChevronRight size={17} />
                              )}
                            </button>
                          </td>

                          {/* Checkbox */}
                          <td className="px-3 py-4 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggleSelectRow(row.id)}
                              className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                            />
                          </td>

                          {/* Job Card ID */}
                          <td className="px-4 py-4 font-mono font-bold text-gray-900 dark:text-white whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleExpandJobCard(row.id)}
                              className="text-left font-mono font-bold hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                            >
                              {row.transactionId || row.id}
                            </button>
                          </td>

                          {/* Date */}
                          <td className="px-4 py-4 whitespace-nowrap">{row.date}</td>

                          {/* Created At */}
                          <td className="px-4 py-4 whitespace-nowrap text-xs text-gray-500 dark:text-slate-400 font-mono">
                            {formatDateTime(row.createdAt || row.created_at)}
                          </td>

                          {/* Firm */}
                          <td className="px-4 py-4 font-semibold text-gray-800 dark:text-slate-200 whitespace-nowrap">
                            {row.firm || '—'}
                          </td>

                          {/* Finished Good SKU */}
                          <td className="px-4 py-4 font-mono font-bold text-purple-700 dark:text-purple-300 whitespace-nowrap">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-purple-50 dark:bg-purple-950/60 border border-purple-200 dark:border-purple-800/60">
                              {row.fgSku || row.sku}
                            </span>
                          </td>

                          {/* Finished Good Name */}
                          <td className="px-4 py-4 font-bold text-gray-900 dark:text-white whitespace-nowrap">
                            {row.fgName || row.materialName || row.name}
                          </td>

                          {/* Output Qty */}
                          <td className="px-4 py-4 font-black text-sm text-gray-900 dark:text-white whitespace-nowrap">
                            {Number(row.qty).toLocaleString()} {row.unit || 'Units'}
                          </td>

                          {/* Consumed Raw Materials Count */}
                          <td className="px-4 py-4 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleExpandJobCard(row.id)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60 transition-all cursor-pointer"
                            >
                              <Boxes size={13} className="text-amber-600 dark:text-amber-400" />
                              <span>{batches.length} Raw Material{batches.length === 1 ? '' : 's'}</span>
                              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            </button>
                          </td>

                          {/* Operator */}
                          <td className="px-4 py-4 font-semibold whitespace-nowrap">{row.user || '—'}</td>

                          {/* Remarks */}
                          <td className="px-4 py-4 min-w-[280px] max-w-[420px] whitespace-normal break-words text-gray-500 dark:text-slate-400" title={row.remarks}>
                            {row.remarks || '—'}
                          </td>

                          {/* Actions */}
                          {isAdmin && (
                            <td className="px-4 py-4 text-center whitespace-nowrap">
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  disabled={!canWrite}
                                  type="button"
                                  onClick={() =>
                                    handleOpenEditModal({
                                      id: row.transactionId || row.id,
                                      date: row.date,
                                      sku: row.fgSku || row.sku,
                                      name: row.fgName || row.materialName,
                                      firm: row.firm,
                                      qty: row.qty,
                                      type: 'Job Card',
                                      ref: row.ref,
                                      user: row.user,
                                      remarks: row.remarks,
                                      materialType: 'FG',
                                    })
                                  }
                                  title={!canWrite ? READ_ONLY_TOOLTIP : "Edit Job Card"}
                                  className="p-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-lg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <Edit3 size={15} />
                                </button>
                                <button
                                  disabled={!canWrite}
                                  type="button"
                                  onClick={() => handleDeleteTxn({ id: row.transactionId || row.id, sku: row.fgSku || row.sku })}
                                  title={!canWrite ? READ_ONLY_TOOLTIP : "Delete Job Card"}
                                  className="p-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-600 dark:text-rose-400 rounded-lg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>

                        {/* Nested Sub-row Table when expanded */}
                        {isExpanded && renderJobCardSubRow(row, isAdmin ? 13 : 12)}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            /* ALL / IN / OUT Standard Transactions Table */
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-gray-50 dark:bg-slate-955 border-b border-gray-200 dark:border-slate-800 text-gray-500 dark:text-slate-400 text-xs font-bold uppercase tracking-wider select-none">
                  <th className="w-10 px-4 py-4 text-center">
                    <input
                      type="checkbox"
                      checked={
                        filteredRows.length > 0 &&
                        filteredRows.every((r) => selectedIds.includes(r.id))
                      }
                      onChange={handleToggleSelectAll}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('id')}>
                    Txn ID
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('date')}>
                    Date
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500 whitespace-nowrap" onClick={() => requestSort('createdAt')}>
                    Created At
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('firm')}>
                    Firm
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('materialType')}>
                    Type
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('category')}>
                    Category
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('materialName')}>
                    Sub Category
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('sku')}>
                    SKU
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('qty')}>
                    Quantity
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('type')}>
                    Movement
                  </th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('ref')}>
                    Reference #
                  </th>
                  <th className="px-4 py-4 whitespace-nowrap">Party</th>
                  <th className="px-4 py-4 whitespace-nowrap">Destination</th>
                  <th className="px-4 py-4 whitespace-nowrap">Challan No</th>
                  <th className="px-4 py-4 whitespace-nowrap">Invoice No</th>
                  <th className="px-4 py-4 whitespace-nowrap">Vehicle No</th>
                  <th className="px-4 py-4 cursor-pointer hover:text-indigo-500" onClick={() => requestSort('user')}>
                    User
                  </th>
                  <th className="px-4 py-4">Remarks</th>
                  {isAdmin && <th className="px-4 py-4 text-center">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-150 dark:divide-slate-800/60 text-gray-700 dark:text-slate-350">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 20 : 19} className="text-center py-10 text-gray-400">
                      No stock movements recorded.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((t) => {
                    const isChecked = selectedIds.includes(t.id);
                    const isFG = t.materialType === 'FG';
                    const hasBatches = t.type === 'Job Card' || t.isJobCard || (batchesByTxnId.get(t.id) || []).length > 0;
                    const isExpanded = expandedJobCardIds.has(t.id);

                    return (
                      <React.Fragment key={t.id}>
                        <tr
                          className={`transition-colors ${
                            isChecked
                              ? 'bg-indigo-50/60 dark:bg-indigo-950/20'
                              : isExpanded
                              ? 'bg-slate-50/80 dark:bg-slate-850/40 font-semibold'
                              : 'hover:bg-gray-50/50 dark:hover:bg-slate-850/20'
                          }`}
                        >
                          <td className="px-4 py-4 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggleSelectRow(t.id)}
                              className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                            />
                          </td>
                          <td className="px-4 py-4 font-mono font-bold text-gray-900 dark:text-white whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {hasBatches && (
                                <button
                                  type="button"
                                  onClick={() => toggleExpandJobCard(t.id)}
                                  className="p-1 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                                  title={isExpanded ? 'Hide Raw Materials' : 'Show Raw Materials Breakdown'}
                                >
                                  {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                                </button>
                              )}
                              <span>{t.id}</span>
                            </div>
                          </td>
                          <td className="px-4 py-4 whitespace-nowrap">{t.date}</td>
                          <td className="px-4 py-4 whitespace-nowrap text-xs text-gray-500 dark:text-slate-400 font-mono">
                            {formatDateTime(t.createdAt || t.created_at)}
                          </td>
                          <td className="px-4 py-4 font-semibold text-gray-800 dark:text-slate-200 whitespace-nowrap">{t.firm || '—'}</td>
                          <td className="px-4 py-4">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                isFG
                                  ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/60'
                                  : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60'
                              }`}
                            >
                              {isFG ? 'FG' : 'RM'}
                            </span>
                          </td>
                          <td className="px-4 py-4 text-gray-700 dark:text-slate-300 whitespace-nowrap">{t.category || '—'}</td>
                          {/* Phase 4 — Live name from master catalog; falls back to stored snapshot */}
                          <td className="px-4 py-4 font-bold text-gray-900 dark:text-white whitespace-nowrap">{masterMaterialMap[t.materialId]?.name || t.materialName || t.name}</td>
                          <td className="px-4 py-4 font-mono font-bold text-gray-800 dark:text-slate-200 whitespace-nowrap">
                            <div>{t.sku}</div>
                            {t.fgSku && t.fgSku !== t.sku && (
                              <div className="text-[10px] text-purple-600 dark:text-purple-400 font-semibold mt-0.5">
                                FG: {t.fgSku}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-4 font-black text-sm">{t.qty.toLocaleString()}</td>
                          <td className="px-4 py-4 whitespace-nowrap">
                            {t.type === 'Job Card' ? (
                              <button
                                type="button"
                                onClick={() => toggleExpandJobCard(t.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-indigo-100 hover:bg-indigo-200 dark:bg-indigo-950/65 dark:hover:bg-indigo-900/60 text-indigo-850 dark:text-indigo-400 cursor-pointer transition-colors"
                              >
                                <Layers size={12} className="text-indigo-600" />
                                <span>Job Card</span>
                                {hasBatches && (isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
                              </button>
                            ) : t.type === 'IN' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-teal-100 text-teal-850 dark:bg-teal-950/65 dark:text-teal-400">
                                <ArrowDownLeft size={12} className="text-teal-600" />
                                IN (Receive)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-850 dark:bg-rose-955/65 dark:text-rose-400">
                                <ArrowUpRight size={12} className="text-rose-600" />
                                OUT (Issue)
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-4 font-mono whitespace-nowrap">{t.ref || '—'}</td>
                          <td className="px-4 py-4 whitespace-nowrap">{t.partyName || '—'}</td>
                          <td className="px-4 py-4 whitespace-nowrap">{t.destination || '—'}</td>
                          <td className="px-4 py-4 font-mono whitespace-nowrap">{t.challanNo || '—'}</td>
                          <td className="px-4 py-4 font-mono whitespace-nowrap">{t.invoiceNo || '—'}</td>
                          <td className="px-4 py-4 font-mono whitespace-nowrap">{t.vehicleNo || '—'}</td>
                          <td className="px-4 py-4 font-semibold whitespace-nowrap">{t.user || '—'}</td>
                          <td className="px-4 py-4 min-w-[280px] max-w-[420px] whitespace-normal break-words" title={t.remarks}>
                            {t.remarks || '—'}
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-4 text-center whitespace-nowrap">
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  disabled={!canWrite}
                                  type="button"
                                  onClick={() => handleOpenEditModal(t)}
                                  title={!canWrite ? READ_ONLY_TOOLTIP : "Edit Transaction"}
                                  className="p-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-lg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <Edit3 size={15} />
                                </button>
                                <button
                                  disabled={!canWrite}
                                  type="button"
                                  onClick={() => handleDeleteTxn(t)}
                                  title={!canWrite ? READ_ONLY_TOOLTIP : "Delete Transaction"}
                                  className="p-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-600 dark:text-rose-400 rounded-lg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>

                        {/* Nested Sub-row Table if expanded */}
                        {hasBatches && isExpanded && renderJobCardSubRow(t, isAdmin ? 20 : 19)}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Card-based layout for mobile and tablet screens */}
        <div className="lg:hidden divide-y divide-gray-100 dark:divide-slate-800/60">
          {paginatedRows.length === 0 ? (
            <div className="p-8 text-center text-gray-400">No records found.</div>
          ) : activeTab === 'JOB CARD' ? (
            paginatedRows.map((row) => {
              const isChecked = selectedIds.includes(row.id);
              const isExpanded = expandedJobCardIds.has(row.id);
              const batches = row.batches || batchesByTxnId.get(row.id) || [];

              return (
                <div
                  key={row.id}
                  className={`p-5 space-y-3 transition-colors ${
                    isChecked ? 'bg-indigo-50/50 dark:bg-indigo-950/20' : 'hover:bg-gray-50/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => handleToggleSelectRow(row.id)}
                        className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                      <div>
                        <span className="font-mono font-bold text-gray-900 dark:text-white text-sm">{row.transactionId || row.id}</span>
                        <span className="text-[10px] text-gray-400 block mt-0.5">
                          {row.date} {row.createdAt ? `· Created: ${formatDateTime(row.createdAt)}` : ''}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/60">
                        FG Output
                      </span>
                    </div>
                  </div>
                  <div className="text-xs space-y-1">
                    <div className="flex justify-between">
                      <span className="text-gray-400">Firm:</span>
                      <span className="font-semibold text-gray-800 dark:text-slate-200">{row.firm || '—'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400">Finished Good:</span>
                      <span className="font-bold text-gray-900 dark:text-white text-right">{row.fgName || row.materialName} ({row.fgSku || row.sku})</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400">Output Qty:</span>
                      <span className="font-black text-gray-900 dark:text-white text-sm">{row.qty.toLocaleString()} {row.unit || 'Units'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400">Operator:</span>
                      <span className="font-semibold text-gray-800 dark:text-slate-200">{row.user || '—'}</span>
                    </div>
                  </div>

                  {/* Mobile Raw Material Accordion */}
                  <button
                    type="button"
                    onClick={() => toggleExpandJobCard(row.id)}
                    className="w-full mt-2 flex items-center justify-between p-2.5 rounded-xl bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-bold text-xs cursor-pointer hover:bg-indigo-100 transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      <Boxes size={14} />
                      <span>{batches.length} Raw Material{batches.length === 1 ? '' : 's'} Breakdown</span>
                    </span>
                    {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>

                  {isExpanded && (
                    <div className="pt-2">
                      <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50/60 dark:bg-slate-900/60 p-2">
                        <table className="w-full text-left text-[11px]">
                          <thead>
                            <tr className="border-b border-gray-200 dark:border-slate-800 text-gray-500 font-bold uppercase">
                              <th className="py-1 px-1.5">RM SKU</th>
                              <th className="py-1 px-1.5">Name</th>
                              <th className="py-1 px-1.5 text-center">Batch Qty</th>
                              <th className="py-1 px-1.5 text-center">Batches</th>
                              <th className="py-1 px-1.5 text-right">Consumed Qty</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-200/50 dark:divide-slate-800/50">
                            {batches.map((b, bIdx) => (
                              <tr key={b.id || bIdx}>
                                <td className="py-1.5 px-1.5 font-mono font-bold text-amber-600">{b.sku}</td>
                                <td className="py-1.5 px-1.5 text-gray-800 dark:text-slate-200">{b.materialName}</td>
                                <td className="py-1.5 px-1.5 text-center font-medium text-gray-700 dark:text-slate-300">
                                  {Number(b.batchQty != null ? b.batchQty : b.qty).toLocaleString()}
                                </td>
                                <td className="py-1.5 px-1.5 text-center text-gray-500">{b.numBatches || '—'}</td>
                                <td className="py-1.5 px-1.5 text-right font-black text-rose-600">
                                  {Number(b.qty).toLocaleString()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            paginatedRows.map((t) => {
              const isChecked = selectedIds.includes(t.id);
              const isFG = t.materialType === 'FG';
              const hasBatches = t.type === 'Job Card' || t.isJobCard || (batchesByTxnId.get(t.id) || []).length > 0;
              const isExpanded = expandedJobCardIds.has(t.id);
              const batches = batchesByTxnId.get(t.id) || [];

              return (
                <div
                  key={t.id}
                  className={`p-5 space-y-3 transition-colors ${
                    isChecked ? 'bg-indigo-50/50 dark:bg-indigo-950/20' : 'hover:bg-gray-50/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => handleToggleSelectRow(t.id)}
                        className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                      <div>
                        <span className="font-mono font-bold text-gray-900 dark:text-white text-sm">{t.id}</span>
                        <span className="text-[10px] text-gray-400 block mt-0.5">
                          {t.date} {(t.createdAt || t.created_at) ? `· Created: ${formatDateTime(t.createdAt || t.created_at)}` : ''}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                          isFG
                            ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/60'
                            : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60'
                        }`}
                      >
                        {isFG ? 'FG' : 'RM'}
                      </span>
                      {t.type === 'Job Card' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-100 text-indigo-850 dark:bg-indigo-950/65 dark:text-indigo-400">
                          <Layers size={11} className="text-indigo-600" />
                          Job Card
                        </span>
                      ) : t.type === 'IN' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-100 text-teal-850 dark:bg-teal-950/65 dark:text-teal-400">
                          <ArrowDownLeft size={11} className="text-teal-600" />
                          IN
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-850 dark:bg-rose-950/65 dark:text-rose-400">
                          <ArrowUpRight size={11} className="text-rose-600" />
                          OUT
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-xs space-y-1">
                    <div className="flex justify-between">
                      <span className="text-gray-400">Firm:</span>
                      <span className="font-semibold text-gray-800 dark:text-slate-200">{t.firm || '—'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400">Category:</span>
                      <span className="font-semibold text-gray-800 dark:text-slate-200">{t.category || '—'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400">Sub Category:</span>
                      <span className="font-bold text-gray-900 dark:text-white text-right">{/* Phase 4 */}{masterMaterialMap[t.materialId]?.name || t.materialName || t.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400">SKU:</span>
                      <span className="font-mono font-bold text-gray-800 dark:text-slate-200">
                        {t.sku} {t.fgSku && t.fgSku !== t.sku ? `(FG: ${t.fgSku})` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400">Quantity:</span>
                      <span className="font-black text-gray-900 dark:text-white text-sm">{t.qty.toLocaleString()}</span>
                    </div>
                  </div>

                  {hasBatches && (
                    <button
                      type="button"
                      onClick={() => toggleExpandJobCard(t.id)}
                      className="w-full mt-2 flex items-center justify-between p-2.5 rounded-xl bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-bold text-xs cursor-pointer hover:bg-indigo-100 transition-colors"
                    >
                      <span className="flex items-center gap-1.5">
                        <Boxes size={14} />
                        <span>{batches.length} Raw Material{batches.length === 1 ? '' : 's'} Breakdown</span>
                      </span>
                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                  )}

                  {hasBatches && isExpanded && (
                    <div className="pt-2">
                      <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50/60 dark:bg-slate-900/60 p-2">
                        <table className="w-full text-left text-[11px]">
                          <thead>
                            <tr className="border-b border-gray-200 dark:border-slate-800 text-gray-500 font-bold uppercase">
                              <th className="py-1 px-1.5">RM SKU</th>
                              <th className="py-1 px-1.5">Name</th>
                              <th className="py-1 px-1.5 text-right">Qty</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-200/50 dark:divide-slate-800/50">
                            {batches.map((b, bIdx) => (
                              <tr key={b.id || bIdx}>
                                <td className="py-1.5 px-1.5 font-mono font-bold text-amber-600">{b.sku}</td>
                                <td className="py-1.5 px-1.5 text-gray-800 dark:text-slate-200">{b.materialName}</td>
                                <td className="py-1.5 px-1.5 text-right font-black text-rose-600">{b.qty}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Pagination bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-6 py-4 bg-gray-50 dark:bg-slate-950 border-t border-gray-200 dark:border-slate-800 text-xs font-bold text-gray-550 dark:text-slate-400">
          <div className="flex flex-col sm:flex-row items-center gap-4">
            <div>
              Showing {filteredRows.length === 0 ? 0 : Math.min(filteredRows.length, (currentPage - 1) * pageSize + 1)}–
              {Math.min(filteredRows.length, currentPage * pageSize)} of {filteredRows.length} records
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] uppercase text-gray-400 tracking-wider">Rows per page:</span>
              <select
                value={pageSize}
                onChange={handlePageSizeChange}
                className="px-2 py-0.5 border border-gray-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900 text-gray-700 dark:text-slate-355 cursor-pointer focus:ring-1 focus:ring-indigo-500 font-normal"
              >
                <option value="6">6</option>
                <option value="12">12</option>
                <option value="25">25</option>
                <option value="50">50</option>
                <option value="100">100</option>
              </select>
            </div>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              {Array.from({ length: totalPages }).map((_, idx) => (
                <button
                  key={idx}
                  onClick={() => setCurrentPage(idx + 1)}
                  className={`w-7 h-7 rounded-lg transition-colors cursor-pointer flex items-center justify-center border text-[11px] ${
                    currentPage === idx + 1
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white dark:bg-slate-900 border-gray-200 dark:border-slate-800 text-gray-650 dark:text-slate-350 hover:bg-gray-50 dark:hover:bg-slate-850'
                  }`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* POPUP MODAL: Selected Items Statistics */}
      {isStatsModalOpen && selectedStats && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="relative bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-3xl w-full max-w-4xl shadow-2xl animate-scale-up flex flex-col max-h-[90vh] overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-gray-150 dark:border-slate-800 px-6 py-4 bg-gray-50/50 dark:bg-slate-950/50">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">
                  <BarChart2 size={20} />
                </div>
                <div>
                  <h3 className="text-base font-black text-gray-900 dark:text-white">
                    Selected Items Statistics
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-slate-400">
                    Summary metrics for {selectedStats.totalCount} selected transaction record(s)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsStatsModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-white p-1 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1">
              {/* Top Summary Cards Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-4 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/50">
                  <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider block mb-1">
                    Total Records
                  </span>
                  <span className="text-2xl font-black text-indigo-900 dark:text-indigo-100">
                    {selectedStats.totalCount}
                  </span>
                </div>

                <div className="p-4 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/50">
                  <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block mb-1">
                    Total Quantity
                  </span>
                  <span className="text-2xl font-black text-emerald-900 dark:text-emerald-100">
                    {selectedStats.totalQty.toLocaleString()}
                  </span>
                </div>

                <div className="p-4 rounded-2xl bg-sky-50/60 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900/50">
                  <span className="text-[10px] font-bold text-sky-600 dark:text-sky-400 uppercase tracking-wider block mb-1">
                    Distinct SKUs
                  </span>
                  <span className="text-2xl font-black text-sky-900 dark:text-sky-100">
                    {selectedStats.materialSummary.length}
                  </span>
                </div>

                <div className="p-4 rounded-2xl bg-purple-50/60 dark:bg-purple-950/30 border border-purple-100 dark:border-purple-900/50">
                  <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400 uppercase tracking-wider block mb-1">
                    Date Range
                  </span>
                  <span className="text-xs font-bold text-purple-900 dark:text-purple-100 block">
                    {selectedStats.minDate === selectedStats.maxDate
                      ? selectedStats.minDate
                      : `${selectedStats.minDate} → ${selectedStats.maxDate}`}
                  </span>
                </div>
              </div>

              {/* Material Type & Movement Breakdown Badges */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Material Type Breakdown */}
                <div className="bg-gray-50 dark:bg-slate-955/50 border border-gray-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
                  <span className="text-xs font-bold text-gray-500 dark:text-slate-400 uppercase tracking-wider block">
                    Material Type Breakdown
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xs">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        RM
                      </span>
                      <span className="text-xs font-black text-gray-900 dark:text-white">
                        {selectedStats.matTypeMap?.RM?.count || 0} items ({(selectedStats.matTypeMap?.RM?.qty || 0).toLocaleString()} units)
                      </span>
                    </div>
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xs">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300">
                        FG
                      </span>
                      <span className="text-xs font-black text-gray-900 dark:text-white">
                        {selectedStats.matTypeMap?.FG?.count || 0} items ({(selectedStats.matTypeMap?.FG?.qty || 0).toLocaleString()} units)
                      </span>
                    </div>
                  </div>
                </div>

                {/* Movement Type Breakdown */}
                <div className="bg-gray-50 dark:bg-slate-955/50 border border-gray-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
                  <span className="text-xs font-bold text-gray-500 dark:text-slate-400 uppercase tracking-wider block">
                    Movement Type Breakdown
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {Object.entries(selectedStats.typeMap).map(([type, data]) => (
                      <div
                        key={type}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xs text-xs"
                      >
                        <span className="font-bold text-gray-900 dark:text-white">{type}:</span>
                        <span className="font-black text-indigo-600 dark:text-indigo-400">
                          {data.count} ({data.qty.toLocaleString()})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Bar Chart Visualizations */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Chart 1: Quantity by Material */}
                <div className="bg-gray-50 dark:bg-slate-955/50 border border-gray-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                  <span className="text-xs font-bold text-gray-700 dark:text-slate-300 uppercase tracking-wider block">
                    Material Quantity Volume
                  </span>
                  <div className="h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={selectedStats.materialSummary.slice(0, 6).map((m) => ({
                          name: m.name.length > 12 ? m.name.slice(0, 12) + '…' : m.name,
                          fullName: m.name,
                          qty: m.qty,
                        }))}
                        margin={{ top: 10, right: 10, left: -20, bottom: 20 }}
                      >
                        <XAxis
                          dataKey="name"
                          tick={{ fontSize: 10, fill: '#64748b' }}
                          interval={0}
                          angle={-15}
                          textAnchor="end"
                        />
                        <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                        <Tooltip
                          formatter={(val) => [val.toLocaleString() + ' units', 'Quantity']}
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '12px',
                            color: '#fff',
                            fontSize: '12px',
                          }}
                        />
                        <Bar dataKey="qty" radius={[6, 6, 0, 0]}>
                          {selectedStats.materialSummary.slice(0, 6).map((entry, index) => {
                            const colors = ['#6366f1', '#0d9488', '#a855f7', '#eab308', '#ef4444', '#3b82f6'];
                            return <Cell key={`cell-${index}`} fill={colors[index % colors.length]} />;
                          })}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Chart 2: Quantity by Movement Type */}
                <div className="bg-gray-50 dark:bg-slate-955/50 border border-gray-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                  <span className="text-xs font-bold text-gray-700 dark:text-slate-300 uppercase tracking-wider block">
                    Volume by Movement Type
                  </span>
                  <div className="h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={Object.entries(selectedStats.typeMap).map(([type, data]) => ({
                          type,
                          qty: data.qty,
                        }))}
                        margin={{ top: 10, right: 10, left: -20, bottom: 20 }}
                      >
                        <XAxis dataKey="type" tick={{ fontSize: 11, fill: '#64748b' }} />
                        <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                        <Tooltip
                          formatter={(val) => [val.toLocaleString() + ' units', 'Quantity']}
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '12px',
                            color: '#fff',
                            fontSize: '12px',
                          }}
                        />
                        <Bar dataKey="qty" radius={[6, 6, 0, 0]}>
                          {Object.entries(selectedStats.typeMap).map(([type], index) => {
                            const typeColors = {
                              IN: '#0d9488',
                              OUT: '#e11d48',
                              'Job Card': '#8b5cf6',
                            };
                            return <Cell key={`cell-type-${index}`} fill={typeColors[type] || '#6366f1'} />;
                          })}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Material Breakdown Table */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-gray-500 dark:text-slate-400 uppercase tracking-wider block">
                  Material Quantities Summary
                </span>
                <div className="overflow-x-auto border border-gray-200 dark:border-slate-800 rounded-2xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-gray-50 dark:bg-slate-955 border-b border-gray-200 dark:border-slate-800 text-gray-500 dark:text-slate-400 font-bold uppercase">
                        <th className="px-4 py-3">SKU</th>
                        <th className="px-4 py-3">Sub Category</th>
                        <th className="px-4 py-3 text-center">Txn Count</th>
                        <th className="px-4 py-3 text-right">Total Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 dark:divide-slate-800">
                      {selectedStats.materialSummary.map((m) => (
                        <tr key={m.sku + m.name} className="hover:bg-gray-50/50 dark:hover:bg-slate-850/20">
                          <td className="px-4 py-2.5 font-mono font-bold text-gray-900 dark:text-white">
                            {m.sku}
                          </td>
                          <td className="px-4 py-2.5 font-bold text-gray-900 dark:text-white">
                            {m.name}
                          </td>
                          <td className="px-4 py-2.5 text-center font-medium text-gray-600 dark:text-slate-400">
                            {m.count}
                          </td>
                          <td className="px-4 py-2.5 text-right font-black text-indigo-600 dark:text-indigo-400">
                            {m.qty.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Firm Distribution */}
              {selectedStats.firmSummary.length > 0 && (
                <div className="space-y-2">
                  <span className="text-xs font-bold text-gray-500 dark:text-slate-400 uppercase tracking-wider block">
                    Firm Distribution
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {selectedStats.firmSummary.map((f) => (
                      <div
                        key={f.firm}
                        className="flex items-center justify-between p-3 rounded-xl bg-gray-50 dark:bg-slate-955 border border-gray-200 dark:border-slate-800 text-xs"
                      >
                        <span className="font-bold text-gray-800 dark:text-slate-200">
                          {f.firm}
                        </span>
                        <span className="font-black text-indigo-600 dark:text-indigo-400">
                          {f.count} items ({f.qty.toLocaleString()} units)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end border-t border-gray-150 dark:border-slate-800 px-6 py-3 bg-gray-50/50 dark:bg-slate-950/50">
              <button
                type="button"
                onClick={() => setIsStatsModalOpen(false)}
                className="px-5 py-2 bg-gray-200 dark:bg-slate-800 hover:bg-gray-300 dark:hover:bg-slate-700 text-gray-800 dark:text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Transaction Modal */}
      {editingTxn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-3xl p-6 md:p-8 max-w-xl w-full shadow-2xl space-y-6">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-gray-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl">
                  <Edit3 size={20} />
                </div>
                <div>
                  <h3 className="text-base font-black text-gray-900 dark:text-white">
                    Edit Stock Transaction
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-slate-400 font-medium">
                    ID: <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{editFormData.id}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingTxn(null)}
                className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 rounded-xl hover:bg-gray-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Transaction Date */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 dark:text-slate-300">
                    Transaction Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={editFormData.date}
                    onChange={(e) => setEditFormData({ ...editFormData, date: e.target.value })}
                    required
                    className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs font-semibold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>

                {/* Transaction Type */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 dark:text-slate-300">
                    Transaction Type <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={editFormData.type}
                    onChange={(e) => setEditFormData({ ...editFormData, type: e.target.value })}
                    required
                    className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs font-semibold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden cursor-pointer"
                  >
                    <option value="IN">IN (Receive Stock)</option>
                    <option value="OUT">OUT (Issue Stock)</option>
                    <option value="Job Card">Job Card</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Firm */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 dark:text-slate-300">
                    Firm / Division
                  </label>
                  <select
                    value={editFormData.firm}
                    onChange={(e) => setEditFormData({ ...editFormData, firm: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs font-semibold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden cursor-pointer"
                  >
                    <option value="">Select Firm...</option>
                    {uniqueFirms.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Quantity */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 dark:text-slate-300">
                    Quantity <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editFormData.qty}
                    onChange={(e) => setEditFormData({ ...editFormData, qty: Number(e.target.value) })}
                    required
                    className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs font-bold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* SKU Code */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 dark:text-slate-300">
                    SKU Code <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={editFormData.sku}
                    onChange={(e) => setEditFormData({ ...editFormData, sku: e.target.value })}
                    required
                    className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs font-semibold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>

                {/* Material Name */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 dark:text-slate-300">
                    Sub Category <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={editFormData.name}
                    onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                    required
                    className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs font-semibold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Reference Number */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 dark:text-slate-300">
                    Reference # (PO/WO/GRN)
                  </label>
                  <input
                    type="text"
                    value={editFormData.ref}
                    onChange={(e) => setEditFormData({ ...editFormData, ref: e.target.value })}
                    placeholder="e.g. PO-1002"
                    className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs font-semibold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>

                {/* Operator Name */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 dark:text-slate-300">
                    Operator / User
                  </label>
                  <input
                    type="text"
                    value={editFormData.user}
                    onChange={(e) => setEditFormData({ ...editFormData, user: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs font-semibold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>
              </div>

              {/* Remarks */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-gray-700 dark:text-slate-300">
                  Remarks
                </label>
                <textarea
                  rows={2}
                  value={editFormData.remarks}
                  onChange={(e) => setEditFormData({ ...editFormData, remarks: e.target.value })}
                  placeholder="Notes about this edit..."
                  className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingTxn(null)}
                  className="px-4 py-2.5 rounded-xl border border-gray-200 dark:border-slate-800 text-xs font-bold text-gray-600 dark:text-slate-400 hover:bg-gray-50 dark:hover:bg-slate-850 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!canWrite || isUpdating}
                  title={!canWrite ? READ_ONLY_TOOLTIP : undefined}
                  className="flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md cursor-pointer disabled:opacity-60 transition-all disabled:cursor-not-allowed"
                >
                  {isUpdating ? "Saving..." : "Update Transaction"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Floating Bulk Action Bar on multiple selection */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-gray-900/95 dark:bg-slate-800/95 text-white px-5 py-3 rounded-2xl shadow-2xl backdrop-blur-md border border-gray-700/60 flex items-center gap-3 animate-in slide-in-from-bottom-5 duration-200">
          <div className="flex items-center gap-2 pr-2 border-r border-gray-700 text-xs font-semibold">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>
            <span>{selectedIds.length} selected</span>
          </div>

          <button
            type="button"
            onClick={() => setIsStatsModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
          >
            <BarChart2 size={14} />
            <span>Stats</span>
          </button>

          <button
            title={!canWrite ? READ_ONLY_TOOLTIP : undefined}
            type="button"
            onClick={handleBulkDelete}
            disabled={!canWrite || isBulkDeleting}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white rounded-xl text-xs font-bold transition-all shadow-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Trash2 size={14} />
            <span>{isBulkDeleting ? 'Deleting...' : `Delete (${selectedIds.length})`}</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="p-1 hover:bg-gray-800 rounded-lg text-gray-400 hover:text-white transition-colors cursor-pointer"
            title="Clear Selection"
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
