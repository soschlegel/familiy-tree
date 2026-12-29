import type { Prisma } from "@prisma/client";

import { prisma } from "../prisma";
import { personVisibilityFilter, type Scope } from "../scope";
import { canViewMedia } from "../media-scope";
import { exchangePlacesFor } from "./place-export";
import { EXCHANGE_VERSION, exportDateFields, mediaFileName, type ExchangeFile } from "../exchange";
import { isPersonSelection, type AnyExportSelection } from "../export-selection";
import { inChunks } from "../in-chunks";
import { pace } from "../pace";
import { selectionPersonFilter } from "./export-selection";

/**
 * Export im Austauschformat, in zwei Schritten:
 *
 * 1. `planExport` legt fest, WAS hinausgeht: die Kennungen je Art in der
 *    Reihenfolge der Datei, samt Rechten und Auswahl. Dazu nur Schmales
 *    (Verweise, Ortstexte, Bildnamen) — das bleibt im Speicher.
 * 2. Die Datensätze selbst kommen in Teilen zu `EXPORT_BATCH` aus der
 *    Datenbank (`exportLoaders`), werden geschrieben und wieder vergessen
 *    (`exchangeJson`; ebenso der GEDCOM-Export).
 *
 * Zwischen beiden Schritten kann jemand die Daten ändern. Deshalb prüfen die
 * Lader jede Zeile noch einmal gegen den Plan: Was weg ist oder jetzt auf
 * etwas nicht Exportiertes zeigt, entfällt und wird auch aus dem Plan
 * genommen, damit nichts Späteres darauf verweist.
 */

/** Datensätze je Teil beim Lesen und Schreiben. */
export const EXPORT_BATCH = 500;

type Created = { id: string; createdAt: Date };
/** Älteste zuerst, bei gleicher Zeit nach Kennung — wie `orderBy` createdAt, id. */
const byCreation = (a: Created, b: Created) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Zeilen an exportierten Trägern: je Spalte (`personId` …) in Teilen
 * abgefragt, jede Zeile einmal, älteste zuerst. Eine Anweisung mit allen
 * Listen sprengte bei großen Beständen die Parametergrenze von Postgres.
 */
export async function atOwners<C extends string, T extends Created>(
  owners: Record<C, Iterable<string>>,
  load: (where: { [K in C]?: { in: string[] } }) => Promise<T[]>,
): Promise<T[]> {
  const rows = new Map<string, T>();
  for (const col of Object.keys(owners) as C[]) {
    const found = await inChunks(owners[col], (part) => load({ [col]: { in: part } } as { [K in C]?: { in: string[] } }));
    for (const r of found) rows.set(r.id, r);
  }
  return [...rows.values()].sort(byCreation);
}

/** Liste in Teilen. */
export function* batches<T>(list: Iterable<T>, size = EXPORT_BATCH): Generator<T[]> {
  const all = [...list];
  for (let i = 0; i < all.length; i += size) yield all.slice(i, i + size);
}

/** Datensätze in der Reihenfolge von `ordered` (so sortiert die Datenbank), in Teilen geladen. */
async function inOrder<T extends { id: string }>(ordered: string[], load: (part: string[]) => Promise<T[]>): Promise<Map<string, T>> {
  const rows = new Map((await inChunks(ordered, load)).map((r) => [r.id, r]));
  const out = new Map<string, T>();
  for (const id of ordered) {
    const r = rows.get(id);
    if (r) out.set(id, r);
  }
  return out;
}

type Asset = { id: string; storageKey: string; fileName: string; caption: string | null; mimeType: string; width: number | null; height: number | null };

/** Was exportiert wird — Kennungen in der Reihenfolge der Datei. */
export type ExportPlan = {
  scope: Scope;
  exportedAt: Date;
  persons: Map<string, { gender: string | null }>;
  relationships: Map<string, { type: string; subtype: string; fromPersonId: string; toPersonId: string }>;
  events: Set<string>;
  personNames: Set<string>;
  citations: Set<string>;
  /** `mediaId`: Hauptscan, sofern der Benutzer ihn sehen darf. */
  sources: Map<string, { mediaId: string | null; repository: string | null }>;
  externalIds: Set<string>;
  rawRecords: Set<string>;
  /** Bilder mit ihrem Namen in der Datei. */
  media: Map<string, Asset>;
  /** Alle vorkommenden Ortstexte. */
  placeTexts: Set<string>;
};

