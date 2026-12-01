/**
 * Rechte der Suche — als Bedingung IN der Abfrage, nie nachträglich.
 *
 * Grundlage ist lib/scope.ts (Familien × Rolle). Geprüft wird über den
 * heutigen Stand des Eintrags, nicht über einen im Index gemerkten Träger:
 * Wandert ein Ereignis beim Zusammenführen zu einer anderen Person oder
 * ändern sich Familien, gilt sofort das neue Recht — auch bevor der Index
 * nachgezogen ist.
 *
 * Regeln (bewusst eher strenger als die Anzeige):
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
 */
import { Prisma } from "@prisma/client";

import { viewableFamilyIds, type Scope } from "../scope";

/**
 * Bedingung über die Zeile `c` von "SearchChunk". Benutzt die CTE `vp`
 * (sichtbare Personen) aus visibleCte — beides gehört zusammen.
 */
export type VisibilitySql = { cte: Prisma.Sql; where: Prisma.Sql };

export function visibilitySql(scope: Scope): VisibilitySql {
  if (scope.isAdmin) {
    return { cte: Prisma.sql`vp AS (SELECT NULL::text AS id WHERE false)`, where: Prisma.sql`TRUE` };
  }
  const families = viewableFamilyIds(scope);
  const vis = (col: string) => Prisma.raw(`${col} IN (SELECT id FROM vp)`);
  const relBoth = (relCol: string) =>
    Prisma.sql`EXISTS (SELECT 1 FROM "Relationship" r WHERE r.id = ${Prisma.raw(relCol)} AND ${vis('r."fromPersonId"')} AND ${vis('r."toPersonId"')})`;
  const citationVisible = (alias: string) =>
    Prisma.sql`(${vis(`${alias}."personId"`)} OR ${relBoth(`${alias}."relationshipId"`)})`;
  return {
    cte: Prisma.sql`vp AS (SELECT DISTINCT "personId" AS id FROM "PersonFamily" WHERE "familyId" = ANY(${families}::text[]))`,
    where: Prisma.sql`(CASE c.kind
      WHEN 'PERSON' THEN ${vis('c."personId"')}
      WHEN 'PERSON_NAME' THEN EXISTS (SELECT 1 FROM "PersonName" pn WHERE pn.id = c."personNameId" AND ${vis('pn."personId"')})
      WHEN 'EVENT' THEN EXISTS (SELECT 1 FROM "Event" e WHERE e.id = c."eventId"
        AND (${vis('e."personId"')} OR ${relBoth('e."relationshipId"')}))
      WHEN 'RELATIONSHIP' THEN ${relBoth('c."relationshipId"')}
      WHEN 'CITATION' THEN EXISTS (SELECT 1 FROM "Citation" ci WHERE ci.id = c."citationId" AND ${citationVisible("ci")})
      WHEN 'SOURCE' THEN EXISTS (SELECT 1 FROM "Source" s WHERE s.id = c."sourceId"
        AND (s."createdById" = ${scope.userId} OR EXISTS (SELECT 1 FROM "Citation" ci2 WHERE ci2."sourceId" = s.id AND ${citationVisible("ci2")})))
      ELSE FALSE END)`,
  };
}
