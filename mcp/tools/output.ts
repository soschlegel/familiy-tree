/**
 * Aufbereitung der Ergebnisse, die mehrere Werkzeuge teilen: Personen, Beziehungen,
 * Ereignisse, Quellen und Belege als kompaktes JSON (Grundformen: mcp/format.ts).
 */
import type {
  CitationTarget,
  PersonNameDto,
  PersonCitation,
  SourceDto,
  EventDto,
  PersonDetail,
  PersonRelation,
  RelationshipDto,
  TimelineEvent,
  AttachedImage,
} from "../../lib/services";
import { isPreciseDate, toFuzzyDate, toIsoPartial } from "../../lib/dates";
import { SOURCE_KIND_LABEL, DERIVED_SOURCE_KINDS } from "../../lib/source-labels";
import { dateFields, isoDay, type PersonLike, ref } from "../format";
import type { Data } from "./shared";

/** Datum für kompakte Listen: ISO in Genauigkeit, bei ungenauen Daten mit Text. */
export function compactDate(
  prefix: string,
  iso: string | null,
  precision?: string,
  qualifier?: string,
  extra: { to?: string | null; toPrecision?: string | null; phrase?: string | null } = {},
) {
  const f = toFuzzyDate(iso, precision, qualifier, extra.to, extra.toPrecision);
  if (!f) return extra.phrase ? { [`${prefix}Text`]: extra.phrase } : {};
  return isPreciseDate(f) && !extra.phrase
    ? { [prefix]: toIsoPartial(f) }
    : dateFields(prefix, iso, precision, qualifier, extra);
}

/** Bild kompakt (Kennung für link_media, Beschriftung, Maße). */
export function imageOut(m: AttachedImage & { isMain?: boolean }) {
  return {
    mediaId: m.mediaId,
    ...(m.caption ? { caption: m.caption } : {}),
    ...(m.width && m.height ? { width: m.width, height: m.height } : {}),
    ...(m.isMain ? { isMainScan: true } : {}),
  };
}

/** Lebensereignis kompakt. */
export function storedEventOut(e: EventDto) {
  return {
    id: e.id,
    type: e.type,
    title: e.title,
    ...(e.label && e.type !== "CUSTOM" ? { label: e.label } : {}),
    ...(e.isAlternative ? { alternative: true } : {}),
    ...compactDate("date", e.date, e.datePrecision, e.dateQualifier, {
      to: e.dateTo,
      toPrecision: e.dateToPrecision,
      phrase: e.datePhrase,
    }),
    ...(e.place ? { place: e.place } : {}),
    ...(e.value ? { value: e.value } : {}),
    ...(e.cause ? { cause: e.cause } : {}),
    ...(e.age ? { age: e.age } : {}),
    ...(e.agency ? { agency: e.agency } : {}),
    ...(e.address ? { address: e.address } : {}),
    ...(e.notes ? { notes: e.notes } : {}),
    ...(e.media?.length ? { media: e.media.map(imageOut) } : {}),
  };
}

export function nameOut(n: PersonNameDto) {
  return {
    id: n.id,
    type: n.type,
    typeLabel: n.typeLabel,
    name: n.display,
    ...(n.givenName ? { givenName: n.givenName } : {}),
    ...(n.familyName ? { familyName: n.familyName } : {}),
    ...(n.prefix ? { prefix: n.prefix } : {}),
    ...(n.suffix ? { suffix: n.suffix } : {}),
    ...(n.nickname ? { nickname: n.nickname } : {}),
    ...(n.label ? { label: n.label } : {}),
    ...(n.notes ? { notes: n.notes } : {}),
  };
}

