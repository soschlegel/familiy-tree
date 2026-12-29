import { placeLayers } from "./layer-place";

/**
 * Reihenfolge der Kästen je Ebene im Baumlayout (lib/layout-generations.ts):
 * wenige Kreuzungen und kurze Wege, auch wenn weit entfernte Zweige
 * untereinander heiraten. Reine Rechnung auf Nummern, ohne Personen.
 *
 * Das Baryzentrum-Verfahren allein (jeder Kasten rückt an die mittlere Stelle
 * seiner Nachbarn) sieht nur eine Ebene auf einmal und bleibt in großen Bäumen
 * weit vor dem Ziel stecken: Zweige, die zusammengehören, stehen dann an
 * verschiedenen Enden. Deshalb:
 *
 * 1. Nicht verbundene Gruppen getrennt ordnen und nebeneinanderstellen, die
 *    größte zuerst.
 * 2. Mehrere Ausgangsreihenfolgen. Die wichtigste ordnet den ganzen Baum auf
 *    einmal entlang einer Linie, auf der Verwandte nah beieinanderliegen
 *    (`smoothOrder`). In kleinen Gruppen kommen die übergebene und eine
 *    Tiefensuche entlang der Verwandtschaft dazu, je mit Baryzentrum.
 * 3. Nachbessern („Sifting“): jeden Kasten an die beste Stelle seiner Ebene
 *    schieben. Gewertet werden Kreuzungen und die Länge der Wege (`PRICES`).
 * 4. Vorn steht der günstigste Vorschlag, bei Gleichstand der frühere. Kein
 *    Zufall: gleiche Daten, gleiches Bild.
 *
 * Gezählt wird hier an gedachten geraden Linien. Gezeichnet laufen sie
 * rechtwinklig, Geschwister teilen sich ein Stück — die wenigsten Kreuzungen
 * auf dem Papier sind deshalb nicht immer die wenigsten im Bild. Wer es genau
 * wissen will, nimmt alle Vorschläge (`layerOrders`) samt dem früheren
 * Verfahren (`alphabeticalOrder`) und misst die gezeichneten Linien nach.
 */

export type LayerGraph = {
  /** Ebene je Knoten; die Knotennummer ist zugleich die Ausgangsreihenfolge. */
  layer: number[];
  /** Linienstücke [oben, unten] zwischen zwei benachbarten Ebenen. */
  links: [number, number][];
  /** Platz je Knoten samt Abstand zum nächsten (Standard 1). */
  space?: number[];
  /** Gewicht je Linienstück: Wie wichtig ist ein kurzer Weg (Standard 1)? */
  weight?: number[];
};

/** Durchläufe des Baryzentrum-Verfahrens je Start. */
const SWEEPS = 12;
/** Bis zu so vielen Kästen (samt Korridoren) werden alle Ausgangsreihenfolgen verfolgt, darüber nur `smoothOrder`. */
const THOROUGH = 300;
/** So viele Stellen weit wird ein Kasten beim Nachbessern höchstens geschoben. */
const REACH = 60;
/** Durchläufe von `smoothOrder`: genug, dass sich auch in Bäumen mit einigen tausend Kästen die großen Zweige trennen. */
const SMOOTH_ROUNDS = 3000;
/**
 * So viele durchschnittliche Kastenbreiten Weg ist es wert, eine Kreuzung zu
 * vermeiden. Kleine Gruppen versuchen zusätzlich, fast nur auf Kreuzungen zu achten.
 */
const PRICES = [4, 40];

/** Stelle je Knoten innerhalb seiner Ebene, bei 0 beginnend. */
export const orderLayers = (graph: LayerGraph): number[] => layerOrders(graph)[0];

