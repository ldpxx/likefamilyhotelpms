import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getDocs,
  limit,
  query,
  startAfter,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';

export interface CursorPageResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  isEmpty: boolean;
  goNext: () => void;
  goPrev: () => void;
  goFirst: () => void;
  setPageSize: (size: number) => void;
  refresh: () => void;
  invalidateCache: () => void;
}

interface CachedPage<T> {
  items: T[];
  hasMore: boolean;
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
}

export function useFirestoreCursorPagination<T>(params: {
  enabled?: boolean;
  filterHash: string;
  defaultPageSize?: number;
  buildBaseQuery: () => Query<DocumentData>;
  mapDoc: (snap: QueryDocumentSnapshot<DocumentData>) => T;
}): CursorPageResult<T> {
  const {
    enabled = true,
    filterHash,
    defaultPageSize = 25,
    buildBaseQuery,
    mapDoc,
  } = params;

  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeRaw] = useState(defaultPageSize);
  const [items, setItems] = useState<T[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Cursor stack: index 0 = null (page 1), index k = lastDoc of page k
  const cursorsRef = useRef<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const cacheRef = useRef<Map<string, CachedPage<T>>>(new Map());
  const buildBaseQueryRef = useRef(buildBaseQuery);
  buildBaseQueryRef.current = buildBaseQuery;
  const mapDocRef = useRef(mapDoc);
  mapDocRef.current = mapDoc;

  // Reset to page 1 when filterHash or pageSize changes
  useEffect(() => {
    setPage(1);
    cursorsRef.current = [null];
  }, [filterHash, pageSize]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const cacheKey = `${filterHash}|ps:${pageSize}|p:${page}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached && refreshTick === 0) {
      setItems(cached.items);
      setHasMore(cached.hasMore);
      setError(null);
      setLoading(false);
      if (cached.lastDoc) {
        cursorsRef.current[page] = cached.lastDoc;
      }
      return;
    }

    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const baseQ = buildBaseQueryRef.current();
        const cursor = page > 1 ? cursorsRef.current[page - 1] || null : null;
        const pagedQ = cursor
          ? query(baseQ, startAfter(cursor), limit(pageSize + 1))
          : query(baseQ, limit(pageSize + 1));

        const snap = await getDocs(pagedQ);
        if (cancelled) return;

        const docs = snap.docs;
        const nextHasMore = docs.length > pageSize;
        const pageDocs = nextHasMore ? docs.slice(0, pageSize) : docs;
        const mapped = pageDocs.map((d) => mapDocRef.current(d));
        const lastDoc = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null;

        if (lastDoc) {
          cursorsRef.current[page] = lastDoc;
        }
        cacheRef.current.set(cacheKey, {
          items: mapped,
          hasMore: nextHasMore,
          lastDoc,
        });

        setItems(mapped);
        setHasMore(nextHasMore);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Lỗi tải dữ liệu phân trang';
        if (msg.toLowerCase().includes('index')) {
          setError('Truy vấn cần bổ sung Composite Index trong Firestore.');
        } else {
          setError(msg);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [enabled, filterHash, pageSize, page, refreshTick]);

  const goNext = useCallback(() => {
    if (loading || !hasMore) return;
    setPage((p) => p + 1);
  }, [loading, hasMore]);

  const goPrev = useCallback(() => {
    if (loading || page <= 1) return;
    setPage((p) => Math.max(1, p - 1));
  }, [loading, page]);

  const goFirst = useCallback(() => {
    setPage(1);
  }, []);

  const setPageSize = useCallback((size: number) => {
    setPageSizeRaw(size);
    setPage(1);
    cursorsRef.current = [null];
  }, []);

  const invalidateCache = useCallback(() => {
    cacheRef.current.clear();
    cursorsRef.current = [null];
  }, []);

  const refresh = useCallback(() => {
    cacheRef.current.clear();
    cursorsRef.current = [null];
    setPage(1);
    setRefreshTick((t) => t + 1);
  }, []);

  return {
    items,
    page,
    pageSize,
    hasMore,
    loading,
    error,
    isEmpty: !loading && !error && items.length === 0,
    goNext,
    goPrev,
    goFirst,
    setPageSize,
    refresh,
    invalidateCache,
  };
}
