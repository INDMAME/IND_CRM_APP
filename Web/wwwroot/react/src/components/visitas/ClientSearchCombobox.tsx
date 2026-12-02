import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import FloatingList from "../commons/FloatingList.tsx";
import Spinner from "../commons/Spinner.tsx";
import { ChevronDownSvg, ChevronUpSvg } from "../commons/chevrons.tsx";
import { fetchJson } from "../../services/apiService.ts";
import { handleComboboxKeyDown } from "../../hooks/useComboboxKeyboard.ts";
import { useFloatingPagination } from "../../hooks/useFloatingPagination.ts";
import { useVisitLookupPages, VISIT_LOOKUP_PAGE_SIZE, type VisitLookupSnapshot } from "../../hooks/useVisitLookupPages.ts";
import { useOutsideClick } from "../../hooks/useOutsideClick.ts";
import { classNames } from "../../utils/classNames.ts";
import { indFormat, indT } from "../../utils/indI18n.ts";
import { mapAccountItem } from "../../utils/visitasMapping.ts";
import { getClientCache, setClientCache } from "../../utils/visitasStorage.ts";

export type ClientOption = {
  value: string;
  text: string;
  cargo?: string;
  empresa?: string;
};

type Variant = "default" | "compact";

type ClientSearchComboboxProps = {
  value: ClientOption | null;
  onSelected: (value: ClientOption | null) => void;
  label?: string;
  placeholder?: string;
  variant?: Variant;
  showLabel?: boolean;
  idBase?: string;
  clearOnNull?: boolean;
  portalClassName?: string;
  panelClassName?: string;
};

// Reads a page using the original submitted search term.
async function fetchAccounts(term: string, page: number, signal: AbortSignal) {
  const url = `/Visitas/GetAccountsForDropdown?term=${encodeURIComponent(term)}&page=${page}&pageSize=${VISIT_LOOKUP_PAGE_SIZE}`;
  const data = await fetchJson<{ total?: number; items?: unknown[] }>(url, { signal });
  const rows = data.items ?? [];
  const items = rows.flatMap((item) => {
    const mapped = mapAccountItem(item);
    return mapped ? [mapped] : [];
  });
  return { items, total: data.total, rowCount: rows.length };
}