/** Bilddateien für das ZIP: Name im Archiv → Speicherschlüssel. */
export const mediaFilesOf = (plan: ExportPlan): Map<string, string> => new Map([...plan.media.values()].map((a) => [a.fileName, a.storageKey]));

/**
 * Legt den Export fest — beschränkt auf die für diesen Benutzer sichtbaren
 * Personen. Ohne diese Einschränkung wäre der Export ein Weg, das gesamte
 * Rechtekonzept mit einem Klick zu umgehen.
 *
 * Mit `selection` (Auswahl des GEDCOM-Exports: Familien oder „Ab einer
 * Person“) zusätzlich nur die Personen der Auswahl; alles Weitere folgt daraus wie gehabt
 * (Beziehungen nur zwischen exportierten Personen, Ereignisse, Namen, Belege,
 * Rohdaten, Bilder nur an Exportiertem). Quellen dann nur die zitierten —
 * unbelegte Quellen gehören zu keiner Familie.
 */
export async function planExport(scope: Scope, selection: AnyExportSelection | null = null): Promise<ExportPlan> {
  const referenced = new Set<string>();
  const placeTexts = new Set<string>();
  const refer = (links: { mediaId: string }[]) => links.forEach((m) => referenced.add(m.mediaId));
  const places = (...texts: (string | null)[]) => texts.forEach((t) => t && placeTexts.add(t));
  const media = { select: { mediaId: true } };

  // „Ab einer Person“ nennt beliebig viele Kennungen: hier gefiltert.
  const chosen = isPersonSelection(selection) ? new Set(selection.personIds) : null;
  const visible = await prisma.person.findMany({
    where: selection && !isPersonSelection(selection) ? { AND: [personVisibilityFilter(scope), selectionPersonFilter(selection)] } : personVisibilityFilter(scope),
    orderBy: [{ familyName: "asc" }, { givenName: "asc" }],
    select: { id: true },
  });
  const personRows = await inOrder(
    visible.map((p) => p.id).filter((id) => !chosen || chosen.has(id)),
    (part) => prisma.person.findMany({ where: { id: { in: part } }, select: { id: true, gender: true, birthPlace: true, deathPlace: true, media } }),
  );
  const persons: ExportPlan["persons"] = new Map();
  for (const p of personRows.values()) {
    persons.set(p.id, { gender: p.gender });
    refer(p.media);
    places(p.birthPlace, p.deathPlace);
  }
  const personIds = [...persons.keys()];

  // Nur Beziehungen, deren BEIDE Seiten sichtbar sind — eine halbe Beziehung
  // verweist beim Empfänger ins Leere und verrät die Existenz der anderen.
  const allRelationships = await prisma.relationship.findMany({ select: { id: true, fromPersonId: true, toPersonId: true } });
  const relationshipRows = await inOrder(
    allRelationships.filter((r) => persons.has(r.fromPersonId) && persons.has(r.toPersonId)).map((r) => r.id),
    (part) =>
      prisma.relationship.findMany({
        where: { id: { in: part } },
        select: { id: true, type: true, subtype: true, fromPersonId: true, toPersonId: true, startPlace: true, endPlace: true, media },
      }),
  );
  const relationships: ExportPlan["relationships"] = new Map();
  for (const { id, type, subtype, fromPersonId, toPersonId, ...r } of relationshipRows.values()) {
    if (!persons.has(fromPersonId) || !persons.has(toPersonId)) continue;
    relationships.set(id, { type, subtype, fromPersonId, toPersonId });
    refer(r.media);
    places(r.startPlace, r.endPlace);
  }
  const relationshipIds = [...relationships.keys()];

  // Ereignisse, weitere Namen, Belege, Fremdkennungen und Rohdaten: dieselbe
  // Grenze — nur an exportierten Personen bzw. Beziehungen (bzw. Quellen, s.u.).
  // Bilder daran reisen mit: was an etwas Sichtbarem hängt, ist sichtbar
  // (lib/media-scope.ts).
  const slim = { id: true, createdAt: true } as const;
  const events = new Set<string>();
  for (const e of await atOwners({ personId: personIds, relationshipId: relationshipIds }, (where) =>
    prisma.event.findMany({ where, select: { ...slim, place: true, media } }),
  )) {
    events.add(e.id);
    refer(e.media);
    places(e.place);
  }
  // Je Person zusammenhängend (alle Namen einer Person stehen im selben Teil).
  const personNames = await inChunks([...personIds].sort(), (part) =>
    prisma.personName.findMany({
      where: { personId: { in: part } },
      orderBy: [{ personId: "asc" }, { sortOrder: "asc" }, { id: "asc" }],
      select: { id: true },
    }),
  );
  const citations = new Set<string>();
  const cited = new Set<string>();
  for (const c of await atOwners({ personId: personIds, relationshipId: relationshipIds }, (where) =>
    prisma.citation.findMany({ where, select: { ...slim, sourceId: true, media } }),
  )) {
    citations.add(c.id);
    cited.add(c.sourceId);
    refer(c.media);
  }

  // Quellen: die zitierten, dazu (Admin) alle bzw. (sonst) die eigenen noch unbelegten.
  if (!selection && !scope.isAdmin) {
    const own = await prisma.source.findMany({ where: { createdById: scope.userId, citations: { none: {} } }, select: { id: true } });
    for (const s of own) cited.add(s.id);
  }
  const everySource = await prisma.source.findMany({ orderBy: [{ title: "asc" }, { id: "asc" }], select: { id: true } });
  const sourceRows = await inOrder(
    everySource.map((s) => s.id).filter((id) => (scope.isAdmin && !selection) || cited.has(id)),
    (part) => prisma.source.findMany({ where: { id: { in: part } }, select: { id: true, mediaId: true, repository: true, images: media } }),
  );
  for (const s of sourceRows.values()) refer(s.images);

  const externalIds = await atOwners(
    { personId: personIds, relationshipId: relationshipIds, eventId: events, sourceId: sourceRows.keys(), mediaId: referenced },
    (where) => prisma.externalId.findMany({ where, select: slim }),
  );
  // Rohdaten (nicht zugeordnete Importdaten) gehören zu ihrem Träger und
  // reisen mit ihm — sonst ginge bei einem Umzug über den Export verloren,
  // was der Import ausdrücklich aufbewahrt hat. Rohdaten ohne Träger bleiben
  // in der Instanz (sie gehören zu einem Importlauf).
  const rawRecords = await atOwners({ personId: personIds, relationshipId: relationshipIds, sourceId: sourceRows.keys() }, (where) =>
    prisma.importRawRecord.findMany({ where, select: slim }),
  );
  // Scans gehören mit ins Archiv, sofern der Benutzer sie sehen darf.
  const sources: ExportPlan["sources"] = new Map();
  for (const s of sourceRows.values()) {
    const ok = s.mediaId && (referenced.has(s.mediaId) || scope.isAdmin || (await canViewMedia(scope, s.mediaId)));
    sources.set(s.id, { mediaId: ok ? s.mediaId : null, repository: s.repository });
    if (ok) referenced.add(s.mediaId!);
  }

  const assets = await inChunks(referenced, (part) =>
    prisma.mediaAsset.findMany({
      where: { id: { in: part } },
      select: { ...slim, storageKey: true, fileName: true, caption: true, mimeType: true, width: true, height: true },
    }),
  );
  const taken = new Set<string>();
  const files: ExportPlan["media"] = new Map();
  for (const { createdAt: _, ...a } of assets.sort(byCreation)) files.set(a.id, { ...a, fileName: mediaFileName(a, taken) });

  const ids = (rows: { id: string }[]) => new Set(rows.map((r) => r.id));
  return {
    scope,
    exportedAt: new Date(),
    persons,
    relationships,
    events,
    personNames: ids(personNames),
    citations,
    sources,
    externalIds: ids(externalIds),
    rawRecords: ids(rawRecords),
    media: files,
    placeTexts,
  };
}

