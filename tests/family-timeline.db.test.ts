/**
 * Familienzeitleiste aus der Datenbank gegen die frühere Fassung, die alles
 * im Speicher baute (tests/family-timeline-reference.ts): Eintrag für Eintrag
 * gleich, auf jeder Seite, mit Jahresfilter und je Rolle — an den Mock-Daten
 * und an einem erzeugten Bestand mit Sonderfällen (gleiche Tage und Namen,
 * ungenaue Daten, Umlaute, Beteiligte außerhalb der Familie). Räumt auf.
 * Überspringt sich ohne Datenbank.
 */
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { getFamilyTimeline, scopeForEmail } from "@/lib/services";
import type { TimelineEvent } from "@/lib/services/timeline";
import { mockDbSkipReason } from "./db-ready";
import { referenceFamilyTimeline } from "./family-timeline-reference";
import { createLargeStock, type LargeStock } from "./large-stock";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Tests „Familienzeitleiste“ übersprungen: ${skipReason}\n`);

const PREFIX = "zeitleiste-";
type Years = { fromYear?: number; toYear?: number };

/** Alle Seiten zu `limit` Einträgen, dazu eine hinter dem Ende. */
async function expectSame(scope: Scope, familyId: string, years: Years, limits: number[]): Promise<TimelineEvent[]> {
  const all = await referenceFamilyTimeline(scope, familyId, years);
  for (const limit of limits) {
    for (let offset = 0; offset < all.length + limit; offset += limit) {
      const page = (await getFamilyTimeline(scope, familyId, { ...years, limit, offset }))!;
      expect(page.total).toBe(all.length);
      expect(page.events, `Seite ab ${offset} zu ${limit}, ${JSON.stringify(years)}`).toEqual(all.slice(offset, offset + limit));
    }
  }
  return all;
}

describe.skipIf(Boolean(skipReason))("Familienzeitleiste: Seiten wie früher (Testdatenbank)", () => {
  let stock: LargeStock;
  let admin: Scope;

  beforeAll(async () => {
    admin = (await scopeForEmail("admin@example.test"))!;
    stock = await createLargeStock(PREFIX, 3000, { every: 100, couples: true });
    await addSpecialCases(stock);
  }, 180_000);
  afterAll(async () => stock?.remove(), 180_000);

  it("Mock-Daten: jede Familie, Administrator und Betrachter", async () => {
    const viewer = (await scopeForEmail("viewer@example.test"))!;
    const families = await prisma.family.findMany({ where: { id: { startsWith: "mock-" } }, select: { id: true } });
    expect(families.length).toBeGreaterThan(2);
    let compared = 0;
    for (const { id } of families) {
      for (const scope of [admin, viewer]) {
        if (!scope.isAdmin && !scope.families.has(id)) {
          expect(await getFamilyTimeline(scope, id)).toBeNull();
          continue;
        }
        for (const years of [{}, { fromYear: 1950 }, { toYear: 1900 }, { fromYear: 1900, toYear: 1960 }, { fromYear: 1960, toYear: 1900 }]) {
          compared += (await expectSame(scope, id, years, [7, 100])).length;
        }
      }
    }
    expect(compared).toBeGreaterThan(500);
  }, 120_000);

  it("erzeugter Bestand: alle Seiten, eingeschränkter Benutzer sieht Fremde nur als Platzhalter", async () => {
    const all = await expectSame(stock.viewer, stock.familyId, {}, [333, 1000]);
    expect(all.length).toBeGreaterThan(6000);
    expect(new Set(all.map((e) => e.kind))).toEqual(
      new Set(["birth", "death", "marriage", "partnership", "divorce", "partnershipEnd", "adoption", "fostering", "stepParent", "event"]),
    );
    const hidden = all.filter((e) => e.persons.some((p) => p.restricted));
    expect(hidden.length).toBeGreaterThan(0);
    expect(JSON.stringify(all)).not.toContain("Verborgen");

    const asAdmin = await expectSame(admin, stock.familyId, {}, [1000]);
    expect(asAdmin.length).toBe(all.length);
    expect(JSON.stringify(asAdmin)).toContain("Verborgen");
  }, 120_000);

  it("erzeugter Bestand: Jahresfilter und Seitengrenzen mitten in gleichen Tagen", async () => {
    // 1850 liegt voller Gleichstände (siehe addSpecialCases) — kleine Seiten schneiden sie.
    for (const years of [{ fromYear: 1850, toYear: 1850 }, { fromYear: 1950, toYear: 1950 }, { fromYear: 1975 }, { toYear: 1700 }]) {
      expect((await expectSame(stock.viewer, stock.familyId, years, [7, 50])).length).toBeGreaterThan(0);
    }
    expect(await expectSame(stock.viewer, stock.familyId, { fromYear: 3000 }, [10])).toEqual([]);
  }, 120_000);

  it("Grenzen und Standardwerte für limit und offset wie früher", async () => {
    const all = await referenceFamilyTimeline(stock.viewer, stock.familyId);
    const page = async (o: { limit?: number; offset?: number }) => (await getFamilyTimeline(stock.viewer, stock.familyId, o))!.events;
    expect(await page({})).toEqual(all.slice(0, 100));
    expect(await page({ limit: 5000, offset: -5 })).toEqual(all.slice(0, 1000));
    expect(await page({ limit: 0, offset: 2.9 })).toEqual(all.slice(2, 3));
    expect(await page({ offset: 1e300 })).toEqual([]);
  }, 60_000);

  it("leere Familie: Gesamtzahl 0", async () => {
    const id = `${PREFIX}leer`;
    await prisma.family.create({ data: { id, name: id } }); // räumt stock.remove() mit auf
    expect(await getFamilyTimeline(admin, id)).toEqual({ family: { id, name: id }, total: 0, events: [] });
  });
});

/** Sonderfälle in der Familie des Bestands; Kennungen mit demselben Anfang, damit `remove()` sie mitnimmt. */
async function addSpecialCases(stock: LargeStock): Promise<void> {
  const id = (kind: string, i: number) => `${PREFIX}x${kind}${String(i).padStart(3, "0")}`;
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const names: [string, string | null][] = [
    ["Anna", "Muster"], ["Anna Muster", null], ["anna", "muster"], ["Änne", "Muster"], ["Anne", "Müster"], ["Zoe", "Über"],
    ["Anna-Maria", "Muster"], ["Anna Maria", "Muster"], ["Anna", null], ["Öse", "Ähre"], ["Ose", "Ahre"], ["Anna", "Muster"],
  ];
  const precisions = ["DAY", "MONTH", "YEAR"] as const;
  const qualifiers = ["EXACT", "ABOUT", "BEFORE", "AFTER", "ESTIMATED", "CALCULATED", "BETWEEN", "PERIOD", "UNTIL"] as const;
  const inside = 60;
  const hidden = 6;

  await prisma.person.createMany({
    data: Array.from({ length: inside + hidden }, (_, i): Prisma.PersonCreateManyInput => ({
      id: id("p", i),
      givenName: i < inside ? names[i % names.length][0] : `Verborgen${i}`,
      familyName: i < inside ? names[i % names.length][1] : null,
      // Anker teils nicht auf Monats- bzw. Jahresanfang gespeichert; jede zehnte Person ohne Geburtsdatum.
      birthDate: i % 10 === 9 ? null : day(i % 2 ? "1850-01-01" : "1850-01-17"),
      birthDatePrecision: precisions[i % 3],
      birthDateQualifier: qualifiers[i % qualifiers.length],
      birthDateTo: day("1855-06-05"),
      birthDateToPrecision: precisions[(i + 1) % 3],
      birthDatePhrase: i % 5 ? null : "Palmsonntag",
      deathDate: i % 4 ? null : new Date(i % 8 ? "1850-12-31T23:59:59.999Z" : "0050-03-04T00:00:00.000Z"),
      deathPlace: "Musterdorf",
    })),
  });
  // Die Verborgenen gehören zu keiner Familie: nur für Administratoren sichtbar.
  await prisma.personFamily.createMany({ data: Array.from({ length: inside }, (_, i) => ({ personId: id("p", i), familyId: stock.familyId })) });

  const partner = ["MARRIED", "UNMARRIED", "DIVORCED", "PARTNER_UNKNOWN"] as const;
  const parent = ["ADOPTIVE", "FOSTER", "STEP", "BIOLOGICAL"] as const;
  const relationships = Array.from({ length: 48 }, (_, i): Prisma.RelationshipCreateManyInput => ({
    id: id("r", i),
    type: i % 2 ? "PARENT_OF" : "PARTNER_OF",
    subtype: i % 2 ? parent[(i >> 1) % 4] : partner[(i >> 1) % 4],
    fromPersonId: id("p", i),
    // Jede sechste Beziehung führt zu einer verborgenen Person.
    toPersonId: i % 6 < 2 ? id("p", inside + (i % hidden)) : id("p", (i + 12) % inside),
    startDate: i % 11 === 10 ? null : day("1850-01-01"),
    startDatePrecision: precisions[i % 3],
    startPlace: `Musterdorf ${i}`,
    endDate: i % 3 ? null : day("1850-08-09"),
    endDatePrecision: precisions[(i >> 1) % 3],
    // Angelegt in umgekehrter Reihenfolge der Kennungen, paarweise zugleich.
    createdAt: new Date(Date.UTC(2020, 0, 1, 0, 0, 100 - (i >> 1))),
  }));
  await prisma.relationship.createMany({ data: relationships });
  // Zwischen zwei Verborgenen: gehört nicht in die Familie.
  await prisma.relationship.create({
    data: { id: id("r", 900), type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: id("p", inside), toPersonId: id("p", inside + 1), startDate: day("1850-01-01") },
  });

  const types = ["OCCUPATION", "BURIAL", "CUSTOM", "RESIDENCE"] as const;
  await prisma.event.createMany({
    data: Array.from({ length: 400 }, (_, i): Prisma.EventCreateManyInput => ({
      id: id("e", (i * 7) % 400),
      personId: i % 4 ? id("p", i % (inside + hidden)) : null,
      relationshipId: i % 4 ? null : id("r", i % 48),
      type: types[(i >> 2) % 4],
      label: i % 3 ? null : "Umzug",
      value: i % 5 ? null : "Müller",
      isAlternative: i % 13 === 0,
      date: i % 17 === 0 ? null : day(i % 2 ? "1850-01-01" : "1850-01-20"),
      datePrecision: precisions[i % 3],
      dateQualifier: qualifiers[i % qualifiers.length],
      dateTo: day("1852-02-02"),
      datePhrase: i % 19 ? null : "zu Lichtmess",
      place: `Musterdorf ${i}`,
      sortOrder: i % 3,
    })),
  });
  // Mehrere Ereignisse desselben Trägers mit gleichem Text: Reihenfolge nach sortOrder, dann Kennung.
  await prisma.event.createMany({
    data: Array.from({ length: 12 }, (_, i): Prisma.EventCreateManyInput => ({
      id: id("g", 11 - i),
      personId: id("p", 0),
      type: i % 2 ? "OCCUPATION" : "CUSTOM",
      label: i % 2 ? null : "Beruf",
      date: day("1850-01-01"),
      place: `Musterdorf ${i}`,
      sortOrder: i % 2,
    })),
  });
}