function relationOut(r: PersonRelation) {
  return {
    ...ref(r.other),
    relationshipId: r.relationshipId,
    subtype: r.subtype,
    ...compactDate("startDate", r.startDate, r.startDatePrecision, r.startDateQualifier, {
      to: r.startDateTo,
      toPrecision: r.startDateToPrecision,
      phrase: r.startDatePhrase,
    }),
    ...(r.startPlace ? { startPlace: r.startPlace } : {}),
    ...compactDate("endDate", r.endDate, r.endDatePrecision, r.endDateQualifier, {
      to: r.endDateTo,
      toPrecision: r.endDateToPrecision,
      phrase: r.endDatePhrase,
    }),
    ...(r.endPlace ? { endPlace: r.endPlace } : {}),
    ...(r.notes ? { notes: r.notes } : {}),
    ...(r.media.length ? { mediaCount: r.media.length } : {}),
    ...(r.events.length ? { events: r.events.map(storedEventOut) } : {}),
  };
}

/** Beleg kompakt: Quelle, Angabe, Fundstelle, Verlässlichkeit (+ Bezug bei Beziehungen). */
function personCitationOut(c: PersonCitation) {
  return {
    id: c.id,
    sourceId: c.source.id,
    source: c.source.title,
    kind: c.source.kind,
    fact: c.fact,
    ...(c.detail ? { detail: c.detail } : {}),
    ...(c.url ? { url: c.url } : {}),
    ...(c.confidence ? { confidence: c.confidence } : {}),
    ...(DERIVED_SOURCE_KINDS.includes(c.source.kind) ? { independent: false } : {}),
    ...(c.relationshipId ? { relationshipId: c.relationshipId } : {}),
    ...(c.eventId ? { eventId: c.eventId, ...(c.eventTitle ? { event: c.eventTitle } : {}) } : {}),
    ...(c.relationship ? { relation: { role: c.relationship.role, subtype: c.relationship.subtype, with: ref(c.relationship.other) } } : {}),
    ...(c.media?.length ? { media: c.media.map(imageOut) } : {}),
    ...(c.sourceMedia?.length ? { sourceMedia: c.sourceMedia.map(imageOut) } : {}),
  };
}

export function personDetailOut(d: PersonDetail): Data {
  const p = d.person;
  return {
    person: {
      ...ref(p),
      givenName: p.givenName,
      familyName: p.familyName,
      birthName: p.birthName,
      ...(p.nickname ? { nickname: p.nickname } : {}),
      ...(p.namePrefix ? { namePrefix: p.namePrefix } : {}),
      ...(p.nameSuffix ? { nameSuffix: p.nameSuffix } : {}),
      gender: p.gender,
      ...dateFields("birthDate", p.birthDate, p.birthDatePrecision, p.birthDateQualifier, {
        to: p.birthDateTo,
        toPrecision: p.birthDateToPrecision,
        phrase: p.birthDatePhrase,
      }),
      birthPlace: p.birthPlace,
      ...dateFields("deathDate", p.deathDate, p.deathDatePrecision, p.deathDateQualifier, {
        to: p.deathDateTo,
        toPrecision: p.deathDateToPrecision,
        phrase: p.deathDatePhrase,
      }),
      deathPlace: p.deathPlace,
      ...(p.deathCause ? { deathCause: p.deathCause } : {}),
      deceased: p.deceased,
      notes: p.notes,
      updatedAt: isoDay(p.updatedAt),
    },
    canEdit: d.canEdit,
    families: d.families,
    parents: d.parents.map(relationOut),
    partners: d.partners.map(relationOut),
    children: d.children.map(relationOut),
    siblings: d.siblings.map((s) => ({ ...ref(s.person), kind: s.kind })),
    media: d.media.map((m) => ({
      mediaId: m.mediaId,
      caption: m.caption,
      isPrimary: m.isPrimary,
      width: m.width,
      height: m.height,
    })),
    citations: d.citations.map(personCitationOut),
    ...(d.events.length ? { events: d.events.map(storedEventOut) } : {}),
    ...(d.names.length
      ? { otherNames: d.names.map(nameOut) }
      : {}),
  };
}

