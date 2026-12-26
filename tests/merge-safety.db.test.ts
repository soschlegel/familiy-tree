/**
 * Sicheres Zusammenführen gegen die Testdatenbank (feste, kleine Fälle):
 * - Gleiches nach den Regeln des Imports (lib/import-equality.ts) wird ein
 *   Eintrag, nur Ähnliches bleibt getrennt; Quellen, Belege, Notizen und
 *   Webadressen gehen nicht verloren;
 * - „kein Duplikat“ sperrt hart, auch über Dritte, im Einzelnen, gesammelt
 *   und bei „Importe verbinden“;
 * - ein veralteter Lauf von „Importe verbinden“ wird abgelehnt.
 * Erfundene Namen und Orte; räumt auf. Überspringt sich ohne Datenbank.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import { placeKey } from "@/lib/places/normalize";
import type { Scope } from "@/lib/scope";
import { bulkMerge, createPerson, createRelationship, previewBulkMerge, scopeForEmail, ServiceError } from "@/lib/services";
import { dismissDuplicate, undismissDuplicate } from "@/lib/services/duplicates";
import { applyGedcomImport, startGedcomImport } from "@/lib/services/gedcom-import";
import { decideConnectPairs, getConnectRun, startConnectApply, startConnectPreview, startConnectRun, waitForConnectRun } from "@/lib/services/import-linking";
import { mergePersons, previewPersonMerge } from "@/lib/services/merge";
import { mockDbSkipReason } from "./db-ready";
import { buildGedcom, newTreeIds, randomSurname } from "./merge-fixtures";

const skipReason = await mockDbSkipReason();

const FAMILY_A = "mock-family-a";

async function expectCode(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(ServiceError);
    expect((err as ServiceError).code).toBe(code);
    return err as ServiceError;
  }
  throw new Error(`erwartet: ${code}`);
}

describe.skipIf(Boolean(skipReason))("Sicheres Zusammenführen (Testdatenbank)", () => {
  const persons: string[] = [];
  const sources: string[] = [];
  const places: string[] = [];
  const trees: string[] = [];
  const families: string[] = [];
  const startedAt = new Date();
  let admin: Scope;
  let mediaDir = "";
  let previousMediaDir: string | undefined;

  beforeAll(async () => {
    previousMediaDir = process.env.MEDIA_DIR;
    mediaDir = await mkdtemp(path.join(os.tmpdir(), "merge-safety-"));
    process.env.MEDIA_DIR = mediaDir;
    admin = (await scopeForEmail("admin@example.test"))!;
  });

  afterAll(async () => {
    process.env.MEDIA_DIR = previousMediaDir;
    if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
    if (skipReason) return;
    const links = await prisma.importLink.findMany({ where: { sourceTreeId: { in: trees } }, select: { personId: true, sourceId: true } });
    const personIds = [...persons, ...links.map((l) => l.personId).filter((x): x is string => Boolean(x))];
    await prisma.person.deleteMany({ where: { id: { in: personIds } } });
    await prisma.personRedirect.deleteMany({ where: { fromId: { in: personIds } } });
    await prisma.source.deleteMany({ where: { id: { in: [...sources, ...links.map((l) => l.sourceId).filter((x): x is string => Boolean(x))] } } });
    await prisma.place.deleteMany({ where: { key: { in: places } } });
    const batches = await prisma.importBatch.findMany({ where: { sourceTreeId: { in: trees } }, select: { id: true } });
    await prisma.importRawRecord.deleteMany({ where: { batchId: { in: batches.map((b) => b.id) } } });
    await prisma.importBatch.deleteMany({ where: { id: { in: batches.map((b) => b.id) } } });
    await prisma.family.deleteMany({ where: { id: { in: families } } });
    await prisma.auditLog.deleteMany({ where: { createdAt: { gte: startedAt } } });
    await prisma.$disconnect();
  });

  async function person(data: Record<string, unknown> = {}) {
    const p = await createPerson(admin, { givenName: "Anna", familyName: "Probe", gender: "FEMALE", ...data, familyIds: [FAMILY_A] });
    persons.push(p.id);
    return p.id;
  }
  const twins = async (n = 2) => {
    const same = { givenName: "Anna", familyName: randomSurname(), birthDate: "1850-03-12", deathDate: "1910-06-01" };
    return Promise.all(Array.from({ length: n }, () => person(same)));
  };
  const event = (data: Prisma.EventUncheckedCreateInput) => prisma.event.create({ data });
  async function source(title: string, extra: Partial<Prisma.SourceUncheckedCreateInput> = {}) {
    const s = await prisma.source.create({ data: { title, kind: "CHURCH_BOOK", ...extra } });
    sources.push(s.id);
    return s.id;
  }
  const cite = (data: Prisma.CitationUncheckedCreateInput) => prisma.citation.create({ data });
  const exists = async (id: string) => Boolean(await prisma.person.findUnique({ where: { id }, select: { id: true } }));

  // --- Gleichheitsregeln --------------------------------------------------------

  it("exakt Gleiches nach den Regeln des Imports wird ein Eintrag: Text in value/notes, gleicher Ort in anderer Schreibweise", async () => {
    const [k, x] = await twins();
    const t = randomSurname();
    for (const text of [`Probstadt ${t}, Landschaft`, `Probstadt ${t}, Kreis, Land`]) {
      places.push(placeKey(text));
      await prisma.place.create({ data: { key: placeKey(text), text, source: "MANUAL", gazetteerId: `test-${t}`, latitude: 52.1, longitude: 10.2, precision: "PLACE", label: text } });
    }
    await event({ personId: k, type: "BURIAL", place: `Probstadt ${t}, Landschaft`, notes: "Auf dem Waldfriedhof" });
    await event({ personId: x, type: "BURIAL", place: `Probstadt ${t}, Kreis, Land`, value: "Auf dem  Waldfriedhof" });
    const p = await previewPersonMerge(admin, k, x);
    expect(p.summary.collapses.events).toBe(1);
    expect(p.summary.moves.events).toBe(0);
    await mergePersons(admin, { keepId: k, mergeId: x });
    const after = await prisma.event.findMany({ where: { personId: k } });
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ place: `Probstadt ${t}, Landschaft`, notes: "Auf dem Waldfriedhof" });
  });

  it("nur Ähnliches bleibt getrennt: andere Datumsschärfe, Ort nur auf einer Seite zugeordnet, andere Notiz", async () => {
    const [k, x] = await twins();
    const t = randomSurname();
    places.push(placeKey(`Probstadt ${t}`));
    await prisma.place.create({ data: { key: placeKey(`Probstadt ${t}`), text: `Probstadt ${t}`, source: "MANUAL", gazetteerId: `test-${t}`, latitude: 52.1, longitude: 10.2, precision: "PLACE", label: "x" } });
    const date = new Date("1920-02-04T00:00:00Z");
    await event({ personId: k, type: "BURIAL", date, dateQualifier: "AFTER" });
    await event({ personId: x, type: "BURIAL", date: new Date("1920-01-01T00:00:00Z"), datePrecision: "YEAR" });
    await event({ personId: k, type: "RESIDENCE", place: `Probstadt ${t}` });
    await event({ personId: x, type: "RESIDENCE", place: `Probstadt ${t}, Land` });
    await event({ personId: k, type: "OCCUPATION", value: "Näherin", notes: "laut Adressbuch" });
    await event({ personId: x, type: "OCCUPATION", value: "Näherin", notes: "laut Kirchenbuch" });
    const p = await previewPersonMerge(admin, k, x);
    expect(p.summary.collapses.events).toBe(0);
    expect(p.summary.moves.events).toBe(3);
    await mergePersons(admin, { keepId: k, mergeId: x });
    const after = await prisma.event.findMany({ where: { personId: k } });
    for (const type of ["BURIAL", "RESIDENCE", "OCCUPATION"]) expect(after.filter((e) => e.type === type)).toHaveLength(2);
  });

  it("Partnerschaft: Beleg als PARTNERSHIP und als OTHER ist derselbe", async () => {
    const [k, x] = await twins();
    const m = await person({ givenName: "Karl", gender: "MALE" });
    const r1 = await createRelationship(admin, { type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: k, toPersonId: m });
    const r2 = await createRelationship(admin, { type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: x, toPersonId: m });
    const s = await source(`Kirchenbuch ${randomSurname()}`);
    await cite({ sourceId: s, relationshipId: r1.id, fact: "PARTNERSHIP", detail: "S. 3" });
    await cite({ sourceId: s, relationshipId: r2.id, fact: "OTHER", detail: "S. 3" });
    await mergePersons(admin, { keepId: k, mergeId: x });
    expect(await prisma.citation.count({ where: { relationshipId: r1.id } })).toBe(1);
  });

  it("inhaltsgleiche Quellen (zwei Importe) bleiben zwei, auch für Administratoren: jede behält ihre Belege, auch die anderer Personen", async () => {
    const [k, x, third] = await twins(3);
    const title = `Kirchenbuch ${randomSurname()}`;
    const s1 = await source(title, { notes: "Abschrift" });
    const s2 = await source(title, { notes: "Abschrift" });
    const c1 = await cite({ sourceId: s1, personId: k, fact: "BIRTH", detail: "S. 7" });
    const c2 = await cite({ sourceId: s2, personId: x, fact: "BIRTH", detail: "S. 7" });
    const c3 = await cite({ sourceId: s2, personId: third, fact: "BIRTH", detail: "S. 9" });
    // Gegenprobe: derselbe Beleg aus derselben Quelle fällt weiter zusammen.
    await cite({ sourceId: s1, personId: x, fact: "BIRTH", detail: "S. 7" });
    await prisma.importLink.create({ data: { entityType: "CITATION", citationId: c2.id, sourceTreeId: "TEST:SAFETY", importHash: "x" } });
    await prisma.importLink.create({ data: { entityType: "SOURCE", sourceId: s2, sourceTreeId: "TEST:SAFETY", importHash: "x" } });
    const p = await previewPersonMerge(admin, k, x);
    expect(p.summary.collapses.citations).toBe(1);
    expect(p.summary.moves.citations).toBe(1);
    expect(p.summary.sentences.join(" ")).not.toContain("Quelle");
    await mergePersons(admin, { keepId: k, mergeId: x });
    const at = await prisma.citation.findMany({ where: { sourceId: { in: [s1, s2] } }, select: { id: true, sourceId: true, personId: true } });
    expect(at).toHaveLength(3);
    expect(at).toEqual(
      expect.arrayContaining([
        { id: c1.id, sourceId: s1, personId: k },
        { id: c2.id, sourceId: s2, personId: k },
        { id: c3.id, sourceId: s2, personId: third },
      ]),
    );
    expect(await prisma.source.count({ where: { id: { in: [s1, s2] } } })).toBe(2);
    expect(await prisma.importLink.count({ where: { sourceId: s2, mergedFromId: null } })).toBe(1);
    expect(await prisma.importLink.count({ where: { citationId: c2.id, mergedFromId: null } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "MERGE", entityType: "Source", entityId: { in: [s1, s2] } } })).toBe(0);
  });

  it("inhaltsgleiche Quellen an derselben Beziehung und am selben Ereignis: Beziehung und Ereignis werden eins, beide Belege bleiben", async () => {
    const [k, x] = await twins();
    const m = await person({ givenName: "Karl", gender: "MALE" });
    const r1 = await createRelationship(admin, { type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: k, toPersonId: m });
    const r2 = await createRelationship(admin, { type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: x, toPersonId: m });
    const e1 = await event({ personId: k, type: "OCCUPATION", value: "Näherin" });
    const e2 = await event({ personId: x, type: "OCCUPATION", value: "Näherin" });
    const title = `Kirchenbuch ${randomSurname()}`;
    const s1 = await source(title);
    const s2 = await source(title);
    await cite({ sourceId: s1, relationshipId: r1.id, fact: "PARTNERSHIP", detail: "S. 3" });
    await cite({ sourceId: s2, relationshipId: r2.id, fact: "PARTNERSHIP", detail: "S. 3" });
    await cite({ sourceId: s1, personId: k, eventId: e1.id, fact: "OTHER", detail: "S. 4" });
    await cite({ sourceId: s2, personId: x, eventId: e2.id, fact: "OTHER", detail: "S. 4" });
    await mergePersons(admin, { keepId: k, mergeId: x });
    expect(await prisma.event.count({ where: { personId: k, type: "OCCUPATION" } })).toBe(1);
    const sourcesAt = async (where: Prisma.CitationWhereInput) => (await prisma.citation.findMany({ where })).map((c) => c.sourceId).sort();
    expect(await sourcesAt({ relationshipId: r1.id })).toEqual([s1, s2].sort());
    expect(await sourcesAt({ eventId: e1.id })).toEqual([s1, s2].sort());
    expect(await prisma.source.count({ where: { id: { in: [s1, s2] } } })).toBe(2);
  });

  it("Webadresse eines Belegs bleibt: verschieden → zwei Belege, auch zwischen zwei Belegen des aufgehenden Eintrags", async () => {
    const [k, x] = await twins();
    const s = await source(`Sammlung ${randomSurname()}`);
    const base = { sourceId: s, fact: "BIRTH" as const, detail: "Eintrag 1" };
    await cite({ ...base, personId: k });
    await cite({ ...base, personId: x, url: "https://example.test/1" });
    await cite({ ...base, personId: x, url: "https://example.test/2" });
    await cite({ ...base, personId: x, url: "https://example.test/2" });
    await mergePersons(admin, { keepId: k, mergeId: x });
    const urls = (await prisma.citation.findMany({ where: { personId: k } })).map((c) => c.url ?? "").sort();
    expect(urls).toEqual(["", "https://example.test/1", "https://example.test/2"]);
  });

  it("keine Notiz geht verloren: mehrere sonst gleiche Namen und Ereignisse mit verschiedenen Notizen", async () => {
    const [k, x] = await twins();
    const name = { type: "ALIAS" as const, givenName: "Anni" };
    await prisma.personName.create({ data: { ...name, personId: k, notes: "Notiz K" } });
    for (const notes of ["Notiz eins", "Notiz zwei", "Notiz zwei"]) await prisma.personName.create({ data: { ...name, personId: x, notes } });
    // Zweiter Fall: Name nur am aufgehenden Eintrag, dort zweimal.
    for (const notes of ["Notiz drei", "Notiz vier"]) await prisma.personName.create({ data: { type: "ALIAS", givenName: "Annchen", personId: x, notes } });
    for (const notes of ["Ereignis eins", "Ereignis zwei"]) await event({ personId: x, type: "OCCUPATION", value: "Näherin", notes });
    await event({ personId: k, type: "OCCUPATION", value: "Näherin" });
    await mergePersons(admin, { keepId: k, mergeId: x });
    const names = await prisma.personName.findMany({ where: { personId: k } });
    expect(names).toHaveLength(2);
    const text = names.map((n) => n.notes).join("\n");
    for (const t of ["Notiz K", "Notiz eins", "Notiz zwei", "Notiz drei", "Notiz vier"]) expect(text).toContain(t);
    expect(text.split("Notiz zwei")).toHaveLength(2); // Gleiches nicht doppelt anhängen
    const events = (await prisma.event.findMany({ where: { personId: k } })).map((e) => e.notes).join("\n");
    for (const t of ["Ereignis eins", "Ereignis zwei"]) expect(events).toContain(t);
  });

  // --- „kein Duplikat“ ------------------------------------------------------------

  it("„kein Duplikat“ sperrt das Paar in Vorschau und Ausführung, mit Grund und Namen; aufheben hebt die Sperre auf", async () => {
    const [k, x] = await twins();
    await dismissDuplicate(admin, k, x);
    const p = await previewPersonMerge(admin, k, x);
    expect(p.canMerge).toBe(false);
    const b = p.blockers.find((y) => y.code === "DISMISSED")!;
    expect(b.message).toContain("kein Duplikat");
    expect(b.message).toContain("Anna");
    expect(b.dismissedPair).toEqual([k, x]);
    const err = await expectCode(mergePersons(admin, { keepId: k, mergeId: x }), "CONFLICT");
    expect(err.message).toContain("kein Duplikat");
    expect(await exists(x)).toBe(true);
    await undismissDuplicate(admin, k, x);
    expect((await previewPersonMerge(admin, k, x)).canMerge).toBe(true);
  });

  it("auch über Dritte: A≠C, B in A aufgegangen → C geht weder in A noch umgekehrt", async () => {
    const [a, b, c] = await twins(3);
    await dismissDuplicate(admin, a, c);
    await mergePersons(admin, { keepId: b, mergeId: a }); // A geht in B auf, die Markierung zieht mit
    for (const [keepId, mergeId] of [
      [b, c],
      [c, b],
    ]) {
      expect((await previewPersonMerge(admin, keepId, mergeId)).blockers.map((x) => x.code)).toContain("DISMISSED");
      await expectCode(mergePersons(admin, { keepId, mergeId }), "CONFLICT");
    }
  });

  it("Sammel-Zusammenführen: ein markiertes Paar ist in der Vorschau gesperrt und wird beim Ausführen erneut geprüft", async () => {
    const [a, b] = await twins();
    expect((await previewBulkMerge(admin, { pairs: [{ a, b }] })).pairs[0]).toMatchObject({ status: "ready" });
    await dismissDuplicate(admin, a, b); // nach der Vorschau markiert
    const r = await bulkMerge(admin, { pairs: [{ a, b }] });
    expect(r.merged).toEqual([]);
    expect(r.failed[0].reason).toContain("kein Duplikat");
    expect((await previewBulkMerge(admin, { pairs: [{ a, b }] })).pairs[0].status).toBe("blocked");
    expect(await exists(a)).toBe(true);
    expect(await exists(b)).toBe(true);
  });

  it("„Erst die Eltern“ wird nicht angeboten, wenn das Elternpaar „kein Duplikat“ ist", async () => {
    const [k, x] = await twins();
    const sn = randomSurname();
    const mother = { givenName: "Berta", familyName: sn, birthDate: "1820-01-01", deathDate: "1880-01-01" };
    const father = await person({ givenName: "Karl", familyName: sn, gender: "MALE" });
    const [m1, m2] = [await person(mother), await person(mother)];
    for (const [p, c] of [[father, k], [m1, k], [father, x], [m2, x]]) await createRelationship(admin, { type: "PARENT_OF", fromPersonId: p, toPersonId: c });
    expect((await previewPersonMerge(admin, k, x)).blockers[0]).toMatchObject({ code: "BIO_PARENTS", resolvable: true });
    await dismissDuplicate(admin, m1, m2);
    const b = (await previewPersonMerge(admin, k, x)).blockers[0];
    expect(b).toMatchObject({ code: "BIO_PARENTS", resolvable: false, suggestPairs: [] });
    await expectCode(mergePersons(admin, { keepId: k, mergeId: x, parentsFirst: [{ keepId: m1, mergeId: m2 }] }), "CONFLICT");
  });

  // --- Importe verbinden --------------------------------------------------------------

  /** Je Aufruf ein eigener Import mit „Hans“ (gleiche tagesgenaue Daten) und einem eigenen Kind. */
  async function importHans(sn: string, child: string) {
    const ids = newTreeIds();
    const text = buildGedcom(
      ids,
      [
        { key: "I1", given: "Hans", surname: sn, sex: "M", birth: "12 MAR 1850", death: "1 JUN 1910", fams: ["F1"] },
        { key: "I2", given: child, surname: sn, sex: "M", birth: "1880", famc: "F1" },
      ],
      [{ key: "F1", husb: "I1", children: ["I2"] }],
    );
    const plan = await startGedcomImport(admin, { fileName: `test-safety-${child}-${sn}.ged`, bytes: Buffer.from(text, "utf8") });
    trees.push(plan.sourceTreeId);
    const r = await applyGedcomImport(admin, plan.batchId, { family: { mode: "new", name: `Sicher ${child} ${sn}` } });
    if (r.familyId) families.push(r.familyId);
    const hans = (await prisma.externalId.findFirstOrThrow({ where: { system: "UID", value: `${ids.uid}I1`, personId: { not: null } } })).personId!;
    return { tree: plan.sourceTreeId, hans };
  }
  async function readyRun(groups: string[]) {
    const run = await startConnectRun(admin, { groups });
    expect((await waitForConnectRun(admin, run.id)).status).toBe("ready");
    return { id: run.id, view: await getConnectRun(admin, run.id, { limit: 200 }) };
  }

  it("Importe verbinden: A–B und B–C angenommen, A≠C markiert → die ganze Gruppe ist gesperrt, mit Namen", async () => {
    const sn = randomSurname();
    const [a, b, c] = [await importHans(sn, "Lambert"), await importHans(sn, "Eckhard"), await importHans(sn, "Zeno")];
    const { id, view } = await readyRun([a.tree, b.tree, c.tree]);
    const keyOf = (x: string, y: string) => view.pairs!.find((p) => [p.a.id, p.b.id].includes(x) && [p.a.id, p.b.id].includes(y))!.key;
    await decideConnectPairs(admin, id, { accept: [keyOf(a.hans, b.hans), keyOf(b.hans, c.hans)], dismiss: [keyOf(a.hans, c.hans)] });
    await startConnectPreview(admin, id);
    const previewed = await waitForConnectRun(admin, id);
    expect(previewed.preview).toMatchObject({ clusters: 0, persons: 0 });
    expect(previewed.preview!.blocked).toHaveLength(1);
    expect(previewed.preview!.blocked[0].reason).toContain("kein Duplikat");
    expect(previewed.preview!.blocked[0].names).toContain(`Hans ${sn}`);
    for (const x of [a, b, c]) expect(await exists(x.hans)).toBe(true);

    // Neuer Abgleich: keine der Verbindungen ist vorausgewählt.
    const again = await readyRun([a.tree, b.tree, c.tree]);
    expect(again.view.pairs!.filter((p) => [a.hans, b.hans, c.hans].includes(p.a.id) && p.decision === "accept")).toEqual([]);
  }, 60_000);

  it("Importe verbinden: hat sich seit dem Abgleich etwas geändert, wird der Lauf abgelehnt und nichts zusammengeführt", async () => {
    const sn = randomSurname();
    const [a, b] = [await importHans(sn, "Lambert"), await importHans(sn, "Eckhard")];
    const { id, view } = await readyRun([a.tree, b.tree]);
    const pair = view.pairs!.find((p) => [p.a.id, p.b.id].includes(a.hans) && [p.a.id, p.b.id].includes(b.hans))!;
    await decideConnectPairs(admin, id, { accept: [pair.key] });
    await startConnectPreview(admin, id);
    expect((await waitForConnectRun(admin, id)).status).toBe("previewed");
    await prisma.person.update({ where: { id: b.hans }, data: { deathDate: new Date("1851-01-01T00:00:00Z") } });
    const err = await expectCode(startConnectApply(admin, id), "CONFLICT");
    expect(err.message).toMatch(/neu abgleichen/i);
    expect(err.message).toContain(`Hans ${sn}`);
    expect((await waitForConnectRun(admin, id)).status).toBe("previewed");
    expect(await exists(a.hans)).toBe(true);
    expect(await exists(b.hans)).toBe(true);

    // Wieder wie beim Abgleich: der Lauf lässt sich ausführen.
    await prisma.person.update({ where: { id: b.hans }, data: { deathDate: new Date("1910-06-01T00:00:00Z") } });
    await startConnectApply(admin, id);
    const done = await waitForConnectRun(admin, id);
    expect(done.apply!.merged).toBe(1);
    await waitForConnectRun(admin, done.followUpId!);
  }, 60_000);
});
