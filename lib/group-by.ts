/**
 * Zeilen nach einem Schlüssel gruppieren. Gruppen in der Reihenfolge ihrer
 * ersten Zeile, innerhalb der Gruppe wie in `rows`; Zeilen ohne Schlüssel
 * (null/undefined) fehlen. `value` legt fest, was je Zeile in die Gruppe
 * kommt (sonst die Zeile selbst). Statt je Träger die ganze Liste zu
 * durchsuchen — das wächst quadratisch mit dem Bestand.
 */
export function groupBy<T, K extends string | number>(rows: Iterable<T>, key: (row: T) => K | null | undefined): Map<K, T[]>;
export function groupBy<T, K extends string | number, V>(
  rows: Iterable<T>,
  key: (row: T) => K | null | undefined,
  value: (row: T) => V,
): Map<K, V[]>;
export function groupBy<T, K extends string | number>(
  rows: Iterable<T>,
  key: (row: T) => K | null | undefined,
  value: (row: T) => unknown = (row) => row,
): Map<K, unknown[]> {
  const out = new Map<K, unknown[]>();
  for (const row of rows) {
    const k = key(row);
    if (k === null || k === undefined) continue;
    const list = out.get(k);
    if (list) list.push(value(row));
    else out.set(k, [value(row)]);
  }
  return out;
}
