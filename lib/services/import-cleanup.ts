import { Prisma } from "@prisma/client";

import { prisma } from "../prisma";
import type { Scope } from "../scope";
import { auditActor, auditData } from "../audit";
import { nameChangeSet } from "../change-sets";
import { eventHasValue, eventTitle, type EventTypeName } from "../events";
import { importFingerprint, type ImportEntity } from "../import-fingerprint";
import { citationKeyExact, compareEvents, compareSources, eventBucketKey, sourceBucketKey, type PlaceRefOf } from "../import-equality";
import { pace } from "../pace";
import { personName } from "../person-name";
import { forbiddenError } from "./errors";
import { rebaseLinks } from "./merge";
import { placeRefsFor } from "./place-identity";

/**
 * Admin-Aktion „Doppelte Einträge zusammenlegen“ (Daten → Importe): Altfälle
 * bereinigen, die ältere Importe hinterlassen haben — exakt gleiche
 * Ereignisse, Quellen und Belege nach denselben Regeln wie der Import
 * (lib/import-equality.ts). Nie automatisch, nie beim Start: Die Vorschau
 * zählt und zeigt Beispiele; zusammengelegt wird nur, was der Administrator
 * je Art ausdrücklich ankreuzt (Leitlinie aus UEBERGABE, „Quellen neu
 * einordnen“: doppelte Belege nur auf ausdrückliches Ankreuzen entfernen).
 *
 * Regeln:
 * - Quellen: gleich nach `compareSources` UND an mindestens einer selben
 *   Person bzw. Beziehung zitiert — gleicher Titel in einer anderen Familie
 *   verschmilzt nie.
 * - Ereignisse: gleicher Träger, gleich nach `compareEvents` (Ort per
 *   Ortskennung, auch die Exportform; Text in `value` oder `notes`).
 * - Belege: gleicher Schlüssel `citationKeyExact` (an einer Partnerschaft sind
 *   PARTNERSHIP und OTHER gleich) — nach dem Zusammenlegen von Quellen und
 *   Ereignissen gerechnet.
 * - Gruppen bilden sich nur um einen Eintrag, dem jedes Mitglied direkt
 *   gleicht (keine Ketten A≈B≈C).
 * - Bleibend: zuerst ein von Hand angelegter bzw. seit dem Import geänderter
 *   Eintrag (Herkunftsvermerk mit anderem Fingerabdruck oder keiner), dann der
 *   in der richtigen Form (Beschreibung in `notes`, Partnerschafts-Beleg
 *   `PARTNERSHIP`), dann der älteste.
 * - Entfallende: Belege, Bilder, Fremdkennungen, Rohdaten und
 *   Herkunftsvermerke ziehen zum bleibenden (Herkunft mit `mergedFromId`,
 *   `mergedAt`), dann wird der Eintrag gelöscht. Je Gruppe ein Eintrag
 *   `MERGE` in der Änderungsgeschichte (Paket „Doppelte Einträge
 *   zusammengelegt“).
 * - Beim Schreiben wird jede Gruppe mit gesperrten Zeilen neu verglichen;
 *   gilt sie nicht mehr genau so (Eintrag geändert, gelöscht, ein anderer
 *   müsste bleiben), bleibt sie ganz unangetastet und wird genannt.
 *
 * Große Bestände: Vorfilter in SQL (nur Einträge, deren grobe Merkmale
 * mehrfach vorkommen), Schleifen mit Pausen, Schreiben in Transaktionen zu
 * höchstens `GROUPS_PER_TX` Gruppen.
 */

export type CleanupKind = "events" | "sources" | "citations";
export type CleanupSelection = Partial<Record<CleanupKind, boolean>>;
export type CleanupPreview = Record<
  CleanupKind,
  {
    /** Gruppen gleicher Einträge. */
    groups: number;
    /** Einträge, die beim Zusammenlegen wegfielen. */
    removable: number;
    /** Bis zu 10 Beispiele „Bezeichnung (n×)“. */
    examples: { label: string; count: number }[];
  }
