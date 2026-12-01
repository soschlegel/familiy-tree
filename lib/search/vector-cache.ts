/**
 * Zwischenspeicher der Vektoren im App-Prozess: Abschnitts-Kennung → Vektor.
 *
 * Ohne pgvector rechnet die App die Kosinus-Ähnlichkeit selbst. Damit nicht
 * jede Suche alle Vektoren aus der Datenbank zieht (bei 30 000 Abschnitten
 * rund 46 MB), bleiben sie hier im Speicher. Das ist ohne Invalidierung
 * korrekt: Ein Abschnitt ändert sich nie — eine Textänderung ersetzt ihn
 * durch einen neuen mit neuer Kennung (lib/search/sync.ts), und sein Vektor
 * wird genau einmal gesetzt. Fehlt eine Kennung, wird sie nachgeladen;
 * Kennungen gelöschter Abschnitte räumt `refreshVectorCache` nach jedem
 * Abgleich weg (und lädt neue gleich vorab). Welche Abschnitte ein Benutzer sehen darf, entscheidet immer
 * die Datenbank (lib/search/visibility.ts) — der Speicher kennt keine Rechte
 * und liefert nur Vektoren zu schon erlaubten Kennungen.
 */
import { prisma } from "../prisma";
import { EMBEDDING_DIMENSIONS, bytesToVector } from "./embedder";

const LOAD_BATCH = 2000;
const BYTES = EMBEDDING_DIMENSIONS * 4;

/**
 * Lädt Vektoren stapelweise als EIN zusammenhängendes bytea je Stapel
 * (string_agg) — Prisma wandelt ein großes Feld viel schneller als tausende
 * kleine (gemessen: 30 000 Vektoren einzeln rund 8 s).
 */
async function loadBatch(ids: number[], into: Map<number, Float32Array>): Promise<void> {
  const rows = await prisma.$queryRaw<{ ids: number[] | null; data: Uint8Array | null }[]>`
    SELECT array_agg(id ORDER BY id) AS ids, string_agg(embedding, ''::bytea ORDER BY id) AS data
    FROM "SearchChunk" WHERE id = ANY(${ids}::int[]) AND embedding IS NOT NULL AND octet_length(embedding) = ${BYTES}`;
  const r = rows[0];
  if (!r?.ids || !r.data) return;
  for (let i = 0; i < r.ids.length; i++) {
    const v = bytesToVector(r.data.subarray(i * BYTES, (i + 1) * BYTES));
    if (v) into.set(r.ids[i], v);
  }
}

const state = globalThis as unknown as { __searchVectors?: Map<number, Float32Array> };

function cache(): Map<number, Float32Array> {
  state.__searchVectors ??= new Map();
  return state.__searchVectors;
}

/** Vektoren zu den Kennungen (fehlende werden nachgeladen; ohne Vektor fehlen sie im Ergebnis). */
export async function vectorsFor(ids: readonly number[]): Promise<Map<number, Float32Array>> {
  const c = cache();
  const missing = ids.filter((id) => !c.has(id));
  for (let i = 0; i < missing.length; i += LOAD_BATCH) await loadBatch(missing.slice(i, i + LOAD_BATCH), c);
  const out = new Map<number, Float32Array>();
  for (const id of ids) {
    const v = c.get(id);
    if (v) out.set(id, v);
  }
  return out;
}

/**
 * Nach einem Abgleich: Kennungen entfernen, die es nicht mehr gibt, und
 * neue Vektoren vorab laden — die erste Suche danach muss nicht warten.
 */
export async function refreshVectorCache(): Promise<void> {
  const c = cache();
  const rows = await prisma.$queryRaw<{ ids: number[] }[]>`
    SELECT coalesce(array_agg(id), '{}') AS ids FROM "SearchChunk" WHERE embedding IS NOT NULL`;
  const ids = rows[0]?.ids ?? [];
  const alive = new Set(ids);
  for (const id of c.keys()) if (!alive.has(id)) c.delete(id);
  await vectorsFor(ids);
}

export function vectorCacheSize(): number {
  return cache().size;
}

/** Nur für Tests. */
export function clearVectorCache(): void {
  cache().clear();
}
