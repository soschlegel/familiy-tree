/**
 * Messung der Linienführung im Stammbaum: Kreuzungen, Linien durch Karten,
 * aufeinanderliegende Stücke — und ein erzeugter großer Bestand mit Heiraten
 * zwischen entfernten Zweigen. Benutzt von tests/tree-lines.test.ts (feste
 * Regeln) und tests/tree-order.test.ts (Zahlen für den Vergleich zweier Stände).
 */
import { EVENT_BOX, layoutGenerations, layoutTimeline } from "@/lib/layout-generations";
import { COUPLE_CONNECTOR, layoutLines, type Point, type TreeLine } from "@/lib/tree-lines";
import { NODE_WIDTH, type LayoutNode, type TreeData } from "@/lib/tree-layout";

export type Layout = Pick<ReturnType<typeof layoutGenerations>, "nodes" | "edges" | "junctions">;
export type Timeline = ReturnType<typeof layoutTimeline>;

/** Gezeichnete Höhe der Karte (components/PersonNode.tsx); NODE_HEIGHT enthält etwas Luft. */
export const CARD_HEIGHT = 70;

export const cardWidth = (n: LayoutNode) => (n.partner ? NODE_WIDTH * 2 + COUPLE_CONNECTOR : NODE_WIDTH);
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
function pieces(lines: TreeLine[]) {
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
function firstAt(list: Piece[], x: number): number {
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
  const { vertical, horizontal } = pieces(lines);
  const found = new Set<string>();
  for (const h of horizontal) {
    for (let i = firstAt(vertical, h.lo + 0.5); i < vertical.length && vertical[i].at < h.hi - 0.5; i++) {
      const v = vertical[i];
      if (h.at <= v.lo + 0.5 || h.at >= v.hi - 0.5 || lines[v.line].net === lines[h.line].net) continue;
      const [a, b] = span(v.line, h.line);
      found.add(`${lines[a].id} × ${lines[b].id}`);
    }
  }
  return [...found];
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

export type Box = { id: string; x: number; y: number; w: number; h: number };
export const cardBoxes = (nodes: LayoutNode[]): Box[] => nodes.map((n) => ({ id: n.person.id, x: n.x, y: n.y, w: cardWidth(n), h: CARD_HEIGHT }));

/** Linien, die durch einen Kasten laufen, der nicht ihr eigenes Ende ist. */
export function throughBoxes(lines: TreeLine[], boxes: Box[]): string[] {
  const { vertical, horizontal } = pieces(lines);
  const hits = new Set<string>();
  for (const b of boxes) {
    for (let i = firstAt(vertical, b.x + 1); i < vertical.length && vertical[i].at < b.x + b.w - 1; i++) {
      const v = vertical[i];
      if (v.lo < b.y + b.h - 1 && v.hi > b.y + 1) hits.add(`${lines[v.line].id} × ${b.id}`);
    }
    for (let i = firstAt(horizontal, b.y + 1); i < horizontal.length && horizontal[i].at < b.y + b.h - 1; i++) {
      const h = horizontal[i];
      if (h.lo < b.x + b.w - 1 && h.hi > b.x + 1) hits.add(`${lines[h.line].id} × ${b.id}`);
    }
  }
  return [...hits];
}

/** Zeichenfläche der Linien im Zeitstrahl: Karten und Hochzeiten. */
export const timelineBoxes = (t: Timeline): Box[] => [
  ...cardBoxes(t.nodes),
  ...t.events.map((ev) => ({ id: ev.id, ...t.eventPositions.get(ev.id)!, w: EVENT_BOX.width, h: EVENT_BOX.height })),
];

/** Alle Kennzahlen einer Ansicht. */
export function measure(lines: TreeLine[], boxes: Box[], nodes: LayoutNode[]) {
  return {
    crossings: crossingPairs(lines).length,
    through: throughBoxes(lines, boxes).length,
    stacked: stackedPairs(lines).length + stackedPairs(lines, "vertical").length,
    width: Math.round(Math.max(...nodes.map((n) => n.x + cardWidth(n))) - Math.min(...nodes.map((n) => n.x))),
  };
}
export const measureWhole = (l: Layout) => measure(layoutLines(l), cardBoxes(l.nodes), l.nodes);

/**
 * Erzeugter Bestand: mehrere Stammpaare, deren Nachkommen über sieben
 * Generationen teils Zugezogene, teils Nachkommen ANDERER Stammpaare heiraten.
 * Fester Startwert — gleiche Angaben, gleiche Daten; nur erfundene Namen.
 */
export function distantMarriages(persons: number, seed = 1, { generations = 7, distant = 0.12 } = {}): TreeData {
  let state = seed;
  const random = () => {
    // mulberry32
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const data: TreeData = { persons: [], relationships: [] };
  const add = (family: number, generation: number) => {
    const n = data.persons.length;
    const year = 1780 + generation * 28 + Math.floor(random() * 12);
    data.persons.push({
      id: `p${String(n).padStart(5, "0")}`,
      givenName: `Vorname${String(Math.floor(random() * 1000)).padStart(3, "0")}`,
      familyName: `Familie${String(family).padStart(3, "0")}`,
      gender: "UNKNOWN",
      birthDate: `${year}-01-01T00:00:00.000Z`,
      deathDate: null,
      primaryMediaId: null,
    });
    return n;
  };
  const yearOf = (i: number) => Number(data.persons[i].birthDate!.slice(0, 4));
  const relate = (type: "PARENT_OF" | "PARTNER_OF", from: number, to: number, year?: number) =>
    data.relationships.push({
      id: `r${String(data.relationships.length).padStart(5, "0")}`,
      type,
      subtype: type === "PARENT_OF" ? "BIOLOGICAL" : "MARRIED",
      fromPersonId: data.persons[from].id,
      toPersonId: data.persons[to].id,
      startDate: year ? `${year}-06-01T00:00:00.000Z` : null,
      endDate: null,
      primaryMediaId: null,
    });

  // Je Stammpaar entstehen über alle Generationen rund 1,75 Kinder je Paar.
  let perFounder = 2;
  for (let g = 1, couples = 1; g < generations; g++) {
    const children = couples * 1.75;
    perFounder += children * (g < generations - 1 ? 1.75 : 1);
    couples = children * 0.8;
  }
  const founders = Math.max(2, Math.round(persons / perFounder));

  type Couple = { a: number; b: number; family: number };
  let couples: Couple[] = Array.from({ length: founders }, (_, f) => {
    const couple = { a: add(f, 0), b: add(founders + f, 0), family: f };
    relate("PARTNER_OF", couple.a, couple.b, 1805 + Math.floor(random() * 10));
    return couple;
  });
  for (let g = 1; g < generations; g++) {
    const born: { id: number; family: number; parents: Couple }[] = [];
    for (const c of couples) {
      const count = Math.floor(random() * 4.4);
      for (let k = 0; k < count; k++) {
        const id = add(c.family, g);
        relate("PARENT_OF", c.a, id);
        relate("PARENT_OF", c.b, id);
        born.push({ id, family: c.family, parents: c });
      }
    }
    if (g === generations - 1) break;
    const next: Couple[] = [];
    const taken = new Set<number>();
    for (const child of born) {
      if (taken.has(child.id) || random() > 0.85) continue;
      taken.add(child.id);
      let partner: number | null = null;
      if (random() < distant) {
        const others = born.filter((o) => !taken.has(o.id) && o.family !== child.family);
        if (others.length) partner = others[Math.floor(random() * others.length)].id;
      }
      partner ??= add(2 * founders + Math.floor(random() * founders), g);
      taken.add(partner);
      relate("PARTNER_OF", child.id, partner, Math.max(yearOf(child.id), yearOf(partner)) + 25);
      next.push({ a: child.id, b: partner, family: child.family });
      // Gelegentlich eine zweite Ehe.
      if (random() < 0.05) {
        const second = add(2 * founders + Math.floor(random() * founders), g);
        relate("PARTNER_OF", child.id, second, yearOf(child.id) + 38);
        next.push({ a: child.id, b: second, family: child.family });
      }
    }
    couples = next;
  }
  return data;
}

/** Mittlere von `runs` gemessenen Zeiten in Millisekunden (nach einem Lauf zum Aufwärmen). */
export function medianTime(run: () => unknown, runs = 5): number {
  run();
  const times = Array.from({ length: runs }, () => {
    const start = performance.now();
    run();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  return times[runs >> 1];
}