> & { computedAt: string };
/** Entfernte Einträge je Art; `skipped`: Gruppen, die sich vor dem Schreiben noch geändert haben. */
export type CleanupResult = Record<CleanupKind, number> & {
  skipped: Record<CleanupKind, { groups: number; /** Bezeichnung jeder ausgelassenen Gruppe. */ examples: string[] }>;
};

const GROUPS_PER_TX = 100;
const EXAMPLES = 10;
const LOCK = "import-cleanup";

/** `members`: alle Einträge in der Reihenfolge des Vergleichs (Kern zuerst). */
type Group = { keep: string; remove: string[]; members: string[] };
type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

function assertAdmin(scope: Scope) {
  if (!scope.isAdmin) throw forbiddenError("doppelte Einträge zusammenzulegen");
}

/** Gruppen um einen Kern: jedes Mitglied gleicht dem Kern direkt. */
function clusters<T extends { id: string }>(items: T[], same: (a: T, b: T) => boolean): T[][] {
  const out: T[][] = [];
  const taken = new Set<string>();
  for (const seed of items) {
    if (taken.has(seed.id)) continue;
    const group = [seed, ...items.filter((x) => x.id !== seed.id && !taken.has(x.id) && same(seed, x))];
    for (const x of group) taken.add(x.id);
    if (group.length > 1) out.push(group);
  }
  return out;
}

/** Von Hand angelegt oder seit dem Import geändert? */
function handEdited(entity: ImportEntity, row: Record<string, unknown>, links: { importHash: string }[]): boolean {
  if (!links.length) return true;
  const now = importFingerprint(entity, row);
  return links.every((l) => l.importHash !== now);
}

