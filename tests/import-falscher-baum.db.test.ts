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
import { scopeForEmail, updateEvent, updatePerson } from "@/lib/services";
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
  /** Alle Zweifelsfälle als „andere Person“ entschieden. */
  const allOther = (plan: { doubtful?: Record<string, string[]> }) => plan.doubtful ?? {};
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
    // Das Kästchen hebt nur die Sperre des Baums auf; die Fälle bleiben offen.
    await expect(applyGedcomImport(admin, plan.batchId, { confirmTreeMismatch: true })).rejects.toThrow(/Noch nicht entschieden/);
    await expect(checkGedcomDecisions(admin, plan.batchId, { confirmTreeMismatch: true })).rejects.toThrow(/Noch nicht entschieden/);
    // … und umgekehrt ersetzen die Entscheidungen das Kästchen nicht.
    await expect(applyGedcomImport(admin, plan.batchId, { different: allOther(plan) })).rejects.toThrow(/passt vermutlich nicht/);
    expect(await snapshot(t.ids)).toEqual(before);

    const r = await applyGedcomImport(admin, plan.batchId, { confirmTreeMismatch: true, different: allOther(plan) });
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
    await applyGedcomImport(admin, plan.batchId, { confirmTreeMismatch: true, different: allOther(plan) });
    expect((await snapshot(t.ids)).persons).toEqual(before.persons);
    expect((await snapshot(t.ids)).events).toEqual(before.events);
  });

  it("neu nummeriert: ein Zweifelsfall ist auch mit der richtigen vorhandenen Person (Vorschlag) entschieden", async () => {
    // Eigener Nachname: „Hans Probe“ gibt es aus den anderen Tests in mehreren Bäumen.
    const own = RIGHT.map((p) => ({ ...p, name: p.name.replace("/Probe/", "/Nachrueck/") }));
    const t = await first(own);
    const added: P = { name: "Georg /Nachrueck/", sex: "M", birth: "1820" };
    const plan = await preview(gedcom([added, ...own], [{ h: 2, w: 3, c: [4, 5], marr: "1878" }], SOURCE), t.choice);
    expect(plan.doubtfulSuggested).toBeGreaterThan(0);
    const hans = (await listGedcomPlanItems(admin, plan.batchId, { doubtful: true })).items.find((i) => i.ref === "XREF:I2")!;
    expect(hans.doubtful!.holders.map((h) => h.personId)).toEqual([t.ids[1]]);
    expect(hans.suggestions?.[0].personId).toBe(t.ids[0]);
    const { [hans.ref]: _hans, ...different } = allOther(plan);
    const r = await applyGedcomImport(admin, plan.batchId, { confirmTreeMismatch: true, different, suggestions: { [hans.ref]: { personId: t.ids[0] } } });
    expect(r.counts.persons).toMatchObject({ linked: 1, created: 4, updated: 0 });
    expect((await prisma.person.findUnique({ where: { id: t.ids[1] } }))?.givenName).toBe("Maria");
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

  const BERTOLD: P = { name: "Bertold /Fremd/", sex: "M", birth: "1911", extra: ["1 OCCU Müller"] };
  const EMMA: P = { name: "Emma /Anders/", sex: "F", birth: "1920" };
  const REF = "XREF:I3";
  const one = () => gedcom([HANS, MARIA, BERTOLD, LENA], FAM, SOURCE);
  const conflict = (e: unknown) => e as { code: string; message: string; details?: { undecided?: number; linkIssues?: { ref: string; reason: string }[] } };
  const failure = (p: Promise<unknown>) => p.then(() => { throw new Error("nicht abgelehnt"); }, conflict);

  it("ein Zweifelsfall: steht mit beiden Seiten in der Vorschau, ohne Entscheidung wird nichts importiert", async () => {
    const t = await first();
    const before = await snapshot(t.ids);
    const plan = await preview(one(), t.choice);
    expect(plan.treeMismatch).toMatchObject({ checked: 4, mismatched: 1, warn: false });
    expect(plan.counts.persons).toMatchObject({ new: 1, changed: 0, unchanged: 3 });
    expect(plan.doubtful).toEqual({ [REF]: [t.ids[2]] });
    const { items, total } = await listGedcomPlanItems(admin, plan.batchId, { doubtful: true });
    expect(total).toBe(1);
    expect(items[0].reason).toMatch(/Otto Probe/);
    expect(items[0].doubtful).toEqual({
      xref: "I3",
      file: { name: "Bertold Fremd", birthName: null, lifeSpan: "* 1911", gender: "MALE" },
      holders: [{ personId: t.ids[2], name: "Otto Probe", birthName: null, lifeSpan: "* 1880", gender: "MALE", differs: ["name", "lifeSpan"], taken: false }],
    });
    // Keine doppelte Frage: Das Paar steht nicht zusätzlich in den Vorschlägen.
    expect(items[0].suggestions ?? []).toEqual([]);
    expect(plan.links.persons.low).toBe(0);

    for (const run of [applyGedcomImport, checkGedcomDecisions]) {
      const e = await failure(run(admin, plan.batchId, {}));
      expect(e.code).toBe("CONFLICT");
      expect(e.message).toMatch(/Noch nicht entschieden: „Bertold Fremd.*“/);
      expect(e.details?.undecided).toBe(1);
    }
    expect(await snapshot(t.ids)).toEqual(before);
    expect(await prisma.importLink.count({ where: { sourceTreeId: t.tree, entityType: "PERSON" } })).toBe(4);
  });

  it("„andere Person“: neu angelegt, die vorhandene unberührt und als fehlend vermerkt; danach keine Frage mehr", async () => {
    const t = await first();
    const before = await snapshot(t.ids);
    const plan = await preview(one(), t.choice);
    const r = await applyGedcomImport(admin, plan.batchId, { different: allOther(plan) });
    expect(r.counts.persons).toMatchObject({ created: 1, updated: 0 });
    expect(r.markedMissing).toBeGreaterThan(0);
    const after = await snapshot(t.ids);
    expect(after.persons).toEqual(before.persons);
    expect(after.events).toEqual(before.events);
    const again = await preview(one(), t.choice);
    expect(again.doubtful).toEqual({});
    expect(again.counts.persons).toMatchObject({ new: 0, changed: 0, edited: 0 });

    // Jetzt stehen zwei Personen unter der Nummer; passt eine dritte zu keiner, stehen beide zur Wahl.
    const third = await preview(gedcom([HANS, MARIA, EMMA, LENA], FAM, SOURCE), t.choice);
    expect(third.doubtful![REF]).toHaveLength(2);
    expect(third.doubtful![REF]).toContain(t.ids[2]);
    // Wer nur eine der beiden gesehen hat, hat den Fall nicht entschieden.
    const e = await failure(applyGedcomImport(admin, third.batchId, { different: { [REF]: [t.ids[2]] } }));
    expect(e.details?.linkIssues?.[0].reason).toMatch(/steht jetzt jemand anderes/);
  });

  it("„dieselbe Person“: genau diese wird ergänzt, keine neue angelegt; danach keine Frage mehr", async () => {
    const t = await first();
    const before = await snapshot(t.ids);
    const plan = await preview(one(), t.choice);
    const r = await applyGedcomImport(admin, plan.batchId, { suggestions: { [REF]: { personId: t.ids[2] } } });
    expect(r.counts.persons).toMatchObject({ linked: 1, created: 0, updated: 0 });
    expect(await prisma.importLink.count({ where: { sourceTreeId: t.tree, entityType: "PERSON", personId: { notIn: t.ids } } })).toBe(0);
    const after = await snapshot(t.ids);
    const others = (x: object) => (x as { id: string }).id !== t.ids[2];
    expect(after.persons.filter(others)).toEqual(before.persons.filter(others));
    expect(await prisma.person.findUnique({ where: { id: t.ids[2] } })).toMatchObject({ givenName: "Otto", familyName: "Probe" });
    const jobs = (x: { events: object[] }) => (x.events as { personId: string; type: string; value: string | null }[]).filter((e) => e.personId === t.ids[2] && e.type === "OCCUPATION").map((e) => e.value).sort();
    // Name und Lebensdaten bleiben; ihr früher importiertes Ereignis folgt der Datei wie bei jeder wiedererkannten Person.
    expect([jobs(before), jobs(after)]).toEqual([["Bauer"], ["Müller"]]);
    expect(after.names).toHaveLength(before.names.length + 1);
    const again = await preview(one(), t.choice);
    expect(again.doubtful).toEqual({});
    expect(again.counts.persons).toMatchObject({ new: 0, changed: 0 });
  });

  it("„dieselbe Person“: ein in der App geändertes Ereignis bleibt", async () => {
    const t = await first();
    const job = await prisma.event.findFirstOrThrow({ where: { personId: t.ids[2], type: "OCCUPATION" } });
    await updateEvent(admin, job.id, { value: "Großbauer" });
    const plan = await preview(one(), t.choice);
    await applyGedcomImport(admin, plan.batchId, { suggestions: { [REF]: { personId: t.ids[2] } } });
    expect(await prisma.event.findUnique({ where: { id: job.id } })).toMatchObject({ value: "Großbauer" });
  });

  it("gemischte Entscheidungen: jede gilt nur für ihre Person", async () => {
    // Zwei von zwölf: unter der Schwelle der Baum-Warnung.
    const more = Array.from({ length: 8 }, (_, i): P => ({ name: `Person${"abcdefgh"[i]} /Weitere${"abcdefgh"[i]}/`, sex: "M", birth: String(1700 + i * 10) }));
    const t = await first([...RIGHT, ...more]);
    const plan = await preview(gedcom([HANS, MARIA, BERTOLD, EMMA, ...more], FAM, SOURCE), t.choice);
    expect(plan.treeMismatch).toMatchObject({ mismatched: 2, warn: false });
    const same = { "XREF:I4": { personId: t.ids[3] } };
    // Eine von zweien genügt nicht.
    const e = await failure(applyGedcomImport(admin, plan.batchId, { suggestions: same }));
    expect(e.details?.undecided).toBe(1);
    const r = await applyGedcomImport(admin, plan.batchId, { suggestions: same, different: { [REF]: [t.ids[2]] } });
    expect(r.counts.persons).toMatchObject({ linked: 1, created: 1 });
    const links = await prisma.importLink.findMany({ where: { sourceTreeId: t.tree, entityType: "PERSON", externalKey: { in: [REF, "XREF:I4"] } } });
    expect(links.filter((l) => l.externalKey === "XREF:I4").map((l) => l.personId)).toEqual([t.ids[3]]);
    const third = links.filter((l) => l.externalKey === REF).map((l) => l.personId);
    expect(third).toHaveLength(2);
    expect(third).toContain(t.ids[2]);
  });

  it("der Server nimmt nur Entscheidungen zu echten Zweifelsfällen an", async () => {
    const t = await first();
    const before = await snapshot(t.ids);
    const plan = await preview(one(), t.choice);
    const bad: [object, RegExp][] = [
      // kein Zweifelsfall: Hans ist eindeutig wiedererkannt
      [{ different: { ...allOther(plan), "XREF:I1": [t.ids[0]] } }, /kein Zweifelsfall/],
      [{ different: allOther(plan), suggestions: { "XREF:I1": { personId: t.ids[0] } } }, /nicht vorgeschlagen/],
      // fremde Person statt der unter der Nummer
      [{ different: { [REF]: [t.ids[0]] } }, /steht jetzt jemand anderes/],
      [{ suggestions: { [REF]: { personId: t.ids[0] } } }, /nicht vorgeschlagen/],
      [{ suggestions: { [REF]: { personId: "gibt-es-nicht" } } }, /nicht vorgeschlagen/],
    ];
    for (const [decisions, reason] of bad) {
      const e = await failure(applyGedcomImport(admin, plan.batchId, decisions));
      expect(e.code).toBe("CONFLICT");
      expect(e.details?.linkIssues?.map((i) => i.reason).join()).toMatch(reason);
    }
    const both = await failure(applyGedcomImport(admin, plan.batchId, { different: allOther(plan), suggestions: { [REF]: { personId: t.ids[2] } } }));
    expect(both.code).toBe("VALIDATION");
    expect(await snapshot(t.ids)).toEqual(before);
  });

  it("die Zweifelsfälle werden beim Ausführen neu berechnet", async () => {
    const t = await first();
    // Nach der Vorschau geändert: gezeigte Person sieht anders aus als entschieden.
    const plan = await preview(one(), t.choice);
    await updatePerson(admin, t.ids[2], { givenName: "Ottokar" });
    const changed = await failure(applyGedcomImport(admin, plan.batchId, { suggestions: { [REF]: { personId: t.ids[2] } } }));
    expect(changed.details?.linkIssues?.[0].reason).toMatch(/seit der Vorschau geändert/);
    // Inzwischen passend: „neu anlegen“ gilt nicht mehr, die Person würde sonst aktualisiert.
    await updatePerson(admin, t.ids[2], { givenName: "Bertold", familyName: "Fremd", birthDate: "1911" });
    const fits = await failure(applyGedcomImport(admin, plan.batchId, { different: allOther(plan) }));
    expect(fits.details?.linkIssues?.[0].reason).toMatch(/kein Zweifelsfall/);
    // Erst nach der Vorschau zum Zweifelsfall geworden: ohne Entscheidung kein Import.
    const u = await first([HANS]);
    const p2 = await preview(gedcom([HANS], []), u.choice);
    expect(p2.doubtful).toEqual({});
    await prisma.importRawRecord.deleteMany({ where: { personId: u.ids[0] } });
    await updatePerson(admin, u.ids[0], { givenName: "Kunigunde", familyName: "Ganzanders", gender: "FEMALE" });
    const late = await failure(applyGedcomImport(admin, p2.batchId, {}));
    expect(late.details?.undecided).toBe(1);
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
