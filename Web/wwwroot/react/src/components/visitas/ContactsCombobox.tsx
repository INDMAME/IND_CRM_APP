import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { XMarkIcon } from "@heroicons/react/20/solid";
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
import { isNoDataRow, isNoDataText } from "../../utils/noData.ts";
import { getCachedContacts, setCachedContacts, getStoredSelection, setStoredSelection, clearStoredSelection } from "../../utils/visitasStorage.ts";

type ContactOption = {
  value: string;
  text: string;
  cargo: string;
  empresa: string;
};

type ContactsDropdownResponse = {
  items?: unknown[];
  Items?: unknown[];
  total?: number;
  Total?: number;
};

type ContactsComboboxProps = {
  accountNum?: string;
  value?: ContactOption[];
  onChange: (value: ContactOption[]) => void;
  portalClassName?: string;
  panelClassName?: string;
};

const toText = (value: unknown) => String(value ?? "").trim();

// Converts contact rows from the dropdown endpoint.
function mapContacts(rows: unknown[]): ContactOption[] {
  return rows.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || isNoDataRow(entry)) return [];

    const record = entry as Record<string, unknown>;
    const value = toText(record.recId ?? record.RecId);
    const name = toText(record.name ?? record.Name);
    if (!value || isNoDataText(name)) return [];

    return [{
      value,
      text: name.toUpperCase(),
      cargo: toText(record.cargo ?? record.Cargo).toUpperCase(),
      empresa: toText(record.empresa ?? record.Empresa).toUpperCase(),
    }];
  });
}

// Reads contacts for the loaded account. The text filter stays local.
async function fetchContacts(account: string, page: number, signal: AbortSignal) {
  const url = `/Visitas/GetContactsForDropdown?accountNum=${encodeURIComponent(account)}&page=${page}&pageSize=${VISIT_LOOKUP_PAGE_SIZE}`;
  const data = await fetchJson<ContactsDropdownResponse>(url, { signal });
  const rows = Array.isArray(data.items) ? data.items : Array.isArray(data.Items) ? data.Items : [];
  return { items: mapContacts(rows), total: data.total ?? data.Total, rowCount: rows.length };
}

