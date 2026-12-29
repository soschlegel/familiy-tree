/**
 * Messung der Linienführung im Stammbaum: Kennzahlen je Ansicht, Linien durch
 * Karten (Kreuzungen und Überlagerungen: lib/line-check.ts) — und ein
 * erzeugter großer Bestand mit Heiraten zwischen entfernten Zweigen. Benutzt
 * von tests/tree-lines.test.ts (feste Regeln) und tests/tree-order.test.ts
 * (Zahlen für den Vergleich zweier Stände).
 */
import { EVENT_BOX, layoutGenerations, layoutTimeline } from "@/lib/layout-generations";
import { buildGraphIndex } from "@/lib/graph";
import { edgeLine, lineageOf, relationsFromReference, type RelativeInfo } from "@/lib/reference";
import { crossingPairs, firstAt, misleadingSpots, pieces, stackedPairs } from "@/lib/line-check";
import { COUPLE_CONNECTOR, layoutLines, type TreeLine } from "@/lib/tree-lines";
import { NODE_WIDTH, type LayoutNode, type TreeData } from "@/lib/tree-layout";

export type Layout = Pick<ReturnType<typeof layoutGenerations>, "nodes" | "edges" | "junctions">;
export type Timeline = ReturnType<typeof layoutTimeline>;

/** Gezeichnete Höhe der Karte (components/PersonNode.tsx); NODE_HEIGHT enthält etwas Luft. */
export const CARD_HEIGHT = 70;

export const cardWidth = (n: LayoutNode) => (n.partner ? NODE_WIDTH * 2 + COUPLE_CONNECTOR : NODE_WIDTH);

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
export const measureWhole = (l: Layout) => ({
  ...measure(layoutLines(l), cardBoxes(l.nodes), l.nodes),
  misleading: misleadingSpots(layoutLines(l), l.junctions).length,
  ...measureCalm(l),
});

/**
 * Ruhe des Bildes: waagerechte Strecken je Netz und Höhe (gemeinsame Stücke
 * von Geschwistern zählen einmal), die meisten Strecken nebeneinander an einer
 * Stelle eines Zwischenraums, waagerechter Weg vom Kind zu den Eltern, Anteil
 * leerer Fläche zwischen dem ersten und letzten Kasten der Ebenen.
 */
export function measureCalm(l: Layout, only: (line: TreeLine) => boolean = () => true) {
  const lines = layoutLines(l).filter(only);
  const strands = strandsOf(lines);
  const rows = new Map<number, LayoutNode[]>();
  for (const n of l.nodes) rows.set(n.y, [...(rows.get(n.y) ?? []), n]);
  const rowYs = [...rows.keys()].sort((a, b) => a - b);
  const gapOf = (y: number) => rowYs.filter((r) => r <= y).length;
  const ends = strands.flatMap((s) => [{ gap: gapOf(s.y), x: s.lo, by: 1 }, { gap: gapOf(s.y), x: s.hi, by: -1 }]);
  ends.sort((a, b) => a.gap - b.gap || a.x - b.x || a.by - b.by);
  let bundle = 0;
  ends.reduce((open, e) => {
    bundle = Math.max(bundle, open + e.by);
    return open + e.by;
  }, 0);
  const ways = lines.filter((line) => !line.id.startsWith("partner:") && !line.id.includes(":in:")).map((line) => Math.abs(line.points[0][0] - line.points.at(-1)![0]));
  ways.sort((a, b) => a - b);
  let filled = 0;
  let extent = 0;
  for (const row of rows.values()) {
    filled += row.reduce((sum, n) => sum + cardWidth(n), 0);
    extent += Math.max(...row.map((n) => n.x + cardWidth(n))) - Math.min(...row.map((n) => n.x));
  }
  return {
    length: Math.round(strands.reduce((sum, s) => sum + s.hi - s.lo, 0) / 1000),
    bundle,
    way90: Math.round(ways[Math.floor(ways.length * 0.9)] ?? 0),
    empty: Math.round((1 - filled / extent) * 100),
    height: Math.round(rowYs.at(-1)! - rowYs[0]),
  };
}