export function relationshipOut(r: RelationshipDto) {
  return {
    id: r.id,
    type: r.type,
    subtype: r.subtype,
    fromPersonId: r.fromPersonId,
    toPersonId: r.toPersonId,
    ...dateFields("startDate", r.startDate, r.startDatePrecision, r.startDateQualifier, {
      to: r.startDateTo,
      toPrecision: r.startDateToPrecision,
      phrase: r.startDatePhrase,
    }),
    ...(r.startPlace ? { startPlace: r.startPlace } : {}),
    ...dateFields("endDate", r.endDate, r.endDatePrecision, r.endDateQualifier, {
      to: r.endDateTo,
      toPrecision: r.endDateToPrecision,
      phrase: r.endDatePhrase,
    }),
    ...(r.endPlace ? { endPlace: r.endPlace } : {}),
    notes: r.notes,
  };
}

export function sourceOut(s: SourceDto) {
  return {
    id: s.id,
    title: s.title,
    kind: s.kind,
    kindLabel: SOURCE_KIND_LABEL[s.kind],
    ...(s.provider ? { provider: s.provider } : {}),
    ...(DERIVED_SOURCE_KINDS.includes(s.kind) ? { independent: false } : {}),
    ...(s.author ? { author: s.author } : {}),
    ...(s.repository ? { repository: s.repository } : {}),
    ...(s.callNumber ? { callNumber: s.callNumber } : {}),
    ...(s.url ? { url: s.url } : {}),
    ...(s.date ? dateFields("date", s.date, s.datePrecision, s.dateQualifier) : {}),
    ...(s.mediaId ? { scanMediaId: s.mediaId } : {}),
  };
}

export function citationTargetOut(t: CitationTarget) {
  if (t.kind === "person") return { person: ref(t.person) };
  return {
    relationship: {
      id: t.relationshipId,
      type: t.type,
      subtype: t.subtype,
      from: ref(t.from),
      to: ref(t.to),
    },
  };
}

export function eventOut(e: TimelineEvent) {
  const f = toFuzzyDate(e.date, e.datePrecision, e.dateQualifier, e.dateTo, e.dateToPrecision);
  return {
    date: f ? toIsoPartial(f) : isoDay(e.date),
    ...(f && !isPreciseDate(f)
      ? { datePrecision: e.datePrecision, dateQualifier: e.dateQualifier, dateText: e.dateText }
      : {}),
    kind: e.kind,
    label: e.label,
    persons: e.persons.map(ref),
    ...(e.place ? { place: e.place } : {}),
    ...(e.relationshipId ? { relationshipId: e.relationshipId } : {}),
    ...(e.eventId ? { eventId: e.eventId, eventType: e.eventType } : {}),
    ...(e.role ? { role: e.role } : {}),
    ...(e.age !== undefined && e.age !== null ? { age: e.age } : {}),
    ...(e.ageApproximate ? { ageApproximate: true } : {}),
  };
}

export const summaryOut = (p: PersonLike & Record<string, unknown>) => ({
  ...ref(p),
  givenName: p.givenName,
  familyName: p.familyName,
  birthName: p.birthName ?? null,
  gender: p.gender,
  ...dateFields("birthDate", p.birthDate, p.birthDatePrecision, p.birthDateQualifier, {
    to: p.birthDateTo as string | null | undefined,
    toPrecision: p.birthDateToPrecision as string | null | undefined,
    phrase: p.birthDatePhrase as string | null | undefined,
  }),
  birthPlace: p.birthPlace ?? null,
  ...dateFields("deathDate", p.deathDate, p.deathDatePrecision, p.deathDateQualifier, {
    to: p.deathDateTo as string | null | undefined,
    toPrecision: p.deathDateToPrecision as string | null | undefined,
    phrase: p.deathDatePhrase as string | null | undefined,
  }),
  deathPlace: p.deathPlace ?? null,
  ...(p.deathCause ? { deathCause: p.deathCause } : {}),
  deceased: p.deceased === true,
  ...(p.nickname ? { nickname: p.nickname } : {}),
  ...(p.namePrefix ? { namePrefix: p.namePrefix } : {}),
  ...(p.nameSuffix ? { nameSuffix: p.nameSuffix } : {}),
  notes: p.notes ?? null,
  familyIds: p.familyIds,
});