// Reusable client search combobox for visitas pages.
const ClientSearchCombobox = ({
  value,
  onSelected,
  label,
  placeholder,
  variant = "default",
  showLabel,
  idBase,
  clearOnNull,
  portalClassName,
  panelClassName,
}: ClientSearchComboboxProps) => {
  const isCompact = variant === "compact";
  const resolvedLabel = label || indT("History_Filter_Client", "Account");
  const resolvedPlaceholder = placeholder || resolvedLabel;
  const shouldShowLabel = showLabel ?? !isCompact;
  const shouldClearOnNull = clearOnNull ?? isCompact;
  const minChars = 4;

  const [query, setQuery] = useState("");
  const [fetchedQuery, setFetchedQuery] = useState("");
  const [status, setStatus] = useState(() => indFormat("Visits_Create_MinChars", "Type at least {0} characters.", minChars));
  const [selected, setSelected] = useState<ClientOption | null>(value);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [showNotFoundState, setShowNotFoundState] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useOutsideClick([containerRef, panelRef], () => {
    setShowNotFoundState(false);
    setOpen(false);
  });

  useEffect(() => {
    if (!value) {
      if (shouldClearOnNull) {
        setSelected(null);
        setQuery("");
        setShowNotFoundState(false);
      }
      return;
    }
    setSelected(value);
    setQuery(value.text || "");
    setShowNotFoundState(false);
  }, [value, shouldClearOnNull]);

  const showFirstPage = useCallback((term: string, items: ClientOption[], cached: boolean) => {
    setActiveIndex(0);
    setFetchedQuery(term.trim().toLowerCase());
    setShowNotFoundState(items.length === 0);
    if (items.length === 0) {
      setSelected(null);
      setQuery("");
      onSelected(null);
      setStatus(indT("Common_NotFound", "Not found"));
    } else {
      setStatus(cached
        ? indFormat("Visits_Create_ClientCountCache", "{0} clients (cache)", items.length)
        : indFormat("Visits_Create_ClientCount", "{0} clients", items.length));
    }
    setOpen(true);
  }, [onSelected]);

  const onPage = useCallback((term: string, snapshot: VisitLookupSnapshot<ClientOption>) => {
    if (snapshot.page !== 1) return;
    setClientCache(term.trim().toLowerCase(), snapshot);
    showFirstPage(term, snapshot.items, false);
  }, [showFirstPage]);
  const onError = useCallback((error: unknown) => {
    const timedOut = error instanceof Error && error.message.toLowerCase().includes("timeout");
    setStatus(timedOut
      ? indT("Visits_Create_SearchTimeout", "The search took too long. Type more characters to narrow down.")
      : indT("Visits_Create_LoadClientsError", "Failed to load clients."));
  }, []);
  const { snapshot, pending, failed, reset, load } = useVisitLookupPages(fetchAccounts, onPage, onError);
  const options = snapshot.items;
  const loading = pending === "first";
  const loadingMore = pending === "more";
  const loadMore = useCallback(() => { void load("more"); }, [load]);
  useFloatingPagination(panelRef, listRef, open && snapshot.hasMore && !pending && !failed, loadMore);

  const search = (term: string) => {
    const cached = getClientCache(term.toLowerCase()) as VisitLookupSnapshot<ClientOption> | null;
    reset(term, cached ?? undefined);
    if (cached) {
      showFirstPage(term, cached.items, true);
      return;
    }
    setOpen(false);
    setStatus(indT("Visits_Create_Searching", "Searching..."));
    void load("first");
  };

  const filtered = useMemo(() => {
    if (!query.trim()) return options;
    const q = query.trim().toLowerCase();
    if (fetchedQuery && q !== fetchedQuery) return options;
    const match = options.filter((o) => o.text.toLowerCase().includes(q));
    return match.length > 0 ? match : options;
  }, [options, query, fetchedQuery]);
  const resolvedActiveIndex =
    filtered.length > 0 ? Math.min(Math.max(activeIndex, 0), filtered.length - 1) : 0;

  const selectOption = (opt: ClientOption) => {
    setSelected(opt);
    setQuery(opt.text);
    setShowNotFoundState(false);
    setOpen(false);
    onSelected(opt);
  };

  const requestSearchOrOpen = () => {
    if (loading) return;
    const trimmed = query.trim();
    if (trimmed.length < minChars) {
      reset();
      setShowNotFoundState(false);
      setStatus(indFormat("Visits_Create_MinChars", "Type at least {0} characters.", minChars));
      setOpen(true);
      return;
    }

    const qKey = trimmed.toLowerCase();
    const isSelectionDisplay = !!selected && query === (selected.text || "");
    const shouldSearch = !isSelectionDisplay && qKey !== fetchedQuery;

    if (shouldSearch) {
      search(trimmed);
      return;
    }

    setOpen(true);
  };

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    handleComboboxKeyDown(ev, {
      isOpen: open,
      setOpen,
      optionCount: filtered.length,
      setActiveIndex,
      requireOpenForArrows: true,
      onEnterWhenOpen: () => {
        if (filtered.length < 1) {
          return;
        }
        selectOption(filtered[resolvedActiveIndex] ?? filtered[0]);
      },
      onEnterWhenClosed: requestSearchOrOpen,
    });
  };

  const queryKey = query.trim().toLowerCase();
  const isSelectionDisplay = !!selected && query === (selected.text || "");
  const showSearchIcon =
    !pending && !isSelectionDisplay && queryKey.length >= minChars && (fetchedQuery === "" || queryKey !== fetchedQuery);

  const wrapperClass = isCompact ? "space-y-1 history-client-combobox" : "space-y-2";
  const labelClass = "form-label font-semibold";
  const containerClass = isCompact
    ? "relative w-full rounded-[var(--radius-xl)] bg-white text-left focus-within:border-primary focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-white sm:text-sm"
    : "relative w-full cursor-default rounded-[var(--radius-xl)] border-slate-300 bg-white text-left shadow-xs focus-within:border-primary focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-0 sm:text-sm";
  const inputClass = isCompact
    ? "w-full rounded-[var(--radius-xl)] border border-slate-200 px-3 py-2 pr-24 text-sm sm:text-base leading-5 text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-primary focus:border-primary"
    : "w-full rounded-[var(--radius-xl)] border border-slate-200 px-3 py-2 pr-24 text-sm sm:text-base leading-5 text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-primary focus:border-primary";
  const emptyTextClass = isCompact ? "px-4 py-2 text-sm text-slate-500" : "px-4 py-2 text-sm text-slate-500";
  const optionClass = isCompact
    ? "relative flex w-full cursor-default select-none items-start py-2 px-3 text-left text-sm"
    : "relative flex w-full cursor-default select-none items-start py-2 px-3 text-left text-sm";
  const optionTextClass = isCompact ? "block truncate uppercase text-[13px]" : "block truncate uppercase text-[13px]";
  const optionSubTextClass = isCompact ? "block truncate uppercase text-[11px] text-slate-600" : "block truncate uppercase text-[11px] text-slate-600";
  const optionSubTextSecondaryClass = isCompact
    ? "block truncate uppercase text-[11px] text-slate-500"
    : "block truncate uppercase text-[11px] text-slate-500";
  const statusClass = isCompact ? "text-xs text-slate-500 tech-info" : "text-xs text-slate-500 tech-info";
  const searchIconSize = isCompact ? "h-5 w-5" : "h-5 w-5";
  const chevronIconSize = isCompact ? "h-5 w-5" : "h-5 w-5";

  const safeIdBase = idBase || (isCompact ? "history-client" : "client");
  const listId = `${safeIdBase}-options`;
  const activeId =
    open && filtered[resolvedActiveIndex]
      ? `${safeIdBase}-opt-${filtered[resolvedActiveIndex].value}`
      : undefined;

  return (
    <div className={wrapperClass} ref={containerRef}>
      {shouldShowLabel && <label className={labelClass}>{resolvedLabel}</label>}
      <div className="relative">
        <div ref={boxRef} className={containerClass}>
          <input
            className={inputClass}
            value={query}
            onChange={(event) => {
              const val = event.target.value;
              setActiveIndex(0);
              setQuery(val);
              setShowNotFoundState(false);
              if (selected && val !== (selected.text || "")) {
                setSelected(null);
                onSelected?.(null);
              }
              reset();
              setFetchedQuery("");
              setStatus(
                val.trim().length < minChars
                  ? indFormat("Visits_Create_MinChars", "Type at least {0} characters.", minChars)
                  : indT("Visits_Create_PressSearchHint", "Press search, Enter or ArrowDown to search.")
              );
              setOpen(false);
            }}
            onKeyDown={handleKeyDown}
            placeholder={resolvedPlaceholder}
            aria-label={resolvedLabel}
            readOnly={loading}
            aria-busy={loading || loadingMore}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={activeId}
          />

          <div className="absolute inset-y-0 right-0 flex items-center gap-1 pr-2">
            {pending && (
              <span className="flex items-center px-2" aria-hidden="true">
                {isCompact ? <Spinner size="h-4 w-4" /> : <Spinner />}
              </span>
            )}

            {showSearchIcon && (
              <button
                type="button"
                className="flex items-center p-1.5 text-slate-400 hover:text-slate-500"
                onClick={requestSearchOrOpen}
                aria-label={indT("Visits_Create_SearchClient", "Search account")}
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={searchIconSize}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="m15.75 15.75-2.489-2.489m0 0a3.375 3.375 0 1 0-4.773-4.773 3.375 3.375 0 0 0 4.774 4.774ZM21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                </svg>
              </button>
            )}

            <button
              type="button"
              className="flex items-center p-1.5 text-slate-500 hover:text-slate-600"
              onClick={() => {
                if (loading) return;
                if (open) {
                  setOpen(false);
                  return;
                }
                requestSearchOrOpen();
              }}
              disabled={loading}
              aria-label={
                open
                  ? indT("Visits_Create_HideClientOptions", "Hide client options")
                  : indT("Visits_Create_ShowClientOptions", "Show client options")
              }
            >
              {open ? <ChevronUpSvg className={chevronIconSize} /> : <ChevronDownSvg className={chevronIconSize} />}
            </button>
          </div>
        </div>
      <FloatingList
        anchorRef={boxRef}
        scrollPanelRef={panelRef}
        open={open}
        zIndex={400000}
        maxHeightClass="max-h-72"
        role="listbox"
        roundedClass="rounded-[var(--radius-xl)]"
        portalClassName={portalClassName}
        panelClassName={panelClassName}
      >
          <div ref={listRef} id={listId}>
            {options.length === 0 && (
              <div className={emptyTextClass}>
                {showNotFoundState
                  ? indT("Common_NotFound", "Not found")
                  : query.trim().length < minChars
                  ? indFormat("Visits_Create_MinChars", "Type at least {0} characters.", minChars)
                  : indT("Visits_Create_NoResults", "No results")}
              </div>
            )}
            {!loading && options.length > 0 && filtered.length === 0 && (
              <div className={emptyTextClass}>{indT("Visits_Create_NoMatches", "No matches")}</div>
            )}
            {!loading &&
              filtered.map((opt, idx) => {
                const isActive = idx === resolvedActiveIndex;
                const sel = selected?.value === opt.value;
                return (
                  <button
                    type="button"
                    key={opt.value}
                    id={`${safeIdBase}-opt-${opt.value}`}
                    role="option"
                    aria-selected={sel}
                    className={classNames(
                      optionClass,
                      isActive ? "bg-primary text-white" : sel ? "bg-primary/10 text-primary" : isCompact ? "text-slate-700" : "text-slate-900"
                    )}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => selectOption(opt)}
                  >
                    <div className="flex flex-col space-y-0.5">
                      <span className={classNames(optionTextClass, sel ? "font-semibold" : "font-normal")}>
                        {opt.text}
                      </span>
                      {isCompact ? (
                        <>
                          {opt.cargo && <span className={optionSubTextClass}>{opt.cargo}</span>}
                          {opt.empresa && <span className={optionSubTextSecondaryClass}>{opt.empresa}</span>}
                        </>
                      ) : (
                        <>
                          <span className={optionSubTextClass}>{opt.cargo || ""}</span>
                          <span className={optionSubTextSecondaryClass}>{opt.empresa || ""}</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            {failed && (
              <button type="button" className="w-full px-3 py-2 text-left text-primary hover:bg-primary/10"
                disabled={loadingMore} onClick={() => void load("more", true)}>
                {indT("Dropdown_LoadMore", "Load more")}
              </button>
            )}
          </div>
        </FloatingList>
      </div>
      <div className="w-full flex justify-end">
        <span className={statusClass}>{status}</span>
      </div>
    </div>
  );
};

export default ClientSearchCombobox;