/** Verwandte der Bezugsperson mit ihren Ahnenlinien, wie der Server sie dem Baum mitgibt. */
export function referenceOf(data: TreeData, reference: string) {
  const index = buildGraphIndex(data.relationships.map((r) => ({ id: r.id, type: r.type, subtype: r.subtype, from: r.fromPersonId, to: r.toPersonId })));
  const sex = new Map(data.persons.map((p) => [p.id, p.gender]));
  const relatives = Object.fromEntries(relationsFromReference(index, (id) => sex.get(id) ?? "UNKNOWN", reference).relatives);
  return { relatives, lineage: lineageOf({ id: reference, relatives }) };
}

/** Dasselbe wie `measureCalm`, nur für die farbigen Ahnenlinien (Schalter „Linien“). */
export function measureLineage(l: Layout, relatives: Record<string, RelativeInfo>) {
  const members = new Map(l.nodes.map((n) => [n.person.id, n.partner ? [n.person.id, n.partner.id] : [n.person.id]]));
  const junctions = new Map(l.junctions.map((j) => [j.id, j]));
  const colored = (line: TreeLine) => {
    if (line.id.startsWith("partner:")) return false;
    const parents = members.get(line.from) ?? junctions.get(line.from)!.parentUnitIds.flatMap((id) => members.get(id)!);
    const children = members.get(line.to) ?? junctions.get(line.to)!.childUnitIds.flatMap((id) => members.get(id)!);
    return edgeLine(relatives, parents, children) !== null;
  };
  const { length, bundle, way90 } = measureCalm(l, colored);
  return { lineLength: length, lineBundle: bundle, lineWay90: way90 };
}

/** Waagerechte Strecken; gleiche Höhe und gleiches Netz verschmelzen. */
function strandsOf(lines: TreeLine[]) {
  const byPlace = new Map<string, { y: number; lo: number; hi: number }[]>();
  for (const h of pieces(lines).horizontal) {
    const key = `${lines[h.line].net}|${Math.round(h.at * 100)}`;
    byPlace.set(key, [...(byPlace.get(key) ?? []), { y: h.at, lo: h.lo, hi: h.hi }]);
  }
  return [...byPlace.values()].flatMap((list) => {
    const merged: typeof list = [];
    for (const s of list.sort((a, b) => a.lo - b.lo)) {
      const last = merged.at(-1);
      if (last && s.lo <= last.hi) last.hi = Math.max(last.hi, s.hi);
      else merged.push({ ...s });
    }
    return merged;
  });
}

/** Zufallszahlen von 0 bis 1 mit festem Startwert (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Erzeugter Bestand: mehrere Stammpaare, deren Nachkommen über sieben
 * Generationen teils Zugezogene, teils Nachkommen ANDERER Stammpaare heiraten.
 * Fester Startwert — gleiche Angaben, gleiche Daten; nur erfundene Namen.
 */