/** Bilder an Ereignissen, Belegen und Quellen in ihrer Reihenfolge. */
const mediaOrder = [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }, { mediaId: "asc" as const }];
const withMedia = { media: { orderBy: mediaOrder } };

/**
 * Lader der Datensätze in der Form der Datei: je Art eine Funktion von
 * Kennungen (Reihenfolge bleibt) auf fertige Zeilen, geprüft gegen den Plan.
 */
export function exportLoaders(plan: ExportPlan) {
  const { persons, relationships, sources } = plan;
  const has = (set: { has(id: string): boolean }, id: string | null) => id !== null && set.has(id);
  const owned = (r: { personId: string | null; relationshipId: string | null }) => has(persons, r.personId) || has(relationships, r.relationshipId);
  const shown = <L extends { mediaId: string }>(links: L[]) => links.filter((m) => plan.media.has(m.mediaId));
  const sorted = (m: { mediaId: string; sortOrder: number }) => ({ mediaId: m.mediaId, sortOrder: m.sortOrder });
  const primary = (m: { mediaId: string; isPrimary: boolean }) => ({ mediaId: m.mediaId, isPrimary: m.isPrimary });

  const loader =
    <T extends { id: string }, R>(
      planned: { has(id: string): boolean; delete(id: string): boolean },
      query: (where: { id: { in: string[] } }) => Promise<T[]>,
      valid: (row: T) => boolean,
      form: (row: T) => R,
    ) =>
    async (ids: Iterable<string>): Promise<R[]> => {
      const wanted = [...ids].filter((id) => planned.has(id));
      const rows = new Map((await query({ id: { in: wanted } })).map((r) => [r.id, r]));
      const out: R[] = [];
      for (const id of wanted) {
        const row = rows.get(id);
        if (row && valid(row)) out.push(form(row));
        else planned.delete(id);
      }
      return out;
    };

  return {
    persons: loader(
      persons,
      (where) => prisma.person.findMany({ where, include: { media: { orderBy: { sortOrder: "asc" } } } }),
      () => true,
      (p) => ({
        id: p.id,
        givenName: p.givenName,
        familyName: p.familyName,
        birthName: p.birthName,
        nickname: p.nickname,
        namePrefix: p.namePrefix,
        nameSuffix: p.nameSuffix,
        gender: p.gender,
        ...exportDateFields("birthDate", p),
        birthPlace: p.birthPlace,
        ...exportDateFields("deathDate", p),
        deathPlace: p.deathPlace,
        deathCause: p.deathCause,
        deceased: p.deceased,
        notes: p.notes,
        media: shown(p.media).map(primary),
      }),
    ),
    relationships: loader(
      relationships,
      (where) => prisma.relationship.findMany({ where, include: { media: true } }),
      (r) => persons.has(r.fromPersonId) && persons.has(r.toPersonId),
      (r) => ({
        id: r.id,
        type: r.type,
        subtype: r.subtype,
        fromPersonId: r.fromPersonId,
        toPersonId: r.toPersonId,
        ...exportDateFields("startDate", r),
        startPlace: r.startPlace,
        ...exportDateFields("endDate", r),
        endPlace: r.endPlace,
        notes: r.notes,
        media: shown(r.media).map(primary),
      }),
    ),
    sources: loader(
      sources,
      (where) => prisma.source.findMany({ where, include: { images: { orderBy: mediaOrder } } }),
      () => true,
      (s) => ({
        id: s.id,
        title: s.title,
        kind: s.kind,
        kindLabel: s.kindLabel,
        provider: s.provider,
        author: s.author,
        repository: s.repository,
        callNumber: s.callNumber,
        url: s.url,
        ...exportDateFields("date", s),
        notes: s.notes,
        mediaId: sources.get(s.id)!.mediaId,
        media: shown(s.images).map(sorted),
      }),
    ),
    citations: loader(
      plan.citations,
      (where) => prisma.citation.findMany({ where, include: withMedia }),
      (c) => owned(c) && sources.has(c.sourceId),
      (c) => ({
        id: c.id,
        sourceId: c.sourceId,
        personId: c.personId,
        relationshipId: c.relationshipId,
        eventId: c.eventId,
        fact: c.fact,
        detail: c.detail,
        url: c.url,
        confidence: c.confidence,
        text: c.text,
        media: shown(c.media).map(sorted),
      }),
    ),
    events: loader(plan.events, (where) => prisma.event.findMany({ where, include: withMedia }), (e) => owned(e), (e) => ({
      id: e.id,
      personId: e.personId,
      relationshipId: e.relationshipId,
      type: e.type,
      label: e.label,
      isAlternative: e.isAlternative,
      ...exportDateFields("date", e),
      place: e.place,
      address: e.address,
      value: e.value,
      cause: e.cause,
      age: e.age,
      agency: e.agency,
      notes: e.notes,
      sortOrder: e.sortOrder,
      media: shown(e.media).map(sorted),
    })),
    personNames: loader(
      plan.personNames,
      (where) => prisma.personName.findMany({ where }),
      (n) => persons.has(n.personId),
      (n) => ({
        id: n.id,
        personId: n.personId,
        type: n.type,
        givenName: n.givenName,
        familyName: n.familyName,
        prefix: n.prefix,
        suffix: n.suffix,
        nickname: n.nickname,
        label: n.label,
        notes: n.notes,
        sortOrder: n.sortOrder,
      }),
    ),
    externalIds: loader(
      plan.externalIds,
      (where) => prisma.externalId.findMany({ where }),
      (x) => (x.mediaId ? plan.media.has(x.mediaId) : owned(x) || has(plan.events, x.eventId) || has(sources, x.sourceId)),
      (x) => ({
        id: x.id,
        system: x.system,
        value: x.value,
        personId: x.personId,
        relationshipId: x.relationshipId,
        eventId: x.eventId,
        sourceId: x.sourceId,
        mediaId: x.mediaId,
      }),
    ),
    rawRecords: loader(
      plan.rawRecords,
      (where) => prisma.importRawRecord.findMany({ where }),
      (r) => owned(r) || has(sources, r.sourceId),
      (r) => ({
        id: r.id,
        personId: r.personId,
        relationshipId: r.relationshipId,
        sourceId: r.sourceId,
        recordType: r.recordType,
        xref: r.xref,
        content: r.content as Prisma.JsonValue,
        reason: r.reason,
        superseded: r.supersededAt !== null,
      }),
    ),
  };
}

