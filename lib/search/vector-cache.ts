/**
 * Zwischenspeicher der Vektoren im App-Prozess: Abschnitts-Kennung → Vektor.
 *
 * Ohne pgvector rechnet die App die Kosinus-Ähnlichkeit selbst. Damit nicht
 * jede Suche alle Vektoren aus der Datenbank zieht (bei 30 000 Abschnitten
 * rund 46 MB), bleiben sie hier im Speicher. Das ist ohne Invalidierung
 * korrekt: Ein Abschnitt ändert sich nie — eine Textänderung ersetzt ihn
 * durch einen neuen mit neuer Kennung (lib/search/sync.ts), und sein Vektor
 * wird genau einmal gesetzt. Fehlt eine Kennung, wird sie nachgeladen;
 * Kennungen gelöschter Abschnitte räumt `pruneVectorCache` nach jedem
 * Abgleich weg. Welche Abschnitte ein Benutzer sehen darf, entscheidet immer
 * die Datenbank (lib/search/visibility.ts) — der Speicher kennt keine Rechte
 * und liefert nur Vektoren zu schon erlaubten Kennungen.
 */
import { prisma } from "../prisma";
import { bytesToVector } from "./embedder";

const LOAD_BATCH = 2000;

const state = globalThis as unknown as { __searchVectors?: Map<number, Float32Array> };

function cache(): Map<number, Float32Array> {
  state.__searchVectors ??= new Map();
  return state.__searchVectors;
}

/** Vektoren zu den Kennungen (fehlende werden nachgeladen; ohne Vektor fehlen sie im Ergebnis). */
export async function vectorsFor(ids: readonly number[]): Promise<Map<number, Float32Array>> {
  const c = cache();
  const missing = ids.filter((id) => !c.has(id));
  for (let i = 0; i < missing.length; i += LOAD_BATCH) {
    const slice = missing.slice(i, i + LOAD_BATCH);
    const rows = await prisma.$queryRaw<{ id: number; embedding: Uint8Array }[]>`
      SELECT id, embedding FROM "SearchChunk" WHERE id = ANY(${slice}::int[]) AND embedding IS NOT NULL`;
    for (const r of rows) {
      const v = bytesToVector(r.embedding);
      if (v) c.set(r.id, v);
    }
  }
  const out = new Map<number, Float32Array>();
  for (const id of ids) {
    const v = c.get(id);
    if (v) out.set(id, v);
  }
  return out;
}

/** Kennungen entfernen, die es in der Datenbank nicht mehr gibt. */
export async function pruneVectorCache(): Promise<void> {
  const c = cache();
  if (c.size === 0) return;
  const rows = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM "SearchChunk" WHERE embedding IS NOT NULL`;
  const alive = new Set(rows.map((r) => r.id));
  for (const id of c.keys()) if (!alive.has(id)) c.delete(id);
}

export function vectorCacheSize(): number {
  return cache().size;
}

/** Nur für Tests. */
export function clearVectorCache(): void {
  cache().clear();
}
