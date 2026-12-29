/**
 * Waagerechte Lage der Kästen im Baumlayout (lib/layout-generations.ts), bei
 * fester Reihenfolge je Ebene: kurze Wege zwischen Eltern und Kindern, gerade
 * Linien, keine Lücken zwischen unverbundenen Familien. Reine Rechnung auf
 * Nummern, ohne Personen.
 *
 * 1. Jede Ebene rückt an die gewichtete Mitte ihrer Nachbarn oben UND unten,
 *    Kästen im Gehege bilden einen Block (kleinste Quadrate unter der
 *    Abstandsbedingung). Reihum über alle Ebenen wiederholt nähert sich das der
 *    besten Lage des ganzen Baums — anders als das frühere Mitteln nur nach
 *    oben, dann nur nach unten, das sich gegenseitig wieder verschob.
 * 2. Danach dasselbe mit dem Median statt der Mitte: Er verkürzt die Summe der
 *    Wege, statt alle ein wenig schräg zu stellen — viele Linien werden gerade.
 * 3. Unverbundene Familien werden einzeln ausgelegt und dann so eng
 *    aneinandergeschoben, wie es ihre Umrisse erlauben.
 */
export type PlaceGraph = {
  /** Knotennummern je Ebene, von links nach rechts. */
  layers: number[][];
  width: ArrayLike<number>;
  /** Abstand der linken Kanten zweier Nachbarn. */
  pitch: (left: number, right: number) => number;
  /** Linienstücke zwischen zwei Ebenen. */
  links: readonly (readonly [number, number])[];
  /** Zugkraft je Linienstück (Standard 1). */
  weight?: ArrayLike<number>;
  /** Zusätzlicher Abstand zwischen unverbundenen Familien. */
  apart?: number;
};

/** So schwach hält ein Kasten an seiner bisherigen Stelle fest; nur für Kästen ohne Nachbarn von Belang. */
const INERTIA = 1e-3;
/** Zug zur Mitte in Kartenbreiten am Rand — schließt Lücken, ohne die Wege merklich zu verlängern. */
const INWARD = 0.5;

/** Mitte jedes Kastens. */
export function placeLayers(graph: PlaceGraph, { mean = 30, median = 6 } = {}): Float64Array {
  const { layers, width, pitch, links } = graph;
  const n = width.length;
  const x = new Float64Array(n);

  // Nachbarn je Knoten hintereinander in einem Feld.
  const start = new Int32Array(n + 1);
  for (const [a, b] of links) {
    start[a + 1]++;
    start[b + 1]++;
  }
  for (let v = 0; v < n; v++) start[v + 1] += start[v];
  const near = new Int32Array(links.length * 2);
  const pull = new Float64Array(links.length * 2);
  const next = start.slice();
  links.forEach(([a, b], i) => {
    const w = graph.weight?.[i] ?? 1;
    near[next[a]] = b;
    pull[next[a]++] = w;
    near[next[b]] = a;
    pull[next[b]++] = w;
  });

  const groups = connectedGroups(layers, start, near);

  // Mit dem Versatz durch die Breiten wird „hält Abstand“ zu „monoton steigend“.
  const offset = new Float64Array(n);
  for (const group of groups) {
    for (const layer of group) {
      let at = 0;
      layer.forEach((v, i) => {
        if (i > 0) at += pitch(layer[i - 1], v) + (width[v] - width[layer[i - 1]]) / 2;
        offset[v] = at;
      });
      for (const v of layer) x[v] = offset[v] - at / 2;
    }
  }

  /** Zug zur Mitte der Familie: Am Rand macht er höchstens etwa eine halbe Kartenbreite aus. */
  let inward = 0;
  const sum = new Float64Array(n);
  const mass = new Float64Array(n);
  const size = new Int32Array(n);
  const toMean = (layer: number[]) => {
    let top = 0;
    for (const v of layer) {
      let s = INERTIA * x[v];
      let m = INERTIA + inward;
      for (let i = start[v]; i < start[v + 1]; i++) {
        s += pull[i] * x[near[i]];
        m += pull[i];
      }
      sum[top] = s - m * offset[v];
      mass[top] = m;
      size[top++] = 1;
      while (top > 1 && sum[top - 2] / mass[top - 2] > sum[top - 1] / mass[top - 1]) {
        top--;
        sum[top - 1] += sum[top];
        mass[top - 1] += mass[top];
        size[top - 1] += size[top];
      }
    }
    for (let b = 0, i = 0; b < top; b++) {
      const value = sum[b] / mass[b];
      for (let k = 0; k < size[b]; k++, i++) x[layer[i]] = value + offset[layer[i]];
    }
  };

  const toMedian = (layer: number[]) => {
    const blocks: MedianBlock[] = [];
    for (const v of layer) {
      let block = new MedianBlock();
      block.add(x[v] - offset[v], INERTIA);
      for (let i = start[v]; i < start[v + 1]; i++) block.add(x[near[i]] - offset[v], pull[i]);
      while (blocks.length > 0 && blocks[blocks.length - 1].value > block.value) block = blocks.pop()!.join(block);
      blocks.push(block);
    }
    let i = 0;
    for (const b of blocks) for (let k = 0; k < b.count; k++, i++) x[layer[i]] = b.value + offset[layer[i]];
  };

  for (const group of groups) {
    // Die Ebenen beginnen mittig um 0 (siehe oben).
    const reach = group.reduce((most, layer) => Math.max(most, ...layer.slice(-1).map((v) => x[v])), 0);
    const count = group.reduce((total, layer) => total + layer.length, 0);
    const card = group.reduce((total, layer) => layer.reduce((s, v) => s + width[v], total), 0) / count;
    inward = reach > 0 ? (INWARD * card) / reach : 0;
    for (const [step, rounds] of [[toMean, mean], [toMedian, median]] as const) {
      for (let r = 0; r < rounds; r++) for (let k = 0; k < group.length; k++) step(group[r % 2 ? group.length - 1 - k : k]);
    }
  }

  // Familien aneinanderrücken: so weit nach links, wie es jede gemeinsame Ebene erlaubt.
  const edge: (number | undefined)[] = [];
  groups.forEach((group) => {
    // Einzelne Kästen reihen sich ohne weiteren Abstand ein.
    const apart = group.reduce((sum, layer) => sum + layer.length, 0) > 1 ? (graph.apart ?? 0) : 0;
    let shift = -Infinity;
    let left = Infinity;
    group.forEach((layer, g) => {
      if (layer.length === 0) return;
      const first = x[layer[0]] - width[layer[0]] / 2;
      left = Math.min(left, first);
      // Auch Nachbarebenen: Im Zwischenraum laufen die waagerechten Stücke beider.
      for (const e of [edge[g - 1], edge[g], edge[g + 1]]) if (e !== undefined) shift = Math.max(shift, e + apart - first);
    });
    // Nie weiter links als der ganze Baum bisher.
    shift = Math.max(shift, -left);
    group.forEach((layer, g) => {
      for (const v of layer) x[v] += shift;
      const last = layer[layer.length - 1];
      if (last !== undefined) edge[g] = x[last] - width[last] / 2 + pitch(last, last);
    });
  });
  return x;
}

