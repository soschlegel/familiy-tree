/**
 * Startausschnitt des Zeitstrahls (components/FamilyTree.tsx): die Stelle mit
 * den meisten Karten. Oben an der Jahresachse steht oft nur eine einzige
 * Person — dort begonnen, bliebe die Fläche fast leer.
 */
export type CardBox = { x: number; y: number; w: number; h: number };

/** Höchstens so viele Oberkanten werden verglichen (große Bäume: gleichmäßig verteilt). */
const MAX_CANDIDATES = 400;

/**
 * Mitte (Weltkoordinaten) des Fensters der Größe `view`, in das die meisten
 * Karten ganz hineinpassen, auf die gefundenen Karten ausgemittelt. Ein solches
 * Fenster lässt sich immer so schieben, dass oben und links je eine Karte
 * anliegt — es genügt also, jede Karte als oberste und jede in ihrer Höhe als
 * linke zu prüfen. Bei Gleichstand gewinnt die obere, also frühere Stelle.
 * Ohne Karten null.
 */
export function densestView(
  cards: readonly CardBox[],
  view: { w: number; h: number },
): { x: number; y: number; count: number } | null {
  if (cards.length === 0) return null;
  const byTop = [...cards].sort((a, b) => a.y - b.y || a.x - b.x);
  const byLeft = [...cards].sort((a, b) => a.x - b.x || a.y - b.y);
  const step = Math.max(1, Math.ceil(byTop.length / MAX_CANDIDATES));
  let best: { x: number; y: number; count: number } | null = null;
  for (let t = 0; t < byTop.length; t += step) {
    const top = byTop[t];
    // Eine Karte, die größer als das Fenster ist, zählt an ihrer eigenen Stelle trotzdem.
    const bottom = top.y + Math.max(view.h, top.h);
    const row = byLeft.filter((c) => c.y >= top.y && c.y + c.h <= bottom);
    for (let i = 0; i < row.length; i++) {
      const right = row[i].x + Math.max(view.w, row[i].w);
      let count = 0;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let k = i; k < row.length && row[k].x < right; k++) {
        const c = row[k];
        if (c.x + c.w > right) continue;
        count++;
        x1 = Math.max(x1, c.x + c.w);
        y0 = Math.min(y0, c.y);
        y1 = Math.max(y1, c.y + c.h);
      }
      if (!best || count > best.count) best = { x: (row[i].x + x1) / 2, y: (y0 + y1) / 2, count };
    }
  }
  return best;
}
