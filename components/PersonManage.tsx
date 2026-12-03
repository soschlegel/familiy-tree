"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Block „Verwaltung“ am Ende der Personenseite (Beziehungen, Familien,
 * Löschen) — eingeklappt, eine Zeile zum Aufklappen (`<details>`, per
 * Tastatur bedienbar).
 *
 * Bleibt offen, wenn der Bearbeiter ihn geöffnet hat: Speichern darin lädt
 * die Seite nur neu (router.refresh, der Zustand bleibt ohnehin), und auch
 * nach einem vollständigen Neuladen derselben Person merkt sich der Block
 * den Zustand für die Sitzung (sessionStorage). Zeigt ein Anker (#…) auf
 * etwas darin, öffnet er sich ebenfalls.
 */
export function PersonManage({ personId, children }: { personId: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const key = `verwaltung-offen:${personId}`;

  useEffect(() => {
    const fromHash = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id) return false;
      const target = document.getElementById(id);
      return Boolean(target && ref.current?.contains(target));
    };
    let stored = false;
    try {
      stored = window.sessionStorage.getItem(key) === "1";
    } catch {
      // Ohne Speicher (privater Modus): einfach eingeklappt beginnen.
    }
    if (stored || fromHash()) setOpen(true);
    const onHash = () => {
      if (fromHash()) setOpen(true);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [key]);

  return (
    <details
      ref={ref}
      id="verwaltung"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        setOpen(next);
        try {
          if (next) window.sessionStorage.setItem(key, "1");
          else window.sessionStorage.removeItem(key);
        } catch {
          // siehe oben
        }
      }}
      className="group scroll-mt-4 rounded-xl border border-stone-200 bg-stone-100/50 dark:border-stone-800 dark:bg-stone-900/40"
      data-testid="person-manage"
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl px-5 py-3.5 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 max-md:min-h-11 dark:hover:bg-stone-900/70 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="inline-block w-3 text-accent-700 transition-transform group-open:rotate-90 dark:text-accent-300">
          ▸
        </span>
        <h2 id="manage-h" className="section-title">
          Verwaltung
        </h2>
        <span className="text-sm muted">Beziehungen, Familienzuordnung und Löschen — nur für Bearbeiter sichtbar.</span>
      </summary>
      <div className="border-t border-stone-200 px-5 pb-5 pt-4 dark:border-stone-800">{children}</div>
    </details>
  );
}
