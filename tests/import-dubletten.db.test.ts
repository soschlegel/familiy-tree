/**
 * Zweiter GEDCOM-Import mit Personen, die es schon gibt (verknüpft über die
 * Vorschläge der Vorschau bzw. Rundreise App → fremdes Programm → App):
 * exakt gleiche Ereignisse, Quellen und Belege werden wiederverwendet statt
 * doppelt angelegt, beide Herkünfte bleiben; Ähnliches bleibt getrennt
 * (lib/import-equality.ts, reuseEqualSubRecords in gedcom-import.ts).
 * Dazu die Admin-Aktion „Doppelte Einträge zusammenlegen“
 * (lib/services/import-cleanup.ts) für Altfälle. Erfundene Namen und Orte;
 * räumt auf.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import { mockDbSkipReason } from "./db-ready";
import type { Scope } from "@/lib/scope";
import { scopeForEmail } from "@/lib/services";
import { applyGedcomImport, getGedcomPlan, listGedcomPlanItems, startGedcomImport } from "@/lib/services/gedcom-import";
import { buildGedcomExport } from "@/lib/services/gedcom-export";
import { parseExportRequest } from "@/lib/services/export-selection";
import { isPersonSelection, personSelectionParams } from "@/lib/export-selection";
import { DEFAULT_LINEAGE_OPTIONS } from "@/lib/export-lineage";
import { placeKey } from "@/lib/places/normalize";
import { EVENT_TYPE_LABEL } from "@/lib/events";
import { importFingerprint } from "@/lib/import-fingerprint";
import { applyDuplicateCleanup, previewDuplicateCleanup } from "@/lib/services/import-cleanup";
import { whileBlocked } from "./advisory-lock";
import { newTreeIds, randomSurname, type TreeIds } from "./merge-fixtures";

const skipReason = await mockDbSkipReason();

type Variant = {
  /** Ortstext der Beerdigung. */
  place: string;
  /** Datum der Beerdigung (GEDCOM). */
  burialDate?: string;
  /** Beschreibung als Text der Ereigniszeile statt als NOTE. */
  descriptionOnLine?: boolean;
  /** Beleg der Partnerschaft an der Familie statt an der Heirat. */
  familyCitation?: boolean;
  sourceXref?: string;
};

/** Erna ⚭ Karl; Beerdigung mit Beschreibung, eine Grabstein-Quelle mit Belegen an Tod, Beerdigung und Heirat. */
function file(ids: TreeIds, sn: string, v: Variant): string {
  const s = v.sourceXref ?? "S1";
  const lines = [
    "0 HEAD",
    "1 GEDC",
    "2 VERS 5.5.1",
    "1 CHAR UTF-8",
    "1 SOUR MYHERITAGE",
    "2 NAME MyHeritage Family Tree Builder",
    `1 _PROJECT_GUID ${ids.guid}`,
    "0 @I1@ INDI",
    `1 _UID ${ids.uid}I1`,
    `1 NAME Erna /${sn}/`,
    "1 SEX F",
    "1 BIRT",
    "2 DATE 3 MAY 1855",
    "1 DEAT",
    "2 DATE 2 FEB 1920",
    `2 SOUR @${s}@`,
    "3 PAGE Reihe 4",
    v.descriptionOnLine ? "1 BURI Auf dem Waldfriedhof beigesetzt" : "1 BURI",
    `2 DATE ${v.burialDate ?? "AFT 4 FEB 1920"}`,
    `2 PLAC ${v.place}`,
    ...(v.descriptionOnLine ? [] : ["2 NOTE Auf dem Waldfriedhof beigesetzt"]),
    `2 SOUR @${s}@`,
    "3 PAGE Reihe 4",
    "1 FAMS @F1@",
    "0 @I2@ INDI",
    `1 _UID ${ids.uid}I2`,
    `1 NAME Karl /${sn}/`,
    "1 SEX M",
    "1 BIRT",
    "2 DATE 12 MAR 1850",
    "1 DEAT",
    "2 DATE 1 JUN 1910",
    "1 FAMS @F1@",
    "0 @F1@ FAM",
    `1 _UID ${ids.uid}F1`,
    "1 HUSB @I2@",
    "1 WIFE @I1@",
    "1 MARR",
    "2 DATE 1878",
    ...(v.familyCitation ? [`1 SOUR @${s}@`, "2 PAGE Reihe 4"] : [`2 SOUR @${s}@`, "3 PAGE Reihe 4"]),
    `0 @${s}@ SOUR`,
    `1 TITL Grabstein ${sn} auf dem Waldfriedhof`,
    "0 TRLR",
    "",
  ];
  return lines.join("\r\n");
}