function pickKeeper<T extends { id: string; createdAt: Date }>(group: T[], score: (x: T) => number): Group {
  const sorted = [...group].sort((a, b) => score(b) - score(a) || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  return { keep: sorted[0].id, remove: sorted.slice(1).map((x) => x.id), members: group.map((x) => x.id) };
}

/** Gleichheit und Vorrang einer Art — dieselben für Berechnung und Nachprüfung. */
type Rule<T> = { same: (a: T, b: T) => boolean; score: (x: T) => number };

/** Ergibt der heutige Stand der Einträge noch genau diese Gruppe mit demselben bleibenden Eintrag? */
function stillSame<T extends { id: string; createdAt: Date }>(g: Group, rows: Map<string, T>, rule: Rule<T>): boolean {
  const now = g.members.map((id) => rows.get(id)).filter((x): x is T => Boolean(x));
  if (now.length !== g.members.length) return false;
  const [group] = clusters(now, rule.same);
  return group?.length === now.length && pickKeeper(group, rule.score).keep === g.keep;
}

const withLinks = { importLinks: { select: { importHash: true } } } as const;
type SourceRow = Prisma.SourceGetPayload<{ include: typeof withLinks }>;
type EventRow = Prisma.EventGetPayload<{ include: typeof withLinks }>;
type CitationRow = Prisma.CitationGetPayload<{ include: typeof withLinks }>;

/** Quellen: gleich UND an mindestens einer selben Person bzw. Beziehung zitiert. */
async function sourceRule(db: Db, ids: string[]): Promise<Rule<SourceRow>> {
  const owners = await chunked(ids, (chunk) =>
    db.citation.findMany({ where: { sourceId: { in: chunk } }, select: { sourceId: true, personId: true, relationshipId: true } }),
  );
  const ownersOf = new Map<string, Set<string>>();
  for (const c of owners) {
    const o = c.personId ?? c.relationshipId;
    if (o) ownersOf.set(c.sourceId, (ownersOf.get(c.sourceId) ?? new Set()).add(o));
  }
  const shareOwner = (a: string, b: string) => {
    const x = ownersOf.get(a);
    const y = ownersOf.get(b);
    if (!x || !y) return false;
    for (const o of x) if (y.has(o)) return true;
    return false;
  };
  return {
    same: (a, b) => shareOwner(a.id, b.id) && compareSources(a, b) === "same",
    score: (x) => (handEdited("SOURCE", x, x.importLinks) ? 1 : 0),
  };
}

/** Träger und grobe Merkmale: Nur Ereignisse mit gleichem Schlüssel werden verglichen. */
const eventBucket = (r: EventRow) => `${r.personId ?? ""}|${r.relationshipId ?? ""}|${eventBucketKey(r)}`;

const eventRule = (placeRef: PlaceRefOf): Rule<EventRow> => ({
  same: (a, b) => eventBucket(a) === eventBucket(b) && compareEvents(a, b, placeRef) === "same",
  score: (x) => (handEdited("EVENT", x, x.importLinks) ? 2 : 0) + (eventHasValue(x.type) || !x.value ? 1 : 0),
});

const citationRule: Rule<CitationRow> = {
  same: (a, b) => citationKeyExact(a) === citationKeyExact(b),
  score: (x) => (handEdited("CITATION", x, x.importLinks) ? 2 : 0) + (x.fact === "PARTNERSHIP" ? 1 : 0),
};

// ---------------------------------------------------------------------------
// Gruppen finden
// ---------------------------------------------------------------------------

async function sourceGroups(): Promise<{ groups: Group[]; labels: Map<string, string> }> {
  const ids = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM (
      SELECT id, count(*) OVER (PARTITION BY regexp_replace(btrim(title), '\\s+', ' ', 'g'), kind) AS n FROM "Source"
    ) x WHERE n > 1`;
  if (!ids.length) return { groups: [], labels: new Map() };
  const rows = await chunked(ids.map((r) => r.id), (chunk) =>
    prisma.source.findMany({ where: { id: { in: chunk } }, include: withLinks, orderBy: { createdAt: "asc" } }),
  );
  const rule = await sourceRule(prisma, ids.map((r) => r.id));
  const buckets = new Map<string, typeof rows>();
  for (const r of rows) buckets.set(sourceBucketKey(r), [...(buckets.get(sourceBucketKey(r)) ?? []), r]);
  const groups: Group[] = [];
  const labels = new Map<string, string>();
  for (const list of buckets.values()) {
    await pace();
    for (const g of clusters(list, rule.same)) {
      const group = pickKeeper(g, rule.score);
      groups.push(group);
      labels.set(group.keep, g[0].title);
    }
  }
  return { groups, labels };
}

async function eventGroups(): Promise<{ groups: Group[]; rows: Map<string, EventRow> }> {
  const ids = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM (
      SELECT id, count(*) OVER (PARTITION BY "personId", "relationshipId", type, "isAlternative", date, "datePrecision", "dateQualifier", "dateTo", "dateToPrecision") AS n FROM "Event"
    ) x WHERE n > 1`;
  if (!ids.length) return { groups: [], rows: new Map() };
  const rows = await chunked(ids.map((r) => r.id), (chunk) =>
    prisma.event.findMany({ where: { id: { in: chunk } }, include: withLinks, orderBy: { createdAt: "asc" } }),
  );
  const rule = eventRule(await placeRefsFor(rows.map((r) => r.place), { exportForms: true }));
  const buckets = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = eventBucket(r);
    buckets.set(k, [...(buckets.get(k) ?? []), r]);
  }
  const groups: Group[] = [];
  for (const list of buckets.values()) {
    await pace();
    for (const g of clusters(list, rule.same)) groups.push(pickKeeper(g, rule.score));
  }
  return { groups, rows: new Map(rows.map((r) => [r.id, r])) };
}

