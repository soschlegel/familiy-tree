import { describe, expect, it } from "vitest";

import { focusSubgraph, layoutFocus } from "@/lib/focus-tree";
import { layoutGenerations, layoutTimeline } from "@/lib/layout-generations";
import { assignDrops, COUPLE_CONNECTOR, layoutLines, parentLinePoints, timelineLines } from "@/lib/tree-lines";
import { NODE_HEIGHT, NODE_WIDTH, type TreeData } from "@/lib/tree-layout";
import { mockData, mockTreeData } from "./helpers";
import { cardBoxes, crossingPairs, distantMarriages, isVertical, segments, span, stackedPairs, throughBoxes, timelineBoxes, type Layout } from "./tree-metrics";

const whole = (layout: Layout) => ({ lines: layoutLines(layout), boxes: cardBoxes(layout.nodes) });
const crossings = (layout: Layout) => crossingPairs(layoutLines(layout));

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
      const { lines, boxes } = whole(layout);
      expect(throughBoxes(lines, boxes)).toEqual([]);
      expect(stackedPairs(lines)).toEqual([]);
    }
  });

  it("ganzer Baum: wenige Kreuzungen, auch zwischen entfernten Zweigen", () => {
    // Mit Baryzentrum von der alphabetischen Reihenfolge aus waren es 39 bzw.
    // ohne Ehen 96, im erzeugten Bestand 906 (tests/tree-order.test.ts).
    const mock = mockTreeData();
    expect(crossings(layoutGenerations(mock)).length).toBeLessThanOrEqual(17);
    const descent = { ...mock, relationships: mock.relationships.filter((r) => r.type === "PARENT_OF") };
    expect(crossings(layoutGenerations(descent)).length).toBeLessThanOrEqual(47);
    expect(crossings(layoutGenerations(distantMarriages(400, 4))).length).toBeLessThanOrEqual(560);
  });

  it("Fokus-Ansicht: kaum noch Kreuzungen", () => {
    // Über alle 199 Fokuspersonen zusammen; mit festen Spuren reihum waren es
    // 29. Übrig bleibt die Patchwork-Familie (je zwei Kreuzungen).
    const total = allFocusLayouts().reduce((sum, l) => sum + crossings(l).length, 0);
    expect(total).toBeLessThanOrEqual(10);
  });
});

describe("Linienführung im Zeitstrahl", () => {
  it("läuft durch keine Karte und keine Hochzeit, nichts liegt aufeinander (Mock-Daten)", () => {
    // Mit festen Spuren: 573 Durchläufe, 172 Überlagerungen, 970 Kreuzungen.
    const mock = mockTreeData();
    const descent = { ...mock, relationships: mock.relationships.filter((r) => r.type === "PARENT_OF") };
    for (const [data, most] of [[mock, 460], [descent, 72]] as const) {
      const t = layoutTimeline(data);
      const lines = timelineLines(t);
      expect(throughBoxes(lines, timelineBoxes(t))).toEqual([]);
      expect(stackedPairs(lines)).toEqual([]);
      expect(stackedPairs(lines, "vertical")).toEqual([]);
      expect(crossingPairs(lines).length).toBeLessThanOrEqual(most);
    }
  });

  it("jede Linie besteht nur aus senkrechten und waagerechten Stücken und beginnt am Kasten senkrecht", () => {
    for (const line of timelineLines(layoutTimeline(mockTreeData()))) {
      const pieces = segments(line);
      for (const [a, b] of pieces) expect(Math.min(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])), line.id).toBeLessThan(0.5);
      expect(isVertical(pieces[0]), line.id).toBe(true);
      if (!line.id.includes(":in:")) expect(isVertical(pieces.at(-1)!), line.id).toBe(true);
    }
  });

  it("verkraftet widersprüchliche Daten: Kind älter als der Elternteil, ohne Geburtsjahr, Ringschluss", () => {
    const data: TreeData = {
      persons: [person("a", 1950), person("b", 1900), person("c"), person("d", 1950)],
      relationships: [rel("PARENT_OF", "a", "b"), rel("PARENT_OF", "c", "b"), rel("PARENT_OF", "b", "a"), rel("PARTNER_OF", "a", "d")],
    };
    const t = layoutTimeline(data);
    for (const l of timelineLines(t)) for (const [x, y] of l.points) expect(Number.isFinite(x) && Number.isFinite(y), l.id).toBe(true);
    expect(layoutTimeline({ persons: [], relationships: [] }).nodes).toEqual([]);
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