/** Kästen, die aneinanderstoßen, mit dem gewichteten Median ihrer Wunschstellen — er wird beim Zufügen mitgeführt. */
class MedianBlock {
  count = 1;
  private at: number[] = [];
  private weight: number[] = [];
  private total = 0;
  /** Stelle des Medians und Gewicht davor. */
  private middle = 0;
  private before = 0;

  get value(): number {
    return this.at[this.middle];
  }

  add(at: number, weight: number): void {
    let lo = 0;
    let hi = this.at.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.at[mid] <= at) lo = mid + 1;
      else hi = mid;
    }
    this.at.splice(lo, 0, at);
    this.weight.splice(lo, 0, weight);
    if (this.at.length > 1 && lo <= this.middle) {
      this.middle++;
      this.before += weight;
    }
    this.total += weight;
    const half = this.total / 2;
    while (this.middle + 1 < this.at.length && this.before + this.weight[this.middle] < half) this.before += this.weight[this.middle++];
    while (this.middle > 0 && this.before >= half) this.before -= this.weight[--this.middle];
  }

  /** Der größere Block nimmt den kleineren auf. */
  join(other: MedianBlock): MedianBlock {
    const [big, small] = this.at.length >= other.at.length ? [this, other] : [other, this];
    small.at.forEach((at, i) => big.add(at, small.weight[i]));
    big.count += small.count;
    return big;
  }
}

/**
 * Ebenen je verbundener Familie, von links nach rechts. Stehen Familien in der
 * Reihenfolge ineinander verschränkt, bleibt alles eine Gruppe — einzeln
 * verschoben überdeckten sie sich sonst.
 */
function connectedGroups(layers: number[][], start: Int32Array, near: Int32Array): number[][][] {
  const group = new Int32Array(start.length - 1).fill(-1);
  let count = 0;
  for (const first of layers.flat()) {
    if (group[first] >= 0) continue;
    const stack = [first];
    group[first] = count;
    while (stack.length) {
      const v = stack.pop()!;
      for (let i = start[v]; i < start[v + 1]; i++) {
        if (group[near[i]] >= 0) continue;
        group[near[i]] = count;
        stack.push(near[i]);
      }
    }
    count++;
  }
  // Reihenfolge der Familien aus allen Ebenen zusammen; ein Widerspruch heißt verschränkt.
  const after = Array.from({ length: count }, () => new Set<number>());
  for (const layer of layers) for (let i = 1; i < layer.length; i++) if (group[layer[i]] !== group[layer[i - 1]]) after[group[layer[i - 1]]].add(group[layer[i]]);
  const waiting = new Int32Array(count);
  for (const set of after) for (const g of set) waiting[g]++;
  const sequence: number[] = [];
  for (let g = 0; g < count; g++) if (waiting[g] === 0) sequence.push(g);
  for (let i = 0; i < sequence.length; i++) for (const g of after[sequence[i]]) if (--waiting[g] === 0) sequence.push(g);
  if (sequence.length < count) return [layers];
  const result = sequence.map(() => layers.map((): number[] => []));
  const rank = new Int32Array(count);
  sequence.forEach((g, i) => (rank[g] = i));
  layers.forEach((layer, k) => layer.forEach((v) => result[rank[group[v]]][k].push(v)));
  return result;
}
