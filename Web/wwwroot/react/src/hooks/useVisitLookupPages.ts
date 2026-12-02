import { useCallback, useEffect, useRef, useState } from "react";

export const VISIT_LOOKUP_PAGE_SIZE = 10;

export type VisitLookupSnapshot<T> = {
  items: T[];
  page: number;
  hasMore: boolean;
};

type LookupPage<T> = { items: T[]; total?: number; rowCount: number };
type LookupRequest = "first" | "more";

function emptySnapshot<T>(): VisitLookupSnapshot<T> {
  return { items: [], page: 0, hasMore: false };
}

// Keeps the request and its cursor together so stale responses cannot change the active list.
export function useVisitLookupPages<T>(
  fetchPage: (key: string, page: number, signal: AbortSignal) => Promise<LookupPage<T>>,
  onPage: (key: string, snapshot: VisitLookupSnapshot<T>) => void,
  onError: (error: unknown) => void,
) {
  const [snapshot, setSnapshot] = useState(emptySnapshot<T>);
  const [pending, setPending] = useState<LookupRequest | null>(null);
  const [failed, setFailed] = useState(false);
  const lookup = useRef({
    key: "",
    snapshot,
    request: null as AbortController | null,
    failed: false,
  });

  useEffect(() => () => {
    lookup.current.request?.abort();
  }, []);

  const reset = useCallback((key = "", cached = emptySnapshot<T>()) => {
    lookup.current.request?.abort();
    lookup.current = { key, snapshot: cached, request: null, failed: false };
    setSnapshot(cached);
    setPending(null);
    setFailed(false);
  }, []);

  const load = useCallback(async (kind: LookupRequest, retry = false) => {
    const current = lookup.current;
    const previous = current.snapshot;
    if (!current.key || current.request) return;
    if (kind === "first" ? previous.page !== 0 : !previous.hasMore || (current.failed && !retry)) return;

    const controller = new AbortController();
    current.request = controller;
    setPending(kind);
    const page = previous.page + 1;
    const isCurrent = () => lookup.current === current && !controller.signal.aborted;

    try {
      const result = await fetchPage(current.key, page, controller.signal);
      if (!isCurrent()) return;

      const hasMore = result.items.length > 0 && (
        typeof result.total === "number" && Number.isFinite(result.total)
          ? page * VISIT_LOOKUP_PAGE_SIZE < result.total
          : result.rowCount >= VISIT_LOOKUP_PAGE_SIZE
      );
      const next = { items: [...previous.items, ...result.items], page, hasMore };
      current.snapshot = next;
      current.failed = false;
      setSnapshot(next);
      setFailed(false);
      onPage(current.key, next);
    } catch (error) {
      if (!isCurrent()) return;
      current.failed = kind === "more";
      setFailed(current.failed);
      onError(error);
    } finally {
      if (isCurrent()) {
        current.request = null;
        setPending(null);
      }
    }
  }, [fetchPage, onError, onPage]);

  return { snapshot, pending, failed, reset, load };
}
