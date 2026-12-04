"use client";

import { useEffect, useId, useRef, useState } from "react";

import { useDismiss } from "./useDismiss";

type Hit = { id: string; givenName: string; familyName: string | null; birthDate: string | null; deathDate: string | null };

const year = (iso: string | null) => (iso ? iso.slice(0, 4) : "");

/** Breite des Suchfelds (22rem) und Mindestabstand zum Bildrand in px. */
const BOX_WIDTH = 352;
const EDGE = 16;

/**
 * Knopf „Andere Person …“ der Leiste „Bezugsperson“ (components/ReferenceBar.tsx):
 * öffnet ein Suchfeld über die sichtbaren Personen (/api/persons?q=) und
 * meldet die gewählte Person an `onPick`. Was dann geschieht — Bezugsperson
 * merken und die Seite neu zeigen —, entscheidet die Leiste.
 */
export function ReferenceChooser({
  label = "Andere Person …",
  testId = "reference-choose",
  disabled = false,
  onPick,
}: {
  label?: string;
  testId?: string;
  disabled?: boolean;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // Verschiebung des Suchfelds nach links, damit es ganz im Bild bleibt —
  // der Knopf steht je nach Seite und Breite links oder rechts.
  const [shift, setShift] = useState(0);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const ids = useId();
  useDismiss(open, () => setOpen(false), [boxRef, toggleRef], toggleRef);

  useEffect(() => {
    if (open) inputRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    const needle = q.trim();
    if (needle.length < 2) {
      setHits([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const res = await fetch(`/api/persons?q=${encodeURIComponent(needle)}&limit=8`, { signal: ctrl.signal });
        if (res.ok) setHits(await res.json());
      } catch {
        /* abgebrochen */
      } finally {
        setBusy(false);
      }
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  return (
    <div className="relative">
      <button
        ref={toggleRef}
        type="button"
        className="btn-secondary max-md:min-h-11"
        aria-expanded={open}
        aria-controls={`${ids}-box`}
        onClick={() => {
          if (!open && toggleRef.current) {
            const left = toggleRef.current.getBoundingClientRect().left;
            const width = Math.min(BOX_WIDTH, window.innerWidth - 2 * EDGE);
            setShift(Math.max(EDGE - left, Math.min(0, window.innerWidth - EDGE - left - width)));
          }
          setOpen((o) => !o);
        }}
        disabled={disabled}
        data-testid={testId}
      >
        {label}
      </button>
      {open && (
        <div
          ref={boxRef}
          id={`${ids}-box`}
          style={{ left: shift }}
          className="absolute top-full z-30 mt-1 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-stone-200 bg-surface p-2 shadow-lg dark:border-stone-700"
        >
          <label htmlFor={`${ids}-q`} className="sr-only">
            Person suchen
          </label>
          <input
            ref={inputRef}
            id={`${ids}-q`}
            className="field w-full"
            placeholder="Name eingeben…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoComplete="off"
            data-testid={`${testId}-input`}
          />
          <ul className="mt-1 max-h-72 overflow-auto" aria-busy={busy}>
            {hits.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  className="w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-stone-900/5 max-md:min-h-11 dark:hover:bg-white/10"
                  data-testid={`${testId}-hit`}
                  data-person-id={h.id}
                  onClick={() => {
                    setOpen(false);
                    setQ("");
                    onPick(h.id);
                  }}
                >
                  <span className="font-medium">{[h.givenName, h.familyName].filter(Boolean).join(" ")}</span>
                  {(h.birthDate || h.deathDate) && (
                    <span className="muted">
                      {" "}
                      · {year(h.birthDate) || "?"} – {year(h.deathDate) || "?"}
                    </span>
                  )}
                </button>
              </li>
            ))}
            {q.trim().length >= 2 && !busy && hits.length === 0 && <li className="px-2 py-2 text-sm muted">Niemand gefunden.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
