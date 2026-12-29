/**
 * Reihenfolge der Kästen je Ebene im Baumlayout (lib/layout-generations.ts):
 * möglichst wenige Kreuzungen, auch wenn weit entfernte Zweige untereinander
 * heiraten. Reine Rechnung auf Nummern, ohne Personen und Maße.
 *
 * Das Baryzentrum-Verfahren allein (jeder Kasten rückt an die mittlere Stelle
 * seiner Nachbarn) bleibt von der alphabetischen Ausgangsreihenfolge aus oft
 * weit vor dem Ziel stecken. Deshalb:
 *
 * 1. Nicht verbundene Gruppen getrennt ordnen und nebeneinanderstellen.
 * 2. Zwei Ausgangsreihenfolgen: die übergebene und eine Tiefensuche entlang der
 *    Verwandtschaft, die jeden Zweig von Anfang an zusammenhält.
 * 3. Von jeder aus Baryzentrum, einmal abwärts und einmal aufwärts beginnend.
 * 4. Nachbessern: jeden Kasten an die beste Stelle seiner Ebene schieben, bis
 *    sich nichts mehr verbessert („Sifting“).
 * 5. Das Ergebnis mit den wenigsten Kreuzungen steht vorn, bei Gleichstand das
 *    frühere. Kein Zufall: gleiche Daten, gleiches Bild.
 *
 * Gezählt wird hier an gedachten geraden Linien zwischen den Stellen. Gezeichnet
 * laufen sie rechtwinklig, Geschwister teilen sich ein Stück — die wenigsten
 * Kreuzungen auf dem Papier sind deshalb nicht immer die wenigsten im Bild. Wer
 * es genau wissen will, nimmt alle Vorschläge (`layerOrders`) samt dem früheren
 * Verfahren (`alphabeticalOrder`) und misst die gezeichneten Linien nach.
 */

export type LayerGraph = {
  /** Ebene je Knoten; die Knotennummer ist zugleich die Ausgangsreihenfolge. */
  layer: number[];
  /** Linienstücke [oben, unten] zwischen zwei benachbarten Ebenen. */
  links: [number, number][];
};

/** Durchläufe des Baryzentrum-Verfahrens je Start. */
const SWEEPS = 12;
/**
 * Bis zu so vielen Kästen (samt Korridoren) wird jeder Start voll nachgebessert.
 * Darüber nur der beste — sonst dauerte das Layout bei einigen tausend Personen
 * spürbar länger.
 */
const THOROUGH = 300;
/** So viele Stellen weit wird ein Kasten beim Nachbessern höchstens geschoben. */
const REACH = 60;

/** Stelle je Knoten innerhalb seiner Ebene, bei 0 beginnend. */
export const orderLayers = (graph: LayerGraph): number[] => layerOrders(graph)[0];

/** Alle Vorschläge, der beste zuerst; mindestens einer. */
export function layerOrders(graph: LayerGraph): number[][] {
  const n = graph.layer.length;
  const neighbours: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of graph.links) {
    neighbours[a].push(b);
    neighbours[b].push(a);
  }

  const groups: { nodes: number[]; layer: number[]; orders: Int32Array[] }[] = [];
  const local = new Int32Array(n).fill(-1);
  for (let first = 0; first < n; first++) {
    if (local[first] >= 0) continue;
    // Alle Verbundenen einsammeln, in Ausgangsreihenfolge.
    const group = [first];
    local[first] = 0;
    for (let i = 0; i < group.length; i++) {
      for (const w of neighbours[group[i]]) {
        if (local[w] >= 0) continue;
        local[w] = 0;
        group.push(w);
      }
    }
    group.sort((a, b) => a - b).forEach((v, i) => (local[v] = i));

    const links: [number, number][] = [];
    for (const v of group) for (const w of neighbours[v]) if (graph.layer[w] > graph.layer[v]) links.push([local[v], local[w]]);
    const layer = group.map((v) => graph.layer[v]);
    groups.push({ nodes: group, layer, orders: orderConnected({ layer, links }) });
  }

  // Der k-te Vorschlag nimmt von jeder Gruppe den k-ten (oder ihren letzten).
  const count = groups.reduce((most, g) => Math.max(most, g.orders.length), 1);
  return Array.from({ length: count }, (_, k) => {
    const position = new Array<number>(n).fill(0);
    const used: number[] = [];
    for (const { nodes, layer, orders } of groups) {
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

function orderConnected(graph: LayerGraph): Int32Array[] {
  const { n, layerCount, up, down, fromSequence, copy, count, sweep, gain, lookAround } = workbench(graph);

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

  /** Jeden Kasten an die beste Stelle seiner Ebene schieben, höchstens REACH Stellen weit. */
  const sift = (o: Ordering, rounds: number) => {
    for (let round = 0; round < rounds; round++) {
      // Jede zweite Runde sind gleichwertige Stellen erlaubt: Manche Kreuzung
      // löst sich erst, wenn zwei Ebenen gemeinsam umsortiert werden.
      const sideways = round % 2 === 1;
      let moved = false;
      for (let k = 0; k < layerCount; k++) {
        const layer = o.layers[sideways ? layerCount - 1 - k : k];
        lookAround(layer, o.pos);
        for (const v of [...layer]) {
          const from = o.pos[v];
          let best = from;
          let bestGain = 0;
          for (let to = from - 1, sum = 0; to >= 0 && from - to <= REACH; to--) {
            sum += gain(layer[to], v);
            if (sum > bestGain) [best, bestGain] = [to, sum];
          }
          for (let to = from + 1, sum = 0; to < layer.length && to - from <= REACH; to++) {
            sum += gain(v, layer[to]);
            if (sum > bestGain || (sideways && best === from && sum === 0)) [best, bestGain] = [to, sum];
          }
          if (best === from) continue;
          const step = best > from ? 1 : -1;
          for (let i = from; i !== best; i += step) {
            layer[i] = layer[i + step];
            o.pos[layer[i]] = i;
          }
          layer[best] = v;
          o.pos[v] = best;
          moved = true;
        }
      }
      if (!moved) break;
    }
  };

  const starts: { order: Ordering; crossings: number }[] = [];
  for (const sequence of [Array.from({ length: n }, (_, i) => i), alongBranches()]) {
    for (const downFirst of [true, false]) {
      const o = fromSequence(sequence);
      let best = { order: copy(o), crossings: count(o) };
      for (let s = 0; s < SWEEPS && best.crossings > 0; s++) {
        sweep(o, (s % 2 === 0) === downFirst);
        const crossings = count(o);
        if (crossings < best.crossings) best = { order: copy(o), crossings };
      }
      if (best.crossings === 0) return [best.order.pos];
      starts.push(best);
    }
  }

  // `sort` ist stabil: Bei Gleichstand bleibt der frühere Start vorn.
  const ranked = (list: typeof starts) => [...list].sort((a, b) => a.crossings - b.crossings);
  const improve = (from: Ordering, rounds: number) => {
    const order = copy(from);
    sift(order, rounds);
    return { order, crossings: count(order) };
  };
  if (n > THOROUGH) return [improve(ranked(starts)[0].order, 4).order.pos];

  return ranked(starts.map((s) => improve(s.order, 6))).map((s) => s.order.pos);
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
