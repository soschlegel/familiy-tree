/**
 * GEDCOM-Import, Schutz vor falscher Zuordnung über die bloße Nummer (Xref):
 * Dateien ohne _UID und RIN, eingespielt in den falschen Baum oder vom
 * Fremdprogramm neu nummeriert, dürfen niemanden überschreiben; echte
 * Änderungen (Heirat, Berichtigung) bleiben Aktualisierungen. Jeder Test hat
 * einen eigenen Quell-Baum und räumt am Ende alles ab. Nur erfundene Namen.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import { mockDbSkipReason } from "./db-ready";
import type { Scope } from "@/lib/scope";
import { scopeForEmail, updatePerson } from "@/lib/services";
import { applyGedcomImport, checkGedcomDecisions, listGedcomPlanItems, startGedcomImport, type TreeChoice } from "@/lib/services/gedcom-import";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Schutz vor falschem Baum übersprungen: ${skipReason}\n`);

type P = { name: string; sex: "M" | "F"; birth?: string; extra?: string[] };
type F = { h?: number; w?: number; c?: number[]; marr?: string };

/** Datei ohne stabile Kennungen; Personen werden der Reihe nach durchnummeriert. */
function gedcom(persons: P[], families: F[], source?: string): Buffer {
  const l = ["0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8", "1 SOUR PROBEPROGRAMM"];
  persons.forEach((p, i) => {
    l.push(`0 @I${i + 1}@ INDI`, `1 NAME ${p.name}`, ...(p.extra ?? []), `1 SEX ${p.sex}`);
    if (p.birth) l.push("1 BIRT", `2 DATE ${p.birth}`);
    if (p.birth && source && i === 0) l.push("2 SOUR @S1@", "3 PAGE S. 1");
  });
  families.forEach((f, i) => {
    l.push(`0 @F${i + 1}@ FAM`);
    if (f.h) l.push(`1 HUSB @I${f.h}@`);
    if (f.w) l.push(`1 WIFE @I${f.w}@`);
    for (const c of f.c ?? []) l.push(`1 CHIL @I${c}@`);
    if (f.marr) l.push("1 MARR", `2 DATE ${f.marr}`);
  });
  if (source) l.push("0 @S1@ SOUR", `1 TITL ${source}`);
  l.push("0 TRLR", "");
  return Buffer.from(l.join("\r\n"), "utf8");
}

const HANS: P = { name: "Hans /Probe/", sex: "M", birth: "12 MAR 1850", extra: ["1 OCCU Schmied"] };
const MARIA: P = { name: "Maria /Muster/", sex: "F", birth: "1855" };
const OTTO: P = { name: "Otto /Probe/", sex: "M", birth: "1880", extra: ["1 OCCU Bauer"] };
const LENA: P = { name: "Lena /Probe/", sex: "F", birth: "1882" };
const FAM: F[] = [{ h: 1, w: 2, c: [3, 4], marr: "1878" }];
const RIGHT = [HANS, MARIA, OTTO, LENA];
const SOURCE = "Kirchenbuch Probstadt";

const WRONG: P[] = [
  { name: "Emil /Beispiel/", sex: "M", birth: "3 APR 1901", extra: ["1 OCCU Lehrer"] },
  { name: "Klara /Vorlage/", sex: "F", birth: "1904" },
  { name: "Ruth /Beispiel/", sex: "F", birth: "1930", extra: ["1 OCCU Ärztin"] },
  { name: "Uwe /Beispiel/", sex: "M", birth: "1933" },
];
const WRONG_SOURCE = "Standesamt Fernstadt";

