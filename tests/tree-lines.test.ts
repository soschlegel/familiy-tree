import { describe, expect, it } from "vitest";

import { focusSubgraph, layoutFocus } from "@/lib/focus-tree";
import { layoutGenerations } from "@/lib/layout-generations";
import { assignDrops, COUPLE_CONNECTOR, layoutLines, parentLinePoints, type Point, type TreeLine } from "@/lib/tree-lines";
import { NODE_HEIGHT, NODE_WIDTH, type LayoutNode, type TreeData } from "@/lib/tree-layout";
import { mockData, mockTreeData } from "./helpers";

type Layout = ReturnType<typeof layoutGenerations>;

/** Gezeichnete Höhe der Karte (components/PersonNode.tsx); NODE_HEIGHT enthält etwas Luft. */
const CARD_HEIGHT = 70;

const width = (n: LayoutNode) => (n.partner ? NODE_WIDTH * 2 + COUPLE_CONNECTOR : NODE_WIDTH);
const segments = (l: TreeLine) =>
  l.points
    .slice(1)
    .map((q, i): [Point, Point] => [l.points[i], q])
    .filter(([a, b]) => Math.abs(a[0] - b[0]) > 0.5 || Math.abs(a[1] - b[1]) > 0.5);
const isVertical = ([a, b]: [Point, Point]) => Math.abs(a[0] - b[0]) < 0.5;
const span = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);

/** Linien, die durch eine Personenkarte laufen. */
function throughCards(layout: Layout): string[] {
  const hits: string[] = [];
  for (const line of layoutLines(layout)) {
    for (const n of layout.nodes) {
      const hit = segments(line).some(([a, b]) => {
        const [x0, x1] = span(a[0], b[0]);
        const [y0, y1] = span(a[1], b[1]);
        return x0 < n.x + width(n) - 1 && x1 > n.x + 1 && y0 < n.y + CARD_HEIGHT - 1 && y1 > n.y + 1;
      });
      if (hit) hits.push(`${line.id} × ${n.person.id}`);
    }
  }
  return hits;
}

/** Paare von Linien verschiedener Herkunft, die sich kreuzen. */
function crossings(layout: Layout): string[] {
  const lines = layoutLines(layout);
  const found: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[i].net === lines[j].net) continue;
      const crosses = segments(lines[i]).some((s) =>
        segments(lines[j]).some((t) => {
          if (isVertical(s) === isVertical(t)) return false;
          const [v, h] = isVertical(s) ? [s, t] : [t, s];
          const [y0, y1] = span(v[0][1], v[1][1]);
          const [x0, x1] = span(h[0][0], h[1][0]);
          return v[0][0] > x0 + 0.5 && v[0][0] < x1 - 0.5 && h[0][1] > y0 + 0.5 && h[0][1] < y1 - 0.5;
        }),
      );
      if (crosses) found.push(`${lines[i].id} × ${lines[j].id}`);
    }
  }
  return found;
}

/** Waagerechte Stücke verschiedener Netze, die aufeinanderliegen. */
function stackedBuses(layout: Layout): string[] {
  const lines = layoutLines(layout);
  const found: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[i].net === lines[j].net) continue;
      for (const [a, b] of segments(lines[i]).filter((s) => !isVertical(s))) {
        for (const [c, d] of segments(lines[j]).filter((s) => !isVertical(s))) {
          const [x0, x1] = span(a[0], b[0]);
          const [u0, u1] = span(c[0], d[0]);
          if (Math.abs(a[1] - c[1]) < 1 && Math.min(x1, u1) - Math.max(x0, u0) > 1) found.push(`${lines[i].id} = ${lines[j].id}`);
        }
      }
    }
  }
  return found;
}

const person = (id: string, birthYear: number | null = null): TreeData["persons"][number] => ({
  id,
  givenName: id,
  familyName: null,
  gender: "UNKNOWN",
  birthDate: birthYear ? `${birthYear}-01-01T00:00:00.000Z` : null,
  deathDate: null,
  primaryMediaId: null,
});
const rel = (type: "PARENT_OF" | "PARTNER_OF", from: string, to: string): TreeData["relationships"][number] => ({
  id: `${type}:${from}>${to}`,
  type,
  subtype: type === "PARENT_OF" ? "BIOLOGICAL" : "MARRIED",
  fromPersonId: from,
  toPersonId: to,
  startDate: null,
  endDate: null,
  primaryMediaId: null,
});

const allFocusLayouts = () => {
  const data = mockTreeData();
  return data.persons.map((p) => layoutFocus(focusSubgraph(data, p.id)!));
};

describe("Linienführung (Mock-Daten)", () => {
  it("keine Linie läuft durch eine Karte, keine zwei Linien liegen aufeinander", () => {
    for (const layout of [layoutGenerations(mockTreeData()), ...allFocusLayouts()]) {
      expect(throughCards(layout)).toEqual([]);
      expect(stackedBuses(layout)).toEqual([]);
    }
  });

  it("Fokus-Ansicht: kaum noch Kreuzungen", () => {
    // Über alle 199 Fokuspersonen zusammen; mit festen Spuren reihum waren es
    // 29. Übrig bleibt die Patchwork-Familie (je zwei Kreuzungen).
    const total = allFocusLayouts().reduce((sum, l) => sum + crossings(l).length, 0);
    expect(total).toBeLessThanOrEqual(10);
  });
});

