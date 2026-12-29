import { prisma } from "../prisma";
import { personVisibilityFilter, type Scope } from "../scope";
import { canViewMedia } from "../media-scope";
import { exchangePlacesFor } from "./place-export";
import { EXCHANGE_VERSION, exportDateFields, mediaFileName, type ExchangeFile } from "../exchange";
import { isPersonSelection, type AnyExportSelection } from "../export-selection";
import { inChunks } from "../in-chunks";
import { mapPaced } from "../pace";
import { selectionPersonFilter } from "./export-selection";

type Created = { id: string; createdAt: Date };
/** Älteste zuerst, bei gleicher Zeit nach Kennung — wie `orderBy` createdAt, id. */
const byCreation = (a: Created, b: Created) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Zeilen an exportierten Trägern: je Spalte (`personId` …) in Teilen
 * abgefragt, jede Zeile einmal, älteste zuerst. Eine Anweisung mit allen
 * Listen sprengte bei großen Beständen die Parametergrenze von Postgres.
 */
async function atOwners<C extends string, T extends Created>(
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

/** Datensätze in der Reihenfolge von `ordered` (so sortiert die Datenbank), in Teilen geladen. */
async function inOrder<T extends { id: string }>(ordered: string[], load: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const rank = new Map(ordered.map((id, i) => [id, i]));
  return (await inChunks(ordered, load)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
}

/**
 * Baut den Export — beschränkt auf die für diesen Benutzer sichtbaren
 * Personen. Ohne diese Einschränkung wäre der Export ein Weg, das gesamte
 * Rechtekonzept mit einem Klick zu umgehen.
 *
 * Mit `selection` (Auswahl des GEDCOM-Exports: Familien oder „Ab einer
 * Person“) zusätzlich nur die Personen der Auswahl; alles Weitere folgt daraus wie gehabt
 * (Beziehungen nur zwischen exportierten Personen, Ereignisse, Namen, Belege,
 * Rohdaten, Bilder nur an Exportiertem). Quellen dann nur die zitierten —
 * unbelegte Quellen gehören zu keiner Familie.
 */
export async function buildExport(scope: Scope, selection: AnyExportSelection | null = null): Promise<{
  data: ExchangeFile;
  keyByFileName: Map<string, string>;
}> {
  const personOrder = [{ familyName: "asc" as const }, { givenName: "asc" as const }];
  const personInclude = { media: { orderBy: { sortOrder: "asc" as const } } };
  // Sichtbarkeit, Auswahl und Reihenfolge aus einer schlanken Abfrage, die
  // Datensätze in Teilen — ein einziges großes Ergebnis zu lesen hielte den
  // Server an. „Ab einer Person“ nennt beliebig viele Kennungen: hier gefiltert.
  const chosen = isPersonSelection(selection) ? new Set(selection.personIds) : null;
  const visible = await prisma.person.findMany({
    where: selection && !isPersonSelection(selection) ? { AND: [personVisibilityFilter(scope), selectionPersonFilter(selection)] } : personVisibilityFilter(scope),
    orderBy: personOrder,
    select: { id: true },
  });
  const persons = await inOrder(
    visible.map((p) => p.id).filter((id) => !chosen || chosen.has(id)),
    (part) => prisma.person.findMany({ where: { id: { in: part } }, include: personInclude }),
  );

  const personIds = new Set(persons.map((p) => p.id));

  // Nur Beziehungen, deren BEIDE Seiten sichtbar sind — eine halbe Beziehung
  // verweist beim Empfänger ins Leere und verrät die Existenz der anderen.
  const allRelationships = await prisma.relationship.findMany({ select: { id: true, fromPersonId: true, toPersonId: true } });
  const relationships = await inOrder(
    allRelationships.filter((r) => personIds.has(r.fromPersonId) && personIds.has(r.toPersonId)).map((r) => r.id),
    (part) => prisma.relationship.findMany({ where: { id: { in: part } }, include: { media: true } }),
  );

  const referenced = new Set([
    ...persons.flatMap((p) => p.media.map((m) => m.mediaId)),
    ...relationships.flatMap((r) => r.media.map((m) => m.mediaId)),
  ]);

  // Belege nur an exportierten Personen bzw. Beziehungen — dieselbe Grenze
  // wie oben. Quellen: die zitierten, dazu (Admin) alle bzw. (sonst) die
  // eigenen noch unbelegten.
  const relationshipIds = new Set(relationships.map((r) => r.id));
  // Ereignisse, weitere Namen, Fremdkennungen und Rohdaten: dieselbe Grenze —
  // nur an exportierten Personen bzw. Beziehungen (bzw. Quellen, s.u.).
  const mediaOrder = [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }, { mediaId: "asc" as const }];
  const events = await atOwners({ personId: personIds, relationshipId: relationshipIds }, (where) =>
    prisma.event.findMany({ where, include: { media: { orderBy: mediaOrder } } }),
  );
  const eventIds = new Set(events.map((e) => e.id));
  // Je Person zusammenhängend (alle Namen einer Person stehen im selben Teil).
  const personNames = await inChunks([...personIds].sort(), (part) =>
    prisma.personName.findMany({
      where: { personId: { in: part } },
      orderBy: [{ personId: "asc" }, { sortOrder: "asc" }, { id: "asc" }],
    }),
  );
  const citations = await atOwners({ personId: personIds, relationshipId: relationshipIds }, (where) =>
    prisma.citation.findMany({ where, include: { media: { orderBy: mediaOrder } } }),
  );
  const sourceOrder = [{ title: "asc" as const }, { id: "asc" as const }];
  const sourceInclude = { images: { orderBy: mediaOrder } };
  let sources;
  if (scope.isAdmin && !selection) {
    sources = await prisma.source.findMany({ orderBy: sourceOrder, include: sourceInclude });
  } else {
    const wanted = new Set(citations.map((c) => c.sourceId));
    if (!selection) {
      const own = await prisma.source.findMany({ where: { createdById: scope.userId, citations: { none: {} } }, select: { id: true } });
      for (const s of own) wanted.add(s.id);
    }
    const all = await prisma.source.findMany({ orderBy: sourceOrder, select: { id: true } });
    sources = await inOrder(
      all.map((s) => s.id).filter((id) => wanted.has(id)),
      (part) => prisma.source.findMany({ where: { id: { in: part } }, include: sourceInclude }),
    );
  }
  // Bilder an exportierten Ereignissen, Belegen und Quellen reisen mit: was an
  // etwas Sichtbarem hängt, ist sichtbar (lib/media-scope.ts).
  for (const e of events) for (const m of e.media) referenced.add(m.mediaId);
  for (const c of citations) for (const m of c.media) referenced.add(m.mediaId);
  for (const s of sources) for (const m of s.images) referenced.add(m.mediaId);
  // Scans gehören mit ins Archiv, sofern der Benutzer sie sehen darf.
  const sourceIds = new Set(sources.map((s) => s.id));
  const externalIds = await atOwners(
    { personId: personIds, relationshipId: relationshipIds, eventId: eventIds, sourceId: sourceIds, mediaId: referenced },
    (where) => prisma.externalId.findMany({ where }),
  );
  // Rohdaten (nicht zugeordnete Importdaten) gehören zu ihrem Träger und
  // reisen mit ihm — sonst ginge bei einem Umzug über den Export verloren,
  // was der Import ausdrücklich aufbewahrt hat. Rohdaten ohne Träger bleiben
  // in der Instanz (sie gehören zu einem Importlauf).
  const rawRecords = await atOwners({ personId: personIds, relationshipId: relationshipIds, sourceId: sourceIds }, (where) =>
    prisma.importRawRecord.findMany({ where }),
  );
  const sourceMedia = new Map<string, string | null>();
  for (const s of sources) {
    if (!s.mediaId) continue;
    const ok = referenced.has(s.mediaId) || scope.isAdmin || (await canViewMedia(scope, s.mediaId));
    sourceMedia.set(s.id, ok ? s.mediaId : null);
    if (ok) referenced.add(s.mediaId);
  }

  const assets = (await inChunks(referenced, (part) => prisma.mediaAsset.findMany({ where: { id: { in: part } } }))).sort(byCreation);

  const taken = new Set<string>();
  const nameById = new Map<string, string>();
  const keyByFileName = new Map<string, string>();

  for (const asset of assets) {
    const name = mediaFileName(asset, taken);
    nameById.set(asset.id, name);
    keyByFileName.set(name, asset.storageKey);
  }

  // Medien-Fremdkennungen nur für Bilder, die mit exportiert werden.
  const exportedMedia = new Set(assets.map((a) => a.id));

  const data = {
    version: EXCHANGE_VERSION,
    exportedAt: new Date().toISOString(),
    persons: await mapPaced(persons, (p) => ({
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
      media: p.media.map((m) => ({
        mediaId: m.mediaId,
        isPrimary: m.isPrimary,
      })),
    })),
    relationships: await mapPaced(relationships, (r) => ({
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
      media: r.media.map((m) => ({
        mediaId: m.mediaId,
        isPrimary: m.isPrimary,
      })),
    })),
    media: await mapPaced(assets, (a) => ({
      id: a.id,
      fileName: nameById.get(a.id)!,
      caption: a.caption,
      mimeType: a.mimeType,
      width: a.width,
      height: a.height,
    })),
    sources: await mapPaced(sources, (s) => ({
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
      mediaId: sourceMedia.get(s.id) ?? null,
      media: s.images.map((m) => ({ mediaId: m.mediaId, sortOrder: m.sortOrder })),
    })),
    citations: await mapPaced(citations, (c) => ({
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
      media: c.media.map((m) => ({ mediaId: m.mediaId, sortOrder: m.sortOrder })),
    })),
    events: await mapPaced(events, (e) => ({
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
      media: e.media.map((m) => ({ mediaId: m.mediaId, sortOrder: m.sortOrder })),
    })),
    personNames: await mapPaced(personNames, (n) => ({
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
    })),
    externalIds: await mapPaced(
      externalIds.filter((x) => !x.mediaId || exportedMedia.has(x.mediaId)),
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
    places: await exchangePlacesFor(
      [
        ...persons.flatMap((p) => [p.birthPlace, p.deathPlace]),
        ...relationships.flatMap((r) => [r.startPlace, r.endPlace]),
        ...events.map((e) => e.place),
      ],
      scope.isAdmin,
    ),
    rawRecords: await mapPaced(rawRecords, (r) => ({
      id: r.id,
      personId: r.personId,
      relationshipId: r.relationshipId,
      sourceId: r.sourceId,
      recordType: r.recordType,
      xref: r.xref,
      content: r.content,
      reason: r.reason,
      superseded: r.supersededAt !== null,
    })),
  } as ExchangeFile;

  return { data, keyByFileName };
}

