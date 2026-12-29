/**
 * Prüfung fertig geführter Linien im Stammbaum: Welche kreuzen sich, welche
 * liegen aufeinander, wo täuscht eine die Fortsetzung einer anderen vor? Das
 * Layout (lib/layout-generations.ts) wählt damit unter mehreren Anordnungen
 * die beste, die Tests prüfen damit das Ergebnis — beide messen also dasselbe:
 * die wirklich gezeichneten Linien (`layoutLines`, `timelineLines`).
 */
import type { ParentJunction } from "./tree-layout";
import { JUNCTION_SIZE, type Point, type TreeLine } from "./tree-lines";

export const span = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);
export const isVertical = ([a, b]: [Point, Point]) => Math.abs(a[0] - b[0]) < 0.5;
/** Teilstrecken einer Linie ohne die der Länge null. */
export const segments = (l: TreeLine) =>
  l.points
    .slice(1)
    .map((q, i): [Point, Point] => [l.points[i], q])
    .filter(([a, b]) => Math.abs(a[0] - b[0]) > 0.5 || Math.abs(a[1] - b[1]) > 0.5);

type Piece = { line: number; at: number; lo: number; hi: number };

/** Alle senkrechten und waagerechten Teilstrecken, nach ihrer Lage sortiert. */
export function pieces(lines: TreeLine[]) {
  const vertical: Piece[] = [];
  const horizontal: Piece[] = [];
  lines.forEach((l, line) => {
    for (const s of segments(l)) {
      const k = isVertical(s) ? 1 : 0;
      const [lo, hi] = span(s[0][k], s[1][k]);
      (k ? vertical : horizontal).push({ line, at: s[0][1 - k], lo, hi });
    }
  });
  vertical.sort((a, b) => a.at - b.at);
  horizontal.sort((a, b) => a.at - b.at);
  return { vertical, horizontal };
}

/** Index des ersten Stücks mit `at` ≥ x. */
export function firstAt(list: Piece[], x: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].at < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Paare von Linien verschiedener Herkunft, die sich kreuzen. */
export function crossingPairs(lines: TreeLine[]): string[] {
  return [...crossings(lines)].map((key) => `${lines[Math.floor(key / lines.length)].id} × ${lines[key % lines.length].id}`);
}

/** Ihre Anzahl — ohne die Kennungen zusammenzusetzen, das lohnt in großen Bäumen. */
export const crossingCount = (lines: TreeLine[]): number => crossings(lines).size;

/** Je Paar eine Zahl: Nummer der ersten Linie mal Anzahl plus Nummer der zweiten. */
function crossings(lines: TreeLine[]): Set<number> {
  const { vertical, horizontal } = pieces(lines);
  const found = new Set<number>();
  for (const h of horizontal) {
    for (let i = firstAt(vertical, h.lo + 0.5); i < vertical.length && vertical[i].at < h.hi - 0.5; i++) {
      const v = vertical[i];
      if (h.at <= v.lo + 0.5 || h.at >= v.hi - 0.5 || lines[v.line].net === lines[h.line].net) continue;
      const [a, b] = span(v.line, h.line);
      found.add(a * lines.length + b);
    }
  }
  return found;
}

/** Paare verschiedener Netze, von denen Stücke (waagerecht oder senkrecht) aufeinanderliegen. */
export function stackedPairs(lines: TreeLine[], direction: "horizontal" | "vertical" = "horizontal"): string[] {
  const list = pieces(lines)[direction];
  const found = new Set<string>();
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length && list[j].at - list[i].at < 1; j++) {
      const [a, b] = [list[i], list[j]];
      if (lines[a.line].net === lines[b.line].net) continue;
      // Senkrecht dürfen sich Linien am selben Kasten treffen (dessen Eltern bzw. Kinder und Ehen).
      if (direction === "vertical" && (lines[a.line].to === lines[b.line].to || lines[a.line].from === lines[b.line].from)) continue;
      if (Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) > 1) found.add(`${lines[a.line].id} = ${lines[b.line].id}`);
    }
  }
  return [...found];
}

/** Näher nebeneinander wirken zwei Senkrechte (oder Punkt und Senkrechte) wie eine. */
const APART = 10;
/** Endet eine Senkrechte so knapp über der nächsten, liest man beide als eine Linie. Kleiner als eine Karte. */
const CONTINUES = 60;

/** `movable`: Gruppen von Kästen; jede für sich löst die Stelle auf, wenn sie zusammen ein Stück rückt. */
export type Misleading = { id: string; movable: string[][] };

/**
 * Stellen, an denen die Zeichnung eine falsche Abstammung vortäuscht: Eine
 * Senkrechte liegt auf der eines anderen Netzes, setzt sie knapp darunter fort,
 * oder ein Treffpunkt sitzt auf bzw. unter einer fremden Linie. Erlaubt ist,
 * was stimmt: gemeinsame Strecken am selben Kasten, und eine Fortsetzung zu
 * Kindern, deren Elternteil dort oben auch steht.
 */
export function misleadingSpots(lines: TreeLine[], junctions: ParentJunction[]): Misleading[] {
  // Ansatz, nicht nur Kasten: Von einer Doppelkarte gehen Linien des Paars und jedes Einzelnen aus.
  const origin = (l: TreeLine) => `${l.from}@${Math.round(l.points[0][0])}`;
  const origins = new Map<string, Set<string>>();
  const children = new Map(junctions.map((j) => [j.id, j.childUnitIds]));
  for (const l of lines) origins.set(l.net, (origins.get(l.net) ?? new Set()).add(origin(l)));
  // Der Treffpunkt steht über der Mitte seiner Kinder und rückt mit ihnen.
  const cardsOf = (l: TreeLine): string[][] => {
    const together = children.get(l.to) ?? children.get(l.from);
    if (!together) return [[l.to]];
    return children.has(l.to) || together.length === 1 ? [together] : [[l.to], together];
  };
  // Der Punkt zählt als kurze Senkrechte seines Netzes.
  const all = [
    ...lines,
    ...junctions.map((j): TreeLine => {
      const y = j.y + JUNCTION_SIZE / 2;
      return { id: j.id, net: j.id, from: j.id, to: j.id, points: [[j.x, y - JUNCTION_SIZE / 2], [j.x, y + JUNCTION_SIZE / 2]] };
    }),
  ];
  const { vertical } = pieces(all);
  const found = new Map<string, Misleading>();
  for (let i = 0; i < vertical.length; i++) {
    for (let j = i + 1; j < vertical.length && vertical[j].at - vertical[i].at < APART; j++) {
      const [upper, lower] = vertical[i].lo <= vertical[j].lo ? [vertical[i], vertical[j]] : [vertical[j], vertical[i]];
      const [a, b] = [all[upper.line], all[lower.line]];
      if (a.net === b.net || a.to === b.to || origin(a) === origin(b)) continue;
      const distance = lower.lo - upper.hi;
      if (distance > CONTINUES) continue;
      if (distance >= -1 && origins.get(b.net)!.has(origin(a))) continue;
      const id = `${a.id} | ${b.id}`;
      if (found.has(id)) continue;
      // Beginnt eine der beiden Senkrechten an einem Kasten, hilft es auch, den zu rücken.
      const starts = [[a, upper] as const, [b, lower] as const].filter(([l, piece]) => !children.has(l.from) && Math.abs(l.points[0][0] - piece.at) < 0.5).map(([l]) => [l.from]);
      found.set(id, { id, movable: [...cardsOf(b), ...cardsOf(a), ...starts] });
    }
  }
  return [...found.values()];
}
