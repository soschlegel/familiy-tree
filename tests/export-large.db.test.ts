/**
 * Große Bestände: Postgres nimmt höchstens 32 767 Werte je Anweisung. Der
 * Export (JSON, GEDCOM, mit und ohne Auswahl) und die anderen Abfragen über
 * den ganzen Bestand müssen darüber hinaus gehen — und vollständig sein.
 * Eigener erzeugter Bestand (tests/large-stock.ts), räumt auf. Überspringt
 * sich ohne Datenbank.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { inChunks, inChunksById, sumInChunks } from "@/lib/in-chunks";
import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { getFamilyTimeline, getStatistics, scopeForEmail, searchPersons } from "@/lib/services";
import { dismissalsAmong, loadDuplicateReviews, personStates } from "@/lib/services/duplicate-reviews";
import { buildExport } from "@/lib/services/exchange-export";
import { parseExportRequest } from "@/lib/services/export-selection";
import { buildGedcomExport } from "@/lib/services/gedcom-export";
import { MAX_PAGE_SIZE } from "@/lib/services/persons";
import { mockDbSkipReason } from "./db-ready";
import { createLargeStock, type LargeStock } from "./large-stock";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Tests mit großem Bestand übersprungen: ${skipReason}\n`);

/** Höchstzahl der Parameter einer Anweisung. */
const LIMIT = 32_767;
const PREFIX = "gross-";
// Personen + Beziehungen + Ereignisse (3 je Person) liegen zusammen knapp über der Grenze.
const PERSONS = 6_600;

describe("Abfragen in Teilen (lib/in-chunks.ts)", () => {
  const ids = Array.from({ length: 12 }, (_, i) => `k${i}`);

  it("fragt jede Kennung genau einmal, in Teilen und in der Reihenfolge", async () => {
    const parts: string[][] = [];
    const rows = await inChunks([...ids, ...ids], async (part) => (parts.push(part), part), 5);
    expect(parts.map((p) => p.length)).toEqual([5, 5, 2]);
    expect(rows).toEqual(ids);
    expect(await inChunks([], async () => [1])).toEqual([]);
  });

  it("eine Zeile aus zwei Teilen zählt einmal; Zahlen werden summiert", async () => {
    expect(await inChunksById(ids, async (part) => [{ id: "gleich" }, { id: part[0] }], 5)).toEqual([{ id: "gleich" }, { id: "k0" }, { id: "k5" }, { id: "k10" }]);
    expect(await sumInChunks(ids, async (part) => part.length, 5)).toBe(12);
  });
});

