import { describe, expect, it } from "vitest";

import { focusSubgraph, layoutFocus } from "@/lib/focus-tree";
import { layoutGenerations, layoutTimeline } from "@/lib/layout-generations";
import { crossingPairs, isVertical, misleadingSpots, segments, span, stackedPairs } from "@/lib/line-check";
import { COUPLE_CONNECTOR, layLanes, layoutLines, parentLinePoints, timelineLines } from "@/lib/tree-lines";
import { NODE_HEIGHT, NODE_WIDTH, type TreeData } from "@/lib/tree-layout";
import { mockData, mockTreeData } from "./helpers";
import { cardBoxes, distantMarriages, throughBoxes, timelineBoxes, type Layout } from "./tree-metrics";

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
    // ohne Ehen 96, im erzeugten Bestand 906; ohne die Ordnung entlang der
    // Verwandtschaft (`smoothOrder`) 17, 47 und 559.
    const mock = mockTreeData();
    expect(crossings(layoutGenerations(mock)).length).toBeLessThanOrEqual(11);
    const descent = { ...mock, relationships: mock.relationships.filter((r) => r.type === "PARENT_OF") };
    expect(crossings(layoutGenerations(descent)).length).toBeLessThanOrEqual(21);
    expect(crossings(layoutGenerations(distantMarriages(400, 4))).length).toBeLessThanOrEqual(182);
  });

  it("Fokus-Ansicht: kaum noch Kreuzungen", () => {
    // Über alle 199 Fokuspersonen zusammen; mit festen Spuren reihum waren es
    // 29. Übrig bleibt die Patchwork-Familie (höchstens zwei je Ansicht).
    const total = allFocusLayouts().reduce((sum, l) => sum + crossings(l).length, 0);
    expect(total).toBeLessThanOrEqual(6);
  });
});

