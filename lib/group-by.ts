/**
 * Zeilen nach einem Schlüssel gruppieren (Reihenfolge je Gruppe wie in
 * `rows`); Zeilen ohne Schlüssel fehlen. Statt je Träger die ganze Liste zu
 * durchsuchen — das wächst quadratisch mit dem Bestand.
 */
export function groupBy<T>(rows: Iterable<T>, key: (row: T) => string | null | undefined): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!k) continue;
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}
