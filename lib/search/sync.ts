/**
 * Abgleich des Suchindex mit den Freitexten — ein zentraler, robuster Lauf
 * statt vieler Einzelaufrufe: „Was hat sich seit dem letzten Stand geändert?“
 *
 * 1. Je Art den Fingerabdruck jedes Eintrags mit Freitext in SQL berechnen
 *    (documents.ts, signatureSql) und mit dem Index vergleichen.
 * 2. Neue/geänderte Einträge laden, zerlegen und ihre Abschnitte in EINER
 *    Transaktion je Stapel ersetzen (Volltext sofort mit dabei).
 *    Eingeträge, deren Text leer wurde, verlieren ihre Abschnitte; gelöschte
 *    verschwinden schon beim Löschen (Fremdschlüssel mit Cascade).
 * 3. Abschnitte ohne Vektor einbetten, sofern das Modell verfügbar ist —
 *    gedrosselt, damit die App ansprechbar bleibt. Ohne Modell bleibt es
 *    beim Volltext.
 *
 * So bleibt nichts veraltet, egal woher die Änderung kam: Formular, GEDCOM-
 * Import, Zusammenführen, Löschen, KI über MCP oder ein Skript. Ein Lauf
 * ohne Änderungen kostet nur die Fingerabdruck-Abfragen.
 *
 * Gleichzeitige Läufe: im Prozess höchstens einer (weitere Anfragen hängen
 * einen Folgelauf an); zwischen Prozessen serialisiert eine Transaktions-
 * Sperre die Schreibstapel (pg_advisory_xact_lock), Löschen-und-Einfügen je
 * Eintrag verhindert doppelte Abschnitte.
 */
import { Prisma } from "@prisma/client";

import { prisma } from "../prisma";
import { splitText, passageText } from "./chunk";
import { KIND_COLUMN, SEARCH_KINDS, buildDocument, documentSql, signatureSql, type SearchDoc, type SearchKind } from "./documents";
import { getEmbedder, vectorToBytes } from "./embedder";
import { fold } from "./text";
import { refreshVectorCache } from "./vector-cache";

const LOCK_KEY = 74_210_301; // feste Kennung der Sperre „Suchindex schreiben“
const DOC_BATCH = 200;
const EMBED_BATCH = 32;
/** Pause zwischen zwei Einbettungsstapeln — hält die App ansprechbar. */
const EMBED_PAUSE_MS = 25;

export type SyncProgress = {
  phase: "abgleich" | "einbetten" | "fertig";
  /** Einträge (Abgleich) bzw. Abschnitte (Einbetten), erledigt / gesamt. */
  done: number;
  total: number;
};

export type SyncResult = {
  changed: number;
  removed: number;
  chunksWritten: number;
  embedded: number;
  /** Modell nicht verfügbar — Abschnitte bleiben ohne Vektor (nur Volltext). */
  embeddingsSkipped: boolean;
  ms: number;
};

type Options = {
  onProgress?: (p: SyncProgress) => void;
  /** Höchstens so viele Abschnitte einbetten (Rest beim nächsten Lauf). */
  embedLimit?: number;
  /** Nicht einbetten (nur Volltext abgleichen). */
  skipEmbeddings?: boolean;
};

type ChunkRow = {
  kind: SearchKind;
  entityId: string;
  position: number;
  content: string;
  context: string;
  docHash: string;
  ownerPersonId: string | null;
  ownerRelationshipId: string | null;
};

export function chunksOf(doc: SearchDoc): ChunkRow[] {
  if (!doc.text.trim()) return [];
  return splitText(doc.text).map((content, position) => ({
    kind: doc.kind,
    entityId: doc.id,
    position,
    content,
    context: doc.context,
    docHash: doc.hash,
    ownerPersonId: doc.ownerPersonId,
    ownerRelationshipId: doc.ownerRelationshipId,
  }));
}

