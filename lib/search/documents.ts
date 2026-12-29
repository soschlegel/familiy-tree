/**
 * Welche Freitexte die Suche kennt — je Art ein „Dokument“ je Eintrag.
 *
 * Aufgenommen (Felder, die Menschen frei beschreiben):
 *  - PERSON:       Notizen, Todesursache
 *  - PERSON_NAME:  Notiz zu einem weiteren Namen
 *  - EVENT:        Wert/Beschreibung (Beruf, Religion, Titel …), Ursache,
 *                  zuständige Stelle, Notizen — an Personen und Beziehungen
 *  - RELATIONSHIP: Notizen
 *  - SOURCE:       Notizen/Abschrift
 *  - CITATION:     Fundstelle und Abschrift/Notiz des Belegs
 *
 * Bewusst nicht aufgenommen: Namen, Daten und Ortsfelder (dafür gibt es die
 * Personensuche, Karte und Ortsseiten); Bildunterschriften (eigene,
 * verwickeltere Rechte über lib/media-scope.ts); Zeitgeschichte
 * (allgemeines Wissen, keine Familiendaten); Verwaltungstexte nur für
 * Administratoren (Import-Notizen, Ortsnotizen, KI-Begründungen,
 * Dubletten-Urteile) und nicht gedeutete Rohdaten aus Importen.
 *
 * Der Fingerabdruck (`h`) entsteht in SQL aus allen Feldern, die Inhalt,
 * Einordnung oder Träger (Person bzw. Beziehung, für die Rechte) bestimmen,
 * plus DOC_VERSION — ändert sich Zerlegung oder Aufbau, wird alles neu
 * indexiert; wandert ein Ereignis beim Zusammenführen zu einer anderen
 * Person, ebenso dieser Eintrag.
 */
import { Prisma } from "@prisma/client";

import { plainText } from "../source-classify";
import { EVENT_TYPE_LABEL, PERSON_NAME_TYPE_LABEL, eventTitle, type EventTypeName, type PersonNameTypeName } from "../events";
import { personName } from "../person-name";