/** Alle Vorschläge, der beste zuerst; mindestens einer. */
export function layerOrders(graph: LayerGraph): number[][] {
  const n = graph.layer.length;
  const linksOf: number[][] = Array.from({ length: n }, () => []);
  graph.links.forEach(([a, b], i) => {
    linksOf[a].push(i);
    linksOf[b].push(i);
  });

  const groups: number[][] = [];
  const local = new Int32Array(n).fill(-1);
  for (let first = 0; first < n; first++) {
    if (local[first] >= 0) continue;
    // Alle Verbundenen einsammeln, in Ausgangsreihenfolge.
    const group = [first];
    local[first] = 0;
    for (let i = 0; i < group.length; i++) {
      for (const link of linksOf[group[i]]) {
        for (const w of graph.links[link]) {
          if (local[w] >= 0) continue;
          local[w] = 0;
          group.push(w);
        }
      }
    }
    groups.push(group.sort((a, b) => a - b));
  }
  // Die größte Familie zuerst: Kleine finden daneben Platz, wo deren Umriss zurückspringt.
  groups.sort((a, b) => b.length - a.length);

  const ordered = groups.map((nodes) => {
    nodes.forEach((v, i) => (local[v] = i));
    // Jedes Linienstück einmal, von seinem oberen Ende aus.
    const own = nodes.flatMap((v) => linksOf[v].filter((i) => graph.links[i][0] === v));
    const layer = nodes.map((v) => graph.layer[v]);
    const orders = orderConnected({
      layer,
      links: own.map((i): [number, number] => [local[graph.links[i][0]], local[graph.links[i][1]]]),
      space: nodes.map((v) => graph.space?.[v] ?? 1),
      weight: own.map((i) => graph.weight?.[i] ?? 1),
    });
    return { nodes, layer, orders };
  });

  // Der k-te Vorschlag nimmt von jeder Gruppe den k-ten (oder ihren letzten).
  const count = ordered.reduce((most, g) => Math.max(most, g.orders.length), 1);
  return Array.from({ length: count }, (_, k) => {
    const position = new Array<number>(n).fill(0);
    const used: number[] = [];
    for (const { nodes, layer, orders } of ordered) {
      const placed = orders[Math.min(k, orders.length - 1)];
      nodes.forEach((v, i) => (position[v] = (used[layer[i]] ?? 0) + placed[i]));
      for (const g of layer) used[g] = (used[g] ?? 0) + 1;
    }
    return position;
  });
}

type Ordering = { layers: number[][]; pos: Int32Array };

/** Gemeinsame Werkzeuge beider Verfahren: zählen, umsortieren, Tausch bewerten. */
function workbench({ layer: layerOf, links }: LayerGraph) {
  const n = layerOf.length;
  const layerCount = layerOf.reduce((most, g) => Math.max(most, g), -1) + 1;
  const up: number[][] = Array.from({ length: n }, () => []);
  const down: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of links) {
    down[a].push(b);
    up[b].push(a);
  }

  const fromSequence = (sequence: number[]): Ordering => {
    const layers: number[][] = Array.from({ length: layerCount }, () => []);
    const pos = new Int32Array(n);
    for (const v of sequence) {
      pos[v] = layers[layerOf[v]].length;
      layers[layerOf[v]].push(v);
    }
    return { layers, pos };
  };
  const copy = (o: Ordering): Ordering => ({ layers: o.layers.map((l) => [...l]), pos: o.pos.slice() });

  /** Kreuzungen aller Linienstücke (Zählbaum statt Vergleich aller Paare). */
  const count = ({ layers, pos }: Ordering): number => {
    let total = 0;
    for (let g = 0; g + 1 < layerCount; g++) {
      const size = layers[g + 1].length;
      const tree = new Int32Array(size + 1);
      let seen = 0;
      for (const v of layers[g]) {
        for (const w of down[v]) {
          total += seen;
          for (let i = pos[w] + 1; i > 0; i -= i & -i) total -= tree[i];
        }
        for (const w of down[v]) for (let i = pos[w] + 1; i <= size; i += i & -i) tree[i]++;
        seen += down[v].length;
      }
    }
    return total;
  };

  /** Ein Durchlauf Baryzentrum. */
  const sweep = (o: Ordering, forward: boolean) => {
    const towards = forward ? up : down;
    const key = new Float64Array(n);
    for (let k = 0; k < layerCount; k++) {
      const layer = o.layers[forward ? k : layerCount - 1 - k];
      for (const v of layer) {
        let sum = 0;
        for (const w of towards[v]) sum += o.pos[w];
        key[v] = towards[v].length ? sum / towards[v].length : o.pos[v];
      }
      layer.sort((a, b) => key[a] - key[b] || o.pos[a] - o.pos[b]);
      layer.forEach((v, i) => (o.pos[v] = i));
    }
  };

  // Stellen der Nachbarn je Knoten, erst die oberen, dann die unteren,
  // hintereinander in einem Feld — so bleibt das Nachbessern auch bei Ebenen
  // mit tausend Kästen schnell. Gefüllt je Ebene, solange sie sortiert wird.
  const start = new Int32Array(n + 1);
  const middle = new Int32Array(n);
  for (let v = 0; v < n; v++) {
    middle[v] = start[v] + up[v].length;
    start[v + 1] = middle[v] + down[v].length;
  }
  const near = new Int32Array(start[n]);
  const inversions = (a0: number, a1: number, b0: number, b1: number): number => {
    let balance = 0;
    for (let i = a0; i < a1; i++) for (let j = b0; j < b1; j++) balance += near[i] > near[j] ? 1 : near[i] < near[j] ? -1 : 0;
    return balance;
  };
  /** Wie viele Kreuzungen wegfallen, wenn b vor statt hinter a steht. */
  const gain = (a: number, b: number): number =>
    inversions(start[a], middle[a], start[b], middle[b]) + inversions(middle[a], start[a + 1], middle[b], start[b + 1]);
  /** Vor `gain`: Stellen der Nachbarn dieser Ebene eintragen. */
  const lookAround = (layer: number[], pos: Int32Array) => {
    for (const v of layer) {
      let i = start[v];
      for (const w of up[v]) near[i++] = pos[w];
      for (const w of down[v]) near[i++] = pos[w];
    }
  };

  return { n, layerCount, up, down, fromSequence, copy, count, sweep, gain, lookAround };
}