/** Stand im Index: Fingerabdruck je (Art, Eintrag). */
async function indexedHashes(): Promise<Map<string, string>> {
  const rows = await prisma.$queryRaw<{ kind: SearchKind; eid: string; h: string }[]>`
    SELECT DISTINCT ON (kind, eid) kind, eid, "docHash" AS h FROM (
      SELECT kind, coalesce("personId", "personNameId", "eventId", "relationshipId", "sourceId", "citationId") AS eid, "docHash", position
      FROM "SearchChunk"
    ) x WHERE eid IS NOT NULL ORDER BY kind, eid, position`;
  return new Map(rows.map((r) => [`${r.kind}:${r.eid}`, r.h]));
}

async function deleteEntities(tx: Prisma.TransactionClient, kind: SearchKind, ids: string[]) {
  if (!ids.length) return;
  const col = Prisma.raw(`"${KIND_COLUMN[kind]}"`);
  await tx.$executeRaw`DELETE FROM "SearchChunk" WHERE kind = ${kind} AND ${col} = ANY(${ids}::text[])`;
}

async function insertChunks(tx: Prisma.TransactionClient, kind: SearchKind, rows: ChunkRow[]) {
  if (!rows.length) return;
  const col = Prisma.raw(`"${KIND_COLUMN[kind]}"`);
  // Volltext aus der gefalteten Form (text.ts, fold) — in derselben Anweisung.
  await tx.$executeRaw`
    INSERT INTO "SearchChunk" (kind, ${col}, position, content, context, "docHash", "ownerPersonId", "ownerRelationshipId", tsv)
    SELECT ${kind}, u.eid, u.pos, u.content, u.ctx, u.h, u.op, u.orl, to_tsvector('simple', u.folded)
    FROM unnest(${rows.map((r) => r.entityId)}::text[], ${rows.map((r) => r.position)}::int[],
                ${rows.map((r) => r.content)}::text[], ${rows.map((r) => r.context)}::text[],
                ${rows.map((r) => r.docHash)}::text[], ${rows.map((r) => r.ownerPersonId)}::text[],
                ${rows.map((r) => r.ownerRelationshipId)}::text[], ${rows.map((r) => fold(r.content))}::text[])
      AS u(eid, pos, content, ctx, h, op, orl, folded)
    WHERE EXISTS (SELECT 1 FROM ${Prisma.raw(`"${TABLE[kind]}"`)} t WHERE t.id = u.eid)`;
}

const TABLE: Record<SearchKind, string> = {
  PERSON: "Person",
  PERSON_NAME: "PersonName",
  EVENT: "Event",
  RELATIONSHIP: "Relationship",
  SOURCE: "Source",
  CITATION: "Citation",
};

/** Ersetzt die Abschnitte der geladenen Einträge (eine Transaktion, unter der Sperre). */
async function replaceDocuments(kind: SearchKind, ids: string[]): Promise<number> {
  const rows = await prisma.$queryRaw<Record<string, string | null>[]>(documentSql(kind, ids));
  const docs = rows.map((r) => buildDocument(kind, r));
  const chunks = docs.flatMap(chunksOf);
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
      await deleteEntities(tx, kind, ids);
      await insertChunks(tx, kind, chunks);
    },
    { timeout: 60_000 },
  );
  return chunks.length;
}

/** Abgleich der Texte (Schritt 1 und 2). */
async function reconcile(opts: Options): Promise<Pick<SyncResult, "changed" | "removed" | "chunksWritten">> {
  const indexed = await indexedHashes();
  const work: { kind: SearchKind; changed: string[]; removed: string[] }[] = [];
  for (const kind of SEARCH_KINDS) {
    const sigs = await prisma.$queryRaw<{ id: string; h: string }[]>(signatureSql(kind));
    const seen = new Set<string>();
    const changed: string[] = [];
    for (const s of sigs) {
      seen.add(s.id);
      if (indexed.get(`${kind}:${s.id}`) !== s.h) changed.push(s.id);
    }
    const removed: string[] = [];
    for (const key of indexed.keys()) {
      if (!key.startsWith(`${kind}:`)) continue;
      const id = key.slice(kind.length + 1);
      if (!seen.has(id)) removed.push(id);
    }
    work.push({ kind, changed, removed });
  }

  const total = work.reduce((n, w) => n + w.changed.length + w.removed.length, 0);
  let done = 0;
  let chunksWritten = 0;
  opts.onProgress?.({ phase: "abgleich", done, total });
  for (const w of work) {
    for (let i = 0; i < w.removed.length; i += DOC_BATCH) {
      const ids = w.removed.slice(i, i + DOC_BATCH);
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
        await deleteEntities(tx, w.kind, ids);
      });
      done += ids.length;
      opts.onProgress?.({ phase: "abgleich", done, total });
    }
    for (let i = 0; i < w.changed.length; i += DOC_BATCH) {
      const ids = w.changed.slice(i, i + DOC_BATCH);
      chunksWritten += await replaceDocuments(w.kind, ids);
      done += ids.length;
      opts.onProgress?.({ phase: "abgleich", done, total });
    }
  }
  return {
    changed: work.reduce((n, w) => n + w.changed.length, 0),
    removed: work.reduce((n, w) => n + w.removed.length, 0),
    chunksWritten,
  };
}