/**
 * Wie ein fremdes Programm eine Datei umformt: neue Xrefs, eigener Kopf
 * (anderer Quell-Baum), Notiz „Originaltext“ am Ort verloren, Notiz eines
 * Ereignisses in die Ereigniszeile gezogen.
 */
function foreignProgram(text: string, guid: string): string {
  const xrefs = new Map<string, string>();
  const rename = (x: string) => {
    if (!xrefs.has(x)) xrefs.set(x, `@X${xrefs.size + 100}@`);
    return xrefs.get(x)!;
  };
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    if (/^1 _PROJECT_GUID /.test(l) || /^1 _UID /.test(l)) continue;
    if (/^\d NOTE Originaltext: /.test(l)) continue;
    // „1 BURI“ + „2 NOTE text“ → „1 BURI text“
    if (/^1 BURI\s*$/.test(l)) {
      const j = lines.findIndex((x, k) => k > i && /^2 NOTE /.test(x));
      const end = lines.findIndex((x, k) => k > i && /^1 /.test(x));
      if (j > i && (end < 0 || j < end)) {
        l = `1 BURI ${lines[j].slice("2 NOTE ".length)}`;
        lines.splice(j, 1);
      }
    }
    out.push(l.replace(/@[^@\s]+@/g, (x) => rename(x)));
    if (l === "0 HEAD") out.push(`1 _PROJECT_GUID ${guid}`);
  }
  return out.join("\r\n");
}