export function distantMarriages(persons: number, seed = 1, { generations = 7, distant = 0.12 } = {}): TreeData {
  const random = randomFrom(seed);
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

/**
 * Bestand in der Größe eines echten, über Jahre gewachsenen Stammbaums: rund
 * 2165 Personen und 3733 Beziehungen, elf Generationen ab 1700, mehrere
 * Stammpaare. Anders als `distantMarriages` haben Zugeheiratete oft eigene
 * bekannte Vorfahren (samt Geschwistern), Heiraten in andere Zweige bleiben
 * die Ausnahme, manche Zweige enden früh, einige kleine Familien stehen
 * unverbunden daneben, und älteren Personen fehlt oft das Geburtsdatum.
 * Fester Startwert, erfundene Namen. `reference` ist jemand aus der jüngsten
 * Generation mit vielen bekannten Vorfahren.
 */
export function grownStock(seed = 22, { persons = 2165, founders = 6 } = {}): { data: TreeData; reference: string } {
  const random = randomFrom(seed);
  const data: TreeData = { persons: [], relationships: [] };
  const LAST = 10;
  const date = (year: number) => `${year}-01-01T00:00:00.000Z`;
  const born: number[] = [];
  const generationOf: number[] = [];
  const familyOf: number[] = [];
  const parentsOf = new Map<number, [number, number]>();
  let families = 0;
  const add = (family: number, generation: number) => {
    const n = data.persons.length;
    const year = 1700 + generation * 29 + Math.floor(random() * 14);
    const undated = random() < (generation < 5 ? 0.2 : 0.04);
    const dead = year < 1935 && random() < 0.7;
    data.persons.push({
      id: `g${String(n).padStart(5, "0")}`,
      givenName: `Vorname${String(Math.floor(random() * 1000)).padStart(3, "0")}`,
      familyName: `Familie${String(family).padStart(3, "0")}`,
      gender: n % 2 ? "MALE" : "FEMALE",
      birthDate: undated ? null : date(year),
      deathDate: dead ? date(year + 25 + Math.floor(random() * 60)) : null,
      primaryMediaId: null,
    });
    born.push(year);
    generationOf.push(generation);
    familyOf.push(family);
    return n;
  };
  const relate = (type: "PARENT_OF" | "PARTNER_OF", from: number, to: number, year?: number) =>
    data.relationships.push({
      id: `s${String(data.relationships.length).padStart(5, "0")}`,
      type,
      subtype: type === "PARENT_OF" ? "BIOLOGICAL" : "MARRIED",
      fromPersonId: data.persons[from].id,
      toPersonId: data.persons[to].id,
      startDate: year ? date(year) : null,
      endDate: null,
      primaryMediaId: null,
    });
  type Couple = [number, number];
  const marry = (a: number, b: number): Couple => {
    data.persons[b].gender = data.persons[a].gender === "MALE" ? "FEMALE" : "MALE";
    relate("PARTNER_OF", a, b, random() < 0.7 ? Math.max(born[a], born[b]) + 24 : undefined);
    return [a, b];
  };
  const child = (couple: Couple, generation: number) => {
    const id = add(familyOf[couple[0]], generation);
    for (const p of couple) relate("PARENT_OF", p, id);
    parentsOf.set(id, couple);
    return id;
  };
  /** Zugeheiratet: manchmal mit eigenen Eltern, Geschwistern und weiteren Vorfahren. */
  const outsider = (generation: number): number => {
    const known = generation > 0 && random() < 0.32;
    if (!known) return add(families++, generation);
    const father = outsider(generation - 1);
    const couple = marry(father, add(families++, generation - 1));
    const id = child(couple, generation);
    for (let k = Math.floor(random() * 3); k > 0; k--) child(couple, generation);
    return id;
  };
  let couples: Couple[] = Array.from({ length: founders }, () => marry(add(families++, 0), add(families++, 0)));
  for (let g = 1; g <= LAST; g++) {
    const children = couples.flatMap((c) => Array.from({ length: 1 + Math.floor(random() * 4.2) }, () => child(c, g)));
    couples = [];
    const taken = new Set<number>();
    for (const c of children) {
      if (taken.has(c) || g === LAST || random() > 0.46) continue;
      taken.add(c);
      const others = random() < 0.09 ? children.filter((o) => !taken.has(o) && familyOf[o] !== familyOf[c]) : [];
      const partner = others.length ? others[Math.floor(random() * others.length)] : outsider(g);
      taken.add(partner);
      couples.push(marry(c, partner));
      if (random() < 0.06) couples.push(marry(c, add(families++, g)));
    }
  }
  // Kleine Familien ohne Verbindung, bis die Größe erreicht ist.
  while (data.persons.length < persons) {
    const g = Math.floor(random() * (LAST - 1));
    const couple = marry(add(families++, g), add(families++, g));
    for (let k = Math.min(Math.floor(random() * 4), persons - data.persons.length); k > 0; k--) child(couple, g + 1);
  }
  const ancestors = (id: number): number => (parentsOf.get(id) ?? []).reduce((sum, p) => sum + 1 + ancestors(p), 0);
  let reference = 0;
  let most = -1;
  data.persons.forEach((_, i) => {
    if (generationOf[i] < LAST - 1) return;
    const count = ancestors(i);
    if (count > most) [reference, most] = [i, count];
  });
  return { data, reference: data.persons[reference].id };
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