/** Belege, nachdem Quellen und Ereignisse (gedacht oder wirklich) zusammengelegt sind. */
async function citationGroups(sourceMap: Map<string, string>, eventMap: Map<string, string>): Promise<{ groups: Group[]; rows: Map<string, CitationRow> }> {
  const pre = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM (
      SELECT id, count(*) OVER (PARTITION BY "sourceId", "eventId", CASE WHEN "eventId" IS NULL THEN "personId" END, CASE WHEN "eventId" IS NULL THEN "relationshipId" END) AS n FROM "Citation"
    ) x WHERE n > 1`;
  const touchedSources = [...new Set([...sourceMap.keys(), ...sourceMap.values()])];
  const touchedEvents = [...new Set([...eventMap.keys(), ...eventMap.values()])];
  const extra = [
    ...(await chunked(touchedSources, (chunk) => prisma.citation.findMany({ where: { sourceId: { in: chunk } }, select: { id: true } }))),
    ...(await chunked(touchedEvents, (chunk) => prisma.citation.findMany({ where: { eventId: { in: chunk } }, select: { id: true } }))),
  ];
  const ids = [...new Set([...pre, ...extra].map((r) => r.id))];
  if (!ids.length) return { groups: [], rows: new Map() };
  const rows = await chunked(ids, (chunk) =>
    prisma.citation.findMany({ where: { id: { in: chunk } }, include: withLinks, orderBy: { createdAt: "asc" } }),
  );
  const mapped = (c: CitationRow): CitationRow => ({
    ...c,
    sourceId: sourceMap.get(c.sourceId) ?? c.sourceId,
    eventId: c.eventId ? (eventMap.get(c.eventId) ?? c.eventId) : null,
  });
  const buckets = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = citationKeyExact(mapped(r));
    buckets.set(k, [...(buckets.get(k) ?? []), r]);
  }
  const groups: Group[] = [];
  for (const list of buckets.values()) {
    await pace();
    // Gleicher Schlüssel = gleicher Beleg (citationRule); hier schon danach sortiert.
    if (list.length < 2) continue;
    groups.push(pickKeeper(list, citationRule.score));
  }
  return { groups, rows: new Map(rows.map((r) => [r.id, mapped(r)])) };
}

async function chunked<T>(ids: string[], load: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 2000) out.push(...(await load(ids.slice(i, i + 2000))));
  return out;
}

const removedMap = (groups: Group[]) => new Map(groups.flatMap((g) => g.remove.map((r) => [r, g.keep] as const)));

// ---------------------------------------------------------------------------
// Vorschau
// ---------------------------------------------------------------------------

async function personLabels(ids: string[]): Promise<Map<string, string>> {
  const rows = await chunked([...new Set(ids)], (chunk) =>
    prisma.person.findMany({ where: { id: { in: chunk } }, select: { id: true, givenName: true, familyName: true } }),
  );
  return new Map(rows.map((p) => [p.id, personName(p)]));
}

async function relationshipLabels(ids: string[]): Promise<Map<string, string>> {
  const rels = await chunked([...new Set(ids)], (chunk) =>
    prisma.relationship.findMany({ where: { id: { in: chunk } }, select: { id: true, fromPersonId: true, toPersonId: true } }),
  );
  const persons = await personLabels(rels.flatMap((r) => [r.fromPersonId, r.toPersonId]));
  return new Map(rels.map((r) => [r.id, `${persons.get(r.fromPersonId) ?? "?"} ⚭ ${persons.get(r.toPersonId) ?? "?"}`]));
}

/** „Person“ bzw. „Person ⚭ Person“ zu den Trägern von Einträgen. */
async function ownerLabels(owners: { personId: string | null; relationshipId: string | null }[]) {
  const persons = await personLabels(owners.map((x) => x.personId).filter((x): x is string => Boolean(x)));
  const rels = await relationshipLabels(owners.map((x) => x.relationshipId).filter((x): x is string => Boolean(x)));
  return (x: { personId: string | null; relationshipId: string | null }) =>
    (x.personId ? persons.get(x.personId) : x.relationshipId ? rels.get(x.relationshipId) : null) ?? "?";
}

/** „Beerdigung — Person“ für die ersten Gruppen. */
async function eventExamples(groups: Group[], rows: Map<string, EventRow>, limit = EXAMPLES): Promise<string[]> {
  const shown = groups.slice(0, limit).map((g) => rows.get(g.keep)!);
  const owner = await ownerLabels(shown);
  return shown.map((e) => `${eventTitle({ type: e.type as EventTypeName, label: e.label })} — ${owner(e)}`);
}

/** „Beleg „Quelle“ — Person“ für die ersten Gruppen. */
async function citationExamples(groups: Group[], rows: Map<string, CitationRow>, limit = EXAMPLES): Promise<string[]> {
  const shown = groups.slice(0, limit).map((g) => rows.get(g.keep)!);
  const owner = await ownerLabels(shown);
  const sources = await prisma.source.findMany({ where: { id: { in: shown.map((c) => c.sourceId) } }, select: { id: true, title: true } });
  const titles = new Map(sources.map((s) => [s.id, s.title]));
  return shown.map((c) => `Beleg „${titles.get(c.sourceId) ?? "?"}“ — ${owner(c)}`);
}

const sourceExamples = (groups: Group[], labels: Map<string, string>, limit = EXAMPLES) => groups.slice(0, limit).map((g) => labels.get(g.keep) ?? "?");

/** Vorschau: Zahl der Gruppen und der wegfallenden Einträge je Art, mit Beispielen. Schreibt nichts. Nur Administratoren. */
export async function previewDuplicateCleanup(scope: Scope): Promise<CleanupPreview> {
  assertAdmin(scope);
  const src = await sourceGroups();
  const ev = await eventGroups();
  const cit = await citationGroups(removedMap(src.groups), removedMap(ev.groups));

  const summary = (groups: Group[], labels: string[]) => ({
    groups: groups.length,
    removable: groups.reduce((n, g) => n + g.remove.length, 0),
    examples: labels.map((label, i) => ({ label, count: groups[i].remove.length + 1 })),
  });
  return {
    sources: summary(src.groups, sourceExamples(src.groups, src.labels)),
    events: summary(ev.groups, await eventExamples(ev.groups, ev.rows)),
    citations: summary(cit.groups, await citationExamples(cit.groups, cit.rows)),
    computedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Zusammenlegen
// ---------------------------------------------------------------------------

/** Herkunftsvermerke der Entfallenden zum bleibenden (mit Vermerk), eigene als „beteiligt“ markieren. */
async function moveLinks(tx: Tx, col: "eventId" | "sourceId" | "citationId", g: Group, now: Date) {
  for (const r of g.remove) {
    await tx.importLink.updateMany({ where: { [col]: r }, data: { [col]: g.keep, mergedFromId: r, mergedAt: now } });
  }
  await tx.importLink.updateMany({ where: { [col]: g.keep, mergedAt: null }, data: { mergedAt: now } });
}

/**
 * Belege der Entfallenden zum bleibenden hängen. Quelle bzw. Ereignis gehen in
 * den Fingerabdruck des Belegs ein: Er wird mitgerechnet, sonst gälte jeder
 * umgehängte Beleg beim nächsten Import derselben Datei als „in der App
 * geändert“. Wirklich geänderte Belege behalten ihren alten Fingerabdruck.
 */
async function moveCitations(tx: Tx, col: "eventId" | "sourceId", g: Group) {
  const rows = await tx.citation.findMany({ where: { [col]: { in: g.remove } }, include: { importLinks: { select: { id: true, importHash: true } } } });
  await tx.citation.updateMany({ where: { [col]: { in: g.remove } }, data: { [col]: g.keep } });
  for (const { importLinks, ...c } of rows) await rebaseLinks(tx, "CITATION", c, { ...c, [col]: g.keep }, importLinks);
}

/** Fremdkennungen umhängen; gleiche (System, Wert, Lauf) am bleibenden fallen weg. */
async function moveExternalIds(tx: Tx, col: "eventId" | "sourceId", g: Group) {
  const rows = await tx.externalId.findMany({ where: { [col]: { in: [g.keep, ...g.remove] } }, select: { id: true, system: true, value: true, batchId: true, eventId: true, sourceId: true } });
  const have = new Set(rows.filter((x) => x[col] === g.keep).map((x) => `${x.system}|${x.value}|${x.batchId ?? ""}`));
  const dup: string[] = [];
  const move: string[] = [];
  for (const x of rows.filter((x) => x[col] !== g.keep)) {
    const k = `${x.system}|${x.value}|${x.batchId ?? ""}`;
    if (have.has(k)) dup.push(x.id);
    else {
      have.add(k);
      move.push(x.id);
    }
  }
  if (dup.length) await tx.externalId.deleteMany({ where: { id: { in: dup } } });
  if (move.length) await tx.externalId.updateMany({ where: { id: { in: move } }, data: { [col]: g.keep } });
}

async function mergeSource(tx: Tx, g: Group, now: Date) {
  await moveCitations(tx, "sourceId", g);
  const media = await tx.sourceMedia.findMany({ where: { sourceId: { in: g.remove } } });
  if (media.length) await tx.sourceMedia.createMany({ data: media.map((m) => ({ ...m, sourceId: g.keep })), skipDuplicates: true });
  const keep = await tx.source.findUniqueOrThrow({ where: { id: g.keep }, select: { mediaId: true } });
  if (!keep.mediaId) {
    const other = await tx.source.findFirst({ where: { id: { in: g.remove }, mediaId: { not: null } }, select: { mediaId: true } });
    if (other?.mediaId) await tx.source.update({ where: { id: g.keep }, data: { mediaId: other.mediaId } });
  }
  await moveExternalIds(tx, "sourceId", g);
  await tx.importRawRecord.updateMany({ where: { sourceId: { in: g.remove } }, data: { sourceId: g.keep } });
  await moveLinks(tx, "sourceId", g, now);
  await tx.source.deleteMany({ where: { id: { in: g.remove } } });
}

async function mergeEvent(tx: Tx, g: Group, now: Date) {
  await moveCitations(tx, "eventId", g);
  const media = await tx.eventMedia.findMany({ where: { eventId: { in: g.remove } } });
  if (media.length) await tx.eventMedia.createMany({ data: media.map((m) => ({ ...m, eventId: g.keep })), skipDuplicates: true });
  await moveExternalIds(tx, "eventId", g);
  await moveLinks(tx, "eventId", g, now);
  await tx.event.deleteMany({ where: { id: { in: g.remove } } });
}

async function mergeCitation(tx: Tx, g: Group, now: Date) {
  const media = await tx.citationMedia.findMany({ where: { citationId: { in: g.remove } } });
  if (media.length) await tx.citationMedia.createMany({ data: media.map((m) => ({ ...m, citationId: g.keep })), skipDuplicates: true });
  await moveLinks(tx, "citationId", g, now);
  await tx.citation.deleteMany({ where: { id: { in: g.remove } } });
}

/**
 * Nachprüfung vor dem Schreiben: die Einträge der Gruppen sperren (feste
 * Reihenfolge), neu lesen und mit denselben Regeln vergleichen. Ergebnis je
 * Gruppe: gilt sie noch?
 */
type Recheck = (tx: Tx, groups: Group[]) => Promise<(g: Group) => boolean>;

const idsOf = (groups: Group[]) => groups.flatMap((g) => g.members);
const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));

const recheckSources: Recheck = async (tx, groups) => {
  const ids = idsOf(groups);
  await tx.$queryRaw`SELECT id FROM "Source" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
  // Auch die Belege: Sie entscheiden, ob zwei Quellen denselben Bezug haben.
  await tx.$queryRaw`SELECT id FROM "Citation" WHERE "sourceId" = ANY(${ids}) ORDER BY id FOR UPDATE`;
  const rows = byId(await chunked(ids, (chunk) => tx.source.findMany({ where: { id: { in: chunk } }, include: withLinks })));
  const rule = await sourceRule(tx, ids);
  return (g) => stillSame(g, rows, rule);
};

