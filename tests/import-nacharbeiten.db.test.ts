/**
 * GEDCOM-Import: Abbruch nach dem Schreiben der Daten (Neustart des Servers)
 * — die gewählten Löschungen und Fotos bleiben vorgemerkt, erneutes Ausführen
 * holt sie nach, nichts geschieht doppelt, das Ergebnis nennt die Zahlen.
 * Der Neustart wird nachgestellt, indem ein Messpunkt nach der Transaktion
 * einen Fehler wirft. Nur erfundene Namen.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const crash = vi.hoisted(() => ({ at: null as string | null }));
vi.mock("@/lib/gedcom-import/probe", async (original) => {
  const real = await original<typeof import("@/lib/gedcom-import/probe")>();
  return {
    ...real,
    importStep: (name: string) => {
      if (name === crash.at) {
        crash.at = null;
        throw new Error("Server neu gestartet (Test)");
      }
      real.importStep(name);
    },
  };
});

import { prisma } from "@/lib/prisma";
import { mockDbSkipReason } from "./db-ready";
import type { Scope } from "@/lib/scope";
import { scopeForEmail, updatePerson } from "@/lib/services";
import { applyGedcomImport, listGedcomPlanItems, listImportHistory, startGedcomImport } from "@/lib/services/gedcom-import";
import { importJobState } from "@/lib/services/import-jobs";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Nacharbeiten des Imports übersprungen: ${skipReason}\n`);

const photo = (name: string) => ["1 OBJE", `2 FILE https://bilder.example.test/${name}.jpg`];
/** Hans, Otto (mit Fotos), dazu Lena und Paul mit einem Ereignis, die im zweiten Stand fehlen. */
function gedcom(uid: string, stage: 1 | 2): Buffer {
  const person = (n: number, name: string, extra: string[] = []) => [`0 @I${n}@ INDI`, `1 _UID ${uid}0${n}`, `1 NAME ${name} /Probe/`, "1 SEX M", ...extra];
  return Buffer.from(
    [
      "0 HEAD",
      "1 GEDC",
      "2 VERS 5.5.1",
      "1 CHAR UTF-8",
      "1 SOUR PROBEPROGRAMM",
      `1 _PROJECT_GUID TEST-${uid}`,
      ...person(1, "Hans", stage === 2 ? [...photo(`${uid}-hans`), ...photo(`${uid}-haus`)] : ["1 OCCU Schmied"]),
      ...person(2, "Otto", stage === 2 ? photo(`${uid}-haus`) : []),
      ...(stage === 1 ? [...person(3, "Lena"), ...person(4, "Paul", ["1 OCCU Bauer"])] : []),
      "0 TRLR",
      "",
    ].join("\r\n"),
  );
}

