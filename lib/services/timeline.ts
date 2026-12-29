import { prisma } from "../prisma";
import { maskPerson, type Scope } from "../scope";
import { toPersonBrief, type PersonBrief, type PersonRef } from "./dto";
import {
  loadGraph,
  loadGraphPersons,
  loadGraphRelationships,
  type GraphPersonData,
  type GraphRelationshipData,
} from "./graph-data";
import { Prisma, type Event as EventRow } from "@prisma/client";

import { eventTitle, type EventTypeName } from "../events";
import { groupBy } from "../group-by";
import { pace } from "../pace";
import { inChunks } from "../in-chunks";
import { compareEvents, loadEventsFor } from "./events";
import {
  formatDateWithPhrase,
  formatFuzzyDate,
  fuzzyField,
  isPreciseDate,
  toFuzzyDate,
  yearsBetween,
  type DatePrecision,
  type DateQualifier,
  type FuzzyDate,
} from "../dates";
import { personName } from "../person-name";

/**
 * Zeitleisten: Lebensereignisse einer Person bzw. einer Familie in
 * zeitlicher Reihenfolge.
 *
 * Sichtbarkeit: Geburt und Tod erscheinen nur für sichtbare Personen.
 * Beziehungsereignisse (Heirat, Scheidung, Adoption) erscheinen, sobald eine
 * Seite sichtbar ist — wie in der Baumansicht; die andere Seite steht dann
 * als Platzhalter darin. Lebensereignisse (Event, Art "event") folgen ihrem
 * Träger; abweichende Zweitangaben (isAlternative) und undatierte Ereignisse
 * erscheinen nicht.
 */

export type TimelineEventKind =
  | "birth"
  | "death"
  | "marriage"
  | "partnership"
  | "divorce"
  | "partnershipEnd"
  | "adoption"
  | "fostering"
  | "stepParent"
  | "event";

export type TimelineEvent = {
  /** Ankerpunkt (ISO) — zum Sortieren; angezeigt wird `dateText`. */
  date: string;
  datePrecision: DatePrecision;
  dateQualifier: DateQualifier;
  /** Deutsche Anzeige: „12.03.1850“, „um 1850“, „vor 1900“, „zwischen 1850 und 1855“. */
  dateText: string;
  /** Nur bei Bereichen: Ende (ISO-Anker) und seine Genauigkeit. */
  dateTo?: string;
  dateToPrecision?: DatePrecision;
  kind: TimelineEventKind;
  /** Deutsche Kurzbeschreibung, z.B. "Heirat von Anna Becker und Karl Müller". */
  label: string;
  /** Hauptbeteiligte (bei Beziehungen beide Seiten bzw. Elternteil und Kind). */
  persons: PersonRef[];
  place: string | null;
  relationshipId: string | null;
  /** Nur bei kind "event": das Ereignis (Event.id), seine Art und ggf. Wert. */
  eventId?: string;
  eventType?: EventTypeName;
  value?: string | null;
  /** Nur in der Personen-Zeitleiste: Rolle gegenüber der Person. */
  role?: "self" | "parent" | "child" | "partner" | "sibling";
  /** Nur in der Personen-Zeitleiste: Alter der Person beim Ereignis. */
  age?: number | null;
  /** Alter ist nur ungefähr (ungenaues Geburts- oder Ereignisdatum). */
  ageApproximate?: boolean;
};

/** Woraus Name und Sichtbarkeit der Beteiligten kommen: der ganze Graph oder nur die Personen einer Seite. */
type PersonLookup = { persons: ReadonlyMap<string, GraphPersonData> };

/** Datumsfelder eines Ereignisses aus einem ungenauen Datum. */
function when(
  f: FuzzyDate,
  phrase?: string | null,
): Pick<TimelineEvent, "date" | "datePrecision" | "dateQualifier" | "dateText" | "dateTo" | "dateToPrecision"> {
  return {
    date: f.date.toISOString(),
    datePrecision: f.precision,
    dateQualifier: f.qualifier,
    dateText: phrase ? formatDateWithPhrase(f, phrase) : formatFuzzyDate(f),
    ...(f.to ? { dateTo: f.to.date.toISOString(), dateToPrecision: f.to.precision } : {}),
  };
}

const eventDate = (e: TimelineEvent) =>
  toFuzzyDate(e.date, e.datePrecision, e.dateQualifier, e.dateTo, e.dateToPrecision)!;

