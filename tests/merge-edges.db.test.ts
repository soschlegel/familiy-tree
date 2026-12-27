/**
 * Eltern-Kind-Kanten beim Zusammenführen (lineageEdges in
 * lib/services/merge.ts) gegen die Testdatenbank:
 * - Der Plan mit den Kanten nur der Vorfahren und Nachfahren ist derselbe wie
 *   mit allen Kanten des Bestands.
 * - Je Paar wird nie der ganze Bestand gelesen.
 * - Nach jedem Paar gilt der neue Stand: Ein Zyklus, der erst durch das vorige
 *   Zusammenführen entstünde, wird erkannt.
 * Nur erfundene Namen; räumt auf. Überspringt sich ohne Datenbank.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { createPerson, createRelationship, mergePersons, scopeForEmail } from "@/lib/services";
import { lineageEdges, loadMergeSnapshot, planMerge } from "@/lib/services/merge";
import { mockDbSkipReason } from "./db-ready";
import { randomSurname } from "./merge-fixtures";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Kanten beim Zusammenführen übersprungen: ${skipReason}\n`);

describe.skipIf(Boolean(skipReason))("Zusammenführen: Eltern-Kind-Kanten (Testdatenbank)", () => {
  const persons: string[] = [];
  const startedAt = new Date();
  const sn = randomSurname();
  let admin: Scope;

  beforeAll(async () => {
    admin = (await scopeForEmail("admin@example.test"))!;
  });

  afterAll(async () => {
    if (skipReason) return;
    await prisma.person.deleteMany({ where: { id: { in: persons } } });
    await prisma.personRedirect.deleteMany({ where: { fromId: { in: persons } } });
    await prisma.auditLog.deleteMany({ where: { createdAt: { gte: startedAt }, personIds: { hasSome: persons } } });
    await prisma.$disconnect();
  });

  async function person(givenName: string) {
    const p = await createPerson(admin, { givenName, familyName: sn, familyIds: ["mock-family-a"] });
    persons.push(p.id);
    return p.id;
  }
  const parentOf = (from: string, to: string) => createRelationship(admin, { type: "PARENT_OF", fromPersonId: from, toPersonId: to });
  const allEdges = async () =>
    (await prisma.relationship.findMany({ where: { type: "PARENT_OF" }, select: { fromPersonId: true, toPersonId: true } })).map((r) => ({
      from: r.fromPersonId,
      to: r.toPersonId,
    }));
  /** Plan mit den eigenen und mit allen Kanten; beide müssen gleich sein. */
  async function samePlan(a: string, b: string, edges: { from: string; to: string }[]) {
    const own = planMerge(admin, (await loadMergeSnapshot(prisma, a, b))!, {});
    const full = planMerge(admin, (await loadMergeSnapshot(prisma, a, b, edges))!, {});
    expect(own.blockers).toEqual(full.blockers);
    expect(own.token).toBe(full.token);
    return own.blockers.map((x) => x.code);
  }

  it("Mock-Daten: derselbe Plan wie mit allen Kanten", async () => {
    const ids = (await prisma.person.findMany({ where: { id: { startsWith: "mock-p-" } }, orderBy: { id: "asc" }, select: { id: true } })).map((p) => p.id);
    expect(ids.length).toBeGreaterThan(50);
    const edges = await allEdges();
    const codes = new Set<string>();
    for (let i = 0; i < 80; i++) {
      for (const c of await samePlan(ids[(i * 7) % ids.length], ids[(i * 13 + 1) % ids.length], edges)) codes.add(c);
    }
    expect(codes.size).toBeGreaterThan(0);
  }, 60_000);

  it("Großeltern, Zyklus über Dritte und unverbundene Paare", async () => {
    const [opa, vater, kind, k, x, mitte, fremd] = [
      await person("Opa"), await person("Vater"), await person("Kind"), await person("K"), await person("X"), await person("Mitte"), await person("Fremd"),
    ];
    await parentOf(opa, vater);
    await parentOf(vater, kind);
    await parentOf(x, mitte);
    await parentOf(mitte, k);
    const edges = await allEdges();
    expect(await samePlan(opa, kind, edges)).toContain("CYCLE");
    expect(await samePlan(k, x, edges)).toContain("CYCLE");
    expect(await samePlan(opa, fremd, edges)).toEqual([]);

    const key = (e: { from: string; to: string }) => `${e.from}>${e.to}`;
    expect((await lineageEdges(prisma, [vater, fremd])).map(key).sort()).toEqual([`${opa}>${vater}`, `${vater}>${kind}`].sort());
    expect(await lineageEdges(prisma, [fremd])).toEqual([]);
  });

  it("liest je Paar nie alle Beziehungen", async () => {
    const [a, b] = [await person("Anna"), await person("Anna")];
    const wheres: unknown[] = [];
    const db = prisma.$extends({
      query: { relationship: { findMany: ({ args, query }) => (wheres.push(args.where), query(args)) } },
    }) as unknown as typeof prisma;
    const snap = await loadMergeSnapshot(db, a, b);
    expect(snap!.parentEdges).toEqual([]);
    // Nur die eigenen Beziehungen der beiden, immer nach Person eingegrenzt.
    expect(wheres).toHaveLength(1);
    expect(JSON.stringify(wheres)).toContain(a);
  });

  it("nach jedem Paar gilt der neue Stand: ein erst dadurch entstehender Zyklus sperrt", async () => {
    const [a1, a2, b1, b2] = [await person("Aa"), await person("Aa"), await person("Bb"), await person("Bb")];
    await parentOf(b1, a1);
    await parentOf(a2, b2);
    expect(await samePlan(b1, b2, await allEdges())).toEqual([]);
    await mergePersons(admin, { keepId: a1, mergeId: a2 });
    await expect(mergePersons(admin, { keepId: b1, mergeId: b2 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.person.count({ where: { id: { in: [b1, b2] } } })).toBe(2);
  });
});
