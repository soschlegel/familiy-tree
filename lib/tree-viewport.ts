/**
 * Startausschnitt des Zeitstrahls (components/FamilyTree.tsx): die Stelle mit
 * den meisten Karten. Oben an der Jahresachse steht oft nur eine einzige
 * Person — dort begonnen, bliebe die Fläche fast leer.
 */
export type CardBox = { x: number; y: number; w: number; h: number };

/** Höchstens so viele Stellen werden verglichen (große Bäume: gleichmäßig verteilt). */
const MAX_CANDIDATES = 400;

/**
 * Mitte (Weltkoordinaten) des Fensters der Größe `view`, in das die meisten
 * Karten ganz hineinpassen — geprüft um jede Karte herum und danach auf die
 * gefundenen Karten ausgemittelt. Bei Gleichstand gewinnt die obere, also
 * frühere Stelle. Ohne Karten null.
 */
export function densestView(
  cards: readonly CardBox[],
  view: { w: number; h: number },
): { x: number; y: number; count: number } | null {
  if (cards.length === 0) return null;
  const sorted = [...cards].sort((a, b) => a.y - b.y || a.x - b.x);
  const step = Math.max(1, Math.ceil(sorted.length / MAX_CANDIDATES));
  let best: { x: number; y: number; count: number } | null = null;
  for (let i = 0; i < sorted.length; i += step) {
    const c = sorted[i];
    // Eine Karte, die breiter als das Fenster ist, zählt an ihrer eigenen Stelle trotzdem.
    const x0 = Math.min(c.x + c.w / 2 - view.w / 2, c.x);
    const x1 = Math.max(c.x + c.w / 2 + view.w / 2, c.x + c.w);
    const y0 = Math.min(c.y + c.h / 2 - view.h / 2, c.y);
    const y1 = Math.max(c.y + c.h / 2 + view.h / 2, c.y + c.h);
    let count = 0;
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (const o of sorted) {
      if (o.x < x0 || o.x + o.w > x1 || o.y < y0 || o.y + o.h > y1) continue;
      count++;
      bx0 = Math.min(bx0, o.x);
      bx1 = Math.max(bx1, o.x + o.w);
      by0 = Math.min(by0, o.y);
      by1 = Math.max(by1, o.y + o.h);
    }
    if (!best || count > best.count) best = { x: (bx0 + bx1) / 2, y: (by0 + by1) / 2, count };
  }
  return best;
}
