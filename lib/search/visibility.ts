/**
 * Rechte der Suche — als Bedingung IN den Abfragen, nie nachträglich.
 *
 * Grundlage ist lib/scope.ts (Familien × Rolle). Regeln (bewusst eher
 * strenger als die Anzeige):
 *  - Person, weiterer Name, Ereignis/Beleg an einer Person: die Person ist sichtbar.
 *  - Beziehung und alles daran (Notiz, Ereignis, Beleg): BEIDE Personen sind
 *    sichtbar. Die Personenseite zeigt eine Beziehung schon, wenn eine Seite
 *    sichtbar ist (die andere als „nicht freigegeben“); ein Suchtreffer
 *    zeigt aber Text, der die verborgene Seite betreffen kann — deshalb hier
 *    die vorsichtige Regel.
 *  - Quelle: Administrator, wer sie angelegt hat, oder wer mindestens einen
 *    ihrer Belege nach den Regeln oben sieht (wie lib/services/sources.ts,
 *    mit der strengeren Beziehungsregel).
 *  - Administratoren sehen alles.
 *
 * Zwei Stufen, beide in SQL:
 *  1. `visibleChunks` — Vorauswahl der Kandidaten: die Abschnitte, deren
 *     Träger (SearchChunk.ownerPersonId/ownerRelationshipId, beim Indexieren
 *     ermittelt) heute sichtbar ist. Familienzugehörigkeit und Beziehungen
 *     kommen live aus der Datenbank; über schmale Indizes ist das auch bei
 *     zehntausenden Abschnitten schnell (keine Breittabellen lesen). Nur aus
 *     diesen Abschnitten entstehen Volltext- und Vektorkandidaten.
 *  2. `stillVisibleIds` — die wenigen Treffer werden vor der Anzeige noch
 *     einmal am heutigen Stand des Eintrags geprüft (Ereignis → heutige
 *     Person usw.). So kann ein im Index noch nicht nachgezogener Träger
 *     (z.B. Sekunden nach einem Zusammenführen) nie etwas freigeben; er kann
 *     höchstens einen Treffer bis zum nächsten Abgleich verbergen.
 */
import { Prisma } from "@prisma/client";

import { viewableFamilyIds, type Scope } from "../scope";
import type { SearchKind } from "./documents";

function personsCte(scope: Scope): Prisma.Sql {
  const families = viewableFamilyIds(scope);
  return Prisma.sql`
    vp AS MATERIALIZED (SELECT DISTINCT "personId" AS id FROM "PersonFamily" WHERE "familyId" = ANY(${families}::text[])),
    vr AS MATERIALIZED (
      SELECT r.id FROM "Relationship" r
      JOIN vp a ON a.id = r."fromPersonId"
      JOIN vp b ON b.id = r."toPersonId"
    )`;
}

/** Quelle sichtbar (Zeile `s`), benutzt vp/vr. */
function sourceVisible(scope: Scope, alias: string): Prisma.Sql {
  const s = Prisma.raw(alias);
  return Prisma.sql`(${s}."createdById" = ${scope.userId} OR EXISTS (
    SELECT 1 FROM "Citation" ci2 WHERE ci2."sourceId" = ${s}.id
      AND (ci2."personId" IN (SELECT id FROM vp) OR ci2."relationshipId" IN (SELECT id FROM vr))))`;
}

/**
 * Vorauswahl für Abfragen über `"SearchChunk" c`: `cte` ist der `WITH`-Teil
 * (ohne das Wort WITH), `cond` die Bedingung auf `c` — sichtbar und von den
 * gewünschten Arten. Für Administratoren nur die Arten (ein Abgleich mit
 * allen Kennungen kostete bei 30 000 Abschnitten Sekunden).
 */
export function visibleChunks(scope: Scope, kinds: readonly SearchKind[]): { cte: Prisma.Sql; cond: Prisma.Sql } {
  const k = Prisma.sql`${[...kinds]}::text[]`;
  if (scope.isAdmin) {
    return { cte: Prisma.sql`vc AS (SELECT NULL::int AS id WHERE false)`, cond: Prisma.sql`c.kind = ANY(${k})` };
  }
  return { cte: visibleChunksCte(scope, k), cond: Prisma.sql`c.id IN (SELECT id FROM vc)` };
}

/** `WITH`-Teil für Nicht-Administratoren: `vc(id)` = sichtbare Abschnitte der Arten. */
function visibleChunksCte(scope: Scope, k: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`${personsCte(scope)},
    vc AS (
      SELECT c.id FROM vp JOIN "SearchChunk" c ON c."ownerPersonId" = vp.id
        WHERE c.kind = ANY(${k}) AND c.kind IN ('PERSON', 'PERSON_NAME', 'EVENT', 'CITATION')
      UNION ALL
      SELECT c.id FROM vr JOIN "SearchChunk" c ON c."ownerRelationshipId" = vr.id
        WHERE c.kind = ANY(${k}) AND c.kind IN ('RELATIONSHIP', 'EVENT', 'CITATION')
      UNION ALL
      SELECT c.id FROM "SearchChunk" c JOIN "Source" s ON s.id = c."sourceId"
        WHERE c.kind = 'SOURCE' AND c.kind = ANY(${k}) AND ${sourceVisible(scope, "s")}
    )`;
}

/**
 * Welche der Abschnitte sind nach dem HEUTIGEN Stand ihrer Einträge sichtbar?
 * (Stufe 2, für die wenigen Treffer vor der Anzeige.)
 */
export function stillVisibleSql(scope: Scope, ids: readonly number[]): Prisma.Sql {
  if (scope.isAdmin) return Prisma.sql`SELECT id FROM "SearchChunk" WHERE id = ANY(${[...ids]}::int[])`;
  const vis = (col: string) => Prisma.raw(`${col} IN (SELECT id FROM vp)`);
  const rel = (col: string) => Prisma.raw(`${col} IN (SELECT id FROM vr)`);
  return Prisma.sql`WITH ${personsCte(scope)}
    SELECT c.id FROM "SearchChunk" c WHERE c.id = ANY(${[...ids]}::int[]) AND (CASE c.kind
      WHEN 'PERSON' THEN ${vis('c."personId"')}
      WHEN 'PERSON_NAME' THEN EXISTS (SELECT 1 FROM "PersonName" pn WHERE pn.id = c."personNameId" AND ${vis('pn."personId"')})
      WHEN 'EVENT' THEN EXISTS (SELECT 1 FROM "Event" e WHERE e.id = c."eventId"
        AND (${vis('e."personId"')} OR ${rel('e."relationshipId"')}))
      WHEN 'RELATIONSHIP' THEN ${rel('c."relationshipId"')}
      WHEN 'CITATION' THEN EXISTS (SELECT 1 FROM "Citation" ci WHERE ci.id = c."citationId"
        AND (${vis('ci."personId"')} OR ${rel('ci."relationshipId"')}))
      WHEN 'SOURCE' THEN EXISTS (SELECT 1 FROM "Source" s WHERE s.id = c."sourceId" AND ${sourceVisible(scope, "s")})
      ELSE FALSE END) IS TRUE`;
}