/** `texts`: alle Ortstexte der Berechnung — die Exportformen (place-identity.ts) hängen von der ganzen Menge ab. */
const recheckEvents = (texts: (string | null)[]): Recheck => async (tx, groups) => {
  const ids = idsOf(groups);
  await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
  const rows = byId(await chunked(ids, (chunk) => tx.event.findMany({ where: { id: { in: chunk } }, include: withLinks })));
  const rule = eventRule(await placeRefsFor([...texts, ...[...rows.values()].map((r) => r.place)], { exportForms: true, db: tx }));
  return (g) => stillSame(g, rows, rule);
};

const recheckCitations: Recheck = async (tx, groups) => {
  const ids = idsOf(groups);
  await tx.$queryRaw`SELECT id FROM "Citation" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
  const rows = byId(await chunked(ids, (chunk) => tx.citation.findMany({ where: { id: { in: chunk } }, include: withLinks })));
  return (g) => stillSame(g, rows, citationRule);
};

async function runGroups(
  scope: Scope,
  groups: Group[],
  entityType: "Source" | "Event" | "Citation",
  recheck: Recheck,
  merge: (tx: Tx, g: Group, now: Date) => Promise<void>,
  diffOf: (g: Group) => Record<string, unknown>,
): Promise<{ removed: number; skipped: Group[] }> {
  let removed = 0;
  const skipped: Group[] = [];
  for (let i = 0; i < groups.length; i += GROUPS_PER_TX) {
    const part = groups.slice(i, i + GROUPS_PER_TX);
    // Beschreibung vor dem Schreiben (die entfallenden gibt es danach nicht mehr).
    const diffs = part.map(diffOf);
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LOCK}))`;
        const valid = await recheck(tx, part);
        const now = new Date();
        for (const [j, g] of part.entries()) {
          // Inzwischen geändert, gelöscht oder schon zusammengelegt: ganz auslassen.
          if (!valid(g)) {
            skipped.push(g);
            continue;
          }
          await merge(tx, g, now);
          removed += g.remove.length;
          await tx.auditLog.create({
            data: await auditData(
              { ...auditActor(scope), action: "MERGE", entityType, entityId: g.keep, diff: { ...diffs[j], removedIds: g.remove, duplicateCleanup: true } },
              tx,
            ),
          });
        }
      },
      { timeout: 5 * 60_000, maxWait: 30_000 },
    );
  }
  return { removed, skipped };
}

