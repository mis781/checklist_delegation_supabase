import { useState, useEffect, useCallback, useRef } from "react";

/**
 * Reusable hook for server-side paginated, filtered, and debounced-search tables.
 * Handles race conditions (stale responses are discarded) and event-driven refresh.
 *
 * @param {Object} options
 * @param {Function} options.fetcher - async ({ page, pageSize, from, to, search, filters }) => { data, count }
 * @param {number} [options.initialPageSize=25]
 * @param {Object} [options.initialFilters={}]
 * @param {number} [options.debounceMs=300]
 * @param {boolean} [options.enabled=true]
 */
export function useServerTable({
  fetcher,
  initialPageSize = 25,
  initialFilters = {},
  debounceMs = 300,
  enabled = true,
}) {
  const [data, setData] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filters, setFilters] = useState(initialFilters);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const requestIdRef = useRef(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [search, debounceMs]);

  const load = useCallback(async () => {
    if (!enabled) return;
    const currentRequestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);

    try {
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      const result = await fetcherRef.current({
        page,
        pageSize,
        from,
        to,
        search: debouncedSearch.trim(),
        filters,
      });

      // Race condition guard: ignore stale responses
      if (currentRequestId !== requestIdRef.current) return;

      setData(Array.isArray(result?.data) ? result.data : []);
      setTotalCount(typeof result?.count === "number" ? result.count : 0);
    } catch (err) {
      if (currentRequestId !== requestIdRef.current) return;
      setError(err);
    } finally {
      if (currentRequestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [enabled, page, pageSize, debouncedSearch, filters]);

  useEffect(() => {
    load();
  }, [load]);

  const updateFilter = useCallback((key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(initialFilters);
    setSearch("");
    setDebouncedSearch("");
    setPage(1);
  }, [initialFilters]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return {
    data,
    totalCount,
    page,
    setPage,
    pageSize,
    setPageSize: useCallback((size) => {
      setPageSize(size);
      setPage(1);
    }, []),
    totalPages,
    search,
    setSearch,
    debouncedSearch,
    filters,
    setFilters,
    updateFilter,
    resetFilters,
    loading,
    error,
    refresh: load,
  };
}

export default useServerTable;
