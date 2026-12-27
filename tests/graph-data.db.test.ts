/**
 * Graph laden (lib/services/graph-data.ts) gegen die Testdatenbank, nur
 * lesend: Angaben je Person und Beziehung wie gespeichert, Reihenfolge,
 * Sichtbarkeit — und dass keine Notiztexte mitgelesen werden.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";

// Eigener Client mit Abfrage-Ereignissen; lib/prisma übernimmt ihn. Muss vor
// dem ersten Import eines Dienstes gesetzt sein, deshalb unten dynamisch.
const queries: string[] = [];
const db = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
db.$on("query", (e) => void queries.push(e.query));
(globalThis as unknown as { prisma: unknown }).prisma = db;

const { mockDbSkipReason } = await import("./db-ready");
const { loadGraph, scopeForEmail } = await import("@/lib/services");
const { isRecordedDeceased } = await import("@/lib/life-status");

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Graph-Tests übersprungen: ${skipReason}\n`);

describe.skipIf(Boolean(skipReason))("loadGraph (Testdatenbank)", () => {
  afterAll(() => db.$disconnect());

  it("Personen und Beziehungen wie gespeichert, in fester Reihenfolge", async () => {
    const graph = await loadGraph((await scopeForEmail("admin@example.test"))!);
    const persons = await db.person.findMany({
      orderBy: [{ familyName: "asc" }, { givenName: "asc" }, { id: "asc" }],
      include: { families: true, media: { where: { isPrimary: true } } },
    });
    expect([...graph.persons.keys()]).toEqual(persons.map((p) => p.id));
    for (const p of persons) {
      expect(graph.persons.get(p.id)).toMatchObject({
        givenName: p.givenName,
        familyName: p.familyName,
        birthName: p.birthName,
        gender: p.gender,
        birthDate: p.birthDate,
        birthPlace: p.birthPlace,
        deathDate: p.deathDate,
        deathPlace: p.deathPlace,
        deceased: isRecordedDeceased(p),
        primaryMediaId: p.media[0]?.mediaId ?? null,
        visible: true,
      });
      expect([...graph.persons.get(p.id)!.familyIds].sort()).toEqual(p.families.map((f) => f.familyId).sort());
    }
    const rels = await db.relationship.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    expect(graph.relationships.map((r) => [r.id, r.type, r.subtype, r.from, r.to, r.startDate, r.startPlace, r.endDate, r.endPlace])).toEqual(
      rels.map((r) => [r.id, r.type, r.subtype, r.fromPersonId, r.toPersonId, r.startDate, r.startPlace, r.endDate, r.endPlace]),
    );
  });

  it("Sichtbarkeit nach den Familien des Benutzers", async () => {
    const scope = (await scopeForEmail("viewer@example.test"))!;
    const all = [...(await loadGraph(scope)).persons.values()];
    for (const p of all) expect(p.visible).toBe(p.familyIds.some((f) => scope.families.has(f)));
    expect(new Set(all.map((p) => p.visible)).size).toBe(2);
  });

  it("liest keine Notiztexte und bleibt bei wenigen Abfragen", async () => {
    const scope = (await scopeForEmail("admin@example.test"))!;
    await new Promise((r) => setTimeout(r, 50));
    queries.length = 0;
    await loadGraph(scope);
    await new Promise((r) => setTimeout(r, 50)); // Ereignisse kommen nachgelagert
    expect(queries.length).toBeGreaterThan(1);
    expect(queries.length).toBeLessThanOrEqual(5);
    expect(queries.filter((q) => q.includes('"notes"'))).toEqual([]);
  });
});
