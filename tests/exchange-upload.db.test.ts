/**
 * Große Sicherung einspielen: Hochladen in Stücken und Aufräumen
 * (lib/services/exchange-upload.ts), Rundlauf eines großen Bestands mit
 * Bildern in Teilen (exchange-import.ts), Fehler mittendrin ohne Reste.
 * Erfundene Daten; räumt auf. Überspringt sich ohne Datenbank.
 */
import { mkdir, mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import JSZip from "jszip";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { textBytes } from "@/lib/download";
import { processAndStoreImage } from "@/lib/media-processing";
import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { scopeForEmail } from "@/lib/services";
import { exchangeJson, mediaFilesOf, planExport } from "@/lib/services/exchange-export";
import { importWorkRoot } from "@/lib/services/exchange-file";
import {
  discardExchangeUpload,
  exchangeImportResult,
  MAX_BACKUP_BYTES,
  startExchangeImport,
  startExchangeUpload,
  sweepExchangeUploads,
  UPLOAD_PIECE_BYTES,
  UPLOAD_TTL_MS,
  writeExchangePiece,
} from "@/lib/services/exchange-upload";
import { exportArchive } from "@/lib/services/export-archive";
import { collect } from "./collect";
import { mockDbSkipReason } from "./db-ready";
import { createLargeStock } from "./large-stock";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Tests „Große Sicherung einspielen“ übersprungen: ${skipReason}\n`);

const PREFIX = "einspiel-";
async function* once(content: Uint8Array) {
  yield content;
}

describe.skipIf(Boolean(skipReason))("Große Sicherung einspielen (Testdatenbank)", () => {
  const startedAt = new Date();
  let admin: Scope;
  let other: Scope;
  let mediaDir = "";
  const previousMediaDir = process.env.MEDIA_DIR;

  const files = async () => (await readdir(importWorkRoot()).catch(() => [] as string[])).sort();
  let before: string[] = [];
  const left = async () => (await files()).filter((f) => !before.includes(f));
  const images = async () => (await readdir(mediaDir, { recursive: true })).filter((f) => f.endsWith(".webp")).length;

  beforeAll(async () => {
    mediaDir = await mkdtemp(path.join(os.tmpdir(), "einspielen-test-"));
    process.env.MEDIA_DIR = mediaDir;
    admin = (await scopeForEmail("admin@example.test"))!;
    other = { ...admin, userId: "jemand-anderes" };
    // Reste früherer Versuche dieses Benutzers verwerfen.
    const { upload } = await startExchangeUpload(admin, 1);
    await discardExchangeUpload(admin, upload);
    before = await files();
  });
  afterEach(async () => expect(await left()).toEqual([]));
  afterAll(async () => {
    process.env.MEDIA_DIR = previousMediaDir;
    if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
    await prisma.person.deleteMany({ where: { id: { startsWith: PREFIX } } });
    await prisma.source.deleteMany({ where: { id: { startsWith: PREFIX } } });
    await prisma.mediaAsset.deleteMany({ where: { id: { startsWith: PREFIX } } });
    const mine = { createdAt: { gte: startedAt }, userId: admin.userId };
    await prisma.auditLog.deleteMany({ where: mine });
    await prisma.changeSet.deleteMany({ where: mine });
    await prisma.$disconnect();
  });

  /** Hochladen in Stücken zu `piece` Bytes. */
  async function upload(content: Uint8Array, piece = UPLOAD_PIECE_BYTES): Promise<string> {
    const { upload: id } = await startExchangeUpload(admin, content.length);
    for (let at = 0; at < content.length; at += piece) {
      expect(await writeExchangePiece(admin, id, at, once(content.subarray(at, at + piece)))).toEqual({ received: Math.min(at + piece, content.length) });
    }
    return id;
  }
  async function result(id: string, size: number, apply: boolean, name = "test.zip") {
    await startExchangeImport(admin, { upload: id, size, name, apply });
    for (;;) {
      const done = await exchangeImportResult(admin, id, 1000);
      if (done) return done.plan;
    }
  }
  const small = Buffer.from(JSON.stringify({ version: 6, persons: [{ id: `${PREFIX}klein`, givenName: "Klara" }], relationships: [] }));

  it("Rundlauf: großer Bestand mit Bildern, gelöscht und zurückgeholt, ist wie vorher", async () => {
    // Mehr Datensätze als ein Teil (500) bei jeder Art mit Bezug aufeinander.
    const stock = await createLargeStock(PREFIX, 2_400, { couples: true, every: 4 });
    const mine = { where: { id: { startsWith: PREFIX } }, orderBy: { id: "asc" as const } };
    const strip = (rows: object[]) => rows.map((r) => ({ ...r, createdAt: null, updatedAt: null, storageKey: null, thumbnailKey: null, sizeBytes: null, uploadedById: null, createdById: null }));
    const snapshot = async () => ({
      persons: strip(await prisma.person.findMany(mine)),
      relationships: strip(await prisma.relationship.findMany(mine)),
      events: strip(await prisma.event.findMany(mine)),
      names: strip(await prisma.personName.findMany(mine)),
      sources: strip(await prisma.source.findMany(mine)),
      citations: strip(await prisma.citation.findMany(mine)),
      externalIds: strip(await prisma.externalId.findMany(mine)),
      raw: strip(await prisma.importRawRecord.findMany(mine)),
      media: strip(await prisma.mediaAsset.findMany(mine)),
      portraits: (await prisma.personMedia.findMany({ where: { mediaId: { startsWith: PREFIX } }, orderBy: { mediaId: "asc" } })).map((l) => [l.personId, l.mediaId, l.isPrimary]),
    });
    try {
      const image = await processAndStoreImage(await sharp({ create: { width: 40, height: 30, channels: 3, background: "#336699" } }).png().toBuffer());
      for (const { id } of await prisma.mediaAsset.findMany(mine)) await prisma.mediaAsset.update({ where: { id }, data: { ...image, storageKey: `${image.storageKey}?${id}`, thumbnailKey: `${image.thumbnailKey}?${id}`, fileName: `${id}.webp` } });
      const saved = await snapshot();
      const plan = await planExport(admin);
      // Nur der eigene Bestand: Bilder anderer Mock-Personen liegen nicht in diesem Medienordner.
      const keys = new Map([...mediaFilesOf(plan)].filter(([name]) => name.startsWith(PREFIX)).map(([name, key]) => [name, key.split("?")[0]]));
      const archive = await collect(exportArchive("stammbaum.json", textBytes(exchangeJson(plan)), keys));
      await prisma.person.deleteMany({ where: { id: { startsWith: PREFIX } } });
      await prisma.source.deleteMany({ where: { id: { startsWith: PREFIX } } });
      await prisma.mediaAsset.deleteMany({ where: { id: { startsWith: PREFIX } } });
      const imagesBefore = await images();

      const id = await upload(archive, 100_000);
      const preview = await result(id, archive.length, false);
      expect(preview.persons.create).toBe(stock.counts.persons);
      expect(preview.relationships.create).toBe(stock.counts.relationships);
      expect(preview.media.create).toBe(stock.counts.media);
      expect(await prisma.person.count({ where: { id: { startsWith: PREFIX } } })).toBe(0);
      expect(await left()).toHaveLength(1); // die Datei wartet auf „Import ausführen“
      expect(await result(id, archive.length, true)).toEqual(preview);

      expect(await snapshot()).toEqual(saved);
      expect(await images()).toBe(imagesBefore + 2 * stock.counts.media);
      const order = await prisma.event.findMany({ where: { id: { startsWith: `${PREFIX}e` } }, orderBy: { createdAt: "asc" }, select: { id: true } });
      expect(order.map((e) => e.id)).toEqual(order.map((e) => e.id).sort());
    } finally {
      await stock.remove();
    }
  }, 240_000);

  it("Hochladen: Wiederholtes ersetzt, Fehlendes, Fremdes und Unvollständiges wird abgelehnt", async () => {
    const { upload: id, pieceBytes } = await startExchangeUpload(admin, small.length);
    expect(pieceBytes).toBe(UPLOAD_PIECE_BYTES);
    await expect(writeExchangePiece(admin, id, 10, once(small))).rejects.toMatchObject({ code: "CONFLICT" });
    await writeExchangePiece(admin, id, 0, once(Buffer.from("halbes Stück")));
    // Verbindung bricht mitten im Stück ab …
    const broken = async function* () {
      yield small.subarray(0, 5);
      throw new Error("aborted");
    };
    await expect(writeExchangePiece(admin, id, 0, broken())).rejects.toThrow("aborted");
    await expect(startExchangeImport(admin, { upload: id, size: small.length, name: "", apply: false })).rejects.toThrow(/nicht vollständig/);
    // … und dasselbe Stück kommt noch einmal.
    expect(await writeExchangePiece(admin, id, 0, once(small))).toEqual({ received: small.length });
    await expect(writeExchangePiece(admin, id, 0, once(new Uint8Array(UPLOAD_PIECE_BYTES + 1)))).rejects.toMatchObject({ code: "VALIDATION" });
    await writeExchangePiece(admin, id, 0, once(small));

    // Ein anderer Administrator kommt nicht heran; Kennungen sind keine Pfade.
    for (const [scope, key] of [[other, id], [admin, "../../etc/passwd"], [admin, "x"]] as const) {
      await expect(writeExchangePiece(scope, key, 0, once(small))).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(startExchangeImport(scope, { upload: key, size: small.length, name: "", apply: true })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect((await result(id, small.length, false)).persons).toEqual({ create: 1, update: 0 });
    await discardExchangeUpload(admin, id);
    await expect(startExchangeImport(admin, { upload: id, size: small.length, name: "", apply: true })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("nur Administratoren; leere und übergroße Dateien werden vor dem Hochladen abgelehnt", async () => {
    const editor = (await scopeForEmail("editor@example.test"))!;
    await expect(startExchangeUpload(editor, 1)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(exchangeImportResult(editor, "x")).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const size of [0, -1, "5", MAX_BACKUP_BYTES + 1]) await expect(startExchangeUpload(admin, size)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("Aufräumen: neues Hochladen verwirft das alte, Liegengebliebenes verfällt, Unbrauchbares verschwindet sofort", async () => {
    const first = await upload(small);
    const second = await upload(small);
    expect(await left()).toHaveLength(1);
    await expect(startExchangeImport(admin, { upload: first, size: small.length, name: "", apply: false })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await sweepExchangeUploads();
    expect(await left()).toHaveLength(1);
    // Auch Reste eines abgestürzten Laufs.
    const work = path.join(importWorkRoot(), "arbeit-abgestuerzt");
    await mkdir(work);
    const old = new Date(Date.now() - UPLOAD_TTL_MS - 60_000);
    for (const f of await left()) await utimes(path.join(importWorkRoot(), f), old, old);
    await sweepExchangeUploads();
    expect(await left()).toEqual([]);
    await expect(startExchangeImport(admin, { upload: second, size: small.length, name: "", apply: false })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const bad = await upload(Buffer.from("PK kaputt"));
    await expect(result(bad, 9, false)).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await left()).toEqual([]);
  });

  it("Fehler mitten im Schreiben: keine Datensätze, keine Bilder, keine Zwischendateien; danach geht dieselbe Datei noch einmal", async () => {
    const zip = new JSZip();
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#993333" } }).png().toBuffer();
    // Die Rohdaten kommen zuletzt; eine dritte Zeile mit NUL lehnt Postgres ab.
    zip.file("stammbaum.json", JSON.stringify({
      version: 6,
      persons: Array.from({ length: 1_200 }, (_, i) => ({ id: `${PREFIX}f${i}`, givenName: "Fehler", media: i < 3 ? [{ mediaId: `${PREFIX}fm${i}` }] : [] })),
      relationships: [],
      media: [0, 1, 2].map((i) => ({ id: `${PREFIX}fm${i}`, fileName: `${i}.png` })),
      rawRecords: [{ id: `${PREFIX}fw`, personId: `${PREFIX}f0`, recordType: "INDI", content: { a: "\u0000" } }],
    }));
    for (const i of [0, 1, 2]) zip.file(`media/${i}.png`, png);
    const content = await zip.generateAsync({ type: "nodebuffer" });
    const imagesBefore = await images();
    const id = await upload(content);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(result(id, content.length, true)).rejects.toThrow(/nichts geändert/);
      expect(await prisma.person.count({ where: { id: { startsWith: `${PREFIX}f` } } })).toBe(0);
      expect(await prisma.mediaAsset.count({ where: { id: { startsWith: `${PREFIX}f` } } })).toBe(0);
      expect(await images()).toBe(imagesBefore);
      expect(await left()).toHaveLength(1); // nur die hochgeladene Datei, keine Zwischendateien
    }
    await discardExchangeUpload(admin, id);
  });

  it("zwei Anfragen zum selben Einspielen ergeben einen Lauf; verworfen wird erst danach", async () => {
    const id = await upload(small);
    const input = { upload: id, size: small.length, name: "doppelt.json", apply: true };
    await Promise.all([startExchangeImport(admin, input), startExchangeImport(admin, input)]);
    await expect(writeExchangePiece(admin, id, 0, once(small))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(startExchangeImport(admin, { ...input, apply: false })).rejects.toMatchObject({ code: "CONFLICT" });
    await discardExchangeUpload(admin, id);
    for (let done = null; !done; ) done = await exchangeImportResult(admin, id, 1000);
    expect(await prisma.auditLog.count({ where: { entityType: "ImportBatch", personIds: { has: `${PREFIX}klein` }, createdAt: { gte: startedAt } } })).toBe(1);
  });
});