/**
 * Zusammenlegen — nur die ausdrücklich angekreuzten Arten, in der Reihenfolge
 * Quellen, Ereignisse, Belege; jede Art wird unmittelbar vorher neu
 * berechnet (Stand der Daten, nicht der Vorschau) und je Gruppe beim
 * Schreiben noch einmal verglichen; was sich dazwischen geändert hat, steht
 * in `skipped`. Nur Administratoren.
 */
export async function applyDuplicateCleanup(scope: Scope, selection: CleanupSelection): Promise<CleanupResult> {
  assertAdmin(scope);
  const none = () => ({ groups: 0, examples: [] as string[] });
  const result: CleanupResult = { events: 0, sources: 0, citations: 0, skipped: { events: none(), sources: none(), citations: none() } };
  if (!selection.sources && !selection.events && !selection.citations) return result;
  nameChangeSet(scope, "Doppelte Einträge zusammengelegt", "MERGE");
  if (selection.sources) {
    const { groups, labels } = await sourceGroups();
    const r = await runGroups(scope, groups, "Source", recheckSources, mergeSource, (g) => ({ title: labels.get(g.keep) ?? null }));
    result.sources = r.removed;
    result.skipped.sources = { groups: r.skipped.length, examples: sourceExamples(r.skipped, labels, Infinity) };
  }
  if (selection.events) {
    const { groups, rows } = await eventGroups();
    const texts = [...new Set([...rows.values()].map((e) => e.place))];
    const r = await runGroups(scope, groups, "Event", recheckEvents(texts), mergeEvent, (g) => {
      const e = rows.get(g.keep)!;
      return { type: e.type, title: eventTitle({ type: e.type as EventTypeName, label: e.label }), personId: e.personId, relationshipId: e.relationshipId };
    });
    result.events = r.removed;
    result.skipped.events = { groups: r.skipped.length, examples: await eventExamples(r.skipped, rows, Infinity) };
  }
  if (selection.citations) {
    const { groups, rows } = await citationGroups(new Map(), new Map());
    const r = await runGroups(scope, groups, "Citation", recheckCitations, mergeCitation, (g) => {
      const c = rows.get(g.keep)!;
      return { sourceId: c.sourceId, personId: c.personId, relationshipId: c.relationshipId, eventId: c.eventId };
    });
    result.citations = r.removed;
    result.skipped.citations = { groups: r.skipped.length, examples: await citationExamples(r.skipped, rows, Infinity) };
  }
  return result;
}
