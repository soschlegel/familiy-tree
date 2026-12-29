import type { Gender, Prisma } from "@prisma/client";

import { prisma } from "../prisma";
import { canViewPerson, type Scope } from "../scope";
import { inChunks } from "../in-chunks";
import { buildGraphIndex, type GraphEdge, type GraphIndex } from "../graph";
import type { DatePrecision, DateQualifier } from "../dates";
import { isRecordedDeceased } from "../life-status";

/**
 * Lädt den kompletten Graphen samt Sichtbarkeit je Person.
 *
 * Die Struktur (wer mit wem verbunden ist) wird wie in der Baumansicht nicht
 * verborgen — unsichtbare Personen erscheinen später als Platzhalter. Alle
 * Angaben einer Person dürfen das Ergebnis aber nur verlassen, wenn
 * `visible` gesetzt ist; dafür sorgen die aufrufenden Dienste.
 *
 * Bewusst ein einziger Ladevorgang statt vieler Einzelabfragen: bei der
 * Größenordnung eines Familienstammbaums (bis ~1000 Personen) ist das schneller
 * und vor allem einfacher korrekt zu halten.
 */
export type GraphPerson = {
  id: string;
  givenName: string;
  familyName: string | null;
  birthName: string | null;
  gender: Gender;
  birthDate: Date | null;
  birthPlace: string | null;
  birthDatePhrase: string | null;
  deathDate: Date | null;
  deathPlace: string | null;
  deathDatePhrase: string | null;
  /**
   * Als verstorben erfasst: Häkchen „verstorben“ oder irgendeine
   * Sterbeangabe (lib/life-status.ts, isRecordedDeceased).
   */
  deceased: boolean;
  birthDatePrecision: DatePrecision;
  birthDateQualifier: DateQualifier;
  deathDatePrecision: DatePrecision;
  deathDateQualifier: DateQualifier;
  birthDateTo: Date | null;
  birthDateToPrecision: DatePrecision;
  deathDateTo: Date | null;
  deathDateToPrecision: DatePrecision;
  familyIds: string[];
  primaryMediaId: string | null;
  visible: boolean;
};

export type GraphRelationship = GraphEdge & {
  startDate: Date | null;
  startDatePrecision: DatePrecision;
  startDateQualifier: DateQualifier;
  endDate: Date | null;
  endDatePrecision: DatePrecision;
  endDateQualifier: DateQualifier;
  startDateTo: Date | null;
  startDateToPrecision: DatePrecision;
  endDateTo: Date | null;
  endDateToPrecision: DatePrecision;
  startPlace: string | null;
  endPlace: string | null;
  primaryMediaId: string | null;
};

export type LoadedGraph = {
  persons: Map<string, GraphPerson>;
  relationships: GraphRelationship[];
  index: GraphIndex;
};

const PERSON_SELECT = {
  id: true,
  givenName: true,
  familyName: true,
  birthName: true,
  gender: true,
  birthDate: true,
  birthPlace: true,
  birthDatePhrase: true,
  deathDate: true,
  deathPlace: true,
  deathDatePhrase: true,
  deathCause: true,
  deceased: true,
  birthDatePrecision: true,
  birthDateQualifier: true,
  deathDatePrecision: true,
  deathDateQualifier: true,
  birthDateTo: true,
  birthDateToPrecision: true,
  deathDateTo: true,
  deathDateToPrecision: true,
  families: { select: { familyId: true } },
} satisfies Prisma.PersonSelect;

const RELATIONSHIP_SELECT = {
  id: true,
  type: true,
  subtype: true,
  fromPersonId: true,
  toPersonId: true,
  startDate: true,
  startDatePrecision: true,
  startDateQualifier: true,
  endDate: true,
  endDatePrecision: true,
  endDateQualifier: true,
  startDateTo: true,
  startDateToPrecision: true,
  endDateTo: true,
  endDateToPrecision: true,
  startPlace: true,
  endPlace: true,
} satisfies Prisma.RelationshipSelect;

/** Person bzw. Beziehung des Graphen ohne Porträt. */
export type GraphPersonData = Omit<GraphPerson, "primaryMediaId">;
export type GraphRelationshipData = Omit<GraphRelationship, "primaryMediaId">;