describe.skipIf(Boolean(skipReason))("Großer Bestand (Testdatenbank)", () => {
  let stock: LargeStock;
  let admin: Scope;

  beforeAll(async () => {
    admin = (await scopeForEmail("admin@example.test"))!;
    stock = await createLargeStock(PREFIX, PERSONS);
  }, 180_000);
  afterAll(async () => stock?.remove(), 180_000);

  const sizes = (data: Awaited<ReturnType<typeof buildExport>>["data"]) => ({
    persons: data.persons.length,
    relationships: data.relationships.length,
    events: data.events.length,
    personNames: data.personNames.length,
    sources: data.sources.length,
    citations: data.citations.length,
    externalIds: data.externalIds.length,
    rawRecords: data.rawRecords.length,
    media: data.media.length,
  });

  it("was Prisma selbst aufteilt und was an der Grenze scheitert", async () => {
    const many = [...stock.personIds, ...Array.from({ length: LIMIT }, (_, i) => `gibt-es-nicht-${i}`)];
    const tooMany = /too many bind variables/;
    // Eine einzelne Liste in findMany: Prisma teilt selbst, vollständig und sortiert.
    const rows = await prisma.person.findMany({ where: { id: { in: many } }, select: { id: true }, orderBy: { id: "desc" } });
    expect(rows.map((r) => r.id)).toEqual([...stock.personIds].reverse());
    // Alles andere nicht.
    await expect(prisma.event.findMany({ where: { personId: { in: many }, type: "OCCUPATION", isAlternative: false } })).rejects.toThrow(tooMany);
    await expect(prisma.relationship.findMany({ where: { OR: [{ fromPersonId: { in: many } }, { toPersonId: { in: many } }] } })).rejects.toThrow(tooMany);
    await expect(prisma.person.count({ where: { id: { in: many } } })).rejects.toThrow(tooMany);
    // Die Abfrage der Fremdkennungen in der früheren Form: mit diesem Bestand über der Grenze.
    const at = (kind: string, n: number) => Array.from({ length: n }, (_, i) => `${PREFIX}${kind}${String(i).padStart(6, "0")}`);
    const { relationships, events, sources } = stock.counts;
    await expect(
      prisma.externalId.findMany({
        where: {
          OR: [
            { personId: { in: stock.personIds } },
            { relationshipId: { in: at("r", relationships) } },
            { eventId: { in: at("e", events) } },
            { sourceId: { in: at("s", sources) } },
          ],
        },
      }),
    ).rejects.toThrow(tooMany);
  }, 120_000);

  it("Export alles Sichtbaren: Zahlen je Art wie im Bestand, jede Zeile einmal, älteste zuerst", async () => {
    const { data } = await buildExport(admin);
    const [persons, relationships, events, personNames, sources, citations, externalIds, media] = await Promise.all([
      prisma.person.count(),
      prisma.relationship.count(),
      prisma.event.count(),
      prisma.personName.count(),
      prisma.source.count(),
      prisma.citation.count(),
      prisma.externalId.count({ where: { mediaId: null } }),
      prisma.mediaAsset.count({ where: { id: { startsWith: PREFIX } } }),
    ]);
    expect(sizes(data)).toMatchObject({ persons, relationships, events, personNames, sources, citations });
    expect(data.externalIds.filter((x) => !x.mediaId)).toHaveLength(externalIds);
    expect(data.media.filter((m) => m.id.startsWith(PREFIX))).toHaveLength(media);
    for (const list of [data.persons, data.relationships, data.events, data.personNames, data.sources, data.citations, data.externalIds, data.rawRecords, data.media]) {
      expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    }
    const order = await prisma.event.findMany({ select: { id: true, createdAt: true } });
    const at = new Map(order.map((e) => [e.id, e.createdAt.getTime()]));
    const times = data.events.map((e) => at.get(e.id)!);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  }, 120_000);

  it("eingeschränkter Benutzer, Familienauswahl und „Ab einer Person“: genau der erzeugte Bestand", async () => {
    expect(sizes((await buildExport(stock.viewer)).data)).toEqual(stock.counts);
    expect(sizes((await buildExport(admin, { familyIds: [stock.familyId], withoutFamily: false })).data)).toEqual(stock.counts);
    const selection = await parseExportRequest(stock.viewer, new URLSearchParams({ person: stock.personIds[0], descendants: "1" }));
    const { data } = await buildExport(stock.viewer, selection);
    expect(sizes(data)).toEqual(stock.counts);
    // Reihenfolge der Personen wie ohne Auswahl (nach Namen).
    const all = (await buildExport(stock.viewer)).data.persons.map((p) => `${p.familyName}|${p.givenName}`);
    expect(data.persons.map((p) => `${p.familyName}|${p.givenName}`)).toEqual(all);
  }, 120_000);

  it("GEDCOM: alle Personen, Quellen und Bilder", async () => {
    const { stats } = await buildGedcomExport(stock.viewer);
    expect(stats).toMatchObject({ persons: PERSONS, sources: stock.counts.sources, media: stock.counts.media, droppedPointers: 0 });
  }, 120_000);

  it("Personenliste: ohne Angabe höchstens 1000, mit offset lückenlos bis zur Gesamtzahl", async () => {
    const seen: string[] = [];
    for (;;) {
      const { items, total } = await searchPersons(stock.viewer, { offset: seen.length });
      expect(total).toBe(PERSONS);
      expect(items).toHaveLength(Math.min(MAX_PAGE_SIZE, PERSONS - seen.length));
      seen.push(...items.map((p) => p.id));
      if (seen.length >= total) break;
    }
    expect([...seen].sort()).toEqual(stock.personIds);
    // Eine größere Seite gibt es auch auf Wunsch nicht.
    expect((await searchPersons(stock.viewer, { limit: 50_000 })).items).toHaveLength(MAX_PAGE_SIZE);
  }, 120_000);

  it("Zeitleiste einer großen Familie und Statistik", async () => {
    expect(await getFamilyTimeline(stock.viewer, stock.familyId, { limit: 5 })).not.toBeNull();
    const s = await getStatistics(stock.viewer);
    expect(s.persons.total).toBe(PERSONS);
    expect(s.media.personImages).toBe(stock.counts.media);
  }, 120_000);

  it("Dubletten: Markierungen, Einschätzungen und Fingerabdrücke über Teile hinweg", async () => {
    const [a, b] = [stock.personIds[0], stock.personIds[PERSONS - 1]]; // liegen in verschiedenen Teilen
    await prisma.duplicateDismissal.create({ data: { personAId: a, personBId: b } });
    expect(await dismissalsAmong(stock.personIds)).toEqual([{ personAId: a, personBId: b }]);
    expect(await dismissalsAmong(stock.personIds.slice(0, -1))).toEqual([]);
    expect((await loadDuplicateReviews(stock.personIds)).size).toBe(0);
    const all = await personStates(stock.personIds);
    expect(all.size).toBe(PERSONS);
    expect(all.get(b)).toBe((await personStates([b])).get(b));
    expect(all.get(a)).toBe((await personStates([a])).get(a));
  }, 120_000);
});
