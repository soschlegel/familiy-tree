/**
 * Startausschnitt der Karte „Wurzeln nach Jahr“ (components/MapExplorer.tsx):
 * dort, wo die meisten Personen des Startjahres leben. Der Ausschnitt „Orte“
 * umfasst alle Orte aller Jahre — ein einzelner Auswanderer nach Übersee
 * genügt, und die übrige Familie schrumpft auf einen Fleck.
 */
import { project, type ViewBox } from "./projection";

export type MapPoint = { lat: number; lon: number };

/** Mindestens etwa 13° Länge: etwas Umgebung, auch wenn alle Orte nah beieinander liegen. */
const MIN_SIZE = 35;
/** So viel Anteil der Personen gehört in jedem Fall zum Startausschnitt. */
const CORE_SHARE = 0.8;
/** Was höchstens so weit (etwa 10° Länge) von der Mitte liegt, gehört immer dazu. */
const NEAR = 28;

/** Ausschnitt um alle Punkte, mit Rand; null ohne Punkte. */
export function boxAround(points: readonly MapPoint[]): ViewBox | null {
  if (points.length === 0) return null;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of points) {
    const [x, y] = project(p.lon, p.lat);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const w = Math.max(x1 - x0, MIN_SIZE);
  const h = Math.max(y1 - y0, MIN_SIZE);
  return { x: (x0 + x1) / 2 - w * 0.65, y: (y0 + y1) / 2 - h * 0.65, w: w * 1.3, h: h * 1.3 };
}

/** Gewichteter Median: die Stelle, an der die Hälfte der Personen erreicht ist. */
function median(values: { v: number; n: number }[], total: number): number {
  const sorted = [...values].sort((a, b) => a.v - b.v);
  let run = 0;
  for (const { v, n } of sorted) {
    run += n;
    if (run >= total / 2) return v;
  }
  return sorted[sorted.length - 1].v;
}

/**
 * Orte aus `all` in der Hauptregion der Personen eines Jahres (`inYear`): von
 * der Mitte der Personen aus so weit, dass mindestens 80 % von ihnen dabei
 * sind, dazu alles, was ähnlich nah liegt — auch Orte anderer Jahre, damit
 * die Umgebung beim Abspielen im Bild bleibt. Weg fällt nur, was weit abseits
 * liegt; dort lebt im Jahr zusammen höchstens ein Fünftel der Personen.
 */
export function mainRegion<P extends MapPoint>(all: readonly P[], inYear: readonly (MapPoint & { n: number })[]): P[] {
  const total = inYear.reduce((s, p) => s + p.n, 0);
  if (total <= 0) return [];
  const at = inYear.map((p) => {
    const [x, y] = project(p.lon, p.lat);
    return { n: p.n, x, y };
  });
  const cx = median(at.map((a) => ({ v: a.x, n: a.n })), total);
  const cy = median(at.map((a) => ({ v: a.y, n: a.n })), total);
  const byDistance = at.map((a) => ({ n: a.n, d: Math.hypot(a.x - cx, a.y - cy) })).sort((a, b) => a.d - b.d);
  let run = 0;
  let radius = 0;
  for (const { n, d } of byDistance) {
    if (run >= total * CORE_SHARE) break;
    run += n;
    radius = d;
  }
  const limit = Math.max(NEAR, radius * 1.5);
  return all.filter((p) => {
    const [x, y] = project(p.lon, p.lat);
    return Math.hypot(x - cx, y - cy) <= limit;
  });
}

/**
 * Startausschnitt: Hauptregion der Personen des Startjahres. null, wenn er
 * nichts bringt — im Startjahr hat niemand einen Ort auf der Karte, oder die
 * Hauptregion zeigt ohnehin alle Orte. Dann gilt der Ausschnitt „Orte“.
 */
export function startBox(all: readonly MapPoint[], inYear: readonly (MapPoint & { n: number })[]): ViewBox | null {
  const box = boxAround(mainRegion(all, inYear));
  if (!box) return null;
  const outside = all.some((p) => {
    const [x, y] = project(p.lon, p.lat);
    return x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h;
  });
  return outside ? box : null;
}