/** Alle Ansichten der Mock-Daten in Generationen- und Fokus-Ansicht, je mit beiden Verfahren. */
function* allViews(): Generator<{ name: string; now: Layout; former: () => Layout }> {
  const mock = mockTreeData();
  const families = [...new Set(mock.persons.flatMap((p) => p.familyIds ?? []))].sort();
  for (let pick = 0; pick < 1 << families.length; pick++) {
    // Keine gewählt heißt: alle anzeigen (wie components/FamilyTree.tsx).
    const chosen = families.filter((_, i) => pick & (1 << i));
    const keep = new Set(mock.persons.filter((p) => pick === 0 || p.familyIds?.some((id) => chosen.includes(id))).map((p) => p.id));
    for (const marriages of [true, false]) {
      const data: TreeData = {
        persons: mock.persons.filter((p) => keep.has(p.id)),
        relationships: mock.relationships.filter((r) => keep.has(r.fromPersonId) && keep.has(r.toPersonId) && (marriages || r.type === "PARENT_OF")),
      };
      yield {
        name: `Familien ${chosen.join("+") || "alle"}${marriages ? "" : " ohne Ehen"}`,
        now: layoutGenerations(data),
        former: () => layoutGenerations(data, { order: "former" }),
      };
    }
  }
  const seen = new Set<string>();
  for (const { id } of mock.persons) {
    for (let up = 1; up <= 4; up++) {
      for (let down = 1; down <= 4; down++) {
        const focus = focusSubgraph(mock, id, { up, down })!;
        // Reicht der Bestand nicht tiefer, wäre es noch einmal derselbe Ausschnitt.
        const key = `${id}|${focus.persons.map((p) => p.id).join()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        for (const showMarriages of [true, false]) {
          yield {
            name: `Fokus ${id}, ${up} auf, ${down} ab${showMarriages ? "" : " ohne Ehen"}`,
            now: layoutFocus(focus, { showMarriages }),
            former: () => layoutFocus(focus, { showMarriages, order: "former" }),
          };
        }
      }
    }
  }
}

describe("Jede Familienauswahl, jede Fokusperson, jede Tiefe (Mock-Daten)", () => {
  it("nie mehr Kreuzungen als mit dem früheren Verfahren, keine vorgetäuschte Abstammung", { timeout: 60_000 }, () => {
    const worse: string[] = [];
    const misleading: string[] = [];
    let views = 0;
    for (const { name, now, former } of allViews()) {
      views++;
      const lines = layoutLines(now);
      const count = crossingPairs(lines).length;
      if (count > 0) {
        const before = crossings(former()).length;
        if (count > before) worse.push(`${name}: ${before} → ${count}`);
      }
      const spots = [...misleadingSpots(lines, now.junctions).map((s) => s.id), ...stackedPairs(lines), ...stackedPairs(lines, "vertical"), ...throughBoxes(lines, cardBoxes(now.nodes))];
      if (spots.length > 0) misleading.push(`${name}: ${spots.join(", ")}`);
    }
    expect(views).toBeGreaterThan(1000);
    expect(worse).toEqual([]);
    expect(misleading).toEqual([]);
  });

  it("gilt auch im erzeugten Bestand mit entfernten Heiraten", { timeout: 60_000 }, () => {
    // Hier hatten zwei Fokuspersonen einmal fünf statt drei Kreuzungen.
    const data = distantMarriages(200, 3);
    for (const { id } of data.persons) {
      const focus = focusSubgraph(data, id, { up: 4, down: 4 })!;
      const now = layoutFocus(focus);
      expect(crossings(now).length, id).toBeLessThanOrEqual(crossings(layoutFocus(focus, { order: "former" })).length);
      expect(misleadingSpots(layoutLines(now), now.junctions), id).toEqual([]);
    }
  });
});

describe("misleadingSpots", () => {
  const line = (id: string, from: string, to: string, points: [number, number][]) => ({ id, net: id, from, to, points });
  const junction = { id: "j", x: 100, y: 60, parentUnitIds: ["b", "c"], childUnitIds: ["k"] };
  const own = [
    line("in", "b", "j", [[200, 0], [200, 64], [100, 64]]),
    line("out", "j", "k", [[100, 64], [100, 100]]),
  ].map((l) => ({ ...l, net: "j" }));

  it("erkennt einen Treffpunkt unter der Linie eines fremden Elternteils", () => {
    const foreign = line("fremd", "a", "x", [[100, 0], [100, 40], [0, 40], [0, 100]]);
    const spots = misleadingSpots([foreign, ...own], [junction]);
    expect(spots.length).toBeGreaterThan(0);
    // Auflösen lässt sich das am Kind des Treffpunkts, am fremden Kind oder am fremden Elternteil.
    expect(spots[0].movable).toEqual([["k"], ["x"], ["a"]]);
    const aside = { ...foreign, points: foreign.points.map(([x, y]): [number, number] => [x === 100 ? 84 : x, y]) };
    expect(misleadingSpots([aside, ...own], [junction])).toEqual([]);
  });

  it("lässt gelten, was stimmt: Fortsetzung zum eigenen Kind, gemeinsamer Ansatz", () => {
    // b hat noch ein Kind allein; dessen Linie zweigt über dem Treffpunkt ab, unter dem b selbst steht.
    const under = { ...junction, x: 200 };
    const lines = [
      line("allein", "b", "x", [[200, 0], [200, 40], [0, 40], [0, 100]]),
      { ...line("in", "b", "j", [[200, 0], [200, 64]]), net: "j" },
      { ...line("out", "j", "k", [[200, 64], [200, 100]]), net: "j" },
    ];
    expect(misleadingSpots(lines, [under])).toEqual([]);
  });
});

describe("Linienführung im Zeitstrahl", () => {
  it("läuft durch keine Karte und keine Hochzeit, nichts liegt aufeinander (Mock-Daten)", () => {
    // Mit festen Spuren: 573 Durchläufe, 172 Überlagerungen, 970 Kreuzungen; später 460 bzw. ohne Ehen 72.
    const mock = mockTreeData();
    const descent = { ...mock, relationships: mock.relationships.filter((r) => r.type === "PARENT_OF") };
    for (const [data, most] of [[mock, 297], [descent, 24]] as const) {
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

describe("Zeitstrahl: Personen ohne Geburtsdatum", () => {
  const data: TreeData = {
    persons: [
      { ...person("ahn"), deathDate: "1771-01-01T00:00:00.000Z" },
      person("kind", 1735),
      person("jung", 1990),
      person("fremd"),
      person("fremdesKind"),
    ],
    relationships: [rel("PARENT_OF", "ahn", "kind"), rel("PARENT_OF", "fremd", "fremdesKind")],
  };
  const t = layoutTimeline(data);
  const node = (id: string) => t.nodes.find((n) => n.person.id === id)!;

  it("stehen auf ihrem geschätzten Jahr, gekennzeichnet und über ihren Kindern", () => {
    expect(node("ahn").estimated).toBe(true);
    expect(node("ahn").y).toBeLessThan(node("kind").y);
    expect(node("kind").estimated).toBeUndefined();
    // Das Datum selbst bleibt leer.
    expect(node("ahn").person.birthDate).toBeNull();
    expect(t.axis.minYear).toBeLessThan(1735);
  });

  it("ohne jeden Anhaltspunkt: eigenes Band, in dem keine Jahre mehr stehen", () => {
    expect(t.axis.undated!.count).toBe(2);
    for (const id of ["fremd", "fremdesKind"]) {
      expect(node(id).y).toBeGreaterThan(t.axis.undated!.y);
      expect(node(id).estimated).toBeUndefined();
    }
    // Auch dort steht das Kind unter dem Elternteil.
    expect(node("fremdesKind").y).toBeGreaterThan(node("fremd").y);
    expect(Math.max(...t.axis.ticks.map((x) => x.year))).toBeLessThanOrEqual(1990);
    for (const tick of t.axis.ticks) expect(tick.y).toBeLessThan(t.axis.undated!.y);
    for (const n of t.nodes) if (n.person.birthDate) expect(n.y + NODE_HEIGHT).toBeLessThan(t.axis.undated!.y);
  });

  it("ohne ein einziges Jahr bleibt die Achse leer; mit Datum bei allen gibt es kein Band", () => {
    const none = layoutTimeline({ persons: [person("a"), person("b")], relationships: [rel("PARTNER_OF", "a", "b")] });
    expect(none.axis.ticks).toEqual([]);
    expect(none.axis.undated!.count).toBe(2);
    expect(layoutTimeline({ persons: [person("a", 1900)], relationships: [] }).axis.undated).toBeNull();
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

describe("layLanes", () => {
  it("legt die Linie nach oben, die sonst gekreuzt würde", () => {
    // a führt von 0 nach 300, b von 100 nach 400: Läuft a unten, kreuzt nichts doppelt.
    const drops = layLanes(
      [
        { key: "a", up: [0], down: [300] },
        { key: "b", up: [100], down: [400] },
      ],
      112,
    ).drops;
    expect(drops.get("a")!).toBeGreaterThan(drops.get("b")!);
  });

  it("lässt getrennte Linien auf derselben Höhe und macht vielen Platz", () => {
    const apart = layLanes(
      [
        { key: "a", up: [0], down: [100] },
        { key: "b", up: [200], down: [300] },
      ],
      112,
    ).drops;
    expect(apart.get("a")).toBe(apart.get("b"));
    // Reicht der Platz nicht, wächst der Zwischenraum, statt dass die Linien verschmelzen.
    const many = layLanes(
      Array.from({ length: 30 }, (_, i) => ({ key: `n${i}`, up: [i], down: [1000 - i] })),
      112,
    );
    const heights = [...many.drops.values()].sort((a, b) => a - b);
    expect(heights).toHaveLength(30);
    heights.forEach((h, i) => i > 0 && expect(h - heights[i - 1]).toBeGreaterThanOrEqual(12 - 1e-6));
    expect(many.gap).toBeGreaterThan(heights.at(-1)!);
  });
});
