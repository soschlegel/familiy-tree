import { describe, expect, it } from "vitest";

import { focusSubgraph, layoutFocus } from "@/lib/focus-tree";
import { alphabeticalOrder, layerOrders, orderLayers, type LayerGraph } from "@/lib/layer-order";
import { placeLayers } from "@/lib/layer-place";
import { layoutGenerations, layoutTimeline } from "@/lib/layout-generations";
import type { TreeData } from "@/lib/tree-layout";
import { timelineLines } from "@/lib/tree-lines";
import { mockTreeData } from "./helpers";
import { expectTiming } from "./timing";
import { distantMarriages, grownStock, measure, measureLineage, measureWhole, medianTime, referenceOf, timelineBoxes } from "./tree-metrics";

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

describe("placeLayers", () => {
  const place = (layers: number[][], links: [number, number][], size = 100) => {
    const width = layers.flat().map(() => size);
    return placeLayers({ layers, width, pitch: () => size + 20, links, apart: 40 });
  };

  it("stellt Eltern über ihre Kinder und hält Abstand und Reihenfolge", () => {
    const x = place([[0, 1], [2, 3, 4, 5]], [[0, 2], [0, 3], [1, 4], [1, 5]]);
    expect(x[0]).toBeGreaterThanOrEqual(x[2]);
    expect(x[0]).toBeLessThanOrEqual(x[3]);
    for (const [a, b] of [[0, 1], [2, 3], [3, 4], [4, 5]]) expect(x[b] - x[a]).toBeGreaterThanOrEqual(120 - 1e-6);
  });

  it("schiebt unverbundene Familien aneinander, ohne dass sie sich überdecken", () => {
    // Links ein breiter, rechts ein schmaler Zweig; dazwischen bleibt nur der Mindestabstand.
    const x = place([[0, 4], [1, 2, 3, 5]], [[0, 1], [0, 2], [0, 3], [4, 5]]);
    expect(x[5] - x[3]).toBeCloseTo(160);
    expect(x[4]).toBeCloseTo(x[5]);
    // Verschränkt stehende Familien bleiben, wo die Reihenfolge sie hinstellt.
    const mixed = place([[0, 1], [3, 2]], [[0, 2], [1, 3]]);
    expect(mixed[1] - mixed[0]).toBeGreaterThanOrEqual(120 - 1e-6);
    expect(mixed[2] - mixed[3]).toBeGreaterThanOrEqual(120 - 1e-6);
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

  it("großer Bestand: weniger Kreuzungen, ohne lange zu rechnen", () => {
    const data = distantMarriages(3000);
    expect(data.persons.length).toBeGreaterThan(3000);
    const start = performance.now();
    const layout = layoutGenerations(data);
    // Unbelastet rund 1,7 s. Die Grenze fängt grobe Ausreißer; mit 2 s
    // scheiterte der Test, sobald der Rechner nebenbei ausgelastet war.
    expectTiming("Generationenansicht mit gut 4000 Personen", performance.now() - start, 4000);
    // Alphabetisch begonnen: 51 307; vor der Ordnung entlang der Verwandtschaft 25 470.
    expect(measureWhole(layout).crossings).toBeLessThanOrEqual(10_800);
  });

  describe("gewachsener Bestand mit rund 2165 Personen", () => {
    const { data, reference } = grownStock();
    const { relatives, lineage } = referenceOf(data, reference);

    it("ruhiges Bild: kurze Wege, schmale Bündel, wenige Kreuzungen", () => {
      expect(Math.abs(data.persons.length - 2165)).toBeLessThan(10);
      expect(Math.abs(data.relationships.length - 3733)).toBeLessThan(75);
      const start = performance.now();
      const layout = layoutGenerations(data);
      expectTiming("Generationenansicht mit rund 2165 Personen", performance.now() - start, 2000);
      const m = measureWhole(layout);
      // Früher 10 574 Kreuzungen, 3989 Tausend px waagerecht, 32 Linien nebeneinander;
      // vor der Ordnung entlang der Verwandtschaft 3382, 2363 und 14.
      expect(m.crossings).toBeLessThanOrEqual(1150);
      expect(m.length).toBeLessThanOrEqual(1050);
      expect(m.bundle).toBeLessThanOrEqual(9);
      expect(m.through).toBe(0);
      expect(m.stacked).toBe(0);
      expect(m.misleading).toBeLessThanOrEqual(5);
    });

    it("Ahnenlinien der Bezugsperson laufen kurz und nicht gebündelt", () => {
      const lines = (options?: Parameters<typeof layoutGenerations>[1]) => measureLineage(layoutGenerations(data, options), relatives);
      const pulled = lines({ lineage });
      expect(pulled.lineLength).toBeLessThan(lines().lineLength / 2);
      expect(pulled.lineBundle).toBeLessThanOrEqual(2);
      expect(measureWhole(layoutGenerations(data, { lineage })).crossings).toBeLessThanOrEqual(1250);
    });

    it("Zeitstrahl: auch mit vielen Undatierten in vertretbarer Zeit", () => {
      const start = performance.now();
      const t = layoutTimeline(data);
      // Als alle Undatierten in einem Band standen, dauerte er über 40 Sekunden.
      expectTiming("Zeitstrahl mit rund 2165 Personen", performance.now() - start, 6000);
      expect(t.nodes.filter((n) => n.estimated).length).toBeGreaterThan(150);
    });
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
    const { data, reference } = grownStock();
    const { relatives, lineage } = referenceOf(data, reference);
    both("Gewachsen, 2165 Personen", data, 3);
    const lines = layoutGenerations(data, { lineage });
    rows["Gewachsen, mit Bezugsperson"] = { ...measureWhole(lines), ...measureLineage(lines, relatives) };
    console.table(rows);
  });
}
