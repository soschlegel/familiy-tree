import { describe, expect, it } from "vitest";

import { focusSubgraph, layoutFocus } from "@/lib/focus-tree";
import { alphabeticalOrder, layerOrders, orderLayers, type LayerGraph } from "@/lib/layer-order";
import { layoutGenerations, layoutTimeline } from "@/lib/layout-generations";
import type { TreeData } from "@/lib/tree-layout";
import { timelineLines } from "@/lib/tree-lines";
import { mockTreeData } from "./helpers";
import { expectTiming } from "./timing";
import { distantMarriages, measure, measureWhole, medianTime, timelineBoxes } from "./tree-metrics";

/** Kreuzungen der Linienstücke bei gegebenen Stellen, durch Vergleich aller Paare. */
function crossingsOf({ layer, links }: LayerGraph, at: number[]): number {
  let total = 0;
  links.forEach(([a, b], i) => {
    for (const [c, d] of links.slice(i + 1)) if (layer[a] === layer[c] && (at[a] - at[c]) * (at[b] - at[d]) < 0) total++;
  });
  return total;
}

describe("orderLayers", () => {
  it("vergibt je Ebene jede Stelle genau einmal", () => {
    const graph: LayerGraph = { layer: [0, 0, 1, 1, 1, 2], links: [[0, 4], [1, 2], [2, 5], [4, 5]] };
    const at = orderLayers(graph);
    for (const g of [0, 1, 2]) {
      const places = at.filter((_, v) => graph.layer[v] === g).sort((a, b) => a - b);
      expect(places).toEqual(places.map((_, i) => i));
    }
    expect(orderLayers({ layer: [], links: [] })).toEqual([]);
    expect(alphabeticalOrder({ layer: [], links: [] })).toEqual([]);
  });

  it("entwirrt Zweige, die in der Ausgangsreihenfolge verschränkt stehen", () => {
    // Zwei Zweige, abwechselnd nummeriert, unten durch ein gemeinsames Kind verbunden.
    const graph: LayerGraph = {
      layer: [0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3],
      links: [[0, 2], [0, 4], [1, 3], [1, 5], [2, 6], [2, 8], [4, 7], [3, 9], [8, 10], [9, 10]],
    };
    expect(crossingsOf(graph, graph.layer.map((_, v) => v))).toBeGreaterThan(0);
    expect(crossingsOf(graph, orderLayers(graph))).toBe(0);
    expect(crossingsOf(graph, alphabeticalOrder(graph))).toBeLessThanOrEqual(crossingsOf(graph, graph.layer.map((_, v) => v)));
  });

  it("nennt mehrere Vorschläge, den mit den wenigsten Kreuzungen zuerst", () => {
    // Vollständig verbundene Dreiergruppen: ohne Kreuzung geht es nicht.
    const links = [0, 1, 2].flatMap((a) => [3, 4, 5].map((b): [number, number] => [a, b]));
    const graph: LayerGraph = { layer: [0, 0, 0, 1, 1, 1], links };
    const counts = layerOrders(graph).map((at) => crossingsOf(graph, at));
    expect(counts.length).toBeGreaterThan(1);
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
    expect(orderLayers(graph)).toEqual(layerOrders(graph)[0]);
  });

  it("stellt nicht verbundene Gruppen nebeneinander", () => {
    const at = orderLayers({ layer: [0, 0, 1, 1, 1, 1], links: [[0, 3], [0, 5], [1, 2], [1, 4]] });
    expect(Math.max(at[3], at[5])).toBeLessThan(Math.min(at[2], at[4]));
  });
});

describe("Anordnung im Ganzen", () => {
  it("bleibt beständig: Fehlt eine Person, stehen die übrigen fast alle wie zuvor", () => {
    const mock = mockTreeData();
    const places = (data: TreeData) => new Map(layoutGenerations(data).nodes.map((n) => [n.person.id, n]));
    const before = places(mock);
    let swapped = 0;
    let pairs = 0;
    for (const gone of mock.persons.slice(-10)) {
      const after = places({
        persons: mock.persons.filter((p) => p !== gone),
        relationships: mock.relationships.filter((r) => r.fromPersonId !== gone.id && r.toPersonId !== gone.id),
      });
      const ids = [...after.keys()].filter((id) => before.has(id));
      for (const a of ids) {
        for (const b of ids) {
          const [a0, b0, a1, b1] = [before.get(a)!, before.get(b)!, after.get(a)!, after.get(b)!];
          if (a >= b || a0.y !== b0.y || a1.y !== b1.y) continue;
          pairs++;
          if ((a0.x - b0.x) * (a1.x - b1.x) < 0) swapped++;
        }
      }
    }
    expect(swapped / pairs).toBeLessThan(0.05);
  });

  it("großer Bestand: gut die Hälfte weniger Kreuzungen, ohne lange zu rechnen", () => {
    const data = distantMarriages(3000);
    expect(data.persons.length).toBeGreaterThan(3000);
    const start = performance.now();
    const layout = layoutGenerations(data);
    expectTiming("Generationenansicht mit gut 4000 Personen", performance.now() - start, 2000);
    // Vor dem Verfahren in lib/layer-order.ts: 51 307.
    expect(measureWhole(layout).crossings).toBeLessThanOrEqual(25_500);
  });
});

/**
 * Messung für den Vergleich zweier Stände, läuft nur auf Wunsch:
 *   TREE_METRICS=1 npx vitest run tests/tree-order.test.ts
 */
if (process.env.TREE_METRICS === "1") {
  it("Kennzahlen aller Ansichten", { timeout: 600_000 }, () => {
    const rows: Record<string, Record<string, number>> = {};
    const both = (name: string, data: TreeData, runs: number) => {
      const t = layoutTimeline(data);
      rows[`${name}, ganzer Baum`] = { ...measureWhole(layoutGenerations(data)), ms: Math.round(medianTime(() => layoutGenerations(data), runs)) };
      rows[`${name}, Zeitstrahl`] = { ...measure(timelineLines(t), timelineBoxes(t), t.nodes), ms: Math.round(medianTime(() => layoutTimeline(data), runs)) };
    };
    const mock = mockTreeData();
    both("Mock", mock, 9);
    for (const depth of [2, 4] as const) {
      const all = mock.persons.map((p) => measureWhole(layoutFocus(focusSubgraph(mock, p.id, { up: depth, down: depth })!)));
      const sum = (key: "crossings" | "through" | "stacked") => all.reduce((s, m) => s + m[key], 0);
      rows[`Fokus, Tiefe ${depth}, Summe`] = { crossings: sum("crossings"), through: sum("through"), stacked: sum("stacked"), max: Math.max(...all.map((m) => m.crossings)) };
    }
    for (const [persons, seed] of [[200, 1], [200, 2], [200, 3], [400, 4], [800, 5], [3000, 1]]) {
      const data = distantMarriages(persons, seed);
      both(`${data.persons.length} Personen`, data, persons > 1000 ? 1 : 3);
    }
    console.table(rows);
  });
}