function graphPerson(scope: Scope, p: Prisma.PersonGetPayload<{ select: typeof PERSON_SELECT }>): GraphPersonData {
  const familyIds = p.families.map((f) => f.familyId);
  return {
    id: p.id,
    givenName: p.givenName,
    familyName: p.familyName,
    birthName: p.birthName,
    gender: p.gender,
    birthDate: p.birthDate,
    birthPlace: p.birthPlace,
    birthDatePhrase: p.birthDatePhrase,
    deathDate: p.deathDate,
    deathPlace: p.deathPlace,
    deathDatePhrase: p.deathDatePhrase,
    deceased: isRecordedDeceased(p),
    birthDatePrecision: p.birthDatePrecision,
    birthDateQualifier: p.birthDateQualifier,
    deathDatePrecision: p.deathDatePrecision,
    deathDateQualifier: p.deathDateQualifier,
    birthDateTo: p.birthDateTo,
    birthDateToPrecision: p.birthDateToPrecision,
    deathDateTo: p.deathDateTo,
    deathDateToPrecision: p.deathDateToPrecision,
    familyIds,
    visible: canViewPerson(scope, familyIds),
  };
}

function graphRelationship(r: Prisma.RelationshipGetPayload<{ select: typeof RELATIONSHIP_SELECT }>): GraphRelationshipData {
  return {
    id: r.id,
    type: r.type,
    subtype: r.subtype,
    from: r.fromPersonId,
    to: r.toPersonId,
    startDate: r.startDate,
    startDatePrecision: r.startDatePrecision,
    startDateQualifier: r.startDateQualifier,
    endDate: r.endDate,
    endDatePrecision: r.endDatePrecision,
    endDateQualifier: r.endDateQualifier,
    startDateTo: r.startDateTo,
    startDateToPrecision: r.startDateToPrecision,
    endDateTo: r.endDateTo,
    endDateToPrecision: r.endDateToPrecision,
    startPlace: r.startPlace,
    endPlace: r.endPlace,
  };
}

/**
 * Nur die genannten Personen, mit denselben Angaben und derselben
 * Sichtbarkeit wie in `loadGraph` — für Dienste, die eine Seite statt des
 * ganzen Bestands brauchen (Familienzeitleiste). Auch hier gilt: Angaben nur
 * weitergeben, wenn `visible` gesetzt ist.
 */
export async function loadGraphPersons(scope: Scope, ids: Iterable<string>): Promise<Map<string, GraphPersonData>> {
  const rows = await inChunks(ids, (part) => prisma.person.findMany({ where: { id: { in: part } }, select: PERSON_SELECT }));
  return new Map(rows.map((p) => [p.id, graphPerson(scope, p)]));
}

/** Nur die genannten Beziehungen, mit denselben Angaben wie in `loadGraph`. */
export async function loadGraphRelationships(ids: Iterable<string>): Promise<Map<string, GraphRelationshipData>> {
  const rows = await inChunks(ids, (part) => prisma.relationship.findMany({ where: { id: { in: part } }, select: RELATIONSHIP_SELECT }));
  return new Map(rows.map((r) => [r.id, graphRelationship(r)]));
}

export async function loadGraph(scope: Scope): Promise<LoadedGraph> {
  const [persons, relationships, personMedia, relationshipMedia] = await Promise.all([
    prisma.person.findMany({
      orderBy: [{ familyName: "asc" }, { givenName: "asc" }, { id: "asc" }],
      select: PERSON_SELECT,
    }),
    prisma.relationship.findMany({
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: RELATIONSHIP_SELECT,
    }),
    // Porträts eigens statt als Unterabfrage mit Bedingung: Die nennt jede
    // Person einzeln und scheitert ab 32 767 Personen (lib/in-chunks.ts).
    prisma.personMedia.findMany({ where: { isPrimary: true }, select: { personId: true, mediaId: true } }),
    prisma.relationshipMedia.findMany({ where: { isPrimary: true }, select: { relationshipId: true, mediaId: true } }),
  ]);
  const primaryOf = new Map(personMedia.map((m) => [m.personId, m.mediaId]));
  const primaryOfRelationship = new Map(relationshipMedia.map((m) => [m.relationshipId, m.mediaId]));

  const map = new Map<string, GraphPerson>();
  for (const p of persons) map.set(p.id, { ...graphPerson(scope, p), primaryMediaId: primaryOf.get(p.id) ?? null });
  const rels: GraphRelationship[] = relationships.map((r) => ({ ...graphRelationship(r), primaryMediaId: primaryOfRelationship.get(r.id) ?? null }));

  return { persons: map, relationships: rels, index: buildGraphIndex(rels) };
}