describe("Linien verschiedener Eltern", () => {
  it("setzen sich nie senkrecht fort, als wäre es eine", () => {
    // Zweite Ehe: Das Kind steht genau unter der Mitte des ersten Paars —
    // dessen Linie darf nicht in die zum Kind übergehen.
    const layout = layoutFocus(focusSubgraph(mockTreeData(), mockData().landmarks.divorced.person)!);
    const lines = layoutLines(layout);
    for (const a of lines) {
      for (const b of lines) {
        if (a.net === b.net || a.from === b.from) continue;
        for (const s of segments(a).filter(isVertical)) {
          for (const t of segments(b).filter(isVertical)) {
            const [s0, s1] = span(s[0][1], s[1][1]);
            const [t0, t1] = span(t[0][1], t[1][1]);
            const overlap = Math.min(s1, t1) - Math.max(s0, t0);
            // Gemeinsame Senkrechte nur, wenn sie zum selben Kind führt oder vom selben Elternteil kommt.
            if (Math.abs(s[0][0] - t[0][0]) < 3 && a.to !== b.to) expect(overlap, `${a.id} / ${b.id}`).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });

  it("Ehe-Linie beginnt unter der Person, die die Ehe eingeht", () => {
    const { person: id, secondSpouse } = mockData().landmarks.divorced;
    const layout = layoutFocus(focusSubgraph(mockTreeData(), id)!);
    const couple = layout.nodes.find((n) => n.person.id === id || n.partner?.id === id)!;
    expect(couple.partner).not.toBeNull();
    const line = layoutLines(layout).find((l) => l.id.startsWith("partner:") && [l.from, l.to].includes(secondSpouse))!;
    const end = line.from === secondSpouse ? line.points.at(-1)! : line.points[0];
    const left = couple.person.id === id ? couple.x : couple.x + NODE_WIDTH + COUPLE_CONNECTOR;
    expect(end[0]).toBeGreaterThan(left);
    expect(end[0]).toBeLessThan(left + NODE_WIDTH);
  });
});

describe("Doppelkarten", () => {
  it("jeder Partner steht auf der Seite seiner Eltern", () => {
    // Nach dem Alphabet stünde „a“ links — die Eltern von „z“ stehen aber links.
    const data: TreeData = {
      persons: ["b1", "b2", "c1", "c2", "a", "z", "k"].map((id) => person(id)),
      relationships: [
        rel("PARTNER_OF", "b1", "b2"),
        rel("PARTNER_OF", "c1", "c2"),
        rel("PARTNER_OF", "a", "z"),
        rel("PARENT_OF", "b1", "z"),
        rel("PARENT_OF", "b2", "z"),
        rel("PARENT_OF", "c1", "a"),
        rel("PARENT_OF", "c2", "a"),
        rel("PARENT_OF", "a", "k"),
        rel("PARENT_OF", "z", "k"),
      ],
    };
    const layout = layoutGenerations(data);
    expect(crossings(layout)).toEqual([]);
    const couple = layout.nodes.find((n) => n.partner && [n.person.id, n.partner.id].includes("a"))!;
    const xOf = (id: string) => layout.nodes.find((n) => n.person.id === id || n.partner?.id === id)!.x;
    expect(couple.person.id).toBe(xOf("b1") < xOf("c1") ? "z" : "a");
    // Jede Kante zeigt auf einen Knoten, den es gibt.
    const ids = new Set(layout.nodes.map((n) => n.person.id));
    for (const e of layout.edges) expect(ids.has(e.sourceId) && ids.has(e.targetId), e.id).toBe(true);
  });
});

describe("Korridore", () => {
  it("wechseln nur zwischen den Reihen die Spalte, nie auf Höhe der Karten", () => {
    const drop = 34;
    const pitch = NODE_HEIGHT + 112;
    const points = parentLinePoints([0, NODE_HEIGHT], [600, 3 * pitch], {
      drop,
      waypoints: [1, 2].map((g) => ({ x: g * 200, y: g * pitch + NODE_HEIGHT / 2, drop })),
    });
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      if (Math.abs(a[0] - b[0]) < 0.5) continue;
      const inRow = a[1] % pitch;
      expect(inRow, `${a} → ${b}`).toBeGreaterThan(NODE_HEIGHT);
    }
  });
});

describe("assignDrops", () => {
  it("legt die Linie nach oben, die sonst gekreuzt würde", () => {
    // a führt von 0 nach 300, b von 100 nach 400: Läuft a unten, kreuzt nichts doppelt.
    const drops = assignDrops(
      [
        { key: "a", up: [0], down: [300] },
        { key: "b", up: [100], down: [400] },
      ],
      112,
    );
    expect(drops.get("a")!).toBeGreaterThan(drops.get("b")!);
  });

  it("lässt getrennte Linien auf derselben Höhe und bleibt auch bei vielen im Zwischenraum", () => {
    const apart = assignDrops(
      [
        { key: "a", up: [0], down: [100] },
        { key: "b", up: [200], down: [300] },
      ],
      112,
    );
    expect(apart.get("a")).toBe(apart.get("b"));
    const many = assignDrops(
      Array.from({ length: 30 }, (_, i) => ({ key: `n${i}`, up: [i], down: [1000 - i] })),
      112,
    );
    expect(new Set(many.values()).size).toBe(30);
    for (const d of many.values()) expect(d).toBeLessThan(112);
  });
});
