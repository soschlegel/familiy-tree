/**
 * Kartengrund-Hilfen für die SVG-Karten (components/MapBackdrop.tsx und die
 * Karten darauf): Umriss je Land, Ländernamen, Gradnetz, Maßstab und eine
 * einfache Kollisionsprüfung für Beschriftungen. Reine Rechnung, ohne DOM —
 * alle Rechtecke in Bildschirmpunkten relativ zur linken oberen Ecke der
 * Kartenfläche, solange nicht anders angegeben.
 */
import { WORLD, type ViewBox } from "./projection";

export type Rect = { x0: number; y0: number; x1: number; y1: number };

/**
 * Umriss des größten Teilstücks eines Landes (Karteneinheiten) aus dem
 * SVG-Pfad von public/geo/countries.json: je Ring ein absolutes „M“, danach
 * relative „l“-Schritte, „z“ schließt. Das größte Teilstück bestimmt, ob ein
 * Name hineinpasst (Frankreich ohne Überseegebiete, Norwegen ohne Spitzbergen).
 */
export function mainBounds(d: string): Rect | null {
  let best: Rect | null = null;
  let bestArea = -1;
  let cur: Rect | null = null;
  let x = 0;
  let y = 0;
  const close = () => {
    if (!cur) return;
    const a = (cur.x1 - cur.x0) * (cur.y1 - cur.y0);
    if (a > bestArea) {
      bestArea = a;
      best = cur;
    }
    cur = null;
  };
  const re = /([Mlz])\s*(-?[\d.]+)?\s*(-?[\d.]+)?/g;
  for (let m = re.exec(d); m; m = re.exec(d)) {
    if (m[1] === "z") {
      close();
      continue;
    }
    const a = Number(m[2]);
    const b = Number(m[3]);
    if (m[1] === "M") {
      close();
      x = a;
      y = b;
      cur = { x0: x, y0: y, x1: x, y1: y };
    } else if (cur) {
      x += a;
      y += b;
      if (x < cur.x0) cur.x0 = x;
      if (x > cur.x1) cur.x1 = x;
      if (y < cur.y0) cur.y0 = y;
      if (y > cur.y1) cur.y1 = y;
    }
  }
  close();
  return best;
}

export const overlaps = (a: Rect, b: Rect, pad = 0) =>
  a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;

/**
 * Beschriftungen ohne Überlappung verteilen: Kandidaten in der gegebenen
 * Reihenfolge (wichtigste zuerst), je Kandidat die erste Lage, die weder ein
 * Hindernis noch eine schon gesetzte Beschriftung berührt (Abstand `pad`)
 * und mit Rand `margin` ganz in der Fläche liegt. Ergebnis je Kandidat: Index der Lage oder −1 (weggelassen).
 */
export function placeLabels(
  candidates: Rect[][],
  obstacles: Rect[],
  area: { w: number; h: number },
  pad = 2,
  margin = 2,
): number[] {
  const taken: Rect[] = [];
  return candidates.map((options) => {
    for (let i = 0; i < options.length; i++) {
      const r = options[i];
      if (r.x0 < margin || r.y0 < margin || r.x1 > area.w - margin || r.y1 > area.h - margin) continue;
      if (obstacles.some((o) => overlaps(r, o, pad)) || taken.some((t) => overlaps(r, t, pad))) continue;
      taken.push(r);
      return i;
    }
    return -1;
  });
}

/** Geschätzte Breite eines Texts in Bildschirmpunkten (Durchschnittszeichen). */
export const textWidth = (text: string, fontPx: number, factor = 0.56) => text.length * fontPx * factor;

/**
 * Abstand der Gradnetzlinien in Grad je nach sichtbarer Breite (Karteneinheiten,
 * Welt = 1000): grob bei der Weltkarte, feiner beim Hineinzoomen.
 */
export function graticuleStep(boxW: number): number {
  if (boxW > 500) return 30;
  if (boxW > 120) return 10;
  if (boxW > 30) return 5;
  return 1;
}

/** Breite der Ländergrenzen in Bildschirmpunkten je Zoomstufe. */
export function borderPx(boxW: number): number {
  if (boxW > 500) return 0.45;
  if (boxW > 120) return 0.7;
  return 0.95;
}

const EARTH_KM = 40075;

/**
 * Maßstabsleiste für die Mitte des Ausschnitts (Mercator: der Maßstab hängt
 * von der Breite ab — bei der Weltkarte nur ungefähr): runde Strecke
 * (1, 2 oder 5 mal Zehnerpotenz), die etwa `targetPx` breit ist.
 */
export function scaleBar(box: ViewBox, widthPx: number, targetPx = 90): { km: number; px: number } | null {
  if (widthPx <= 0 || box.w <= 0) return null;
  const cy = box.y + box.h / 2;
  // Breite der Mitte aus der Mercator-y-Koordinate zurückrechnen.
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * cy) / WORLD))) * 180) / Math.PI;
  const kmPerUnit = (EARTH_KM * Math.cos((lat * Math.PI) / 180)) / WORLD;
  const kmPerPx = (kmPerUnit * box.w) / widthPx;
  if (!(kmPerPx > 0)) return null;
  const raw = kmPerPx * targetPx;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const km = [1, 2, 5, 10].map((f) => f * pow).reduce((best, v) => (Math.abs(v - raw) < Math.abs(best - raw) ? v : best));
  return { km, px: km / kmPerPx };
}

/** „500 km“, „1 000 km“ — mit schmalem Leerzeichen als Tausendertrenner. */
export const formatKm = (km: number) => `${km.toLocaleString("de-DE").replace(/\./g, " ")} km`;

/** Kurzname eines Orts für die Kartenbeschriftung: „Göttingen, Niedersachsen, Deutschland“ → „Göttingen“. */
export const shortPlace = (label: string) => label.split(",")[0].trim();

/**
 * Marken auseinanderschieben, die sich auf dem Bildschirm überdecken (nahe
 * Orte beim Lebensweg): je überlappendem Paar beide um die halbe
 * Überlappung entlang der Achse mit der kleineren Überlappung, einige
 * Durchgänge lang. Ergebnis: Versatz je Marke in Bildschirmpunkten (meist 0).
 */
export function separate(marks: { cx: number; cy: number; w: number; h: number }[], pad = 3, rounds = 24): [number, number][] {
  const off: [number, number][] = marks.map(() => [0, 0]);
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let i = 0; i < marks.length; i++) {
      for (let j = i + 1; j < marks.length; j++) {
        const a = marks[i];
        const b = marks[j];
        const dx = b.cx + off[j][0] - (a.cx + off[i][0]);
        const dy = b.cy + off[j][1] - (a.cy + off[i][1]);
        const ox = (a.w + b.w) / 2 + pad - Math.abs(dx);
        const oy = (a.h + b.h) / 2 + pad - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        if (oy <= ox) {
          const s = (dy === 0 ? (j > i ? 1 : -1) : Math.sign(dy)) * (oy / 2);
          off[i][1] -= s;
          off[j][1] += s;
        } else {
          const s = Math.sign(dx) * (ox / 2);
          off[i][0] -= s;
          off[j][0] += s;
        }
      }
    }
    if (!moved) break;
  }
  return off;
}
