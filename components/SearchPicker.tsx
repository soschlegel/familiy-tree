"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import type { PickerResult } from "@/lib/picker";
import { apiFetch } from "./api-client";
import { useDismiss } from "./useDismiss";

/** Pause nach dem letzten Tastendruck, bevor gesucht wird. */
const TYPING_PAUSE_MS = 200;

type Found<T> = { q: string; items: T[]; more: boolean; error: string | null };

/**
 * Gemeinsamer Unterbau der Auswahlfelder (PersonPicker, SourcePicker):
 * Suchfeld, das beim Tippen auf dem Server sucht, mit Trefferliste.
 *
 * Treffer gelten nur für genau den Text, zu dem sie gehören: Solange eine
 * Antwort aussteht, steht „Suche …“ da, und weder Enter noch ein Klick können
 * einen Treffer der vorigen Eingabe wählen oder etwas doppelt anlegen.
 */
export function SearchPicker<T extends { id: string }>({
  searchUrl,
  value,
  onPick,
  onClear,
  selectedLabel,
  renderSelected,
  renderItem,
  emptyText,
  action,
  placeholder,
  labelledBy,
  invalid = false,
  className = "",
}: {
  /** Adresse der Suche zu einem (getrimmten, auch leeren) Suchtext. */
  searchUrl: (q: string) => string;
  /** Gewählter Eintrag; er bringt alles zur Anzeige selbst mit. */
  value: T | null;
  onPick: (item: T) => void;
  onClear: () => void;
  selectedLabel: (item: T) => string;
  renderSelected: (item: T) => ReactNode;
  renderItem: (item: T) => ReactNode;
  emptyText: string;
  /** Zusätzliche letzte Zeile, z.B. „Neu anlegen“; null = keine. */
  action?: (q: string) => { content: ReactNode; run: () => void; disabled?: boolean } | null;
  placeholder?: string;
  /** id des sichtbaren Feldnamens (für Screenreader). */
  labelledBy?: string;
  invalid?: boolean;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [found, setFound] = useState<Found<T> | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const listId = useId();

  const q = query.trim();
  const url = searchUrl(q);

  // Jede Eingabe bricht die vorige Anfrage ab — veraltete Antworten zählen nicht.
  useEffect(() => {
    if (!open) return;
    setFound(null);
    setCursor(0);
    const ctrl = new AbortController();
    const timer = setTimeout(
      async () => {
        const res = await apiFetch<PickerResult<T>>(url, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        setFound(res.ok ? { q, ...res.data, error: null } : { q, items: [], more: false, error: res.message });
      },
      q ? TYPING_PAUSE_MS : 0,
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [open, q, url]);

  const result = found?.q === q ? found : null;
  const items = result?.items ?? [];
  // Der Anlege-Eintrag erst, wenn feststeht, wen bzw. was es schon gibt.
  const extra = result && !result.error ? (action?.(q) ?? null) : null;
  const rowCount = items.length + (extra ? 1 : 0);

  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, [boxRef]);

  // Gewählt (auch durch Neuanlage): Suche schließen und leeren, damit sie beim
  // Zurücksetzen des Formulars nicht wieder aufklappt. Nach „ändern“ dagegen
  // gleich weitertippen können.
  useEffect(() => {
    if (value) {
      setOpen(false);
      setQuery("");
      return;
    }
    if (!refocus.current) return;
    refocus.current = false;
    inputRef.current?.focus();
  }, [value]);

  function pick(item: T) {
    setOpen(false);
    onPick(item);
  }

  function moveTo(i: number) {
    setCursor(i);
    document.getElementById(`${listId}-${i}`)?.scrollIntoView({ block: "nearest" });
  }

  function runExtra() {
    if (extra && !extra.disabled) extra.run();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveTo(Math.max(0, Math.min(cursor + 1, rowCount - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveTo(Math.max(cursor - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (cursor < items.length) pick(items[cursor]);
      else runExtra();
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const row = (i: number) => ({
    id: `${listId}-${i}`,
    role: "option" as const,
    "aria-selected": i === cursor,
    // Nur echte Bewegung: Erscheint die Liste unter der ruhenden Maus, bleibt
    // der erste Treffer markiert — sonst wählte Enter einen zufälligen.
    onMouseMove: (e: React.MouseEvent) => {
      if (e.movementX || e.movementY) setCursor(i);
    },
    // Der Fokus bleibt im Suchfeld.
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
  });
  const rowClass = (i: number) =>
    `cursor-pointer px-3 py-2 text-left text-sm max-md:py-3 ${i === cursor ? "bg-stone-100 dark:bg-stone-800" : "bg-surface"}`;

  if (value) {
    return (
      <div className={`relative ${className}`}>
        <div className="field flex items-center gap-2" aria-labelledby={labelledBy} role="group">
          {renderSelected(value)}
          <button
            type="button"
            onClick={() => {
              refocus.current = true;
              onClear();
            }}
            className="btn-link ml-auto shrink-0"
          >
            ändern<span className="sr-only"> (Auswahl {selectedLabel(value)} aufheben)</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={boxRef} className={`relative ${className}`}>
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoComplete="off"
        aria-labelledby={labelledBy}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && rowCount > 0 ? `${listId}-${cursor}` : undefined}
        aria-invalid={invalid || undefined}
        className={`field w-full ${invalid ? "field-invalid" : ""}`}
      />

      {open && (
        <div
          className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-stone-300 bg-surface shadow-lift dark:border-stone-700"
          data-testid="picker-popup"
        >
          <div role="status" className="text-sm muted">
            {!result && <p className="px-3 py-2">Suche …</p>}
            {result && !result.error && items.length === 0 && <p className="px-3 py-2">{emptyText}</p>}
            {items.length > 0 && <span className="sr-only">{items.length === 1 ? "1 Treffer" : `${items.length} Treffer`}</span>}
          </div>

          <div id={listId} role="listbox" tabIndex={-1} aria-labelledby={labelledBy} aria-busy={!result} className={`max-h-72 overflow-y-auto ${extra ? "scroll-pb-16" : ""}`}>
            {items.map((item, i) => (
              <div key={item.id} {...row(i)} onClick={() => pick(item)} className={rowClass(i)}>
                {renderItem(item)}
              </div>
            ))}
            {extra && (
              <div
                {...row(items.length)}
                aria-disabled={extra.disabled || undefined}
                onClick={runExtra}
                // Bleibt beim Blättern in langen Listen am unteren Rand sichtbar.
                className={`sticky bottom-0 flex items-center gap-2 ${items.length > 0 ? "border-t border-stone-200 dark:border-stone-700" : ""} ${rowClass(items.length)}`}
              >
                {extra.content}
              </div>
            )}
          </div>

          {result?.more && (
            <p className="border-t border-stone-200 px-3 py-2 text-xs muted dark:border-stone-700" data-testid="picker-more">
              Es gibt weitere Treffer — bitte genauer suchen.
            </p>
          )}
          {result?.error && (
            <p role="alert" className="alert-error m-2">
              {result.error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