/** Abschnitte der Datei in ihrer Reihenfolge, jeder als Folge von Teilen. */
function sections(plan: ExportPlan): [keyof ExchangeFile, () => AsyncIterable<object[]>][] {
  const load = exportLoaders(plan);
  const part = (ids: () => Iterable<string>, rows: (ids: string[]) => Promise<object[]>) =>
    async function* () {
      for (const batch of batches(ids())) yield await rows(batch);
    };
  return [
    ["persons", part(() => plan.persons.keys(), load.persons)],
    ["relationships", part(() => plan.relationships.keys(), load.relationships)],
    [
      "media",
      async function* () {
        yield [...plan.media.values()].map((a) => ({
          id: a.id,
          fileName: a.fileName,
          caption: a.caption,
          mimeType: a.mimeType,
          width: a.width,
          height: a.height,
        }));
      },
    ],
    ["sources", part(() => plan.sources.keys(), load.sources)],
    ["citations", part(() => plan.citations, load.citations)],
    ["events", part(() => plan.events, load.events)],
    ["personNames", part(() => plan.personNames, load.personNames)],
    ["externalIds", part(() => plan.externalIds, load.externalIds)],
    [
      "places",
      async function* () {
        yield await exchangePlacesFor([...plan.placeTexts], plan.scope.isAdmin);
      },
    ],
    ["rawRecords", part(() => plan.rawRecords, load.rawRecords)],
  ];
}