export const SEARCH_KINDS = ["PERSON", "PERSON_NAME", "EVENT", "RELATIONSHIP", "SOURCE", "CITATION"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

/** Träger-Spalte in SearchChunk je Art. */
export const KIND_COLUMN: Record<SearchKind, "personId" | "personNameId" | "eventId" | "relationshipId" | "sourceId" | "citationId"> = {
  PERSON: "personId",
  PERSON_NAME: "personNameId",
  EVENT: "eventId",
  RELATIONSHIP: "relationshipId",
  SOURCE: "sourceId",
  CITATION: "citationId",
};

export const SEARCH_KIND_LABEL: Record<SearchKind, string> = {
  PERSON: "Notiz zur Person",
  PERSON_NAME: "Notiz zu einem Namen",
  EVENT: "Lebensereignis",
  RELATIONSHIP: "Notiz zur Beziehung",
  SOURCE: "Quelle",
  CITATION: "Beleg",
};

/** Version von Aufbau und Zerlegung — erhöhen, wenn sich beides ändert. */
export const DOC_VERSION = "3";

export type SearchDoc = {
  kind: SearchKind;
  id: string;
  hash: string;
  /** Einordnung fürs Einbetten. */
  context: string;
  /** Text (Absätze, mit Leerzeile getrennt). Leer = nichts zu indexieren. */
  text: string;
  /** Träger für die Vorauswahl der Rechte (visibility.ts); bei Quellen beide leer. */
  ownerPersonId: string | null;
  ownerRelationshipId: string | null;
};

const SEP = Prisma.raw("E'\\x1f'");
const V = Prisma.raw(`'${DOC_VERSION}'`);
const filled = (col: string) => Prisma.raw(`btrim(coalesce(${col}, '')) <> ''`);

/** Fingerabdruck je Eintrag mit Freitext (id, h). */
export function signatureSql(kind: SearchKind): Prisma.Sql {
  switch (kind) {
    case "PERSON":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, notes, "deathCause")) AS h FROM "Person"
        WHERE ${filled("notes")} OR ${filled('"deathCause"')}`;
    case "PERSON_NAME":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, notes, type::text, "givenName", "familyName", "personId")) AS h FROM "PersonName"
        WHERE ${filled("notes")}`;
    case "EVENT":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, value, cause, agency, notes, type::text, label, "personId", "relationshipId")) AS h FROM "Event"
        WHERE ${filled("value")} OR ${filled("cause")} OR ${filled("agency")} OR ${filled("notes")}`;
    case "RELATIONSHIP":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, notes, type::text)) AS h FROM "Relationship"
        WHERE ${filled("notes")}`;
    case "SOURCE":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, notes, title)) AS h FROM "Source"
        WHERE ${filled("notes")}`;
    case "CITATION":
      return Prisma.sql`SELECT c.id, md5(concat_ws(${SEP}, ${V}, c.detail, c.text, s.title, c."personId", c."relationshipId")) AS h
        FROM "Citation" c JOIN "Source" s ON s.id = c."sourceId"
        WHERE ${filled("c.detail")} OR ${filled("c.text")}`;
  }
}

type Row = Record<string, string | null>;

const clean = (s: string | null | undefined) => plainText(s ?? null)?.trim() || null;
const join = (parts: (string | null)[]) => parts.filter((p): p is string => Boolean(p)).join("\n\n");

/** Lädt die Dokumente zu den Kennungen einer Art (gleicher Fingerabdruck wie signatureSql). */
export function documentSql(kind: SearchKind, ids: string[]): Prisma.Sql {
  switch (kind) {
    case "PERSON":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, notes, "deathCause")) AS h, notes, "deathCause", id AS "ownerPersonId", NULL::text AS "ownerRelationshipId"
        FROM "Person" WHERE id = ANY(${ids}::text[])`;
    case "PERSON_NAME":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, notes, type::text, "givenName", "familyName", "personId")) AS h,
        notes, type::text AS type, "givenName", "familyName",
        "personId" AS "ownerPersonId", NULL::text AS "ownerRelationshipId" FROM "PersonName" WHERE id = ANY(${ids}::text[])`;
    case "EVENT":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, value, cause, agency, notes, type::text, label, "personId", "relationshipId")) AS h,
        value, cause, agency, notes, type::text AS type, label,
        "personId" AS "ownerPersonId", "relationshipId" AS "ownerRelationshipId" FROM "Event" WHERE id = ANY(${ids}::text[])`;
    case "RELATIONSHIP":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, notes, type::text)) AS h, notes, type::text AS type,
        NULL::text AS "ownerPersonId", id AS "ownerRelationshipId" FROM "Relationship" WHERE id = ANY(${ids}::text[])`;
    case "SOURCE":
      return Prisma.sql`SELECT id, md5(concat_ws(${SEP}, ${V}, notes, title)) AS h, notes, title,
        NULL::text AS "ownerPersonId", NULL::text AS "ownerRelationshipId" FROM "Source" WHERE id = ANY(${ids}::text[])`;
    case "CITATION":
      return Prisma.sql`SELECT c.id, md5(concat_ws(${SEP}, ${V}, c.detail, c.text, s.title, c."personId", c."relationshipId")) AS h, c.detail, c.text, s.title,
        c."personId" AS "ownerPersonId", c."relationshipId" AS "ownerRelationshipId" FROM "Citation" c JOIN "Source" s ON s.id = c."sourceId" WHERE c.id = ANY(${ids}::text[])`;
  }
}

/** Baut aus einer Zeile von documentSql das Dokument. */
export function buildDocument(kind: SearchKind, r: Row): SearchDoc {
  const base = {
    kind,
    id: r.id as string,
    hash: r.h as string,
    ownerPersonId: r.ownerPersonId ?? null,
    ownerRelationshipId: r.ownerRelationshipId ?? null,
  };
  switch (kind) {
    case "PERSON": {
      const cause = clean(r.deathCause);
      return { ...base, context: "Notiz zur Person", text: join([clean(r.notes), cause && `Todesursache: ${cause}`]) };
    }
    case "PERSON_NAME": {
      const label = PERSON_NAME_TYPE_LABEL[r.type as PersonNameTypeName] ?? "Name";
      const name = personName(r);
      return { ...base, context: `Notiz zum Namen (${label}${name ? `: ${name}` : ""})`, text: join([clean(r.notes)]) };
    }
    case "EVENT": {
      const title = eventTitle({ type: r.type as EventTypeName, label: r.label });
      const cause = clean(r.cause);
      const agency = clean(r.agency);
      return {
        ...base,
        context: title === EVENT_TYPE_LABEL[r.type as EventTypeName] ? title : `${EVENT_TYPE_LABEL[r.type as EventTypeName] ?? ""}: ${title}`,
        text: join([clean(r.value), cause && `Ursache: ${cause}`, agency && `Stelle: ${agency}`, clean(r.notes)]),
      };
    }
    case "RELATIONSHIP":
      return {
        ...base,
        context: r.type === "PARENT_OF" ? "Notiz zur Eltern-Kind-Beziehung" : "Notiz zur Partnerschaft",
        text: join([clean(r.notes)]),
      };
    case "SOURCE":
      return { ...base, context: `Abschrift/Notiz der Quelle: ${clean(r.title) ?? ""}`, text: join([clean(r.notes)]) };
    case "CITATION": {
      const detail = clean(r.detail);
      return {
        ...base,
        context: `Beleg aus: ${clean(r.title) ?? ""}`,
        text: join([detail && `Fundstelle: ${detail}`, clean(r.text)]),
      };
    }
  }
}
