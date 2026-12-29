/**
 * Familienzeitleiste in der Fassung vor dem Umbau auf Seiten aus der
 * Datenbank (29.12.2026): lädt die ganze Familie, baut und sortiert alles im
 * Speicher. Nur Vergleichsmaßstab für tests/family-timeline.db.test.ts —
 * bewusst eine eigenständige Kopie. Nur ändern, wenn sich Inhalt oder
 * Reihenfolge der Zeitleiste absichtlich ändern.
 */
import type { Event as EventRow } from "@prisma/client";

import { formatDateWithPhrase, formatFuzzyDate, fuzzyField, type FuzzyDate } from "@/lib/dates";
import { eventTitle } from "@/lib/events";
import { groupBy } from "@/lib/group-by";
import { personName } from "@/lib/person-name";
import { maskPerson, type Scope } from "@/lib/scope";
import { toPersonBrief, type PersonRef } from "@/lib/services/dto";
import { loadEventsFor } from "@/lib/services/events";
import { loadGraph, type GraphPerson, type GraphRelationship, type LoadedGraph } from "@/lib/services/graph-data";
import type { TimelineEvent } from "@/lib/services/timeline";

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
function personStoredEvents(p: GraphPerson, rows: EventRow[] = []): TimelineEvent[] {
  return rows
    .map((e) => storedEvent(e, [toPersonBrief(p)], `von ${personName(p)}`))
    .filter((e): e is TimelineEvent => e !== null);
}

/** `rows`: nur die Ereignisse dieser Beziehung. */
function relationshipStoredEvents(graph: LoadedGraph, r: GraphRelationship, rows: EventRow[] = []): TimelineEvent[] {
  const anyVisible =
    (graph.persons.get(r.from)?.visible ?? false) || (graph.persons.get(r.to)?.visible ?? false);
  if (!anyVisible) return [];
  return rows
    .map((e) => storedEvent(e, [ref(graph, r.from), ref(graph, r.to)], `von ${label(graph, r.from)} und ${label(graph, r.to)}`))
    .filter((e): e is TimelineEvent => e !== null);
}

const ref = (graph: LoadedGraph, id: string): PersonRef => {
  const p = graph.persons.get(id);
  return p?.visible ? toPersonBrief(p) : maskPerson(id);
};

const label = (graph: LoadedGraph, id: string) => {
  const p = graph.persons.get(id);
  return p?.visible ? personName(p) : "(nicht freigegeben)";
};

function lifeEvents(p: GraphPerson): TimelineEvent[] {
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

function relationshipEvents(graph: LoadedGraph, r: GraphRelationship): TimelineEvent[] {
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

/** Alle Einträge in der früheren Reihenfolge (eine Seite war ein Ausschnitt daraus). */
export async function referenceFamilyTimeline(
  scope: Scope,
  familyId: string,
  options: { fromYear?: number; toYear?: number } = {},
): Promise<TimelineEvent[]> {
  const graph = await loadGraph(scope);
  const members = [...graph.persons.values()].filter(
    (p) => p.visible && p.familyIds.includes(familyId),
  );
  const memberIds = new Set(members.map((p) => p.id));

  const rels = graph.relationships.filter((r) => memberIds.has(r.from) || memberIds.has(r.to));
  const stored = await loadEventsFor(
    { personIds: [...memberIds], relationshipIds: rels.map((r) => r.id) },
    { includeAlternatives: false },
  );
  // Einmal gruppieren statt je Mitglied alle Ereignisse zu durchsuchen (das
  // wuchs quadratisch), mit Pausen für andere Anfragen.
  const storedOfPerson = groupBy(stored, (e) => e.personId);
  const storedOfRelationship = groupBy(stored, (e) => e.relationshipId);
  const events: TimelineEvent[] = members.flatMap(lifeEvents);
  for (const m of members) {
    events.push(...personStoredEvents(m, storedOfPerson.get(m.id)));
  }
  for (const r of rels) {
    events.push(...relationshipEvents(graph, r));
    events.push(...relationshipStoredEvents(graph, r, storedOfRelationship.get(r.id)));
  }

  const from = options.fromYear;
  const to = options.toYear;
  return events
    .filter((e) => {
      const y = Number(e.date.slice(0, 4));
      return (from === undefined || y >= from) && (to === undefined || y <= to);
    })
    .sort(byDate);
}
