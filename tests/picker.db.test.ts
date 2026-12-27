/**
 * Suche der Auswahlfelder (Person, Quelle) gegen die Mock-Datenbank: Rechte,
 * Grenzen, Datumswörter. Eigene Datensätze mit fester Vorsilbe, danach wieder
 * entfernt. Überspringt sich ohne Mock-Datenbank.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PICKER_LIMIT } from "@/lib/picker";
import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { hasSources, pickablePersonsByIds, scopeForEmail, searchPersons, searchPickablePersons, searchSourceOptions } from "@/lib/services";
import { mockDbSkipReason } from "./db-ready";

const skipReason = await mockDbSkipReason({ check: async () => (await prisma.source.count()) > 0, missing: "ohne Quellen" });
if (skipReason) console.warn(`\n[tests] Auswahl-Tests übersprungen: ${skipReason}\n`);

const ID = "test-picker-";
const FAMILY_A = "mock-family-a";
const FAMILY_B = "mock-family-b";
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

async function scope(email: string): Promise<Scope> {
  const s = await scopeForEmail(email);
  if (!s) throw new Error(`Kein Scope für ${email}`);
  return s;
}

describe.skipIf(Boolean(skipReason))("Auswahlfelder (Mock-Datenbank)", () => {
  let admin: Scope;
  let viewer: Scope;

  const cleanup = async () => {
    await prisma.source.deleteMany({ where: { id: { startsWith: ID } } });
    await prisma.person.deleteMany({ where: { id: { startsWith: ID } } });
  };

  beforeAll(async () => {
    await cleanup();
    admin = await scope("admin@example.test");
    viewer = await scope("viewer@example.test"); // nur Familie A
  });

  afterAll(async () => {
    if (!skipReason) await cleanup();
    await prisma.$disconnect();
  });

  describe("Quellen", () => {
    beforeAll(async () => {
      await prisma.source.createMany({
        data: Array.from({ length: 1005 }, (_, i) => ({
          id: `${ID}s${i}`,
          title: `!Pickerbuch ${String(i).padStart(4, "0")}`,
          callNumber: i === 1004 ? "Zz-Letzte" : null,
        })),
      });
    });

    it("F8: auch eine Quelle jenseits der ersten 1000 ist wählbar", async () => {
      const byTitle = await searchSourceOptions(admin, "pickerbuch 1004");
      expect(byTitle.items.map((s) => s.id)).toEqual([`${ID}s1004`]);
      expect(byTitle.more).toBe(false);
      expect((await searchSourceOptions(admin, "zz-letzte")).items.map((s) => s.id)).toEqual([`${ID}s1004`]);
    });

    it("begrenzt die Treffer, sortiert nach Titel und sagt, dass es mehr gibt", async () => {
      const { items, more } = await searchSourceOptions(admin, "Pickerbuch");
      expect(items).toHaveLength(PICKER_LIMIT);
      expect(items[0].id).toBe(`${ID}s0`);
      expect(more).toBe(true);
    });

    it("zeigt nur sichtbare Quellen — auch `more` verrät nichts", async () => {
      expect(await searchSourceOptions(viewer, "Pickerbuch")).toEqual({ items: [], more: false });
      await prisma.source.update({ where: { id: `${ID}s7` }, data: { createdById: viewer.userId } });
      expect((await searchSourceOptions(viewer, "Pickerbuch")).items.map((s) => s.id)).toEqual([`${ID}s7`]);
      expect(await hasSources(admin)).toBe(true);
      expect(await hasSources(await scope("nofamily@example.test"))).toBe(false);
    });
  });

  describe("Personen", () => {
    beforeAll(async () => {
      const person = (id: string, familyId: string | null, data: object = {}) =>
        prisma.person.create({
          data: { id: ID + id, givenName: "Pia", familyName: "Pickerprobe", ...data, families: familyId ? { create: [{ familyId }] } : undefined },
        });
      await person("tag", FAMILY_A, { birthDate: day("1850-03-12"), birthDatePrecision: "DAY" });
      await person("jahr", FAMILY_A, { birthDate: day("1850-01-01"), birthDatePrecision: "YEAR", birthName: "Mädchenname" });
      await person("spanne", FAMILY_A, {
        birthDate: day("1860-01-01"),
        birthDatePrecision: "YEAR",
        birthDateQualifier: "BETWEEN",
        birthDateTo: day("1865-01-01"),
        birthDateToPrecision: "YEAR",
        names: { create: [{ type: "ALIAS", familyName: "Zweitname" }] },
      });
      await person("fremd", FAMILY_B, { birthDate: day("1850-03-12"), birthDatePrecision: "DAY" });
      await person("ohne", null);
    });

    const ids = async (s: Scope, q: string, excludeId?: string) =>
      (await searchPickablePersons(s, { q, excludeId })).items.map((p) => p.id.slice(ID.length)).sort();

    it("verborgene Personen sind nicht auffindbar — weder über Name noch Datum", async () => {
      expect(await ids(admin, "Pickerprobe")).toEqual(["fremd", "jahr", "ohne", "spanne", "tag"]);
      expect(await ids(viewer, "Pickerprobe")).toEqual(["jahr", "spanne", "tag"]);
      expect(await ids(viewer, "Pickerprobe 12.03.1850")).toEqual(["tag"]);
      expect(await ids(await scope("nofamily@example.test"), "")).toEqual([]);
      expect(await pickablePersonsByIds(viewer, [`${ID}fremd`, `${ID}ohne`])).toEqual([]);
      expect((await pickablePersonsByIds(viewer, [`${ID}tag`])).map((p) => p.id)).toEqual([`${ID}tag`]);
    });

    it("`more` zählt nur Sichtbares", async () => {
      const hidden = Array.from({ length: PICKER_LIMIT + 5 }, (_, i) => ({ id: `${ID}m${i}`, givenName: "Mia", familyName: "Pickermenge" }));
      await prisma.person.createMany({ data: hidden });
      const all = await searchPickablePersons(admin, { q: "Pickermenge" });
      expect(all.items).toHaveLength(PICKER_LIMIT);
      expect(all.more).toBe(true);
      expect(await searchPickablePersons(viewer, { q: "Pickermenge" })).toEqual({ items: [], more: false });
    });

    it("lässt die Ausgangsperson weg", async () => {
      expect(await ids(viewer, "Pickerprobe", `${ID}tag`)).toEqual(["jahr", "spanne"]);
    });

    it("findet Namen wie die Personensuche", async () => {
      for (const q of ["pia pickerprobe", "Mädchenname", "zweitname pia", "becker"]) {
        const search = await searchPersons(viewer, { q, limit: PICKER_LIMIT });
        expect((await searchPickablePersons(viewer, { q })).items.map((p) => p.id), q).toEqual(search.items.map((p) => p.id));
      }
      const by = async (q: string) => (await searchPickablePersons(viewer, { q })).items[0].foundBy;
      expect(await by("Mädchenname")).toBe("geb. Mädchenname");
      expect(await by("zweitname")).toBe("auch Zweitname");
    });

    it("grenzt über das Geburtsdatum ein, nur so genau wie erfasst", async () => {
      expect(await ids(viewer, "Pickerprobe 1850")).toEqual(["jahr", "tag"]);
      expect(await ids(viewer, "Pickerprobe 185")).toEqual(["jahr", "tag"]);
      expect(await ids(viewer, "Pickerprobe um 1850")).toEqual(["jahr", "tag"]);
      expect(await ids(viewer, "Pickerprobe 01.1850")).toEqual([]);
      expect(await ids(viewer, "Pickerprobe 03.1850")).toEqual(["tag"]);
      expect(await ids(viewer, "Pickerprobe 1865")).toEqual(["spanne"]);
    });
  });
});
