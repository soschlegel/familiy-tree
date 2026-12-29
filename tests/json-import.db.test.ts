/**
 * Einspielen des Austauschformats (POST /api/import, lib/services/exchange-import.ts)
 * gegen die Testdatenbank, aufgerufen wie von Next.js (Anmeldung als Attrappe):
 * - fehlendes oder leeres Feld = unverändert (ein Import leert nie), „verstorben“ nie zurück;
 * - Datei einer älteren Formatversion; Rundlauf Export → Import ändert nichts;
 * - zusammengeführte Personen werden nicht wiederbelebt, ihre Angaben und
 *   Untereinträge folgen der Umleitung;
 * - alles oder nichts, ein Paket in der Änderungsgeschichte.
 * Nur erfundene Namen; räumt auf. Überspringt sich ohne Datenbank.
 */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import JSZip from "jszip";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; role: string } } }));
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }));

import { GET, POST } from "@/app/api/import/route";
import { PUT } from "@/app/api/import/upload/[id]/route";
import { POST as START } from "@/app/api/import/upload/route";
import { prisma } from "@/lib/prisma";
import { resetApiRateLimit } from "@/lib/rate-limit";
import type { Scope } from "@/lib/scope";
import { mergePersons, scopeForEmail } from "@/lib/services";
import { buildExport } from "@/lib/services/exchange-export";
import { mockDbSkipReason } from "./db-ready";
import { randomSurname } from "./merge-fixtures";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] JSON-Import-Tests übersprungen: ${skipReason}\n`);

type Row = Record<string, unknown>;
type File_ = { version: number; persons: Row[]; relationships: Row[]; [k: string]: unknown };
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (s: string) => `${s}T00:00:00.000Z`;

describe.skipIf(Boolean(skipReason))("JSON/ZIP einspielen (Testdatenbank)", () => {
  const sn = randomSurname();
  const tag = `ji-${sn.toLowerCase()}`;
  const startedAt = new Date();
  let admin: Scope;
  let mediaDir = "";
  let previousMediaDir: string | undefined;
  let n = 0;
  const id = (k: string) => `${tag}-${k}-${++n}`;

  beforeAll(async () => {
    previousMediaDir = process.env.MEDIA_DIR;
    mediaDir = await mkdtemp(path.join(os.tmpdir(), "json-import-test-"));
    process.env.MEDIA_DIR = mediaDir;
    admin = (await scopeForEmail("admin@example.test"))!;
  });
  beforeEach(() => {
    resetApiRateLimit();
    session.current = { user: { id: admin.userId, role: "ADMIN" } };
  });
  afterAll(async () => {
    process.env.MEDIA_DIR = previousMediaDir;
    if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
    await prisma.person.deleteMany({ where: { id: { startsWith: tag } } });
    await prisma.source.deleteMany({ where: { id: { startsWith: tag } } });
    await prisma.mediaAsset.deleteMany({ where: { id: { startsWith: tag } } });
    await prisma.place.deleteMany({ where: { text: { startsWith: tag } } });
    await prisma.auditLog.deleteMany({ where: { createdAt: { gte: startedAt }, userId: admin.userId } });
    await prisma.changeSet.deleteMany({ where: { createdAt: { gte: startedAt }, userId: admin.userId } });
    await prisma.$disconnect();
  });

  async function send(data: File_ | Buffer, apply: boolean, name = "test.json") {
    const body = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
    const url = "http://localhost:3999/api/import";
    const json = (to: string, value: unknown) => new Request(to, { method: "POST", body: JSON.stringify(value), headers: { "content-type": "application/json" } });
    const none = { params: Promise.resolve({}) as never };
    let res = await START(json(`${url}/upload`, { size: body.length }), none);
    if (res.ok) {
      const { upload } = (await res.json()) as { upload: string };
      res = await PUT(new Request(`${url}/upload/${upload}?offset=0`, { method: "PUT", body: new Uint8Array(body), headers: { "content-length": String(body.length) } }), { params: Promise.resolve({ id: upload }) });
      expect(await res.json()).toEqual({ received: body.length });
      res = await POST(json(url, { upload, size: body.length, name, apply }), none);
      while (res.status === 202) res = await GET(new Request(`${url}?upload=${upload}`), none);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  }
  /** Vorschau und Ausführung — beide müssen denselben Plan melden. */
  async function run(data: File_) {
    const preview = await send(data, false);
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const done = await send(data, true);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.plan).toEqual(preview.body.plan);
    return done.body.plan;
  }
  const person = (k: string, data: Row = {}) =>
    prisma.person.create({ data: { id: id(k), givenName: "Anna", familyName: sn, gender: "FEMALE", ...data } as never });
  /** Export des Administrators, beschränkt auf die genannten Personen (als Datei gelesen). */
  async function exportOf(ids: string[]): Promise<File_> {
    const { data } = await buildExport(admin);
    const full = JSON.parse(JSON.stringify(data)) as File_ & Record<string, Row[]>;
    const keep = new Set(ids);
    const rels = new Set(full.relationships.filter((r) => keep.has(r.fromPersonId as string) && keep.has(r.toPersonId as string)).map((r) => r.id));
    const own = (x: Row) => (x.personId ? keep.has(x.personId as string) : rels.has(x.relationshipId as string));
    const out = {
      version: full.version,
      persons: full.persons.filter((p) => keep.has(p.id as string)),
      relationships: full.relationships.filter((r) => rels.has(r.id)),
      events: full.events.filter(own),
      personNames: full.personNames.filter(own),
      citations: full.citations.filter(own),
      sources: full.sources.filter((s) => (s.id as string).startsWith(tag)),
      externalIds: full.externalIds.filter(own),
      rawRecords: full.rawRecords.filter(own),
      media: full.media.filter((m) => (m.id as string).startsWith(tag)),
    };
    return out;
  }

  /** Person mit allem, was eine Datei der Version 1 nicht kennt. */
  async function richFamily() {
    const a = await person("a", {
      nickname: "Änne", namePrefix: "Dr.", nameSuffix: "jun.", birthName: "Alt", birthPlace: "Celle", deathCause: "Typhus", deceased: true, notes: "Notiz",
      birthDate: D("1850-01-01"), birthDatePrecision: "YEAR", birthDateQualifier: "BETWEEN", birthDateTo: D("1855-01-01"), birthDateToPrecision: "YEAR", birthDatePhrase: "laut Kirchenbuch",
      deathDatePhrase: "Palmsonntag",
    });
    const b = await person("b", { givenName: "Bernd", gender: "MALE" });
    const [from, to] = [a.id, b.id].sort();
    const r = await prisma.relationship.create({
      data: { id: id("r"), type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: from, toPersonId: to, startDate: D("1875-01-01"), startDatePrecision: "YEAR", startPlace: "Peine", endPlace: "Uelzen", notes: "Ehe" },
    });
    const m = await prisma.mediaAsset.create({ data: { id: id("m"), storageKey: `originals/${id("k")}.webp`, mimeType: "image/webp", sizeBytes: 1, fileName: "a.webp", caption: "Bild" } });
    await prisma.personMedia.create({ data: { personId: a.id, mediaId: m.id, isPrimary: true } });
    await prisma.relationshipMedia.create({ data: { relationshipId: r.id, mediaId: m.id, isPrimary: true } });
    const s = await prisma.source.create({
      data: { id: id("s"), title: "Kirchenbuch", kind: "CHURCH_BOOK", kindLabel: "Taufen", provider: "Archion", author: "Pfarrer", repository: "Archiv", callNumber: "7", url: "https://example.test/x", date: D("1850-01-01"), datePrecision: "YEAR", notes: "N", mediaId: m.id },
    });
    const e = await prisma.event.create({ data: { id: id("e"), personId: a.id, type: "CUSTOM", label: "Jubiläum", date: D("1900-01-01"), datePrecision: "YEAR", place: "Celle", address: "Weg 1", value: "v", cause: "c", age: "50", agency: "Amt", notes: "n", sortOrder: 4 } });
    const pn = await prisma.personName.create({ data: { id: id("n"), personId: a.id, type: "MARRIED", givenName: "Anna", familyName: "Neu", prefix: "von", suffix: "x", nickname: "y", label: "z", notes: "w", sortOrder: 3 } });
    const c = await prisma.citation.create({ data: { id: id("c"), sourceId: s.id, personId: a.id, fact: "BIRTH", detail: "S. 3", url: "https://example.test/y", confidence: "HIGH", text: "Abschrift" } });
    const x = await prisma.externalId.create({ data: { id: id("x"), system: "RIN", value: "1", personId: a.id } });
    const raw = await prisma.importRawRecord.create({ data: { id: id("w"), personId: a.id, recordType: "INDI", xref: "@I1@", content: { b: 1, a: 2 }, reason: "unbekannt", sizeBytes: 999, supersededAt: D("2020-01-01") } });
    return { a, b, r, m, s, e, pn, c, x, raw };
  }
  type Rich = Awaited<ReturnType<typeof richFamily>>;
  const state = async (f: Rich) => ({
    a: await prisma.person.findUnique({ where: { id: f.a.id }, include: { media: true } }),
    r: await prisma.relationship.findUnique({ where: { id: f.r.id }, include: { media: true } }),
    s: await prisma.source.findUnique({ where: { id: f.s.id } }),
    e: await prisma.event.findUnique({ where: { id: f.e.id } }),
    pn: await prisma.personName.findUnique({ where: { id: f.pn.id } }),
    c: await prisma.citation.findUnique({ where: { id: f.c.id } }),
    x: await prisma.externalId.findUnique({ where: { id: f.x.id } }),
    raw: await prisma.importRawRecord.findUnique({ where: { id: f.raw.id } }),
  });

  // --- 1. Fehlendes Feld heißt „unverändert“ ---------------------------------

  it("fehlende Felder lassen alles stehen — bei jeder Art von Eintrag", async () => {
    const f = await richFamily();
    const before = await state(f);
    await run({
      version: 6,
      persons: [{ id: f.a.id, givenName: "Anna", media: [{ mediaId: f.m.id }] }],
      relationships: [{ id: f.r.id, type: "PARTNER_OF", fromPersonId: f.r.fromPersonId, toPersonId: f.r.toPersonId, media: [{ mediaId: f.m.id }] }],
      media: [{ id: f.m.id, fileName: "a.webp" }],
      sources: [{ id: f.s.id, title: "Kirchenbuch" }],
      events: [{ id: f.e.id, personId: f.a.id, type: "CUSTOM" }],
      personNames: [{ id: f.pn.id, personId: f.a.id }],
      citations: [{ id: f.c.id, sourceId: f.s.id, personId: f.a.id }],
      externalIds: [{ id: f.x.id, system: "RIN", value: "1", personId: f.a.id }],
      rawRecords: [{ id: f.raw.id, personId: f.a.id, recordType: "INDI" }],
    });
    expect(await state(f)).toEqual(before);
  });

  it("Datei der Version 1: neuere Angaben bleiben, geänderte kommen an", async () => {
    const f = await richFamily();
    const before = await state(f);
    const v1 = (over: Row) => ({
      version: 1,
      persons: [{ id: f.a.id, givenName: "Anna", familyName: sn, birthName: "Alt", gender: "FEMALE", birthDate: iso("1850-01-01"), birthPlace: "Celle", deathDate: null, deathPlace: null, notes: "Notiz", media: [], ...over }],
      relationships: [{ id: f.r.id, type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: f.r.fromPersonId, toPersonId: f.r.toPersonId, startDate: iso("1875-01-01"), endDate: null, notes: "Ehe", media: [] }],
      media: [],
    });
    await run(v1({}));
    expect(await state(f)).toEqual(before);
    // Anderes Datum ohne Genauigkeit: tagesgenau; der Rest bleibt.
    await run(v1({ birthDate: iso("1851-05-17"), birthPlace: "Peine" }));
    expect(await prisma.person.findUnique({ where: { id: f.a.id } })).toMatchObject({
      birthDate: D("1851-05-17"), birthDatePrecision: "DAY", birthDateQualifier: "EXACT", birthDateTo: null, birthPlace: "Peine", birthDatePhrase: "laut Kirchenbuch",
      nickname: "Änne", namePrefix: "Dr.", deathCause: "Typhus", deceased: true, deathDatePhrase: "Palmsonntag",
    });
  });

  it.each([["null", null], ["leerer Text", " "]])("ausdrücklich leer (%s) lässt alles stehen — bei jeder Art von Eintrag, ohne Hinweis", async (_, empty) => {
    const f = await richFamily();
    const before = await state(f);
    const none = (...fields: string[]) => Object.fromEntries(fields.map((k) => [k, empty]));
    // Wie ein Export ein leeres Datum schreibt: Genauigkeit und Zusatz stehen trotzdem da.
    const noDate = (k: string) => ({ [k]: null, [`${k}Precision`]: "DAY", [`${k}Qualifier`]: "EXACT", [`${k}To`]: null, [`${k}ToPrecision`]: "DAY", [`${k}Phrase`]: empty });
    const plan = await run({
      version: 6,
      persons: [{ id: f.a.id, givenName: "Anna", gender: "UNKNOWN", ...none("familyName", "birthName", "nickname", "namePrefix", "nameSuffix", "birthPlace", "deathPlace", "deathCause", "notes"), ...noDate("birthDate"), ...noDate("deathDate"), deceased: false }],
      relationships: [{ id: f.r.id, type: "PARTNER_OF", fromPersonId: f.r.fromPersonId, toPersonId: f.r.toPersonId, ...none("startPlace", "endPlace", "notes"), ...noDate("startDate"), ...noDate("endDate") }],
      sources: [{ id: f.s.id, title: "Kirchenbuch", ...none("kindLabel", "provider", "author", "repository", "callNumber", "url", "notes"), mediaId: null, ...noDate("date") }],
      events: [{ id: f.e.id, personId: f.a.id, type: "CUSTOM", ...none("label", "place", "address", "value", "cause", "age", "agency", "notes"), ...noDate("date") }],
      personNames: [{ id: f.pn.id, personId: f.a.id, ...none("givenName", "familyName", "prefix", "suffix", "nickname", "label", "notes") }],
      citations: [{ id: f.c.id, sourceId: f.s.id, personId: f.a.id, ...none("detail", "url", "text"), confidence: null }],
      externalIds: [{ id: f.x.id, system: "RIN", value: "", personId: f.a.id }],
      rawRecords: [{ id: f.raw.id, personId: f.a.id, recordType: "INDI", content: null, ...none("xref", "reason") }],
    });
    expect(await state(f)).toEqual(before);
    expect(plan.warnings).toEqual([]);
  });

  it("Datum: leere Nebenangaben bleiben beim selben Datum, ein anderes löst Bereichsende und leeren Wortlaut ab", async () => {
    const f = await richFamily();
    const birth = async (over: Row) => {
      await run({ version: 6, persons: [{ id: f.a.id, givenName: "Anna", ...over }], relationships: [] });
      return prisma.person.findUnique({ where: { id: f.a.id } });
    };
    // Dasselbe Datum, Ende und Wortlaut leer.
    expect(await birth({ birthDate: iso("1850-01-01"), birthDatePrecision: "YEAR", birthDateQualifier: "BETWEEN", birthDateTo: null, birthDatePhrase: null })).toEqual(f.a);
    // Nur ein Wortlaut, kein Datum: Das vorhandene Datum bleibt samt Wortlaut …
    expect(await birth({ birthDate: null, birthDatePhrase: "Ostern" })).toEqual(f.a);
    // … ohne vorhandenes Datum wird der andere Wortlaut übernommen; ein Datum dazu lässt ihn stehen.
    expect(await birth({ deathDate: null, deathDatePhrase: "Ostern" })).toMatchObject({ deathDate: null, deathDatePhrase: "Ostern" });
    expect(await birth({ deathDate: iso("1890-04-06"), deathDatePhrase: null })).toMatchObject({ deathDate: D("1890-04-06"), deathDatePhrase: "Ostern" });
    // Ein anderes Datum ersetzt das alte als Ganzes.
    expect(await birth({ birthDate: iso("1852-01-01"), birthDatePrecision: "YEAR", birthDateQualifier: "ABOUT", birthDateTo: null, birthDatePhrase: null })).toMatchObject({
      birthDate: D("1852-01-01"), birthDatePrecision: "YEAR", birthDateQualifier: "ABOUT", birthDateTo: null, birthDatePhrase: null,
    });
  });

  it("„verstorben“ wird nie zurückgenommen, true setzt es; false und 0 sind Angaben", async () => {
    const f = await richFamily();
    const e = await prisma.event.create({ data: { id: id("e"), personId: f.a.id, type: "BURIAL", isAlternative: true, sortOrder: 5 } });
    await run({
      version: 6,
      persons: [{ id: f.a.id, givenName: "Anna", deceased: false }, { id: f.b.id, givenName: "Bernd", deceased: true }],
      relationships: [],
      events: [{ id: e.id, personId: f.a.id, type: "BURIAL", isAlternative: false, sortOrder: 0 }],
    });
    expect((await prisma.person.findUnique({ where: { id: f.a.id } }))!.deceased).toBe(true);
    expect((await prisma.person.findUnique({ where: { id: f.b.id } }))!.deceased).toBe(true);
    expect(await prisma.event.findUnique({ where: { id: e.id } })).toMatchObject({ isAlternative: false, sortOrder: 0 });
  });

  it("Auffangwerte („unbekannt“, „Sonstige“) überschreiben keine genauere Angabe; „überholt“ wird nie zurückgenommen", async () => {
    const f = await richFamily();
    const before = await state(f);
    await run({
      version: 6,
      persons: [{ id: f.a.id, givenName: "Anna", gender: "UNKNOWN" }],
      relationships: [{ id: f.r.id, type: "PARTNER_OF", subtype: "PARTNER_UNKNOWN", fromPersonId: f.r.fromPersonId, toPersonId: f.r.toPersonId }],
      sources: [{ id: f.s.id, title: "Kirchenbuch", kind: "OTHER" }],
      personNames: [{ id: f.pn.id, personId: f.a.id, type: "OTHER" }],
      citations: [{ id: f.c.id, sourceId: f.s.id, personId: f.a.id, fact: "OTHER" }],
      rawRecords: [{ id: f.raw.id, personId: f.a.id, recordType: "INDI", superseded: false }],
    });
    expect(await state(f)).toEqual(before);

    // Umgekehrt füllt eine genauere Angabe den Auffangwert, und „überholt“ wird gesetzt.
    await prisma.relationship.update({ where: { id: f.r.id }, data: { subtype: "PARTNER_UNKNOWN" } });
    await prisma.importRawRecord.update({ where: { id: f.raw.id }, data: { supersededAt: null } });
    await run({
      version: 6,
      persons: [],
      relationships: [{ id: f.r.id, type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: f.r.fromPersonId, toPersonId: f.r.toPersonId }],
      rawRecords: [{ id: f.raw.id, personId: f.a.id, recordType: "INDI", superseded: true }],
    });
    const after = await state(f);
    expect(after.r!.subtype).toBe("MARRIED");
    expect(after.raw!.supersededAt).not.toBeNull();
  });

  it("geänderte Angaben kommen bei jeder Art an; anderes am Eintrag bleibt", async () => {
    const f = await richFamily();
    const before = await state(f);
    await run({
      version: 6,
      persons: [{ id: f.a.id, givenName: "Änne", gender: "OTHER", birthDate: iso("1849-03-01"), birthDatePrecision: "MONTH", birthDateQualifier: "PERIOD", birthDateTo: iso("1851-01-01"), birthDateToPrecision: "YEAR", media: [{ mediaId: f.m.id, isPrimary: false }] }],
      relationships: [{ id: f.r.id, type: "PARTNER_OF", subtype: "DIVORCED", fromPersonId: f.r.fromPersonId, toPersonId: f.r.toPersonId, endDate: iso("1880-05-06") }],
      media: [{ id: f.m.id, fileName: "a.webp" }],
      sources: [{ id: f.s.id, title: "Neuer Titel", kind: "CENSUS", url: "keine Adresse", mediaId: "gibt-es-nicht" }],
      events: [{ id: f.e.id, personId: f.a.id, type: "BURIAL", isAlternative: true, sortOrder: 9 }],
      personNames: [{ id: f.pn.id, personId: f.a.id, type: "ALIAS", notes: "neu" }],
      citations: [{ id: f.c.id, sourceId: f.s.id, personId: f.a.id, fact: "DEATH", confidence: "LOW", url: "https://example.test/neu" }],
      externalIds: [{ id: f.x.id, system: "RIN", value: "2", personId: f.b.id }],
      rawRecords: [{ id: f.raw.id, personId: f.a.id, recordType: "FAM", content: { c: 3 }, superseded: false }],
    });
    const now = await state(f);
    expect({ ...now.a, updatedAt: null }).toEqual({
      ...before.a, updatedAt: null, givenName: "Änne", gender: "OTHER", birthDate: D("1849-03-01"), birthDatePrecision: "MONTH", birthDateQualifier: "PERIOD", birthDateTo: D("1851-01-01"), birthDateToPrecision: "YEAR",
      media: [{ ...before.a!.media[0], isPrimary: false }],
    });
    expect(now.a!.updatedAt.getTime()).toBeGreaterThan(before.a!.updatedAt.getTime());
    expect(now.r).toEqual({ ...before.r, subtype: "DIVORCED", endDate: D("1880-05-06") });
    expect({ ...now.s, updatedAt: null }).toEqual({ ...before.s, updatedAt: null, title: "Neuer Titel", kind: "CENSUS" });
    expect({ ...now.e, updatedAt: null }).toEqual({ ...before.e, updatedAt: null, type: "BURIAL", isAlternative: true, sortOrder: 9 });
    expect(now.pn).toEqual({ ...before.pn, type: "ALIAS", notes: "neu" });
    expect(now.c).toEqual({ ...before.c, fact: "DEATH", confidence: "LOW", url: "https://example.test/neu" });
    expect(now.x).toEqual({ ...before.x, value: "2", personId: f.b.id });
    expect(now.raw).toEqual({ ...before.raw, recordType: "FAM", content: { c: 3 }, sizeBytes: 7 });
  });

  it("neuer Eintrag ohne diese Felder: Vorgaben wie bisher", async () => {
    const [p, q, r, s, e, nm, c] = ["p", "q", "r", "s", "e", "n", "c"].map(id);
    await run({
      version: 1,
      persons: [{ id: p, givenName: "Neu", birthDate: iso("1900-02-03") }, { id: q, givenName: "Kind" }],
      relationships: [{ id: r, type: "PARENT_OF", fromPersonId: p, toPersonId: q }],
      sources: [{ id: s, title: "T" }],
      events: [{ id: e, personId: p, type: "BAPTISM" }],
      personNames: [{ id: nm, personId: p, familyName: "X" }],
      citations: [{ id: c, sourceId: s, personId: p }],
    });
    expect(await prisma.person.findUnique({ where: { id: p } })).toMatchObject({ gender: "UNKNOWN", birthDatePrecision: "DAY", deceased: false, familyName: null });
    expect(await prisma.relationship.findUnique({ where: { id: r } })).toMatchObject({ subtype: "BIOLOGICAL" });
    expect(await prisma.source.findUnique({ where: { id: s } })).toMatchObject({ kind: "OTHER", createdById: admin.userId });
    expect(await prisma.event.findUnique({ where: { id: e } })).toMatchObject({ isAlternative: false, sortOrder: 0 });
    expect(await prisma.personName.findUnique({ where: { id: nm } })).toMatchObject({ type: "OTHER" });
    expect(await prisma.citation.findUnique({ where: { id: c } })).toMatchObject({ fact: "OTHER" });
  });

  it("Rundlauf: der ganze Bestand exportiert und eingespielt ändert nichts, auch keine Zeitstempel", async () => {
    await richFamily();
    const snapshot = async () => ({
      persons: await prisma.person.findMany({ orderBy: { id: "asc" }, include: { media: true } }),
      relationships: await prisma.relationship.findMany({ orderBy: { id: "asc" }, include: { media: true } }),
      sources: await prisma.source.findMany({ orderBy: { id: "asc" }, include: { images: true } }),
      events: await prisma.event.findMany({ orderBy: { id: "asc" }, include: { media: true } }),
      names: await prisma.personName.findMany({ orderBy: { id: "asc" } }),
      citations: await prisma.citation.findMany({ orderBy: { id: "asc" }, include: { media: true } }),
      externalIds: await prisma.externalId.findMany({ orderBy: { id: "asc" } }),
      raw: await prisma.importRawRecord.findMany({ orderBy: { id: "asc" } }),
      places: await prisma.place.findMany({ orderBy: { id: "asc" } }),
      media: await prisma.mediaAsset.findMany({ orderBy: { id: "asc" } }),
    });
    const before = await snapshot();
    const { data } = await buildExport(admin);
    const plan = await run(data as unknown as File_);
    expect(plan.persons).toEqual({ create: 0, update: before.persons.length });
    expect(plan.relationships).toEqual({ create: 0, update: before.relationships.length });
    expect(plan.warnings).toEqual([]);
    expect(await snapshot()).toEqual(before);
  }, 120_000);

  // --- 2. Zusammengeführte Personen -------------------------------------------

  it("alte Sicherung nach dem Zusammenführen: niemand wird wiederbelebt, nichts geleert, alles folgt der Umleitung", async () => {
    const keep = await person("keep", { birthDate: D("1801-04-02") });
    const gone = await person("gone", { birthDate: D("1801-01-01"), birthDatePrecision: "YEAR", birthPlace: "Celle", nickname: "Änne", deceased: true });
    const child = await person("child", { givenName: "Clara" });
    const spouse = await person("spouse", { givenName: "Bernd", gender: "MALE" });
    const other = await person("other", { givenName: "Dora" });
    const rk = await prisma.relationship.create({ data: { id: id("rk"), type: "PARENT_OF", fromPersonId: keep.id, toPersonId: child.id } });
    const rx = await prisma.relationship.create({ data: { id: id("rx"), type: "PARENT_OF", fromPersonId: gone.id, toPersonId: child.id, notes: "aus dem Doppel" } });
    const [sf, st] = [gone.id, spouse.id].sort();
    await prisma.relationship.create({ data: { id: id("rs"), type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: sf, toPersonId: st, startPlace: "Peine" } });
    const s = await prisma.source.create({ data: { id: id("s"), title: "Quelle" } });
    const job = { type: "OCCUPATION" as const, value: "Näherin" };
    const ek = await prisma.event.create({ data: { id: id("ek"), personId: keep.id, ...job } });
    const ex = await prisma.event.create({ data: { id: id("ex"), personId: gone.id, ...job } });
    await prisma.event.create({ data: { id: id("ey"), personId: gone.id, type: "BAPTISM", place: "Celle" } });
    await prisma.citation.create({ data: { id: id("ck"), sourceId: s.id, personId: keep.id, fact: "BIRTH", detail: "S. 1" } });
    await prisma.citation.create({ data: { id: id("cx"), sourceId: s.id, personId: gone.id, fact: "BIRTH", detail: "S. 1" } });
    await prisma.citation.create({ data: { id: id("ce"), sourceId: s.id, personId: gone.id, eventId: ex.id, fact: "EVENT", detail: "S. 2" } });
    await prisma.citation.create({ data: { id: id("cr"), sourceId: s.id, relationshipId: rx.id, fact: "PARENTAGE", detail: "S. 3" } });
    for (const p of [keep, gone]) await prisma.personName.create({ data: { id: id("n"), personId: p.id, type: "ALIAS", givenName: "Anni" } });
    await prisma.externalId.create({ data: { id: id("x"), system: "RIN", value: "9", personId: gone.id } });
    await prisma.importRawRecord.create({ data: { id: id("w"), personId: gone.id, recordType: "INDI", content: { a: 1 }, sizeBytes: 7 } });
    const ids = [keep.id, gone.id, child.id, spouse.id, other.id];

    const backup = await exportOf(ids);
    expect(backup.persons).toHaveLength(5);
    expect(backup.relationships).toHaveLength(3);
    await mergePersons(admin, { keepId: keep.id, mergeId: gone.id });
    await prisma.person.update({ where: { id: other.id }, data: { deceased: true } });

    const snapshot = async () => JSON.stringify(await exportOf(ids));
    const before = await snapshot();
    const personCount = await prisma.person.count();
    expect(JSON.parse(before).persons.find((p: Row) => p.id === keep.id)).toMatchObject({ birthPlace: "Celle", nickname: "Änne", deceased: true });

    const plan = await run(backup);
    expect(plan.persons).toEqual({ create: 0, update: 4 });
    expect(plan.relationships.create).toBe(0);
    expect(plan.events.create).toBe(0);
    expect(plan.citations.create).toBe(0);
    expect(plan.personNames.create).toBe(0);
    expect(plan.merged).toHaveLength(1);
    expect(plan.merged[0]).toMatchObject({ into: { id: keep.id }, from: [{ id: gone.id }], filled: [] });
    expect(await prisma.person.findUnique({ where: { id: gone.id } })).toBeNull();
    expect(await prisma.person.count()).toBe(personCount);
    expect(await snapshot()).toBe(before);
    expect(await prisma.relationship.count({ where: { id: { in: [rk.id, rx.id] } } })).toBe(1);
    expect(await prisma.event.count({ where: { id: { in: [ek.id, ex.id] } } })).toBe(1);
  });

  it("Datei nur mit der alten Kennung: Leeres wird ergänzt, Abweichendes gezeigt und nicht überschrieben, Neues hängt an der bleibenden Person", async () => {
    const keep = await person("keep", { birthPlace: "Celle", birthDate: D("1801-04-02") });
    const gone = await person("gone");
    const parent = await person("parent", { givenName: "Paul", gender: "MALE" });
    await mergePersons(admin, { keepId: keep.id, mergeId: gone.id });
    const [e, r, s, c] = ["e", "r", "s", "c"].map(id);
    const plan = await run({
      version: 6,
      persons: [{ id: gone.id, givenName: "Anna", familyName: sn, birthPlace: "Peine", birthDate: iso("1801-04-02"), nickname: "Anni", notes: null, deceased: true }],
      relationships: [
        { id: r, type: "PARENT_OF", fromPersonId: parent.id, toPersonId: gone.id },
        { id: id("self"), type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: keep.id, toPersonId: gone.id },
      ],
      sources: [{ id: s, title: "Quelle" }],
      events: [{ id: e, personId: gone.id, type: "BAPTISM", place: "Celle" }],
      citations: [{ id: c, sourceId: s, personId: gone.id, eventId: e, fact: "EVENT" }],
    });
    expect(plan.persons).toEqual({ create: 0, update: 0 });
    expect(plan.merged[0].filled.sort()).toEqual(["Rufname", "Verstorben"]);
    expect(plan.merged[0].kept).toEqual(["Geburtsort"]);
    expect(plan.warnings.filter((w: string) => w.includes("zusammengeführt"))).toHaveLength(1);
    expect(await prisma.person.findUnique({ where: { id: gone.id } })).toBeNull();
    expect(await prisma.person.findUnique({ where: { id: keep.id } })).toMatchObject({ birthPlace: "Celle", nickname: "Anni", deceased: true, birthDatePrecision: "DAY" });
    expect(await prisma.relationship.findUnique({ where: { id: r } })).toMatchObject({ fromPersonId: parent.id, toPersonId: keep.id });
    expect(await prisma.relationship.count({ where: { OR: [{ fromPersonId: keep.id }, { toPersonId: keep.id }] } })).toBe(1);
    expect(await prisma.event.findUnique({ where: { id: e } })).toMatchObject({ personId: keep.id });
    expect(await prisma.citation.findUnique({ where: { id: c } })).toMatchObject({ personId: keep.id, eventId: e });
  });

  it("zwei aufgegangene Personen mit verschiedenen Angaben: nichts wird geraten", async () => {
    const keep = await person("keep");
    const [x1, x2] = [await person("x1"), await person("x2")];
    await mergePersons(admin, { keepId: keep.id, mergeId: x1.id });
    await mergePersons(admin, { keepId: keep.id, mergeId: x2.id });
    const plan = await run({ version: 6, persons: [{ id: x1.id, givenName: "Anna", birthPlace: "Celle", nickname: "Anni" }, { id: x2.id, givenName: "Anna", birthPlace: "Peine", nickname: "Anni" }], relationships: [] });
    expect(plan.merged[0]).toMatchObject({ filled: ["Rufname"], kept: ["Geburtsort"] });
    expect(await prisma.person.findUnique({ where: { id: keep.id } })).toMatchObject({ birthPlace: null, nickname: "Anni" });
  });

  it("eine umgeleitete Beziehung macht keinen dritten leiblichen Elternteil", async () => {
    const [keep, gone, p1, p2, p3] = [await person("k"), await person("g"), await person("p1"), await person("p2"), await person("p3")];
    for (const p of [p1, p2]) await prisma.relationship.create({ data: { id: id("r"), type: "PARENT_OF", fromPersonId: p.id, toPersonId: keep.id } });
    await mergePersons(admin, { keepId: keep.id, mergeId: gone.id });
    const plan = await run({ version: 6, persons: [], relationships: [{ id: id("r3"), type: "PARENT_OF", fromPersonId: p3.id, toPersonId: gone.id }] });
    expect(plan.relationships.create).toBe(0);
    expect(plan.warnings).toHaveLength(1);
    expect(await prisma.relationship.count({ where: { toPersonId: keep.id } })).toBe(2);
  });

  it("Bilder folgen der Umleitung; das Porträt der bleibenden Person bleibt", async () => {
    const [keep, gone] = [await person("keep"), await person("gone")];
    const image = (k: string) => prisma.mediaAsset.create({ data: { id: id(k), storageKey: `originals/${id("k")}.webp`, mimeType: "image/webp", sizeBytes: 1, fileName: `${k}.webp` } });
    const [portrait, old] = [await image("m1"), await image("m2")];
    await prisma.personMedia.create({ data: { personId: keep.id, mediaId: portrait.id, isPrimary: true } });
    await mergePersons(admin, { keepId: keep.id, mergeId: gone.id });
    await run({
      version: 6,
      persons: [{ id: keep.id, givenName: "Anna", media: [{ mediaId: portrait.id, isPrimary: false }] }, { id: gone.id, givenName: "Anna", media: [{ mediaId: old.id, isPrimary: true }] }],
      relationships: [],
      media: [{ id: portrait.id, fileName: "m1.webp" }, { id: old.id, fileName: "m2.webp" }],
    });
    const links = await prisma.personMedia.findMany({ where: { personId: keep.id } });
    expect(new Map(links.map((l) => [l.mediaId, l.isPrimary]))).toEqual(new Map([[portrait.id, true], [old.id, false]]));
  });

  // --- 3. Alles oder nichts ----------------------------------------------------

  it("bricht der Import spät ab, bleibt nichts zurück — keine Einträge, kein Bild, kein Protokoll", async () => {
    const old = await person("old", { notes: "vorher" });
    const [p, m] = [id("p"), id("m")];
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#336699" } }).png().toBuffer();
    const zipOf = async (content: unknown) => {
      const zip = new JSZip();
      zip.file(
        "stammbaum.json",
        JSON.stringify({
          version: 6,
          persons: [{ id: old.id, givenName: "Anna", notes: "nachher" }, { id: p, givenName: "Neu", media: [{ mediaId: m, isPrimary: true }] }],
          relationships: [],
          media: [{ id: m, fileName: "neu.png" }],
          places: [{ text: `${tag}-ort`, source: "AI", latitude: 52, longitude: 10 }],
          rawRecords: [{ id: `${p}-raw`, personId: p, recordType: "INDI", content }],
        }),
      );
      zip.file("media/neu.png", png);
      return zip.generateAsync({ type: "nodebuffer" });
    };
    const files = async () => (await readdir(mediaDir, { recursive: true })).filter((f) => f.endsWith(".webp"));
    const audits = await prisma.auditLog.count();
    const filesBefore = (await files()).length;
    // Postgres nimmt kein NUL-Zeichen in JSON an — der Fehler kommt erst bei den Rohdaten, ganz am Ende.
    const res = await send(await zipOf({ kaputt: "\u0000" }), true, "test.zip");
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await prisma.person.findUnique({ where: { id: old.id } }))!.notes).toBe("vorher");
    expect(await prisma.person.findUnique({ where: { id: p } })).toBeNull();
    expect(await prisma.mediaAsset.findUnique({ where: { id: m } })).toBeNull();
    expect(await files()).toHaveLength(filesBefore);
    expect(await prisma.auditLog.count()).toBe(audits);
    expect(res.body.error).toContain("nichts geändert");

    // Dieselbe Datei ohne den Fehler: alles da, ein Paket, ein Sammeleintrag (plus der Ort).
    const ok = await send(await zipOf({ heil: 1 }), true, "test.zip");
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await prisma.person.findUnique({ where: { id: old.id } }))!.notes).toBe("nachher");
    expect(await prisma.personMedia.findMany({ where: { personId: p } })).toMatchObject([{ mediaId: m, isPrimary: true }]);
    const entry = (await prisma.auditLog.findFirst({ where: { entityType: "ImportBatch", personIds: { has: p } }, include: { changeSet: { include: { entries: true } } } }))!;
    expect(entry.personIds.sort()).toEqual([old.id, p].sort());
    expect(entry.changeSet).toMatchObject({ kind: "IMPORT", title: "Daten eingespielt („test.zip“)" });
    expect(entry.changeSet!.entries.map((x) => x.entityType).sort()).toEqual(["ImportBatch", "Place"]);
  });

  it("ein unlesbares Bild im Archiv wird übersprungen, der Rest kommt an", async () => {
    const [p, m] = [id("p"), id("m")];
    const zip = new JSZip();
    zip.file("stammbaum.json", JSON.stringify({ version: 6, persons: [{ id: p, givenName: "Neu", media: [{ mediaId: m, isPrimary: true }] }], relationships: [], media: [{ id: m, fileName: "kaputt.png" }] }));
    zip.file("media/kaputt.png", "kein Bild");
    const res = await send(await zip.generateAsync({ type: "nodebuffer" }), true, "test.zip");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.plan.warnings).toContain("Bild kaputt.png übersprungen: nicht lesbar.");
    expect(await prisma.person.findUnique({ where: { id: p }, include: { media: true } })).toMatchObject({ givenName: "Neu", media: [] });
    expect(await prisma.mediaAsset.findUnique({ where: { id: m } })).toBeNull();
  });

  it("lehnt Unbrauchbares mit 400 und Meldung ab", async () => {
    const empty = await new JSZip().file("anderes.txt", "x").generateAsync({ type: "nodebuffer" });
    expect(await send(empty, true, "test.zip")).toMatchObject({ status: 400, body: { error: "Im Archiv fehlt stammbaum.json." } });
    expect((await send(Buffer.from("kein JSON"), true)).status).toBe(400);
    const wrong = await send({ version: 6, persons: [{ id: id("p") }], relationships: [] }, true);
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toContain("entspricht nicht dem Austauschformat");
  });

  it("nur Administratoren — auch keine Vorschau für andere", async () => {
    const editor = (await scopeForEmail("editor@example.test"))!;
    session.current = { user: { id: editor.userId, role: "EDITOR" } };
    expect((await send({ version: 6, persons: [], relationships: [] }, false)).status).toBe(403);
    expect((await send({ version: 6, persons: [], relationships: [] }, true)).status).toBe(403);
  });
});
