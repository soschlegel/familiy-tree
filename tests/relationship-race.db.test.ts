/**
 * Beziehungsregeln bei gleichzeitigen Aufrufen (App und KI-Zugang): zwei
 * Verbindungen legen zugleich Beziehungen an, die nur einzeln zulässig sind —
 * genau eine gelingt, die andere bekommt die fachliche Ablehnung. Erfundene
 * Namen; räumt auf. Überspringt sich ohne Mock-Datenbank.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { createRelationship, scopeForEmail, updateRelationship } from "@/lib/services";
import { lockFamilyGraph } from "@/lib/services/graph-lock";
import { mergePersons } from "@/lib/services/merge";
import { whileBlocked } from "./advisory-lock";
import { mockDbSkipReason } from "./db-ready";

const skipReason = await mockDbSkipReason();
const ROUNDS = 8;

describe.skipIf(Boolean(skipReason))("Beziehungen gleichzeitig anlegen (Testdatenbank)", () => {
  const startedAt = new Date();
  const made: string[] = [];
  let admin: Scope;

  beforeAll(async () => {
    admin = (await scopeForEmail("admin@example.test"))!;
  });

  afterAll(async () => {
    await prisma.person.deleteMany({ where: { id: { in: made } } });
    const mine = { createdAt: { gte: startedAt }, userId: "mock-user-admin" };
    const sets = await prisma.auditLog.findMany({ where: { ...mine, changeSetId: { not: null } }, select: { changeSetId: true } });
    await prisma.auditLog.deleteMany({ where: mine });
    await prisma.changeSet.deleteMany({ where: { id: { in: sets.map((s) => s.changeSetId!) } } });
    await prisma.$disconnect();
  });

  async function people(n: number): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) ids.push((await prisma.person.create({ data: { givenName: `Probe${i}`, familyName: "Gleichzeit" } })).id);
    made.push(...ids);
    return ids;
  }
  const parent = (from: string, to: string, subtype = "BIOLOGICAL") => createRelationship(admin, { type: "PARENT_OF", subtype, fromPersonId: from, toPersonId: to });

  /** Genau einer gelingt; der andere scheitert mit der fachlichen Meldung. */
  function expectOneWins(results: PromiseSettledResult<unknown>[], message: RegExp) {
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ code: "CONFLICT" });
    expect((failed.reason as Error).message).toMatch(message);
  }

  it("nie drei leibliche Elternteile", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [child, a, b, c] = await people(4);
      await parent(a, child);
      expectOneWins(await Promise.allSettled([parent(b, child), parent(c, child)]), /bereits 2 leibliche Elternteile/);
      expect(await prisma.relationship.count({ where: { type: "PARENT_OF", subtype: "BIOLOGICAL", toPersonId: child } })).toBe(2);
    }
  });

  it("nie drei leibliche Elternteile durch gleichzeitiges Ändern der Art", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [child, a, b, c] = await people(4);
      await parent(a, child);
      const rb = await parent(b, child, "STEP");
      const rc = await parent(c, child, "ADOPTIVE");
      const bio = { subtype: "BIOLOGICAL" };
      expectOneWins(await Promise.allSettled([updateRelationship(admin, rb.id, bio), updateRelationship(admin, rc.id, bio)]), /bereits 2 leibliche Elternteile/);
    }
  });

  it("kein Zyklus: A → B und B → A zugleich", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [a, b] = await people(2);
      expectOneWins(await Promise.allSettled([parent(a, b), parent(b, a)]), /Zyklus/);
    }
  });

  it("kein Zyklus über vier Personen, obwohl beide Aufrufe keine Person gemeinsam haben", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [a, b, c, d] = await people(4);
      await parent(a, b);
      await parent(c, d);
      expectOneWins(await Promise.allSettled([parent(b, c), parent(d, a)]), /Zyklus/);
    }
  });

  it("nicht zugleich Partner und Elternteil", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [a, b] = await people(2);
      const partner = createRelationship(admin, { type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: a, toPersonId: b });
      expectOneWins(await Promise.allSettled([partner, parent(a, b)]), /Partner/);
    }
  });

  it("Zusammenführen und Anlegen warten aufeinander", async () => {
    const [keep, merge, child, p1, p2] = await people(5);
    await parent(p1, child);
    // Anlegen wartet, bis das Zusammenführen fertig ist, und sieht dann dessen Ergebnis.
    const created = await whileBlocked(lockFamilyGraph, () => parent(merge, child), (tx) => mergePersons(admin, { keepId: keep, mergeId: merge }, { tx }));
    expect(created.status === "rejected" && created.reason).toMatchObject({ code: "NOT_FOUND" });
    // Umgekehrt: Das Zusammenführen wartet auf ein laufendes Anlegen.
    const merged = await whileBlocked(lockFamilyGraph, () => mergePersons(admin, { keepId: keep, mergeId: p2 }), (tx) =>
      tx.relationship.create({ data: { type: "PARENT_OF", subtype: "BIOLOGICAL", fromPersonId: p2, toPersonId: child } }),
    );
    expect(merged.status).toBe("fulfilled");
    expect(await prisma.relationship.count({ where: { fromPersonId: keep, toPersonId: child } })).toBe(1);
  });

  it("viele Aufrufe zugleich: kein Deadlock, keine Regel verletzt", async () => {
    const ids = await people(8);
    const calls = ids.flatMap((from, i) => [1, 2, 3].map((d) => parent(from, ids[(i + d) % ids.length])));
    const results = await Promise.allSettled(calls);
    for (const r of results) if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "CONFLICT" });
    const edges = await prisma.relationship.findMany({ where: { fromPersonId: { in: ids } }, select: { fromPersonId: true, toPersonId: true } });
    for (const id of ids) expect(edges.filter((e) => e.toPersonId === id).length).toBeLessThanOrEqual(2);
    // Ohne Zyklus bleibt beim wiederholten Abtragen der Kinderlosen niemand übrig.
    let left = [...ids];
    for (;;) {
      const next = left.filter((id) => edges.some((e) => e.fromPersonId === id && left.includes(e.toPersonId)));
      if (next.length === left.length) break;
      left = next;
    }
    expect(left).toEqual([]);
  });
});
