"use client";

import { useLayoutEffect, useRef } from "react";

/** Mindestbreite einer Spalte und Abstand in rem — wie `.flow-sections` in app/globals.css. */
const COLUMN_REM = 34;
const GAP_REM = 1.5;

/**
 * Abschnittskarten der Personenseite im Mehrspaltensatz (`.flow-panels
 * .flow-sections`): so viele Spalten ab 34rem, wie Platz ist — aber nicht
 * mehr, als der Inhalt füllt. Ohne diese Grenze stünde bei wenigen großen
 * Karten auf sehr breiten Fenstern eine Spalte mit einer einzigen kleinen
 * Karte neben langen Spalten (der Satz kann eine Karte nicht teilen).
 *
 * Regel: höchstens so viele Spalten, wie die höchste Karte in die Summe aller
 * Kartenhöhen passt (gerundet), mindestens aber gut die Hälfte der Spalten,
 * die die Breite zuließe — sonst würden einzelne Spalten überbreit. Ist eine
 * Karte dann immer noch höher als eine ausgeglichene Spalte und höher als gut
 * ein Fenster (sehr viele Ereignisse oder Belege), darf sie über Spalten
 * umbrechen (`data-flow-break`, Rahmen und Innenabstand werden je Teil
 * wiederholt).
 *
 * Gerechnet wird nach dem ersten Zeichnen und wenn sich die Breite oder die
 * Zahl der Karten ändert — nicht bei jeder Höhenänderung, damit Karten beim
 * Bearbeiten (Formular klappt auf) nicht ständig die Spalte wechseln. Ohne
 * JavaScript gilt die reine CSS-Regel (Spalten nach Breite).
 */
export function FlowSections({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lastWidth = -1;

    const layout = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const gap = GAP_REM * rem;
      const width = el.clientWidth;
      lastWidth = width;
      const items = Array.from(el.children) as HTMLElement[];
      for (const item of items) delete item.dataset.flowBreak;
      const fit = Math.max(1, Math.floor((width + gap) / (COLUMN_REM * rem + gap)));
      if (fit === 1 || items.length < 2) {
        el.style.columnCount = "";
        return;
      }
      const heights = (n: number) => {
        el.style.columnCount = String(n);
        return items.map((i) => i.offsetHeight + gap);
      };
      let h = heights(fit);
      const total = h.reduce((a, b) => a + b, 0);
      const tallest = Math.max(...h);
      const n = Math.min(fit, Math.max(Math.ceil(fit * 0.55), 1, Math.round(total / tallest)));
      if (n !== fit) h = heights(n);
      // Eine sehr lange Karte (höher als eine ausgeglichene Spalte und als
      // gut ein Fenster) darf umbrechen — sonst bliebe neben ihr viel leer.
      const sum = h.reduce((a, b) => a + b, 0);
      const i = h.indexOf(Math.max(...h));
      if (n > 1 && h[i] > sum / n && h[i] > window.innerHeight * 1.2) items[i].dataset.flowBreak = "";
    };

    layout();
    const resize = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) layout();
    });
    resize.observe(el);
    const mutate = new MutationObserver(layout);
    mutate.observe(el, { childList: true });
    // Schriften verändern die Höhen nach dem ersten Zeichnen noch einmal.
    void document.fonts?.ready.then(layout);
    return () => {
      resize.disconnect();
      mutate.disconnect();
    };
  }, []);

  return (
    <div ref={ref} className="flow-panels flow-sections" data-testid="person-sections">
      {children}
    </div>
  );
}