// Multi-select contacts combobox tied to the selected client.
const ContactsCombobox = ({ accountNum, value = [], onChange, portalClassName, panelClassName }: ContactsComboboxProps) => {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ContactOption[]>(value);
  const [status, setStatus] = useState(indT("Visits_Create_SelectClientFirst", "Select a client first."));
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [showNotFoundState, setShowNotFoundState] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastAccountRef = useRef(accountNum || "");
  const onChangeRef = useRef(onChange);
  const idBase = useId();
  const inputId = `${idBase}-contacts-input`;
  const listId = `${idBase}-contacts-options`;

  useOutsideClick([containerRef, panelRef], () => {
    setOpen(false);
    setShowNotFoundState(false);
    if (query.trim()) {
      setQuery("");
    }
  });

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const isSameSelection = (a: ContactOption[] = [], b: ContactOption[] = []) => {
    if (a.length !== b.length) return false;
    const as = a.map((x) => String(x.value)).sort();
    const bs = b.map((x) => String(x.value)).sort();
    return as.every((v, i) => v === bs[i]);
  };

  // Sync internal selection with the prop (draft/cache restore).
  useEffect(() => {
    if (!isSameSelection(value || [], selected)) {
      setSelected(value || []);
    }
  }, [value]);

  const onPage = useCallback((account: string, snapshot: VisitLookupSnapshot<ContactOption>) => {
    setCachedContacts(account, snapshot);
    setShowNotFoundState(false);
    setStatus(snapshot.items.length
      ? indFormat("Visits_Create_ContactCount", "{0} contacts", snapshot.items.length)
      : indT("Visits_Create_NoContacts", "No contacts"));
  }, []);
  const onError = useCallback(() => {
    setStatus(indT("Visits_Create_LoadContactsError", "Failed to load contacts."));
  }, []);
  const { snapshot, pending, failed, reset, load } = useVisitLookupPages(fetchContacts, onPage, onError);
  const { items: options, hasMore } = snapshot;
  const hasLoaded = snapshot.page > 0;
  const loading = pending === "first";
  const loadMore = useCallback(() => { void load("more"); }, [load]);
  useFloatingPagination(panelRef, listRef, open && hasMore && !pending && !failed, loadMore);

  useEffect(() => {
    const cached = accountNum ? getCachedContacts(accountNum) as VisitLookupSnapshot<ContactOption> | null : null;
    reset(accountNum, cached ?? undefined);
    setQuery("");
    setOpen(false);
    setActiveIndex(0);
    setShowNotFoundState(false);

    if (!accountNum) {
      setSelected([]);
      onChangeRef.current([]);
      setStatus(indT("Visits_Create_SelectClientFirst", "Select a client first."));
      clearStoredSelection(lastAccountRef.current);
      lastAccountRef.current = "";
      return;
    }

    const changed = lastAccountRef.current && lastAccountRef.current !== accountNum;
    if (changed) {
      setSelected([]);
      onChangeRef.current([]);
      clearStoredSelection(lastAccountRef.current);
    }

    if (cached) {
      setStatus(cached.items.length
        ? indFormat("Visits_Create_ContactCountCache", "{0} contacts (cache)", cached.items.length)
        : indT("Visits_Create_NoContacts", "No contacts"));
    } else {
      setStatus(indT("Visits_Create_PressArrowToLoadContacts", "Press ArrowDown to load contacts."));
    }

    const storedSelection = getStoredSelection(accountNum) as ContactOption[];
    if (storedSelection.length && !value?.length) {
      setSelected(storedSelection);
      onChangeRef.current(storedSelection);
    }

    lastAccountRef.current = accountNum;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountNum, reset]);

  useEffect(() => {
    onChangeRef.current(selected);
    if (accountNum) setStoredSelection(accountNum, selected);
  }, [selected, accountNum]);

  const ensureLoaded = () => {
    if (!accountNum || hasLoaded || pending) return;
    setStatus(indT("Visits_Create_LoadingContacts", "Loading contacts..."));
    void load("first");
  };

  const selectedValues = useMemo(() => {
    return new Set((selected || []).map((s) => String(s.value)));
  }, [selected]);

  const availableOptions = useMemo(() => {
    // Hide already selected contacts from the dropdown list.
    return (options || []).filter((o) => !selectedValues.has(String(o.value)));
  }, [options, selectedValues]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return availableOptions;
    return availableOptions.filter(
      (o) => o.text.toLowerCase().includes(q) || o.cargo.toLowerCase().includes(q) || o.empresa.toLowerCase().includes(q)
    );
  }, [availableOptions, query]);
  const shouldShowNotFoundRow = showNotFoundState || (!!query.trim() && filtered.length === 0);
  const resolvedActiveIndex =
    filtered.length > 0 ? Math.min(Math.max(activeIndex, 0), filtered.length - 1) : 0;
  const activeId =
    open && filtered[resolvedActiveIndex] ? `${idBase}-contact-opt-${filtered[resolvedActiveIndex].value}` : undefined;

  const toggleOption = (opt: ContactOption) => {
    setSelected((prev) => {
      const exists = prev.some((p) => p.value === opt.value);
      if (exists) return prev.filter((p) => p.value !== opt.value);
      return [...prev, opt];
    });
    setShowNotFoundState(false);
    setQuery("");
  };

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    handleComboboxKeyDown(ev, {
      isOpen: open,
      setOpen,
      optionCount: filtered.length,
      setActiveIndex,
      openOnArrow: true,
      onArrowNavigate: ensureLoaded,
      onEnterWhenOpen: () => {
        if (filtered.length > 0) {
          toggleOption(filtered[resolvedActiveIndex] ?? filtered[0]);
          return;
        }

        if (query.trim()) {
          setQuery("");
          setShowNotFoundState(true);
          setOpen(true);
        }
      },
      onEnterWhenClosed: accountNum
        ? () => {
            ensureLoaded();
            setOpen(true);
          }
        : undefined,
    });
  };

  return (
    <div className="space-y-2" ref={containerRef}>
      <label className="form-label font-semibold" htmlFor={inputId}>
        {indT("Visits_Create_SearchContact", "Search contact")}
      </label>
      <div className="relative">
          <div
            ref={boxRef}
            className="relative w-full cursor-default rounded-[var(--radius-xl)] border-slate-300 bg-white text-left shadow-xs focus-within:border-primary focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-0 sm:text-sm"
          >
          <div className="flex flex-wrap gap-1 px-3 py-2 min-h-10">
            {selected.map((c) => (
              <span
                key={c.value}
                className="flex items-center gap-1 rounded-[var(--radius-xl)] bg-primary/10 text-slate-700 px-2 py-1 text-xs"
              >
                {c.text}
                <button
                  type="button"
                  onClick={() => setSelected((prev) => prev.filter((s) => s.value !== c.value))}
                  className="text-slate-700 hover:text-slate-700/80"
                  aria-label={indT("Common_Delete", "Delete")}
                  title={indT("Common_Delete", "Delete")}
                >
                  <XMarkIcon className="h-4 w-4" aria-hidden="true" />
                </button>
              </span>
            ))}
            <input
              id={inputId}
              name={`${idBase}-contacts-query`}
              className="flex-1 min-w-30 bg-transparent text-sm sm:text-base leading-5 text-slate-900 border-none outline-hidden px-1 py-1 focus:ring-0 focus:border-transparent"
              onChange={(event) => {
                setActiveIndex(0);
                setShowNotFoundState(false);
                setQuery(event.target.value);
              }}
              onKeyDown={handleKeyDown}
              placeholder={selected.length ? "" : indT("Visits_Create_FilterPlaceholder", "Type to filter...")}
              autoComplete="off"
              ref={inputRef}
              readOnly={!accountNum}
              role="combobox"
              aria-expanded={open}
              aria-controls={listId}
              aria-activedescendant={activeId}
              aria-autocomplete="list"
              aria-label={indT("Visits_Create_SearchContact", "Search contact")}
              onFocus={() => {
                ensureLoaded();
                setOpen(true);
              }}
            />
            {pending && (
              <span className="absolute inset-y-0 right-9 flex items-center">
                <Spinner />
              </span>
            )}
          </div>
          <button
            type="button"
            className="absolute inset-y-0 right-0 flex items-center pr-2 text-slate-500 hover:text-slate-600"
            aria-label={open ? indT("Dropdown_HideOptions", "Hide options") : indT("Dropdown_ShowOptions", "Show options")}
            aria-expanded={open}
            onClick={() => {
              if (!accountNum) return;
              if (open) {
                setOpen(false);
              } else {
                ensureLoaded();
                setOpen(true);
              }
            }}
          >
            {open ? <ChevronUpSvg className="h-5 w-5" aria-hidden="true" /> : <ChevronDownSvg className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
          <FloatingList
            anchorRef={boxRef}
            scrollPanelRef={panelRef}
            open={open}
            zIndex={380000}
            maxHeightClass="max-h-72"
            role="listbox"
            roundedClass="rounded-[var(--radius-xl)]"
            portalClassName={portalClassName}
            panelClassName={panelClassName}
          >
          <div ref={listRef} id={listId} aria-multiselectable="true">
            {loading && (
              <div className="flex items-center gap-2 px-4 py-2 text-sm text-slate-500">
                <Spinner size="h-4 w-4" />
                {indT("Common_Loading", "Loading")}
              </div>
            )}
            {!loading && options.length === 0 && (
              <div className="px-4 py-2 text-sm text-slate-500">
                {hasLoaded ? indT("Visits_Create_NoContacts", "No contacts") : indT("Visits_Create_SelectClientFirst", "Select a client first.")}
              </div>
            )}
            {!loading && options.length > 0 && filtered.length === 0 && (
              <div className="px-4 py-2 text-sm text-slate-500">
                {shouldShowNotFoundRow
                  ? indT("Common_NotFound", "Not found")
                  : indT("Visits_Create_NoMoreContacts", "No more contacts available")}
              </div>
            )}
            {!loading &&
              filtered.map((opt, idx) => {
                const sel = selected.some((s) => s.value === opt.value);
                const isActive = idx === resolvedActiveIndex;
                return (
                  <button
                    type="button"
                    key={opt.value}
                    id={`${idBase}-contact-opt-${opt.value}`}
                    role="option"
                    aria-selected={sel}
                    className={classNames(
                      "relative flex w-full cursor-default select-none items-start py-2 px-3 text-left text-sm",
                      isActive ? "bg-primary text-white" : sel ? "bg-primary/10 text-primary" : "text-slate-900"
                    )}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => toggleOption(opt)}
                  >
                    <div className="relative flex flex-col gap-0.5 pr-2">
                      <span className={classNames("block truncate", sel ? "font-medium" : "font-normal")}>{opt.text}</span>
                      <span className="block text-xs text-slate-600 truncate">{opt.cargo}</span>
                    </div>
                  </button>
                );
              })}
            {failed && (
              <button type="button" className="w-full px-3 py-2 text-left text-primary hover:bg-primary/10"
                disabled={pending === "more"} onClick={() => void load("more", true)}>
                {indT("Dropdown_LoadMore", "Load more")}
              </button>
            )}
          </div>
            {pending && (
              <div className="absolute inset-0 z-70000 bg-white/70 backdrop-blur-[1px] flex items-center justify-center rounded-[var(--radius-xl)]">
                <Spinner size="h-6 w-6" />
              </div>
            )}
          </FloatingList>
      </div>
      <div className="w-full flex justify-end">
        <span className="text-xs text-slate-500 tech-info">{status}</span>
      </div>
    </div>
  );
};

export default ContactsCombobox;