/** Lebensereignis (Event) als Zeitleisteneintrag; null ohne Datum oder bei Alternativen. */
function storedEvent(
  e: EventRow,
  persons: PersonRef[],
  who: string,
): TimelineEvent | null {
  if (e.isAlternative) return null;
  const f = fuzzyField(e, "date");
  if (!f) return null;
  const title = eventTitle(e);
  const value = e.value ? `: ${e.value}` : "";
  return {
    ...when(f, e.datePhrase),
    kind: "event",
    label: `${title} ${who}${value}`,
    persons,
    place: e.place,
    relationshipId: e.relationshipId,
    eventId: e.id,
    eventType: e.type,
    value: e.value,
  };
}

/** `rows`: nur die Ereignisse dieser Person (der Aufrufer gruppiert einmal). */
function personStoredEvents(p: GraphPersonData, rows: EventRow[] = []): TimelineEvent[] {
  return rows
    .map((e) => storedEvent(e, [toPersonBrief(p)], `von ${personName(p)}`))
    .filter((e): e is TimelineEvent => e !== null);
}

/** `rows`: nur die Ereignisse dieser Beziehung. */
function relationshipStoredEvents(graph: PersonLookup, r: GraphRelationshipData, rows: EventRow[] = []): TimelineEvent[] {
  const anyVisible =
    (graph.persons.get(r.from)?.visible ?? false) || (graph.persons.get(r.to)?.visible ?? false);
  if (!anyVisible) return [];
  return rows
    .map((e) => storedEvent(e, [ref(graph, r.from), ref(graph, r.to)], `von ${label(graph, r.from)} und ${label(graph, r.to)}`))
    .filter((e): e is TimelineEvent => e !== null);
}

const ref = (graph: PersonLookup, id: string): PersonRef => {
  const p = graph.persons.get(id);
  return p?.visible ? toPersonBrief(p) : maskPerson(id);
};

const label = (graph: PersonLookup, id: string) => {
  const p = graph.persons.get(id);
  return p?.visible ? personName(p) : "(nicht freigegeben)";
};

function lifeEvents(p: GraphPersonData): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  const birth = fuzzyField(p, "birthDate");
  const death = fuzzyField(p, "deathDate");
  if (birth) {
    events.push({
      ...when(birth),
      kind: "birth",
      label: `Geburt von ${personName(p)}`,
      persons: [toPersonBrief(p)],
      place: p.birthPlace,
      relationshipId: null,
    });
  }
  if (death) {
    events.push({
      ...when(death),
      kind: "death",
      label: `Tod von ${personName(p)}`,
      persons: [toPersonBrief(p)],
      place: p.deathPlace,
      relationshipId: null,
    });
  }
  return events;
}

function relationshipEvents(graph: PersonLookup, r: GraphRelationshipData): TimelineEvent[] {
  const anyVisible =
    (graph.persons.get(r.from)?.visible ?? false) || (graph.persons.get(r.to)?.visible ?? false);
  if (!anyVisible) return [];
  const persons = [ref(graph, r.from), ref(graph, r.to)];
  const both = `${label(graph, r.from)} und ${label(graph, r.to)}`;
  const events: TimelineEvent[] = [];
  const base = { persons, relationshipId: r.id };

  const start = fuzzyField(r, "startDate");
  const end = fuzzyField(r, "endDate");
  if (r.type === "PARTNER_OF") {
    if (start) {
      const married = r.subtype === "MARRIED" || r.subtype === "DIVORCED";
      events.push({
        ...base,
        ...when(start),
        place: r.startPlace,
        kind: married ? "marriage" : "partnership",
        label: married ? `Heirat von ${both}` : `Beginn der Partnerschaft von ${both}`,
      });
    }
    if (end) {
      const divorced = r.subtype === "DIVORCED";
      events.push({
        ...base,
        ...when(end),
        place: r.endPlace,
        kind: divorced ? "divorce" : "partnershipEnd",
        label: divorced ? `Scheidung von ${both}` : `Ende der Partnerschaft von ${both}`,
      });
    }
  } else if (start && r.subtype !== "BIOLOGICAL") {
    const kind =
      r.subtype === "ADOPTIVE" ? "adoption" : r.subtype === "FOSTER" ? "fostering" : "stepParent";
    const text =
      kind === "adoption"
        ? `Adoption von ${label(graph, r.to)} durch ${label(graph, r.from)}`
        : kind === "fostering"
          ? `${label(graph, r.to)} kommt als Pflegekind zu ${label(graph, r.from)}`
          : `${label(graph, r.from)} wird Stiefelternteil von ${label(graph, r.to)}`;
    events.push({ ...base, ...when(start), place: r.startPlace, kind, label: text });
  }
  return events;
}