describe.skipIf(Boolean(skipReason))("GEDCOM-Import: falscher Baum, neu nummerierte Datei", () => {
  const startedAt = new Date();
  const trees = new Set<string>();
  let mediaDir = "";
  let previousMediaDir: string | undefined;
  let admin: Scope;
  let n = 0;

  beforeAll(async () => {
    previousMediaDir = process.env.MEDIA_DIR;
    mediaDir = await mkdtemp(path.join(os.tmpdir(), "falscher-baum-test-"));
    process.env.MEDIA_DIR = mediaDir;
    admin = (await scopeForEmail("admin@example.test"))!;
  });

  afterAll(async () => {
    process.env.MEDIA_DIR = previousMediaDir;
    if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
    const batches = await prisma.importBatch.findMany({ where: { createdAt: { gte: startedAt }, fileName: { startsWith: "test-fb-" } }, select: { id: true } });
    const links = await prisma.importLink.findMany({ where: { sourceTreeId: { in: [...trees] } }, select: { personId: true, sourceId: true } });
    await prisma.person.deleteMany({ where: { id: { in: links.flatMap((l) => l.personId ?? []) } } });
    await prisma.source.deleteMany({ where: { id: { in: links.flatMap((l) => l.sourceId ?? []) } } });
    await prisma.importRawRecord.deleteMany({ where: { batchId: { in: batches.map((b) => b.id) } } });
    await prisma.importBatch.deleteMany({ where: { id: { in: batches.map((b) => b.id) } } });
    await prisma.auditLog.deleteMany({ where: { createdAt: { gte: startedAt }, userId: "mock-user-admin" } });
    await prisma.$disconnect();
  });

  async function preview(bytes: Buffer, choice: TreeChoice) {
    const plan = await startGedcomImport(admin, { fileName: `test-fb-${process.pid}-${++n}.ged`, bytes }, choice);
    trees.add(plan.sourceTreeId);
    return plan;
  }
  /** Erstimport in einen eigenen Baum; liefert Baum und Personen-IDs in Dateireihenfolge. */
  async function first(persons = RIGHT, families = FAM, source: string | undefined = SOURCE) {
    const plan = await preview(gedcom(persons, families, source), { mode: "new" });
    await applyGedcomImport(admin, plan.batchId, {});
    const links = await prisma.importLink.findMany({ where: { sourceTreeId: plan.sourceTreeId, entityType: "PERSON" } });
    const ids = persons.map((_, i) => links.find((l) => l.externalKey === `XREF:I${i + 1}`)!.personId!);
    return { tree: plan.sourceTreeId, choice: { mode: "existing", sourceTreeId: plan.sourceTreeId } as TreeChoice, ids };
  }
  /** Alles, was an den vorhandenen Personen hängt (ohne Verwaltungsspalten). */
  async function snapshot(ids: string[]) {
    const strip = (rows: object[]) => rows.map((r) => ({ ...r, updatedAt: undefined })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const citations = await prisma.citation.findMany({ where: { OR: [{ personId: { in: ids } }, { event: { personId: { in: ids } } }] } });
    return {
      persons: strip(await prisma.person.findMany({ where: { id: { in: ids } } })),
      events: strip(await prisma.event.findMany({ where: { personId: { in: ids } } })),
      names: strip(await prisma.personName.findMany({ where: { personId: { in: ids } } })),
      relationships: strip(await prisma.relationship.findMany({ where: { fromPersonId: { in: ids }, toPersonId: { in: ids } } })),
      citations: strip(citations),
      sources: strip(await prisma.source.findMany({ where: { id: { in: citations.map((c) => c.sourceId) } } })),
    };
  }

  it("falscher Baum: niemand wird überschrieben, deutliche Warnung, Ausführen nur nach Bestätigung", async () => {
    const t = await first();
    const before = await snapshot(t.ids);
    const plan = await preview(gedcom(WRONG, FAM, WRONG_SOURCE), t.choice);
    expect(plan.counts.persons).toMatchObject({ new: 4, changed: 0, edited: 0 });
    expect(plan.counts.events).toMatchObject({ changed: 0, edited: 0 });
    expect(plan.counts.relationships).toMatchObject({ changed: 0, edited: 0, unchanged: 0 });
    expect(plan.counts.sources).toMatchObject({ new: 1, changed: 0 });
    expect(plan.treeMismatch).toMatchObject({ checked: 4, mismatched: 4, warn: true });
    expect(plan.treeMismatch!.examples[0]).toMatchObject({ xref: "I1", file: "Emil Beispiel (*1901)", existing: "Hans Probe (*1850)" });
    // Bei der Warnung keine Einzelvorschläge: Es ist nicht jede Person ein Zweifelsfall, sondern der Baum.
    expect(plan.suggestions).toBe(0);

    await expect(applyGedcomImport(admin, plan.batchId, {})).rejects.toThrow(/passt vermutlich nicht/);
    await expect(checkGedcomDecisions(admin, plan.batchId, {})).rejects.toThrow(/passt vermutlich nicht/);
    expect(await snapshot(t.ids)).toEqual(before);

    const r = await applyGedcomImport(admin, plan.batchId, { confirmTreeMismatch: true });
    expect(r.counts.persons).toMatchObject({ created: 4, updated: 0 });
    expect(await snapshot(t.ids)).toEqual(before);

    // Beide Dateien werden danach jeweils an ihren eigenen Personen wiedererkannt.
    for (const bytes of [gedcom(WRONG, FAM, WRONG_SOURCE), gedcom(RIGHT, FAM, SOURCE)]) {
      const again = await preview(bytes, t.choice);
      expect(again.treeMismatch).toMatchObject({ mismatched: 0, warn: false });
      for (const c of Object.values(again.counts)) expect(c.new + c.changed + c.edited + c.invalid).toBe(0);
    }
  });

  it("neu nummerierte Datei (eine Person vorn eingefügt): niemand wird überschrieben", async () => {
    const t = await first();
    const before = await snapshot(t.ids);
    const added: P = { name: "Georg /Probe/", sex: "M", birth: "1820" };
    const plan = await preview(gedcom([added, ...RIGHT], [{ h: 2, w: 3, c: [4, 5], marr: "1878" }], SOURCE), t.choice);
    expect(plan.counts.persons).toMatchObject({ changed: 0, edited: 0, new: 5 });
    expect(plan.treeMismatch).toMatchObject({ checked: 4, mismatched: 4, warn: true });
    await applyGedcomImport(admin, plan.batchId, { confirmTreeMismatch: true });
    expect((await snapshot(t.ids)).persons).toEqual(before.persons);
    expect((await snapshot(t.ids)).events).toEqual(before.events);
  });

  it("Geschwister rücken nach (gleicher Nachname, ein Jahr Abstand, erster Vorname gleich): keine Zuordnung", async () => {
    const twins: P[] = [
      { name: "Anna Maria /Probe/", sex: "F", birth: "1850" },
      { name: "Anna Katharina /Probe/", sex: "F", birth: "1851" },
      { name: "Hans /Probe/", sex: "M", birth: "1853" },
      // Kind mit dem Namen des früh gestorbenen Bruders
      { name: "Hans /Probe/", sex: "M", birth: "1859" },
    ];
    const t = await first(twins, [], undefined);
    const plan = await preview(gedcom([twins[1], twins[0], twins[3]], [], undefined), t.choice);
    expect(plan.counts.persons).toMatchObject({ changed: 0, new: 3 });
  });

  it("richtiger Baum mit echten Änderungen: weiter Aktualisierung, kein Fehlalarm", async () => {
    const unknown: P = { name: "/Probe/", sex: "F" };
    const t = await first([...RIGHT, unknown], FAM);
    // Lena in der App umbenannt: Die Datei führt weiter den alten Namen.
    await updatePerson(admin, t.ids[3], { givenName: "Magdalena", familyName: "Neumann" });
    const plan = await preview(
      gedcom(
        [
          HANS,
          { ...MARIA, name: "Maria /Probe/" }, // Heirat, ohne Geburtsnamen in der Datei
          { ...OTTO, name: "Otto Karl /Prohbe/" }, // weiterer Vorname, andere Schreibweise
          LENA,
          { name: "Dora /Probe/", sex: "F", birth: "1884" }, // „N.N.“ inzwischen bekannt
        ],
        FAM,
        "Taufbuch Probstadt, 2. Band",
      ),
      t.choice,
    );
    expect(plan.treeMismatch).toMatchObject({ checked: 5, mismatched: 0, warn: false, examples: [] });
    expect(plan.counts.persons).toMatchObject({ new: 0, changed: 3, edited: 1, missing: 0 });
    expect(plan.counts.sources).toMatchObject({ changed: 1, new: 0 });
    await applyGedcomImport(admin, plan.batchId, {});
    const names = await prisma.person.findMany({ where: { id: { in: t.ids } }, select: { id: true, givenName: true, familyName: true } });
    const of = (i: number) => names.find((p) => p.id === t.ids[i]);
    expect(of(1)).toMatchObject({ givenName: "Maria", familyName: "Probe" });
    expect(of(2)).toMatchObject({ givenName: "Otto Karl", familyName: "Prohbe" });
    expect(of(3)).toMatchObject({ givenName: "Magdalena", familyName: "Neumann" });
    expect(of(4)).toMatchObject({ givenName: "Dora" });
  });

  it("Geburtsjahr weit berichtigt: gilt, wenn der Partner derselbe ist — sonst Zweifelsfall", async () => {
    const t = await first();
    const plan = await preview(gedcom([{ ...HANS, birth: "12 MAR 1859" }, MARIA, { ...OTTO, birth: "1889" }, LENA], FAM, SOURCE), t.choice);
    expect(plan.counts.persons).toMatchObject({ changed: 1, new: 1, unchanged: 2 });
    expect(plan.treeMismatch!.examples).toEqual([{ xref: "I3", file: "Otto Probe (*1889)", existing: "Otto Probe (*1880)" }]);
  });

  it("einzelner unpassender Treffer: neu mit Vorschlag, ohne Bestätigung; auf Wunsch verknüpft statt überschrieben", async () => {
    const t = await first();
    const before = await snapshot(t.ids);
    const file = gedcom([HANS, MARIA, { name: "Bertold /Fremd/", sex: "M", birth: "1911", extra: ["1 OCCU Müller"] }, LENA], FAM, SOURCE);
    const plan = await preview(file, t.choice);
    expect(plan.treeMismatch).toMatchObject({ checked: 4, mismatched: 1, warn: false });
    expect(plan.counts.persons).toMatchObject({ new: 1, changed: 0, unchanged: 3 });
    const item = (await listGedcomPlanItems(admin, plan.batchId, { kind: "persons", group: "new" })).items[0];
    expect(item.reason).toMatch(/Otto Probe/);
    expect(item.suggestions).toHaveLength(1);
    expect(item.suggestions![0]).toMatchObject({ personId: t.ids[2], cls: "low" });
    expect(plan.links.persons.low).toBe(1);

    const r = await applyGedcomImport(admin, plan.batchId, {});
    expect(r.counts.persons).toMatchObject({ created: 1, updated: 0 });
    const after = await snapshot(t.ids);
    expect(after.persons).toEqual(before.persons);
    expect(after.events).toEqual(before.events);

    // Zweiter Baum: dieselbe Lage, der Administrator verknüpft ausdrücklich.
    const u = await first();
    const p2 = await preview(file, u.choice);
    const r2 = await applyGedcomImport(admin, p2.batchId, { suggestions: { "XREF:I3": { personId: u.ids[2] } } });
    expect(r2.counts.persons).toMatchObject({ linked: 1, created: 0 });
    const otto = (await prisma.person.findUnique({ where: { id: u.ids[2] } }))!;
    expect(otto).toMatchObject({ givenName: "Otto", familyName: "Probe" });
  });

  it("ein vorgemerkter fehlender Eintrag wird nicht gelöscht, wenn er zugleich verknüpft wird", async () => {
    const t = await first();
    const plan = await preview(gedcom([HANS, MARIA, { name: "Bertold /Fremd/", sex: "M", birth: "1911" }, LENA], FAM, SOURCE), t.choice);
    const missing = (await listGedcomPlanItems(admin, plan.batchId, { kind: "persons", group: "missing" })).items;
    expect(missing.map((m) => m.appId)).toEqual([t.ids[2]]);
    const r = await applyGedcomImport(admin, plan.batchId, { suggestions: { "XREF:I3": { personId: t.ids[2] } }, missing: { delete: [missing[0].ref] } });
    expect(r.deleted).toEqual([]);
    expect(await prisma.person.findUnique({ where: { id: t.ids[2] } })).not.toBeNull();
  });
});