/**
 * Das Austauschformat als Text in Stücken — zusammengesetzt genau
 * `JSON.stringify(datei, null, 2)`, aber ohne die Datei je ganz zu halten.
 */
export async function* exchangeJson(plan: ExportPlan): AsyncGenerator<string> {
  yield `{\n  "version": ${EXCHANGE_VERSION},\n  "exportedAt": ${JSON.stringify(plan.exportedAt)}`;
  for (const [name, parts] of sections(plan)) {
    yield `,\n  "${name}": [`;
    let first = true;
    for await (const rows of parts()) {
      for (const row of rows) {
        // Zeilenumbrüche in Werten sind maskiert: \n steht nur zwischen den Feldern.
        yield `${first ? "" : ","}\n    ${JSON.stringify(row, null, 2).replaceAll("\n", "\n    ")}`;
        first = false;
        await pace();
      }
    }
    yield first ? "]" : "\n  ]";
  }
  yield "\n}";
}

/** Derselbe Export als ein Objekt — für Tests und kleine Bestände, nicht für den Download. */
export async function buildExport(scope: Scope, selection: AnyExportSelection | null = null): Promise<{
  data: ExchangeFile;
  keyByFileName: Map<string, string>;
}> {
  const plan = await planExport(scope, selection);
  const data: Record<string, unknown> = { version: EXCHANGE_VERSION, exportedAt: plan.exportedAt.toISOString() };
  for (const [name, parts] of sections(plan)) {
    const all: object[] = [];
    for await (const rows of parts()) for (const row of rows) all.push(row);
    data[name] = all;
  }
  return { data: data as ExchangeFile, keyByFileName: mediaFilesOf(plan) };
}