describe.skipIf(Boolean(skipReason))("GEDCOM-Import: Nacharbeiten nach einem Abbruch", () => {
  const startedAt = new Date();
  let mediaDir = "";
  let previousMediaDir: string | undefined;
  let admin: Scope;
  let png: Buffer;
  let requested: string[] = [];
  const photoFetch = {
    resolver: async () => [{ address: "93.184.216.34", family: 4 as const }],
    transport: async (req: { url: URL }) => {
      requested.push(req.url.pathname);
      return { status: 200, headers: { "content-type": "image/png" }, body: Readable.from([png]), destroy: () => {} };
    },
  };

  beforeAll(async () => {
    previousMediaDir = process.env.MEDIA_DIR;
    mediaDir = await mkdtemp(path.join(os.tmpdir(), "nacharbeiten-test-"));
    process.env.MEDIA_DIR = mediaDir;
    admin = (await scopeForEmail("admin@example.test"))!;
    const sharp = (await import("sharp")).default;
    png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#884422" } }).png().toBuffer();
  });
  beforeEach(() => {
    crash.at = null;
    requested = [];
  });
  afterAll(async () => {
    process.env.MEDIA_DIR = previousMediaDir;
    if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
    const batches = await prisma.importBatch.findMany({ where: { createdAt: { gte: startedAt }, fileName: { startsWith: "test-na-" } }, select: { id: true, sourceTreeId: true } });
    const links = await prisma.importLink.findMany({ where: { sourceTreeId: { in: batches.flatMap((b) => b.sourceTreeId ?? []) } }, select: { personId: true, mediaId: true } });
    await prisma.mediaAsset.deleteMany({ where: { id: { in: links.flatMap((l) => l.mediaId ?? []) } } });
    await prisma.person.deleteMany({ where: { id: { in: links.flatMap((l) => l.personId ?? []) } } });
    await prisma.importRawRecord.deleteMany({ where: { batchId: { in: batches.map((b) => b.id) } } });
    await prisma.importBatch.deleteMany({ where: { id: { in: batches.map((b) => b.id) } } });
    await prisma.auditLog.deleteMany({ where: { createdAt: { gte: startedAt }, userId: "mock-user-admin" } });
    await prisma.$disconnect();
  });

  const start = (uid: string, stage: 1 | 2) => startGedcomImport(admin, { fileName: `test-na-${uid}.ged`, bytes: gedcom(uid, stage) });

  /** Stand 1 importiert, Vorschau von Stand 2 mit allem Fehlenden zum Löschen und Fotos. */
  async function prepared() {
    const uid = `N${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
    const one = await start(uid, 1);
    await applyGedcomImport(admin, one.batchId, {});
    const ids = Object.fromEntries(
      (await prisma.importLink.findMany({ where: { sourceTreeId: one.sourceTreeId, entityType: "PERSON" } })).map((l) => [l.externalKey!.slice(-1), l.personId!]),
    );
    const two = await start(uid, 2);
    const missing = (await listGedcomPlanItems(admin, two.batchId, { group: "missing" })).items;
    // Lena, Paul und das Ereignis von Hans; Pauls Ereignis steht nicht einzeln da.
    expect(missing.map((m) => m.kind).sort()).toEqual(["events", "persons", "persons"]);
    return { uid, tree: one.sourceTreeId, batchId: two.batchId, ids, missing, decisions: { missing: { delete: missing.map((m) => m.ref) }, downloadPhotos: true } };
  }
  const photosOf = (tree: string) => prisma.importLink.count({ where: { sourceTreeId: tree, entityType: "MEDIA" } });
  const run = (batchId: string, decisions: unknown = {}) => applyGedcomImport(admin, batchId, decisions, { photoFetch });
  const DELETED = [
    { kind: "events", count: 1 },
    { kind: "persons", count: 2 },
  ];

  it("Abbruch vor Löschungen und Fotos: erneutes Ausführen holt beides nach, mit Zahlen", async () => {
    const t = await prepared();
    crash.at = "Nacharbeiten";
    await expect(run(t.batchId, t.decisions)).rejects.toThrow(/neu gestartet/);
    // Die Daten sind da, die Nacharbeiten nicht.
    expect(await prisma.person.count({ where: { id: { in: [t.ids["3"], t.ids["4"]] } } })).toBe(2);
    expect(await photosOf(t.tree)).toBe(0);

    // Ohne die Entscheidungen noch einmal zu schicken: Der Lauf hat sie sich gemerkt.
    const r = await run(t.batchId);
    expect(r).toMatchObject({ alreadyApplied: false, resumed: true, deleted: DELETED, deleteErrors: [] });
    expect(r.counts.persons).toMatchObject({ unchanged: 2 });
    expect(r.photos).toMatchObject({ requested: 3, stored: 2, skipped: 1, failed: [] });
    expect(await prisma.person.count({ where: { id: { in: [t.ids["3"], t.ids["4"]] } } })).toBe(0);
    expect(await photosOf(t.tree)).toBe(2);

    // Ein drittes Mal: nichts doppelt, dieselben Zahlen.
    const again = await run(t.batchId);
    expect(again).toMatchObject({ alreadyApplied: true, deleted: DELETED });
    expect(again.photos).toMatchObject({ stored: 2 });
    expect(requested).toHaveLength(2);
    expect(await photosOf(t.tree)).toBe(2);
  });

  it("Abbruch zwischen Löschungen und Fotos: schon Gelöschtes zählt mit", async () => {
    const t = await prepared();
    crash.at = "Nacharbeiten: Fotos";
    await expect(run(t.batchId, t.decisions)).rejects.toThrow(/neu gestartet/);
    expect(await prisma.person.count({ where: { id: { in: [t.ids["3"], t.ids["4"]] } } })).toBe(0);
    const r = await run(t.batchId);
    expect(r).toMatchObject({ resumed: true, deleted: DELETED, deleteErrors: [] });
    expect(r.photos).toMatchObject({ stored: 2, skipped: 1 });
  });

  it("Abbruch nach den Fotos: sie werden nicht noch einmal geholt, zählen aber als gespeichert", async () => {
    const t = await prepared();
    crash.at = "Nacharbeiten: Abschluss";
    await expect(run(t.batchId, t.decisions)).rejects.toThrow(/neu gestartet/);
    expect(await photosOf(t.tree)).toBe(2);
    const r = await run(t.batchId);
    expect(r.photos).toMatchObject({ requested: 3, stored: 2, skipped: 1, failed: [] });
    expect(requested).toHaveLength(2);
    expect(await photosOf(t.tree)).toBe(2);
  });

  it("Verlauf und Auftragsstand zeigen die offenen Nacharbeiten; danach sind sie weg", async () => {
    const t = await prepared();
    crash.at = "Nacharbeiten";
    await expect(run(t.batchId, t.decisions)).rejects.toThrow();
    const entry = async () => (await listImportHistory(admin, 200)).find((h) => h.id === t.batchId)!;
    expect(await entry()).toMatchObject({ status: "COMPLETED", followUp: { deletions: 3, photos: 3, running: false } });
    expect((await entry()).summary).toMatchObject({ created: 0 });
    expect(await importJobState(admin, t.batchId)).toEqual({ state: "interrupted", open: { deletions: 3, photos: 3 } });
    await run(t.batchId);
    expect((await entry()).followUp).toBeNull();
    expect(await importJobState(admin, t.batchId)).toMatchObject({ state: "done", result: { deleted: DELETED } });
  });

  it("zwei gleichzeitige Fortsetzungen: nur eine arbeitet", async () => {
    const t = await prepared();
    crash.at = "Nacharbeiten";
    await expect(run(t.batchId, t.decisions)).rejects.toThrow();
    const both = await Promise.all([run(t.batchId), run(t.batchId)]);
    for (const r of both) expect(r).toMatchObject({ deleted: DELETED, photos: { stored: 2 } });
    expect(requested).toHaveLength(2);
    expect(await prisma.auditLog.count({ where: { entityType: "Person", action: "DELETE", entityId: { in: [t.ids["3"], t.ids["4"]] } } })).toBe(2);
  });

  it("inzwischen wieder in einer Datei enthalten: wird nicht mehr gelöscht, sondern gemeldet", async () => {
    const t = await prepared();
    crash.at = "Nacharbeiten";
    await expect(run(t.batchId, t.decisions)).rejects.toThrow();
    // Ein weiterer Import enthält Lena und Paul wieder.
    const back = await start(t.uid, 1);
    await run(back.batchId);
    await updatePerson(admin, t.ids["3"], { notes: "nachgetragen" });
    const r = await run(t.batchId);
    expect(r.deleted).toEqual([]);
    expect(r.deleteErrors).toHaveLength(3);
    expect(r.deleteErrors.join()).toMatch(/Lena Probe.*seit dem Import/);
    expect(await prisma.person.count({ where: { id: { in: [t.ids["3"], t.ids["4"]] } } })).toBe(2);
  });
});
