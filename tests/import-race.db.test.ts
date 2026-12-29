/**
 * Importe und gleichzeitige Eingaben (App, KI-Zugang): Beide Importe nehmen
 * die Sperre des Beziehungsgraphen (lib/services/graph-lock.ts) und prüfen die
 * Beziehungsregeln unter ihr am heutigen Stand. Echte Nebenläufigkeit über
 * eigene Verbindungen. Erfundene Namen; räumt auf. Überspringt sich ohne
 * Mock-Datenbank.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { createRelationship, scopeForEmail, updatePerson } from "@/lib/services";
import { applyExchangeImport, previewExchangeImport } from "@/lib/services/exchange-import";
import { applyGedcomImport, getGedcomPlan, listGedcomPlanItems, startGedcomImport } from "@/lib/services/gedcom-import";
import { lockFamilyGraph } from "@/lib/services/graph-lock";
import { mergePersons } from "@/lib/services/merge";
import { duringImport, whileBlocked } from "./advisory-lock";
import { mockDbSkipReason } from "./db-ready";
import { withExchangeFile } from "./exchange-upload";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Importe und gleichzeitige Eingaben übersprungen: ${skipReason}\n`);

describe.skipIf(Boolean(skipReason))("Importe und gleichzeitige Eingaben (Testdatenbank)", () => {
  const startedAt = new Date();
  const tag = `ir-${randomUUID().slice(0, 8)}`;
  let admin: Scope;
  let mediaDir = "";
  let previousMediaDir: string | undefined;
  let n = 0;

  beforeAll(async () => {
    previousMediaDir = process.env.MEDIA_DIR;
    mediaDir = await mkdtemp(path.join(os.tmpdir(), "import-race-test-"));
    process.env.MEDIA_DIR = mediaDir;
    admin = (await scopeForEmail("admin@example.test"))!;
  });

  afterAll(async () => {
    process.env.MEDIA_DIR = previousMediaDir;
    if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
    const batches = await prisma.importBatch.findMany({ where: { createdAt: { gte: startedAt }, fileName: { startsWith: tag } }, select: { id: true, sourceTreeId: true } });
    const links = await prisma.importLink.findMany({ where: { sourceTreeId: { in: batches.flatMap((b) => b.sourceTreeId ?? []) } }, select: { personId: true } });
    await prisma.person.deleteMany({ where: { OR: [{ id: { startsWith: tag } }, { id: { in: links.flatMap((l) => l.personId ?? []) } }] } });
    await prisma.importRawRecord.deleteMany({ where: { batchId: { in: batches.map((b) => b.id) } } });
    await prisma.importBatch.deleteMany({ where: { id: { in: batches.map((b) => b.id) } } });
    const mine = { createdAt: { gte: startedAt }, userId: "mock-user-admin" };
    await prisma.auditLog.deleteMany({ where: mine });
    await prisma.changeSet.deleteMany({ where: mine });
    await prisma.$disconnect();
  });

  const person = async (givenName: string) => (await prisma.person.create({ data: { id: `${tag}-${++n}`, givenName, familyName: "Gleichzeit" } })).id;
  const parentRow = (from: string, to: string, subtype = "BIOLOGICAL") => ({ type: "PARENT_OF" as const, subtype: subtype as "BIOLOGICAL", fromPersonId: from, toPersonId: to });
  const parent = (from: string, to: string) => createRelationship(admin, parentRow(from, to));
  const bioParents = (child: string) => prisma.relationship.count({ where: { type: "PARENT_OF", subtype: "BIOLOGICAL", toPersonId: child } });
  const outcome = (r: PromiseSettledResult<unknown>) => (r.status === "fulfilled" ? "ok" : `${(r.reason as { code?: string }).code}: ${(r.reason as Error).message}`);

  // --- JSON/ZIP ---------------------------------------------------------------

  /** Datei mit einer neuen Eltern-Kind-Beziehung; `renamed` bekommt einen neuen Vornamen. */
  async function exchange(from: string, to: string, renamed: string, relId = `${tag}-r${++n}`) {
    const content = JSON.stringify({ version: 6, persons: [{ id: renamed, givenName: "Umbenannt" }], relationships: [{ id: relId, ...parentRow(from, to) }] });
    return {
      relId,
      preview: () => withExchangeFile(content, (file) => previewExchangeImport(admin, file)),
      apply: () => withExchangeFile(content, (file) => applyExchangeImport(admin, file, `${tag}.json`)),
    };
  }

  it("JSON: während des Imports kommt kein dritter leiblicher Elternteil dazu", async () => {
    const [child, a, b, c, other] = [await person("Kind"), await person("A"), await person("B"), await person("C"), await person("Z")];
    await parent(a, child);
    const file = await exchange(b, child, other);
    const [imported, created] = await duringImport(other, file.apply, () => parent(c, child));
    expect(await bioParents(child)).toBe(2);
    expect(outcome(imported)).toBe("ok");
    expect(outcome(created)).toMatch(/^CONFLICT: .*bereits 2 leibliche Elternteile/);
  });

  it("JSON: während des Imports entsteht kein Zyklus", async () => {
    const [a, b, other] = [await person("A"), await person("B"), await person("Z")];
    const file = await exchange(a, b, other);
    const [imported, created] = await duringImport(other, file.apply, () => parent(b, a));
    expect(await prisma.relationship.count({ where: { fromPersonId: { in: [a, b] } } })).toBe(1);
    expect(outcome(imported)).toBe("ok");
    expect(outcome(created)).toMatch(/^CONFLICT: .*Zyklus/);
  });

  it("JSON: was vor der Sperre noch passte, bricht mit klarer Meldung ab; erneut ausgeführt wird es mit Hinweis ausgelassen", async () => {
    const [child, a, b, c, other] = [await person("Kind"), await person("A"), await person("B"), await person("C"), await person("Z")];
    await parent(a, child);
    const file = await exchange(b, child, other);
    const imported = await whileBlocked(lockFamilyGraph, file.apply, (tx) => tx.relationship.create({ data: parentRow(c, child) }));
    expect(outcome(imported)).toMatch(/^CONFLICT: .*Mehr als 2 leibliche Elternteile.*nichts geändert.*erneut/);
    expect(await bioParents(child)).toBe(2);
    expect(await prisma.person.findUnique({ where: { id: other } })).toMatchObject({ givenName: "Z" });

    const preview = await file.preview();
    expect(preview.relationships.create).toBe(0);
    expect(preview.warnings).toEqual([expect.stringMatching(/Mehr als 2 leibliche Elternteile/)]);
    expect(await file.apply()).toEqual(preview);
    expect(await bioParents(child)).toBe(2);
    expect(await prisma.person.findUnique({ where: { id: other } })).toMatchObject({ givenName: "Umbenannt" });
  });

  it("JSON: wartet auf ein Zusammenführen und bricht ab, wenn es eine Person der Datei betrifft", async () => {
    const [child, a, keep, gone] = [await person("Kind"), await person("A"), await person("Bleibt"), await person("Geht")];
    const file = await exchange(a, child, gone);
    const imported = await whileBlocked(lockFamilyGraph, file.apply, (tx) => mergePersons(admin, { keepId: keep, mergeId: gone }, { tx }));
    expect(outcome(imported)).toMatch(/^CONFLICT: .*zusammengeführt oder gelöscht.*nichts geändert.*erneut/);
    expect(await bioParents(child)).toBe(0);
    await file.apply();
    expect(await bioParents(child)).toBe(1);
    expect(await prisma.person.count({ where: { id: gone } })).toBe(0);
  });

  it("JSON: Regeln gelten auch ohne Gleichzeitigkeit — Zyklus, Partner als Elternteil, Art „leiblich“", async () => {
    const [a, b, c, p, q, x] = [await person("A"), await person("B"), await person("C"), await person("P"), await person("Q"), await person("X")];
    await parent(a, b);
    await parent(b, c);
    await parent(p, a);
    await parent(q, a);
    const [p1, p2] = [p, q].sort();
    await prisma.relationship.create({ data: { type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: p1, toPersonId: p2 } });
    const step = await prisma.relationship.create({ data: { id: `${tag}-step`, ...parentRow(x, a, "STEP") } });
    const data = {
      version: 6,
      persons: [],
      relationships: [
        { id: `${tag}-z1`, ...parentRow(c, a, "ADOPTIVE") },
        { id: `${tag}-z2`, ...parentRow(p, q) },
        { id: step.id, ...parentRow(x, a), notes: "Notiz kommt an" },
      ],
    };
    const content = JSON.stringify(data);
    const plan = await withExchangeFile(content, (file) => previewExchangeImport(admin, file));
    expect(plan.relationships).toEqual({ create: 0, update: 1 });
    expect(plan.warnings.join("\n")).toMatch(/Zyklus/);
    expect(plan.warnings.join("\n")).toMatch(/als Partner verbunden/);
    expect(plan.warnings.join("\n")).toMatch(/-step.*Art bleibt.*Mehr als 2 leibliche/);
    expect(await withExchangeFile(content, (file) => applyExchangeImport(admin, file, `${tag}.json`))).toEqual(plan);
    expect(await prisma.relationship.findUnique({ where: { id: step.id } })).toMatchObject({ subtype: "STEP", notes: "Notiz kommt an" });
    expect(await prisma.relationship.count({ where: { id: { in: [`${tag}-z1`, `${tag}-z2`] } } })).toBe(0);
  });

  it("JSON: eine Datei darf Eltern tauschen — alter Elternteil wird Stiefelternteil, neuer leiblich", async () => {
    const [child, a, b, c] = [await person("Kind"), await person("A"), await person("B"), await person("C")];
    const ra = await prisma.relationship.create({ data: { id: `${tag}-tausch`, ...parentRow(a, child) } });
    await parent(b, child);
    // Die neue Beziehung steht in der Datei vor der geänderten.
    const data = { version: 6, persons: [], relationships: [{ id: `${tag}-neu`, ...parentRow(c, child) }, { id: ra.id, ...parentRow(a, child, "STEP") }] };
    const plan = await withExchangeFile(JSON.stringify(data), (file) => applyExchangeImport(admin, file, `${tag}.json`));
    expect(plan.warnings).toEqual([]);
    expect(await prisma.relationship.findMany({ where: { toPersonId: child, subtype: "BIOLOGICAL" }, select: { fromPersonId: true } })).toHaveLength(2);
    expect(await prisma.relationship.findUnique({ where: { id: ra.id } })).toMatchObject({ subtype: "STEP" });
  });

  // --- GEDCOM -----------------------------------------------------------------

  /**
   * Stand 1: Kind mit Mutter, dazu Zita und Emil. Stand 2: neuer Vater am Kind,
   * Zita ist Mutter von Emil, Zita heißt jetzt Zilla.
   */
  function gedcom(uid: string, stage: 1 | 2): Buffer {
    const indi = (k: number, name: string) => [`0 @I${k}@ INDI`, `1 _UID ${uid}0${k}`, `1 NAME ${name} /Gleichzeit/`];
    return Buffer.from(
      [
        "0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8", "1 SOUR PROBEPROGRAMM", `1 _PROJECT_GUID TEST-${uid}`,
        ...indi(1, "Kind"), ...indi(2, "Mutter"), ...indi(3, stage === 1 ? "Zita" : "Zilla"), ...indi(4, "Emil"),
        ...(stage === 2 ? indi(5, "Vater") : []),
        "0 @F1@ FAM", ...(stage === 2 ? ["1 HUSB @I5@"] : []), "1 WIFE @I2@", "1 CHIL @I1@",
        ...(stage === 2 ? ["0 @F2@ FAM", "1 WIFE @I3@", "1 CHIL @I4@"] : []),
        "0 TRLR", "",
      ].join("\r\n"),
    );
  }
  async function gedcomStage2() {
    const uid = `R${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
    const file = (stage: 1 | 2) => startGedcomImport(admin, { fileName: `${tag}-${uid}.ged`, bytes: gedcom(uid, stage) });
    const one = await file(1);
    await applyGedcomImport(admin, one.batchId, {});
    const links = await prisma.importLink.findMany({ where: { sourceTreeId: one.sourceTreeId, entityType: "PERSON" } });
    const ids = Object.fromEntries(links.map((l) => [l.externalKey!.slice(-1), l.personId!]));
    const two = await file(2);
    return { batchId: two.batchId, child: ids["1"], mother: ids["2"], zita: ids["3"], emil: ids["4"], apply: () => applyGedcomImport(admin, two.batchId, {}) };
  }

  it("GEDCOM: während des Imports kommen weder ein dritter leiblicher Elternteil noch ein Zyklus dazu", async () => {
    const t = await gedcomStage2();
    const extra = await person("Extra");
    const [imported, created] = await duringImport(t.zita, t.apply, () => parent(extra, t.child));
    expect(await bioParents(t.child)).toBe(2);
    expect(outcome(imported)).toBe("ok");
    expect(outcome(created)).toMatch(/^CONFLICT: .*bereits 2 leibliche Elternteile/);

    const u = await gedcomStage2();
    const [imported2, created2] = await duringImport(u.zita, u.apply, () => parent(u.emil, u.zita));
    expect(await prisma.relationship.count({ where: { fromPersonId: { in: [u.zita, u.emil] } } })).toBe(1);
    expect(outcome(imported2)).toBe("ok");
    expect(outcome(created2)).toMatch(/^CONFLICT: .*Zyklus/);
  });

  it("GEDCOM: prüft nach dem Warten am heutigen Stand und lässt die Beziehung aus, statt die Regel zu verletzen", async () => {
    const t = await gedcomStage2();
    const extra = await person("Extra");
    const imported = await whileBlocked(lockFamilyGraph, t.apply, (tx) => tx.relationship.create({ data: parentRow(extra, t.child) }));
    expect(outcome(imported)).toBe("ok");
    expect(await bioParents(t.child)).toBe(2);
    expect(imported.status === "fulfilled" && imported.value).toMatchObject({ counts: { relationships: { invalid: 1 } } });
  });

  it("GEDCOM: eine inzwischen zusammengeführte Person bricht den Import ab; erneut ausgeführt gelingt er", async () => {
    const t = await gedcomStage2();
    const keep = await person("Kind");
    const imported = await whileBlocked(lockFamilyGraph, t.apply, (tx) => mergePersons(admin, { keepId: keep, mergeId: t.child }, { tx }));
    expect(outcome(imported)).toMatch(/^CONFLICT: .*zusammengeführt oder gelöscht.*nichts geändert.*erneut/);
    expect((await getGedcomPlan(admin, t.batchId)).status).toBe("PENDING");
    expect(await prisma.person.findUnique({ where: { id: t.zita } })).toMatchObject({ givenName: "Zita" });
    expect(await t.apply()).toMatchObject({ invalid: 0 });
    expect(await bioParents(keep)).toBe(2);
  });

  it("GEDCOM: „leiblich“ aus der Datei macht aus einem Stiefelternteil keinen dritten leiblichen", async () => {
    const t = await gedcomStage2();
    await t.apply();
    // In der App: Mutter als Stiefmutter eingetragen, dafür eine andere leibliche.
    const rel = (await prisma.relationship.findFirst({ where: { fromPersonId: t.mother, toPersonId: t.child } }))!;
    await prisma.relationship.update({ where: { id: rel.id }, data: { subtype: "STEP" } });
    await parent(await person("Extra"), t.child);
    await updatePerson(admin, t.zita, { givenName: "Zoe" });
    const uid = (await prisma.importLink.findFirst({ where: { personId: t.child } }))!.externalKey!.replace(/^UID:/, "").slice(0, -2);
    const again = await startGedcomImport(admin, { fileName: `${tag}-${uid}.ged`, bytes: gedcom(uid, 2) });
    const edited = (await listGedcomPlanItems(admin, again.batchId, { group: "edited", kind: "relationships" })).items;
    expect(edited).toHaveLength(1);
    const result = await applyGedcomImport(admin, again.batchId, { edited: { default: "file", overrides: {} } });
    expect(await bioParents(t.child)).toBe(2);
    expect(await prisma.relationship.findUnique({ where: { id: rel.id } })).toMatchObject({ subtype: "STEP" });
    expect(result).toMatchObject({ counts: { relationships: { invalid: 1 }, persons: { updated: 1 } } });
  });
});