function orderConnected(graph: Required<LayerGraph>): Int32Array[] {
  const { links, space, weight } = graph;
  const { n, layerCount, up, down, fromSequence, copy, count, sweep, gain, lookAround } = workbench(graph);
  if (n === 1) return [new Int32Array(1)];

  // Verwandte je Knoten mit Gewicht, hintereinander in einem Feld.
  const start = new Int32Array(n + 1);
  for (let v = 0; v < n; v++) start[v + 1] = start[v] + up[v].length + down[v].length;
  const near = new Int32Array(start[n]);
  const pull = new Float64Array(start[n]);
  const next = start.slice();
  links.forEach(([a, b], i) => {
    near[next[a]] = b;
    pull[next[a]++] = weight[i];
    near[next[b]] = a;
    pull[next[b]++] = weight[i];
  });

  /** Zweige zusammenhalten: Tiefensuche, Kinder vor Eltern. */
  const alongBranches = (): number[] => {
    const seen = new Uint8Array(n);
    const sequence: number[] = [];
    const stack = [0];
    while (stack.length) {
      const v = stack.pop()!;
      if (seen[v]) continue;
      seen[v] = 1;
      sequence.push(v);
      for (const w of up[v]) if (!seen[w]) stack.push(w);
      for (let i = down[v].length - 1; i >= 0; i--) if (!seen[down[v][i]]) stack.push(down[v][i]);
    }
    return sequence;
  };

  /**
   * Alle Knoten auf einer Linie, Verwandte nah beieinander: Jeder rückt immer
   * wieder ein Stück zum Mittel seiner Nachbarn, der ganze Baum wird dabei auf
   * gleicher Weite gehalten. Übrig bleibt die langsamste Schwingung des Baums
   * (zweiter Eigenvektor) — die großen Zweige liegen an ihren Enden, was sie
   * verbindet dazwischen.
   */
  const smoothOrder = (): number[] => {
    const mass = new Float64Array(n);
    let total = 0;
    for (let v = 0; v < n; v++) for (let i = start[v]; i < start[v + 1]; i++) mass[v] += pull[i];
    for (const m of mass) total += m;
    let at = new Float64Array(n);
    let moved = new Float64Array(n);
    alongBranches().forEach((v, i) => (at[v] = i / n - 0.5));
    for (let round = 0; round < SMOOTH_ROUNDS; round++) {
      if (round % 10 === 0) {
        let mean = 0;
        for (let v = 0; v < n; v++) mean += (mass[v] * at[v]) / total;
        let spread = 0;
        for (let v = 0; v < n; v++) spread += (mass[v] * (at[v] - mean) ** 2) / total;
        const scale = 1 / Math.sqrt(spread || 1);
        for (let v = 0; v < n; v++) at[v] = (at[v] - mean) * scale;
      }
      for (let v = 0; v < n; v++) {
        let s = 0;
        for (let i = start[v]; i < start[v + 1]; i++) s += pull[i] * at[near[i]];
        moved[v] = (at[v] + s / mass[v]) / 2;
      }
      [at, moved] = [moved, at];
    }
    // Welches Ende links liegt, ist offen — die Ausgangsreihenfolge entscheidet,
    // damit eine kleine Änderung den Baum nicht spiegelt.
    let lean = 0;
    for (let v = 0; v < n; v++) lean += mass[v] * at[v] * v;
    const key = lean < 0 ? at.map((x) => -x) : at;
    return Array.from({ length: n }, (_, v) => v).sort((a, b) => key[a] - key[b] || a - b);
  };

  const average = space.reduce((sum, s) => sum + s, 0) / n;
  const place = (o: Ordering) => placeLayers({ layers: o.layers, width: space, pitch: (left) => space[left], links, weight }, { mean: 20, median: 4 });
  /** Summe der waagerechten Wege, wenn v an der Stelle x stünde. */
  const way = (x: Float64Array, v: number, to: number) => {
    let sum = 0;
    for (let i = start[v]; i < start[v + 1]; i++) sum += pull[i] * Math.abs(to - x[near[i]]);
    return sum;
  };
  const judge = (order: Ordering) => {
    const x = place(order);
    let ways = 0;
    links.forEach(([a, b], i) => (ways += weight[i] * Math.abs(x[a] - x[b])));
    return { order, cost: count(order) * PRICES[0] * average + ways };
  };

  /** Jeden Kasten an die beste Stelle seiner Ebene schieben, höchstens REACH Stellen weit. */
  const sift = (o: Ordering, rounds: number, price: number) => {
    for (let round = 0; round < rounds; round++) {
      // Lage der Kästen; beim Schieben wird sie nachgeführt, danach neu bestimmt.
      if (round % 2 === 0) x = place(o);
      const upwards = round % 2 === 1;
      let moved = false;
      for (let k = 0; k < layerCount; k++) {
        const layer = o.layers[upwards ? layerCount - 1 - k : k];
        lookAround(layer, o.pos);
        for (const v of [...layer]) {
          const from = o.pos[v];
          const here = way(x, v, x[v]);
          let best = from;
          let bestWon = 1e-6 * average;
          let bestAt = x[v];
          for (const step of [-1, 1]) {
            let won = 0;
            let at = x[v];
            for (let to = from + step; to >= 0 && to < layer.length && Math.abs(to - from) <= REACH; to += step) {
              const u = layer[to];
              // u macht Platz und rückt um die Breite von v; v steht dann, wo u stand.
              won += price * average * (step < 0 ? gain(u, v) : gain(v, u)) + way(x, u, x[u]) - way(x, u, x[u] - step * space[v]);
              at = step * Math.max(step * at, step * (x[u] + (step * (space[u] - space[v])) / 2));
              const total = won + here - way(x, v, at);
              if (total > bestWon) [best, bestWon, bestAt] = [to, total, at];
            }
          }
          if (best === from) continue;
          const step = best > from ? 1 : -1;
          for (let i = from; i !== best; i += step) {
            layer[i] = layer[i + step];
            o.pos[layer[i]] = i;
            x[layer[i]] -= step * space[v];
          }
          layer[best] = v;
          o.pos[v] = best;
          x[v] = bestAt;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return o;
  };
  let x: Float64Array;

  const starts: Ordering[] = [];
  if (n <= THOROUGH) {
    for (const sequence of [Array.from({ length: n }, (_, i) => i), alongBranches()]) {
      for (const downFirst of [true, false]) {
        const o = fromSequence(sequence);
        let best = { order: copy(o), crossings: count(o) };
        for (let s = 0; s < SWEEPS && best.crossings > 0; s++) {
          sweep(o, (s % 2 === 0) === downFirst);
          const crossings = count(o);
          if (crossings < best.crossings) best = { order: copy(o), crossings };
        }
        starts.push(best.order);
      }
    }
  }
  starts.push(fromSequence(smoothOrder()));

  // `sort` ist stabil: Bei Gleichstand bleibt der frühere Vorschlag vorn.
  return starts
    .flatMap((s) => (n <= THOROUGH ? PRICES : PRICES.slice(0, 1)).map((price) => judge(sift(copy(s), n <= THOROUGH ? 6 : 4, price))))
    .sort((a, b) => a.cost - b.cost)
    .map((j) => j.order.pos);
}

/** Bis zu so vielen Kästen (samt Korridoren) hat das frühere Verfahren Nachbarn getauscht. */
const SWAP_LIMIT = 400;

/**
 * Das frühere Verfahren, unverändert im Ergebnis: Baryzentrum von der
 * Ausgangsreihenfolge aus, danach Tausch benachbarter Kästen. Es bleibt als
 * Vergleich, damit keine Ansicht schlechter wird, als sie einmal war.
 */
export function alphabeticalOrder(graph: LayerGraph): number[] {
  const { n, fromSequence, copy, count, sweep, gain, lookAround } = workbench(graph);
  let o = fromSequence(Array.from({ length: n }, (_, i) => i));
  let best = { order: copy(o), crossings: count(o) };
  for (let s = 0; s < SWEEPS; s++) {
    sweep(o, s % 2 === 0);
    const crossings = count(o);
    if (crossings < best.crossings) best = { order: copy(o), crossings };
  }
  if (n > SWAP_LIMIT) return [...best.order.pos];

  o = copy(best.order);
  let crossings = best.crossings;
  for (let pass = 0; pass < SWEEPS; pass++) {
    // Jeder zweite Durchlauf tauscht auch Gleichwertiges.
    const sideways = pass % 2 === 1;
    let moved = false;
    for (const layer of o.layers) {
      lookAround(layer, o.pos);
      for (let i = 0; i + 1 < layer.length; i++) {
        const [a, b] = [layer[i], layer[i + 1]];
        const won = gain(a, b);
        if (won < 0 || (won === 0 && !sideways)) continue;
        [layer[i], layer[i + 1]] = [b, a];
        [o.pos[a], o.pos[b]] = [i + 1, i];
        crossings -= won;
        moved = true;
        if (crossings < best.crossings) best = { order: copy(o), crossings };
      }
    }
    if (!moved && sideways) break;
  }
  return [...best.order.pos];
}
