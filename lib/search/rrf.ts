/**
 * Reciprocal Rank Fusion: führt mehrere Ranglisten zusammen, ohne deren
 * Punktwerte vergleichen zu müssen. Score = Σ 1 / (k + Rang), Rang ab 1.
 * k = 60 ist der übliche Wert (Cormack et al. 2009) — übernommen aus dem
 * Vorbild „Digital Brain“.
 */
export type FusedItem<T> = {
  id: T;
  score: number;
  /** Rang je Eingangsliste (1-basiert) oder null, wenn dort nicht enthalten. */
  ranks: Array<number | null>;
};

export const RRF_K = 60;

export function reciprocalRankFusion<T extends string | number>(lists: ReadonlyArray<readonly T[]>, k = RRF_K): FusedItem<T>[] {
  const items = new Map<T, FusedItem<T>>();
  lists.forEach((list, li) => {
    const seen = new Set<T>();
    list.forEach((id, idx) => {
      if (seen.has(id)) return; // Doppelte in einer Liste zählen nur beim besten Rang
      seen.add(id);
      let item = items.get(id);
      if (!item) {
        item = { id, score: 0, ranks: lists.map(() => null) };
        items.set(id, item);
      }
      item.ranks[li] = idx + 1;
      item.score += 1 / (k + idx + 1);
    });
  });
  // Gleichstand: wer in mehr Listen vorkommt, dann bester Einzelrang, dann Id (stabil).
  return [...items.values()].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ca = a.ranks.filter((r) => r !== null).length;
    const cb = b.ranks.filter((r) => r !== null).length;
    if (cb !== ca) return cb - ca;
    const ma = Math.min(...a.ranks.map((r) => r ?? Infinity));
    const mb = Math.min(...b.ranks.map((r) => r ?? Infinity));
    if (ma !== mb) return ma - mb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