/** Abschnitte ohne Vektor einbetten (Schritt 3). */
async function embedMissing(opts: Options): Promise<{ embedded: number; skipped: boolean }> {
  const pending = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "SearchChunk" WHERE embedding IS NULL`;
  const total = Math.min(pending[0]?.n ?? 0, opts.embedLimit ?? Infinity);
  if (total === 0) return { embedded: 0, skipped: false };
  const loading = getEmbedder();
  if (!loading) return { embedded: 0, skipped: true };
  let embed;
  try {
    embed = await loading;
  } catch {
    return { embedded: 0, skipped: true };
  }
  let done = 0;
  let lastId = 0;
  opts.onProgress?.({ phase: "einbetten", done, total });
  while (done < total) {
    const batch = await prisma.$queryRaw<{ id: number; content: string; context: string | null }[]>`
      SELECT id, content, context FROM "SearchChunk" WHERE embedding IS NULL AND id > ${lastId}
      ORDER BY id LIMIT ${Math.min(EMBED_BATCH, total - done)}`;
    if (batch.length === 0) break;
    lastId = batch[batch.length - 1].id;
    const vectors = await embed(batch.map((b) => passageText(b.context, b.content)));
    // Abschnitte sind unveränderlich (eine Änderung ersetzt die Zeile) — ein
    // inzwischen gelöschter Abschnitt wird hier einfach nicht mehr gefunden.
    await prisma.$executeRaw`
      UPDATE "SearchChunk" AS c SET embedding = u.v, "embeddedAt" = now()
      FROM unnest(${batch.map((b) => b.id)}::int[], ${vectors.map(vectorToBytes)}::bytea[]) AS u(id, v)
      WHERE c.id = u.id`;
    done += batch.length;
    opts.onProgress?.({ phase: "einbetten", done, total });
    await new Promise((r) => setTimeout(r, EMBED_PAUSE_MS));
  }
  return { embedded: done, skipped: false };
}

/** Ein ganzer Lauf: Texte abgleichen, dann fehlende Vektoren berechnen. */
export async function syncSearchIndex(opts: Options = {}): Promise<SyncResult> {
  const t0 = Date.now();
  const r = await reconcile(opts);
  const e = opts.skipEmbeddings ? { embedded: 0, skipped: true } : await embedMissing(opts);
  await refreshVectorCache();
  opts.onProgress?.({ phase: "fertig", done: 0, total: 0 });
  return { ...r, embedded: e.embedded, embeddingsSkipped: e.skipped, ms: Date.now() - t0 };
}

/** Index komplett leeren (Admin: „neu aufbauen“); der nächste Lauf füllt ihn wieder. */
export async function clearSearchIndex(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
    await tx.$executeRaw`DELETE FROM "SearchChunk"`;
  });
  await refreshVectorCache();
}

export type IndexCounts = { chunks: number; embedded: number; entries: number };

export async function searchIndexCounts(): Promise<IndexCounts> {
  const rows = await prisma.$queryRaw<{ chunks: number; embedded: number; entries: number }[]>`
    SELECT count(*)::int AS chunks, count(embedding)::int AS embedded, count(*) FILTER (WHERE position = 0)::int AS entries
    FROM "SearchChunk"`;
  return rows[0] ?? { chunks: 0, embedded: 0, entries: 0 };
}