const byDate = (a: TimelineEvent, b: TimelineEvent) =>
  a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label);

export type PersonTimeline = {
  person: PersonBrief;
  events: TimelineEvent[];
  /** Fehlende Daten, die für eine vollständige Zeitleiste nötig wären. */
  missing: string[];
};

/**
 * Zeitleiste einer sichtbaren Person: eigene Geburt und eigener Tod,
 * Partnerschaften (Beginn/Ende), Adoption/Pflege, Geburt und Tod der Kinder,
 * Tod der Eltern, Partner und Geschwister. null, wenn die Person nicht
 * sichtbar ist.
 */
export async function getPersonTimeline(
  scope: Scope,
  personId: string,
): Promise<PersonTimeline | null> {
  const graph = await loadGraph(scope);
  const self = graph.persons.get(personId);
  if (!self?.visible) return null;

  const events: TimelineEvent[] = [];
  const missing: string[] = [];
  const withRole = (list: TimelineEvent[], role: TimelineEvent["role"]) =>
    list.map((e) => ({ ...e, role }));

  // Gespeicherte Lebensereignisse: eigene und die der eigenen Partnerschaften.
  const partnerRelIds = (graph.index.partnersOf.get(personId) ?? []).map((e) => e.id);
  const stored = await loadEventsFor({ personIds: [personId], relationshipIds: partnerRelIds }, { includeAlternatives: false });

  const storedOfRelationship = groupBy(stored, (e) => e.relationshipId);

  events.push(...withRole(lifeEvents(self), "self"));
  events.push(...withRole(personStoredEvents(self, stored.filter((e) => e.personId === personId)), "self"));
  const selfBirth = fuzzyField(self, "birthDate");
  const selfDeath = fuzzyField(self, "deathDate");
  if (!selfBirth) missing.push("Geburtsdatum");
  else if (!isPreciseDate(selfBirth)) missing.push(`genaues Geburtsdatum (bisher: ${formatFuzzyDate(selfBirth)})`);
  if (!selfDeath && self.deathPlace) missing.push("Sterbedatum (Sterbeort ist bekannt)");
  else if (!selfDeath && self.deceased && !self.deathDatePhrase?.trim()) missing.push("Sterbedatum (als verstorben erfasst)");
  else if (selfDeath && !isPreciseDate(selfDeath)) missing.push(`genaues Sterbedatum (bisher: ${formatFuzzyDate(selfDeath)})`);

  const relById = new Map(graph.relationships.map((r) => [r.id, r]));

  for (const e of graph.index.partnersOf.get(personId) ?? []) {
    const r = relById.get(e.id)!;
    const otherId = r.from === personId ? r.to : r.from;
    events.push(...withRole(relationshipEvents(graph, r), "partner"));
    events.push(...withRole(relationshipStoredEvents(graph, r, storedOfRelationship.get(r.id)), "partner"));
    if (!r.startDate) {
      missing.push(
        `${r.subtype === "MARRIED" || r.subtype === "DIVORCED" ? "Heiratsdatum" : "Beginn der Partnerschaft"} mit ${label(graph, otherId)}`,
      );
    }
    if (r.subtype === "PARTNER_UNKNOWN") missing.push(`Ehestand (verheiratet oder nicht) mit ${label(graph, otherId)}`);
    if (r.subtype === "DIVORCED" && !r.endDate) missing.push(`Scheidungsdatum (${label(graph, otherId)})`);
    const other = graph.persons.get(otherId);
    if (other?.visible) {
      events.push(...withRole(lifeEvents(other).filter((x) => x.kind === "death"), "partner"));
    }
  }

  for (const e of graph.index.parentsOf.get(personId) ?? []) {
    const r = relById.get(e.id)!;
    events.push(...withRole(relationshipEvents(graph, r), "parent"));
    const parent = graph.persons.get(e.from);
    if (parent?.visible) {
      events.push(...withRole(lifeEvents(parent).filter((x) => x.kind === "death"), "parent"));
    }
  }

  const siblingIds = new Set<string>();
  for (const e of graph.index.parentsOf.get(personId) ?? []) {
    for (const c of graph.index.childrenOf.get(e.from) ?? []) {
      if (c.to !== personId) siblingIds.add(c.to);
    }
  }
  for (const id of siblingIds) {
    const s = graph.persons.get(id);
    if (s?.visible) {
      events.push(...withRole(lifeEvents(s).filter((x) => x.kind === "death"), "sibling"));
    }
  }

  for (const e of graph.index.childrenOf.get(personId) ?? []) {
    const r = relById.get(e.id)!;
    events.push(...withRole(relationshipEvents(graph, r), "child"));
    const child = graph.persons.get(e.to);
    if (child?.visible) {
      events.push(...withRole(lifeEvents(child), "child"));
      if (!child.birthDate) missing.push(`Geburtsdatum des Kindes ${personName(child)}`);
    }
  }

  // Doppelte Beziehungsereignisse vermeiden (z.B. Adoption als Kind und als
  // Elternteil kann hier nicht doppelt auftreten, Partnerschaften aber bei
  // Datenfehlern schon).
  const seen = new Set<string>();
  const unique = events.filter((e) => {
    const key = e.eventId ?? `${e.kind}|${e.date}|${e.relationshipId ?? e.persons[0]?.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Alter beim Ereignis. Bei ungenauen Daten ein Näherungswert
  // (ageApproximate), bei offenen Angaben („vor“/„nach“) keiner.
  for (const e of unique) {
    if (!selfBirth) {
      e.age = null;
      continue;
    }
    if (e.role === "self" && e.kind === "birth") {
      e.age = 0;
      continue;
    }
    const range = yearsBetween(selfBirth, eventDate(e));
    if (!Number.isFinite(range.min) || !Number.isFinite(range.max)) {
      e.age = null;
    } else {
      e.age = Math.floor((new Date(e.date).getTime() - selfBirth.date.getTime()) / (365.2425 * 24 * 3600 * 1000));
      if (!range.exact) e.ageApproximate = true;
    }
    if (self.deathDate && new Date(e.date) > self.deathDate && e.role !== "self") {
      // Ereignisse nach dem eigenen Tod behalten (z.B. Tod eines Kindes),
      // aber ohne Altersangabe.
      e.age = null;
      delete e.ageApproximate;
    }
  }

  return { person: toPersonBrief(self), events: unique.sort(byDate), missing };
}

export type FamilyTimeline = {
  family: { id: string; name: string };
  total: number;
  events: TimelineEvent[];
};

/** Fundstelle eines Eintrags: Art und Träger, noch ohne Angaben. */
type EntryKey = {
  kind: TimelineEventKind;
  personId: string | null;
  relationshipId: string | null;
  eventId: string | null;
};

/**
 * Ordnet und blättert in der Datenbank. Liefert die Gesamtzahl und die
 * Fundstellen aller Gruppen (gleiches Datum, gleiche Art), die die Seite
 * berühren; `skipped` Einträge stehen davor.
 *
 * Ganze Gruppen statt genau der Seite, weil innerhalb einer Gruppe der Text
 * entscheidet („Geburt von …“): Den setzt erst der Server zusammen, und die
 * Datenbank sortiert Umlaute und Leerzeichen anders als `localeCompare`.
 *
 * Die Gruppen einer Seite liegen lückenlos hintereinander, deshalb genügen die
 * erste und die letzte als Grenzen — ein Verbund über alle Gruppen vergliche
 * jeden Eintrag mit jeder Gruppe (gemessen: Sekunden).
 *
 * Die Zeilen kommen in der Reihenfolge der Träger (Personen nach Namen, dann
 * Beziehungen nach Anlage) — sie entscheidet bei gleichem Text. Der Anker
 * folgt `toFuzzyDate`, einschließlich der Jahre 0–99 (JavaScript liest sie
 * als 1900–1999). Arten und Bedingungen wie in `lifeEvents`,
 * `relationshipEvents` und `storedEvent`: dort Geändertes hier nachziehen.
 */
async function familyEntryKeys(
  familyId: string,
  page: { fromYear?: number; toYear?: number; limit: number; offset: number },
): Promise<{ total: number; skipped: number; keys: EntryKey[] }> {
  const { fromYear, toYear, limit, offset } = page;
  const from = fromYear === undefined ? Prisma.empty : Prisma.sql`AND extract(year FROM at) >= ${fromYear}::float8`;
  const to = toYear === undefined ? Prisma.empty : Prisma.sql`AND extract(year FROM at) <= ${toYear}::float8`;
  const rows = await prisma.$queryRaw<(Omit<EntryKey, "kind"> & { kind: TimelineEventKind | null; total: number; skipped: number })[]>`
    WITH member AS MATERIALIZED (
      SELECT "personId" AS id FROM "PersonFamily" WHERE "familyId" = ${familyId}
    ),
    rel AS MATERIALIZED (
      SELECT id, type, subtype, "startDate", "startDatePrecision", "endDate", "endDatePrecision" FROM "Relationship"
      WHERE "fromPersonId" IN (SELECT id FROM member) OR "toPersonId" IN (SELECT id FROM member)
    ),
    -- id: Person (Geburt, Tod), Ereignis (event) bzw. Beziehung (alles andere)
    dated (kind, id, d, p) AS (
      SELECT x.kind, m.id, x.d, x.p
        FROM member m JOIN "Person" n ON n.id = m.id
        CROSS JOIN LATERAL (VALUES
          ('birth', n."birthDate", n."birthDatePrecision"),
          ('death', n."deathDate", n."deathDatePrecision")) x (kind, d, p)
      UNION ALL
      SELECT x.kind, r.id, x.d, x.p
        FROM rel r
        CROSS JOIN LATERAL (VALUES
          (CASE WHEN r.type = 'PARTNER_OF' THEN CASE WHEN r.subtype IN ('MARRIED', 'DIVORCED') THEN 'marriage' ELSE 'partnership' END
                WHEN r.subtype = 'BIOLOGICAL' THEN NULL
                WHEN r.subtype = 'ADOPTIVE' THEN 'adoption'
                WHEN r.subtype = 'FOSTER' THEN 'fostering'
                ELSE 'stepParent' END, r."startDate", r."startDatePrecision"),
          (CASE WHEN r.type = 'PARTNER_OF' THEN CASE WHEN r.subtype = 'DIVORCED' THEN 'divorce' ELSE 'partnershipEnd' END END,
           r."endDate", r."endDatePrecision")) x (kind, d, p)
      UNION ALL
      SELECT 'event', e.id, e.date, e."datePrecision"
        FROM member m JOIN "Event" e ON e."personId" = m.id WHERE NOT e."isAlternative"
      UNION ALL
      SELECT 'event', e.id, e.date, e."datePrecision"
        FROM rel r JOIN "Event" e ON e."relationshipId" = r.id WHERE NOT e."isAlternative"
    ),
    anchored AS (
      SELECT kind COLLATE "C" AS kind, id,
        date_trunc(CASE p WHEN 'YEAR' THEN 'year' WHEN 'MONTH' THEN 'month' ELSE 'day' END,
          CASE WHEN d < timestamp '0100-01-01' THEN d + interval '1900 years' ELSE d END)::date AS at
      FROM dated WHERE d IS NOT NULL AND kind IS NOT NULL
    ),
    entry AS MATERIALIZED (SELECT * FROM anchored WHERE true ${from} ${to}),
    grp AS (
      SELECT at, kind, count(*) AS n, sum(count(*)) OVER (ORDER BY at, kind) AS upto FROM entry GROUP BY at, kind
    ),
    hit AS (SELECT at, kind, upto - n AS before FROM grp WHERE upto > ${offset}::bigint AND upto - n < ${offset + limit}::bigint)
    SELECT t.total, t.skipped, e.kind, n.id AS "personId", r.id AS "relationshipId", ev.id AS "eventId"
      FROM (SELECT coalesce((SELECT max(upto) FROM grp), 0)::int AS total, coalesce((SELECT min(before) FROM hit), 0)::int AS skipped) t
      LEFT JOIN entry e ON (e.at, e.kind) >= (SELECT at, kind FROM hit ORDER BY at, kind LIMIT 1)
        AND (e.at, e.kind) <= (SELECT at, kind FROM hit ORDER BY at DESC, kind DESC LIMIT 1)
      LEFT JOIN "Event" ev ON e.kind = 'event' AND ev.id = e.id
      LEFT JOIN "Person" n ON n.id = CASE WHEN e.kind IN ('birth', 'death') THEN e.id ELSE ev."personId" END
      LEFT JOIN "Relationship" r ON r.id = CASE WHEN e.kind = 'event' THEN ev."relationshipId" WHEN e.kind NOT IN ('birth', 'death') THEN e.id END
    ORDER BY n.id IS NULL, n."familyName", n."givenName", n.id, r."createdAt", r.id`;
  // Ohne Treffer bleibt eine Zeile mit der Gesamtzahl.
  const keys = rows.flatMap(({ kind, personId, relationshipId, eventId }) => (kind ? [{ kind, personId, relationshipId, eventId }] : []));
  return { total: rows[0].total, skipped: rows[0].skipped, keys };
}

/**
 * Zeitleiste einer Familie: Geburten und Todesfälle der sichtbaren
 * Familienmitglieder sowie Partnerschaften und Adoptionen, an denen sie
 * beteiligt sind. Fremde Familien liefern null (wie bei der Suche: ihre
 * Existenz wird nicht bestätigt).
 *
 * Sichtbarkeit: Wer die Familie lesen darf, sieht alle ihre Mitglieder
 * (lib/scope.ts), und eine Beziehung eines Mitglieds hat damit eine sichtbare
 * Seite. Auswahl und Gesamtzahl brauchen deshalb nur die Mitgliedschaft; ob
 * die andere Seite einer Beziehung sichtbar ist, entscheidet wie überall
 * `canViewPerson` beim Laden der Seite.
 */
export async function getFamilyTimeline(
  scope: Scope,
  familyId: string,
  options: { fromYear?: number; toYear?: number; limit?: number; offset?: number } = {},
): Promise<FamilyTimeline | null> {
  if (!scope.isAdmin && !scope.families.has(familyId)) return null;
  const family = await prisma.family.findUnique({
    where: { id: familyId },
    select: { id: true, name: true },
  });
  if (!family) return null;

  // Obergrenze nur, damit beide Werte als bigint in die Abfrage passen.
  const offset = Math.min(Number.MAX_SAFE_INTEGER - 1000, Math.max(0, Math.floor(options.offset ?? 0)));
  const limit = Math.max(1, Math.min(1000, Math.floor(options.limit ?? 100)));
  const { total, skipped, keys } = await familyEntryKeys(familyId, { fromYear: options.fromYear, toYear: options.toYear, limit, offset });

  const idsOf = (pick: (k: EntryKey) => string | null) => new Set(keys.map(pick).filter((id) => id !== null));
  const [relationships, rows] = await Promise.all([
    loadGraphRelationships(idsOf((k) => k.relationshipId)),
    inChunks(idsOf((k) => k.eventId), (part) => prisma.event.findMany({ where: { id: { in: part } } })),
  ]);
  const personIds = idsOf((k) => k.personId);
  for (const r of relationships.values()) personIds.add(r.from).add(r.to);
  const graph: PersonLookup = { persons: await loadGraphPersons(scope, personIds) };
  const eventById = new Map(rows.map((e) => [e.id, e]));

  // `carrier`: Rang des Trägers; mehrere Ereignisse desselben Trägers ordnet compareEvents.
  const carriers = new Map<string, number>();
  const entries: { event: TimelineEvent; carrier: number; row?: EventRow }[] = [];
  for (const k of keys) {
    const carrierId = (k.personId ?? k.relationshipId)!;
    const carrier = carriers.get(carrierId) ?? carriers.size;
    carriers.set(carrierId, carrier);
    const person = k.personId ? graph.persons.get(k.personId) : undefined;
    const relationship = k.relationshipId ? relationships.get(k.relationshipId) : undefined;
    const row = k.eventId ? eventById.get(k.eventId) : undefined;
    const stored = row ? [row] : [];
    // Leer nur, wenn der Eintrag seit der ersten Abfrage gelöscht oder geändert wurde.
    const candidates = person?.visible
      ? k.eventId ? personStoredEvents(person, stored) : lifeEvents(person)
      : relationship
        ? k.eventId ? relationshipStoredEvents(graph, relationship, stored) : relationshipEvents(graph, relationship)
        : [];
    const event = candidates.find((e) => e.kind === k.kind);
    if (event) entries.push({ event, carrier, row });
    await pace();
  }
  entries.sort((a, b) => byDate(a.event, b.event) || a.carrier - b.carrier || (a.row && b.row ? compareEvents(a.row, b.row) : 0));

  return {
    family,
    total,
    events: entries.slice(offset - skipped, offset - skipped + limit).map((e) => e.event),
  };
}
