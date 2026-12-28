/**
 * Abfragen über beliebig viele Kennungen in Teilen.
 *
 * Postgres nimmt höchstens 32 767 Parameter je Anweisung. Prisma teilt nur
 * `findMany` mit einer einzigen langen `in`-Liste ohne weitere Werte selbst
 * auf; zwei Listen, eine Liste mit weiteren Bedingungen sowie `count`,
 * `updateMany` und `deleteMany` scheitern („too many bind variables“, belegt
 * in tests/export-large.db.test.ts). Jede Liste, die mit dem Bestand wachsen
 * kann, läuft deshalb hierüber.
 */

/** Kennungen je Teil — klein genug für bis zu fünf Spalten mit derselben Liste und weitere Bedingungen. */
export const IN_CHUNK = 5000;

/**
 * Ruft `load` je Teil auf und hängt die Zeilen aneinander. Doppelte Kennungen
 * zählen einmal. Sortiert ist nur innerhalb eines Teils — braucht der Aufrufer
 * eine Reihenfolge über alles, sortiert er selbst. Fragt `load` mehrere Spalten
 * ab (`OR`), kann eine Zeile aus zwei Teilen kommen: dann `inChunksById`.
 */
export async function inChunks<T>(ids: Iterable<string>, load: (part: string[]) => Promise<T[]>, size = IN_CHUNK): Promise<T[]> {
  const all = [...new Set(ids)];
  const out: T[] = [];
  // Einzeln anhängen: push(...zeilen) sprengt bei sehr vielen Zeilen den Aufrufstapel.
  for (let i = 0; i < all.length; i += size) for (const row of await load(all.slice(i, i + size))) out.push(row);
  return out;
}

/** Wie `inChunks`, jede Zeile (nach `id`) nur einmal. */
export async function inChunksById<T extends { id: string }>(ids: Iterable<string>, load: (part: string[]) => Promise<T[]>, size = IN_CHUNK): Promise<T[]> {
  return [...new Map((await inChunks(ids, load, size)).map((row) => [row.id, row])).values()];
}

/** Für `count`, `updateMany`, `deleteMany`: Summe über alle Teile. */
export async function sumInChunks(ids: Iterable<string>, run: (part: string[]) => Promise<number>, size = IN_CHUNK): Promise<number> {
  return (await inChunks(ids, async (part) => [await run(part)], size)).reduce((a, b) => a + b, 0);
}