describe.skipIf(Boolean(skipReason))("Zweiter Import an vorhandenen Personen (Testdatenbank)", () => {
  const trees: string[] = [];
  const placeKeys: string[] = [];
  const startedAt = new Date();
  let admin: Scope;
  let mediaDir = "";
  let previousMediaDir: string | undefined;

  beforeAll(async () => {
    previousMediaDir = process.env.MEDIA_DIR;
    mediaDir = await mkdtemp(path.join(os.tmpdir(), "importdubletten-test-"));
    process.env.MEDIA_DIR = mediaDir;
    admin = (await scopeForEmail("admin@example.test"))!;
  });

  afterAll(async () => {
    process.env.MEDIA_DIR = previousMediaDir;
    if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
    if (skipReason) return;
    const batches = await prisma.importBatch.findMany({ where: { createdAt: { gte: startedAt }, fileName: { startsWith: "test-dubletten-" } }, select: { id: true, sourceTreeId: true } });
    const allTrees = [...new Set([...trees, ...batches.map((b) => b.sourceTreeId).filter((x): x is string => Boolean(x))])];
    const links = await prisma.importLink.findMany({ where: { sourceTreeId: { in: allTrees } }, select: { personId: true, sourceId: true } });
    await prisma.person.deleteMany({ where: { id: { in: links.map((l) => l.personId).filter((x): x is string => Boolean(x)) } } });
    await prisma.source.deleteMany({ where: { id: { in: links.map((l) => l.sourceId).filter((x): x is string => Boolean(x)) } } });
    await prisma.importRawRecord.deleteMany({ where: { batchId: { in: batches.map((x) => x.id) } } });
    await prisma.externalId.deleteMany({ where: { batchId: { in: batches.map((x) => x.id) } } });
    await prisma.importBatch.deleteMany({ where: { id: { in: batches.map((x) => x.id) } } });
    await prisma.place.deleteMany({ where: { key: { in: placeKeys } } });
    const sets = await prisma.auditLog.findMany({ where: { createdAt: { gte: startedAt }, userId: "mock-user-admin", changeSetId: { not: null } }, select: { changeSetId: true } });
    await prisma.auditLog.deleteMany({ where: { createdAt: { gte: startedAt }, userId: "mock-user-admin" } });
    await prisma.changeSet.deleteMany({ where: { id: { in: sets.map((s) => s.changeSetId!) } } });
    await prisma.$disconnect();
  });

  /** Ortstext einer erfundenen Ortskennung zuordnen (wie „Orte zuordnen“). */
  async function assign(text: string, ref: string, label?: string) {
    placeKeys.push(placeKey(text));
    await prisma.place.create({
      data: { key: placeKey(text), text, source: "MANUAL", gazetteerId: ref, latitude: 52.1, longitude: 10.2, precision: "PLACE", label: label ?? text },
    });
  }

  async function importText(name: string, text: string, link?: (given: string) => string | undefined) {
    const plan = await startGedcomImport(admin, { fileName: `test-dubletten-${name}.ged`, bytes: Buffer.from(text, "utf8") });
    trees.push(plan.sourceTreeId);
    const items = (await listGedcomPlanItems(admin, plan.batchId, { kind: "persons", group: "new", limit: 50 })).items;
    const suggestions: Record<string, { personId: string }> = {};
    for (const i of items) {
      const target = link?.(i.label.split(" ")[0]);
      if (target) suggestions[i.ref] = { personId: target };
    }
    const result = await applyGedcomImport(admin, plan.batchId, { suggestions });
    return { plan, result, tree: plan.sourceTreeId };
  }

  async function importFirst(sn: string, v: Variant) {
    const ids = newTreeIds();
    const { tree } = await importText(`A-${sn}`, file(ids, sn, v));
    const uid = async (k: string) => (await prisma.externalId.findFirstOrThrow({ where: { system: "UID", value: `${ids.uid}${k}`, personId: { not: null } } })).personId!;
    return { tree, erna: await uid("I1"), karl: await uid("I2") };
  }

  /** Zweite Datei (anderer Baum), Erna und Karl mit den vorhandenen verknüpft. */
  const importSecondLinked = (sn: string, v: Variant, a: { erna: string; karl: string }, text?: string) =>
    importText(`B-${sn}`, text ?? file(newTreeIds(), sn, v), (given) => (given === "Erna" ? a.erna : given === "Karl" ? a.karl : undefined));

  async function state(a: { erna: string; karl: string }) {
    const rel = await prisma.relationship.findFirstOrThrow({ where: { type: "PARTNER_OF", OR: [{ fromPersonId: a.karl, toPersonId: a.erna }, { fromPersonId: a.erna, toPersonId: a.karl }] } });
    const burials = await prisma.event.findMany({ where: { personId: a.erna, type: "BURIAL" }, include: { importLinks: true } });
    const citations = await prisma.citation.findMany({ where: { OR: [{ personId: a.erna }, { relationshipId: rel.id }] }, include: { importLinks: true } });
    const sources = await prisma.source.findMany({ where: { id: { in: [...new Set(citations.map((c) => c.sourceId))] } }, include: { importLinks: true } });
    return { rel, burials, citations, sources };
  }

  it("gleicher Inhalt: Beerdigung, Quelle und Belege nicht doppelt, beide Herkünfte, Zähler „wiederverwendet“", async () => {
    const sn = randomSurname();
    const a = await importFirst(sn, { place: "Probstadt, Landschaft" });
    const b = await importSecondLinked(sn, { place: "Probstadt, Landschaft", sourceXref: "S7" }, a);
    const s = await state(a);
    expect(s.burials).toHaveLength(1);
    expect(s.sources).toHaveLength(1);
    expect(s.citations).toHaveLength(3);
    // Beide Herkünfte am wiederverwendeten Eintrag.
    expect(s.burials[0].importLinks.map((l) => l.sourceTreeId).sort()).toEqual([a.tree, b.tree].sort());
    expect(s.sources[0].importLinks.map((l) => l.sourceTreeId).sort()).toEqual([a.tree, b.tree].sort());
    for (const c of s.citations) expect(c.importLinks.map((l) => l.sourceTreeId).sort()).toEqual([a.tree, b.tree].sort());
    expect(b.result.counts.events.reused).toBe(1);
    expect(b.result.counts.sources.reused).toBe(1);
    expect(b.result.counts.citations.reused).toBe(3);
    expect(b.result.counts.events.created).toBe(0);
  });

  it("Zeilentext statt Notiz, Beleg an der Familie, Ortstexte mit derselben Ortskennung: nichts doppelt", async () => {
    const sn = randomSurname();
    await assign(`Probstadt ${sn}, Landschaft`, `test-${sn}`);
    await assign(`Probstadt ${sn}, Kreis, Land`, `test-${sn}`);
    const a = await importFirst(sn, { place: `Probstadt ${sn}, Landschaft` });
    await importSecondLinked(sn, { place: `Probstadt ${sn}, Kreis, Land`, descriptionOnLine: true, familyCitation: true, sourceXref: "S7" }, a);
    const s = await state(a);
    expect(s.burials).toHaveLength(1);
    // Beschreibung liegt in den Notizen, nicht im Wert.
    expect(s.burials[0]).toMatchObject({ value: null, notes: "Auf dem Waldfriedhof beigesetzt", place: `Probstadt ${sn}, Landschaft` });
    expect(s.sources).toHaveLength(1);
    expect(s.citations).toHaveLength(3);
    expect(s.citations.find((c) => c.relationshipId && !c.eventId)?.fact).toBe("PARTNERSHIP");
  });

  it("nur ein Ort zugeordnet oder nur andere Datumsschärfe: getrennt lassen", async () => {
    const sn = randomSurname();
    await assign(`Probstadt ${sn}, Landschaft`, `test-${sn}`);
    const a = await importFirst(sn, { place: `Probstadt ${sn}, Landschaft` });
    await importSecondLinked(sn, { place: `Probstadt ${sn}, Kreis, Land`, sourceXref: "S7" }, a);
    expect((await state(a)).burials).toHaveLength(2);

    const sn2 = randomSurname();
    const a2 = await importFirst(sn2, { place: "Probstadt, Landschaft" });
    await importSecondLinked(sn2, { place: "Probstadt, Landschaft", burialDate: "1920", sourceXref: "S7" }, a2);
    const s2 = await state(a2);
    expect(s2.burials).toHaveLength(2);
    // Die Quelle ist trotzdem dieselbe; Belege zur getrennten Beerdigung kommen neu dazu.
    expect(s2.sources).toHaveLength(1);
  });

  it("gleicher Titel in einer anderen Familie verschmilzt nicht", async () => {
    const sn = randomSurname();
    await importFirst(sn, { place: "Probstadt, Landschaft" });
    // Andere Personen (nicht verknüpft), gleicher Quellentitel.
    const other = await importFirst(sn, { place: "Probstadt, Landschaft" });
    const s = await state(other);
    const all = await prisma.source.count({ where: { title: `Grabstein ${sn} auf dem Waldfriedhof` } });
    expect(all).toBe(2);
    expect(s.sources).toHaveLength(1);
  });

  it("Vorschau: erneuter Import desselben Baums mit umnummerierter Beerdigung findet sie wieder statt „neu“ + „fehlt“", async () => {
    const sn = randomSurname();
    const ids = newTreeIds();
    const first = file(ids, sn, { place: "Probstadt, Landschaft" });
    await importText(`A-${sn}`, first);
    // Neue _UID am Ereignis → neuer Schlüssel, Inhalt gleich.
    const second = first.replace("1 BURI\r\n", `1 BURI\r\n2 _UID ${ids.uid}EV1\r\n`);
    const plan = await startGedcomImport(admin, { fileName: `test-dubletten-A2-${sn}.ged`, bytes: Buffer.from(second, "utf8") });
    const summary = await getGedcomPlan(admin, plan.batchId);
    expect(summary.counts.events.new).toBe(0);
    expect(summary.counts.events.missing).toBe(0);
    expect(summary.reused?.events).toBe(1);
  });

  it("Rundreise: eigener Export → fremdes Programm → Import mit Verknüpfung bringt nichts doppelt", async () => {
    const sn = randomSurname();
    // Der Export schreibt für den zugeordneten Ort die heutige Form mit „Originaltext“.
    await assign(`Probstadt ${sn}, Landschaft`, `test-${sn}`, `Probstadt ${sn}, Kreis, Land`);
    const a = await importFirst(sn, { place: `Probstadt ${sn}, Landschaft`, familyCitation: false });
    const before = await state(a);
    const sel = await parseExportRequest(admin, new URLSearchParams(personSelectionParams(a.erna, { ...DEFAULT_LINEAGE_OPTIONS, partners: true })));
    if (!isPersonSelection(sel)) throw new Error("keine Personenauswahl");
    const exported = await buildGedcomExport(admin, { selection: sel });
    expect(exported.text).toContain(`PLAC Probstadt ${sn}, Kreis, Land`);
    expect(exported.text).toContain("Originaltext:");

    // a) Reiner Rundlauf ohne fremdes Programm.
    await importSecondLinked(sn, {} as Variant, a, exported.text);
    let s = await state(a);
    expect(s.burials).toHaveLength(before.burials.length);
    expect(s.sources).toHaveLength(before.sources.length);
    expect(s.citations).toHaveLength(before.citations.length);

    // b) Über ein fremdes Programm (Ortsnotiz verloren, Notiz in der Zeile, neue Xrefs).
    await importSecondLinked(sn, {} as Variant, a, foreignProgram(exported.text, newTreeIds().guid));
    s = await state(a);
    expect(s.burials).toHaveLength(1);
    expect(s.burials[0].notes).toBe("Auf dem Waldfriedhof beigesetzt");
    expect(s.sources).toHaveLength(1);
    expect(s.citations).toHaveLength(3);
  });

  it("Admin-Aktion: Altfälle (Ortstext, value/notes, PARTNERSHIP/OTHER) — Vorschau, nur Angekreuztes, beide Herkünfte", async () => {
    const sn = randomSurname();
    await assign(`Probstadt ${sn}, Landschaft`, `test-${sn}`);
    await assign(`Probstadt ${sn}, Kreis, Land`, `test-${sn}`);
    const a = await importFirst(sn, { place: `Probstadt ${sn}, Landschaft` });
    const s0 = await state(a);
    // Altfall nachbauen: zweite Quelle, Beerdigung mit Text im Wert und anderem Ortstext, Belege gespiegelt (Partnerschaft als OTHER).
    const src2 = await prisma.source.create({ data: { title: s0.sources[0].title, kind: s0.sources[0].kind } });
    await prisma.importLink.create({ data: { entityType: "SOURCE", sourceId: src2.id, sourceTreeId: "ALT-TEST", importHash: "x" } });
    const b = s0.burials[0];
    const ev2 = await prisma.event.create({
      data: { personId: a.erna, type: "BURIAL", date: b.date, datePrecision: b.datePrecision, dateQualifier: b.dateQualifier, place: `Probstadt ${sn}, Kreis, Land`, value: "Auf dem Waldfriedhof beigesetzt" },
    });
    await prisma.importLink.create({ data: { entityType: "EVENT", eventId: ev2.id, sourceTreeId: "ALT-TEST", importHash: "x" } });
    trees.push("ALT-TEST");
    for (const c of s0.citations) {
      const c2 = await prisma.citation.create({
        data: {
          sourceId: src2.id,
          personId: c.personId,
          relationshipId: c.relationshipId,
          eventId: c.eventId ? ev2.id : null,
          fact: c.fact === "PARTNERSHIP" ? "OTHER" : c.fact,
          detail: c.detail,
        },
      });
      // Aus einem älteren Import, seither unverändert (sonst bliebe er als „von Hand angelegt“).
      await prisma.importLink.create({ data: { entityType: "CITATION", citationId: c2.id, sourceTreeId: "ALT-TEST", importHash: importFingerprint("CITATION", c2) } });
    }
    // Bild am wegfallenden Ereignis.
    const media = await prisma.mediaAsset.create({ data: { storageKey: `test-dubletten-${sn}.webp`, mimeType: "image/webp", sizeBytes: 1 } });
    await prisma.eventMedia.create({ data: { eventId: ev2.id, mediaId: media.id } });

    const preview = await previewDuplicateCleanup(admin);
    const mine = (kind: "events" | "sources" | "citations") => preview[kind].examples.filter((x) => x.label.includes(sn));
    expect(preview.sources.groups).toBeGreaterThanOrEqual(1);
    expect(mine("sources").length).toBeGreaterThanOrEqual(1);
    expect(mine("events").length).toBeGreaterThanOrEqual(1);
    expect(preview.citations.removable).toBeGreaterThanOrEqual(3);

    // Nichts angekreuzt → nichts geändert.
    const none = await applyDuplicateCleanup(admin, {});
    expect(none).toMatchObject({ events: 0, sources: 0, citations: 0 });
    expect((await state(a)).burials).toHaveLength(2);

    // Nur Quellen und Ereignisse: Belege bleiben doppelt (erst ausdrücklich ankreuzen).
    await applyDuplicateCleanup(admin, { sources: true, events: true });
    let s = await state(a);
    expect(s.sources).toHaveLength(1);
    expect(s.burials).toHaveLength(1);
    expect(s.citations).toHaveLength(6);
    expect(s.burials[0].importLinks.map((l) => l.sourceTreeId).sort()).toEqual([a.tree, "ALT-TEST"].sort());
    expect(s.sources[0].importLinks.map((l) => l.sourceTreeId).sort()).toEqual([a.tree, "ALT-TEST"].sort());
    expect(await prisma.eventMedia.count({ where: { eventId: s.burials[0].id, mediaId: media.id } })).toBe(1);

    await applyDuplicateCleanup(admin, { citations: true });
    s = await state(a);
    expect(s.citations).toHaveLength(3);
    expect(s.citations.find((c) => c.relationshipId && !c.eventId)?.fact).toBe("PARTNERSHIP");

    // Änderungsgeschichte: je zusammengelegter Gruppe ein Eintrag.
    const entries = await prisma.auditLog.findMany({ where: { action: "MERGE", entityType: { in: ["Event", "Source", "Citation"] }, createdAt: { gte: startedAt } } });
    expect(entries.some((e) => e.entityType === "Event" && e.entityId === s.burials[0].id)).toBe(true);
    await prisma.mediaAsset.delete({ where: { id: media.id } });
  });

  /** Lauf der Bereinigung anhalten, wenn sie gerechnet hat und schreiben will; `change` ändert den Bestand dazwischen. */
  async function cleanupWithChange(selection: Parameters<typeof applyDuplicateCleanup>[1], change: () => Promise<unknown>) {
    const r = await whileBlocked(
      (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('import-cleanup'))`,
      () => applyDuplicateCleanup(admin, selection),
      change,
    );
    if (r.status === "rejected") throw r.reason;
    return r.value;
  }

  /** Person mit zwei gleichen Ereignissen, Quellen bzw. Belegen (von Hand, ohne Herkunft). */
  async function pairs(sn: string) {
    const tree = `PAAR-${sn}`;
    trees.push(tree);
    const person = await prisma.person.create({ data: { givenName: "Tilda", familyName: sn } });
    await prisma.importLink.create({ data: { entityType: "PERSON", personId: person.id, sourceTreeId: tree, importHash: "x" } });
    const event = (type: "BURIAL" | "BAPTISM" | "CONFIRMATION") => prisma.event.create({ data: { personId: person.id, type, place: "Probstadt", notes: `Text ${type}` } });
    const source = async (title: string) => {
      const s = await prisma.source.create({ data: { title: `${title} ${sn}`, notes: "Abschrift" } });
      await prisma.importLink.create({ data: { entityType: "SOURCE", sourceId: s.id, sourceTreeId: tree, importHash: "x" } });
      return s;
    };
    const cite = (sourceId: string, detail: string) => prisma.citation.create({ data: { sourceId, personId: person.id, fact: "BIRTH", detail } });
    return { person, event, source, cite };
  }

  it("Bereinigung: nach der Vorschau geänderter Eintrag bleibt, die übrigen Gruppen laufen", async () => {
    const sn = randomSurname();
    const p = await pairs(sn);
    const [b1, b2] = [await p.event("BURIAL"), await p.event("BURIAL")];
    const [t1, t2] = [await p.event("BAPTISM"), await p.event("BAPTISM")];
    await previewDuplicateCleanup(admin);
    await prisma.event.update({ where: { id: b2.id }, data: { notes: "Von Hand ergänzt" } });
    await applyDuplicateCleanup(admin, { events: true });
    expect(await prisma.event.findUnique({ where: { id: b2.id } })).toMatchObject({ notes: "Von Hand ergänzt" });
    expect(await prisma.event.count({ where: { id: b1.id } })).toBe(1);
    expect(await prisma.event.count({ where: { id: { in: [t1.id, t2.id] } } })).toBe(1);
  });

  it("Bereinigung: zwischen Berechnung und Schreiben geänderte Ereignisse werden ausgelassen und genannt", async () => {
    const sn = randomSurname();
    const p = await pairs(sn);
    const b1 = await p.event("BURIAL");
    const [b2, b3] = [await p.event("BURIAL"), await p.event("BURIAL")];
    const [t1, t2] = [await p.event("BAPTISM"), await p.event("BAPTISM")];
    const [c1, c2] = [await p.event("CONFIRMATION"), await p.event("CONFIRMATION")];
    const r = await cleanupWithChange({ events: true }, async () => {
      await prisma.event.update({ where: { id: b3.id }, data: { notes: "Von Hand ergänzt" } });
      await prisma.event.delete({ where: { id: c2.id } });
    });
    // Die ganze Gruppe bleibt, auch das noch gleiche Paar darin.
    expect(await prisma.event.count({ where: { id: { in: [b1.id, b2.id, b3.id] } } })).toBe(3);
    expect(await prisma.event.findUnique({ where: { id: b3.id } })).toMatchObject({ notes: "Von Hand ergänzt" });
    expect(await prisma.event.count({ where: { id: c1.id } })).toBe(1);
    expect(await prisma.event.count({ where: { id: { in: [t1.id, t2.id] } } })).toBe(1);
    expect(r.events).toBeGreaterThanOrEqual(1);
    expect(r.skipped.events.groups).toBe(2);
    expect(r.skipped.events.examples.sort()).toEqual([`Beerdigung — Tilda ${sn}`, `${EVENT_TYPE_LABEL.CONFIRMATION} — Tilda ${sn}`].sort());
    // Keine Zusammenführung im Verlauf für die ausgelassene Gruppe.
    expect(await prisma.auditLog.count({ where: { action: "MERGE", entityType: "Event", entityId: { in: [b1.id, b2.id, b3.id] } } })).toBe(0);
    // Erneut suchen und zusammenlegen erledigt das übrige gleiche Paar.
    const again = await applyDuplicateCleanup(admin, { events: true });
    expect(again.skipped.events).toEqual({ groups: 0, examples: [] });
    expect(await prisma.event.count({ where: { id: { in: [b1.id, b2.id] } } })).toBe(1);
  });

  it("Bereinigung: inzwischen von Hand geändert, aber noch gleich — der wegfallende Eintrag wäre jetzt der bleibende, also ausgelassen", async () => {
    const sn = randomSurname();
    const p = await pairs(sn);
    const [b1, b2] = [await p.event("BURIAL"), await p.event("BURIAL")];
    for (const b of [b1, b2]) {
      await prisma.importLink.create({ data: { entityType: "EVENT", eventId: b.id, sourceTreeId: `PAAR-${sn}`, importHash: importFingerprint("EVENT", b) } });
    }
    const r = await cleanupWithChange({ events: true }, () => prisma.event.update({ where: { id: b2.id }, data: { sortOrder: 7 } }));
    expect(r.skipped.events.groups).toBe(1);
    expect(await prisma.event.findUnique({ where: { id: b2.id } })).toMatchObject({ sortOrder: 7 });
  });

  it("Bereinigung: geänderte Quellen und Belege werden ausgelassen und genannt", async () => {
    const sn = randomSurname();
    const p = await pairs(sn);
    const [a1, a2] = [await p.source("Kirchenbuch"), await p.source("Kirchenbuch")];
    const [d1, d2] = [await p.source("Adressbuch"), await p.source("Adressbuch")];
    const [g1, g2] = [await p.source("Grabstein"), await p.source("Grabstein")];
    for (const s of [a1, a2, d1, d2, g1]) await p.cite(s.id, "S. 1");
    const lastShared = await p.cite(g2.id, "S. 1");
    const r = await cleanupWithChange({ sources: true }, async () => {
      await prisma.source.update({ where: { id: a2.id }, data: { notes: "Neue Abschrift" } });
      // Ohne gemeinsamen Bezug gilt gleicher Titel nicht mehr als dieselbe Quelle.
      await prisma.citation.delete({ where: { id: lastShared.id } });
    });
    expect(await prisma.source.findUnique({ where: { id: a2.id } })).toMatchObject({ notes: "Neue Abschrift" });
    expect(await prisma.source.count({ where: { id: { in: [a1.id, a2.id, g1.id, g2.id] } } })).toBe(4);
    expect(await prisma.source.count({ where: { id: { in: [d1.id, d2.id] } } })).toBe(1);
    expect(r.skipped.sources.groups).toBe(2);
    expect(r.skipped.sources.examples.sort()).toEqual([`Grabstein ${sn}`, `Kirchenbuch ${sn}`]);

    const [z1, z2] = [await p.cite(a1.id, "S. 9"), await p.cite(a1.id, "S. 9")];
    const rc = await cleanupWithChange({ citations: true }, () => prisma.citation.update({ where: { id: z2.id }, data: { text: "Wortlaut" } }));
    expect(await prisma.citation.findUnique({ where: { id: z2.id } })).toMatchObject({ text: "Wortlaut" });
    expect(await prisma.citation.count({ where: { id: z1.id } })).toBe(1);
    expect(rc.skipped.citations).toEqual({ groups: 1, examples: [`Beleg „Kirchenbuch ${sn}“ — Tilda ${sn}`] });
  });

  it("Bereinigung: erneuter Import derselben Datei zeigt umgehängte Belege nicht als „in der App geändert“", async () => {
    const sn = randomSurname();
    const ids = newTreeIds();
    const text = file(ids, sn, { place: "Probstadt, Landschaft" });
    await importText(`A-${sn}`, text);
    const again = async () => {
      const plan = await startGedcomImport(admin, { fileName: `test-dubletten-A2-${sn}.ged`, bytes: Buffer.from(text, "utf8") });
      return (await getGedcomPlan(admin, plan.batchId)).counts.citations;
    };
    expect(await again()).toMatchObject({ unchanged: 3, edited: 0, changed: 0 });

    // Von Hand angelegte gleiche Quelle und Beerdigung — sie bleiben, die importierten Belege ziehen um.
    const erna = (await prisma.externalId.findFirstOrThrow({ where: { system: "UID", value: `${ids.uid}I1`, personId: { not: null } } })).personId!;
    const src = await prisma.source.findFirstOrThrow({ where: { title: `Grabstein ${sn} auf dem Waldfriedhof` } });
    const { id: _s, createdAt: _sc, updatedAt: _su, ...srcData } = src;
    const src2 = await prisma.source.create({ data: srcData });
    const burial = await prisma.event.findFirstOrThrow({ where: { personId: erna, type: "BURIAL" } });
    const { id: _e, createdAt: _ec, updatedAt: _eu, ...eventData } = burial;
    const ev2 = await prisma.event.create({ data: eventData });
    await prisma.citation.create({ data: { sourceId: src2.id, personId: erna, fact: "DEATH", detail: "Reihe 4" } });
    // Ein Beleg wurde wirklich in der App geändert — das muss sichtbar bleiben.
    const marriage = await prisma.citation.findFirstOrThrow({ where: { sourceId: src.id, relationshipId: { not: null } } });
    await prisma.citation.update({ where: { id: marriage.id }, data: { detail: "Reihe 5" } });

    await applyDuplicateCleanup(admin, { sources: true, events: true });
    expect(await prisma.source.count({ where: { id: src.id } })).toBe(0);
    expect(await prisma.event.count({ where: { id: burial.id } })).toBe(0);
    expect(await prisma.citation.count({ where: { sourceId: src2.id, eventId: ev2.id } })).toBe(1);
    expect(await again()).toMatchObject({ unchanged: 2, edited: 1, changed: 0 });

    // Auch nachdem der gleiche Beleg zum von Hand angelegten zusammengelegt ist.
    await applyDuplicateCleanup(admin, { citations: true });
    expect(await again()).toMatchObject({ unchanged: 2, edited: 1, changed: 0 });
  });
});
