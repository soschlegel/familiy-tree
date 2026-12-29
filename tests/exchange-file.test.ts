/**
 * Sicherung in Stücken lesen (lib/json-stream.ts, lib/zip-read.ts,
 * lib/spool.ts, lib/services/exchange-file.ts): gleiches Ergebnis wie
 * JSON.parse bei jeder Stückelung, ZIP aus JSZip und aus der App, ZIP64,
 * Kaputtes und Bösartiges. Ohne Datenbank.
 */
import { readdir } from "node:fs/promises";
import { crc32, deflateRawSync } from "node:zlib";

import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";

import { readJsonObject } from "@/lib/json-stream";
import { importWorkRoot, openExchangeFile, type ExchangeUpload } from "@/lib/services/exchange-file";
import { zipStream, type ZipEntry } from "@/lib/zip-stream";
import { collect } from "./collect";
import { withExchangeFile } from "./exchange-upload";

const person = (id: string, over: object = {}) => ({ id, givenName: "Anna", ...over });
const minimal = { version: 6, persons: [person("p1")], relationships: [] };

async function* inPieces(text: string, size: number) {
  const bytes = Buffer.from(text, "utf8");
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}
/** Das gestückelt Gelesene wieder zu einem Objekt zusammengesetzt. */
async function read(text: string, size: number) {
  const out: Record<string, unknown> = {};
  for await (const part of readJsonObject(inPieces(text, size))) {
    if ("item" in part) (out[part.key] as unknown[]).push(part.item);
    else out[part.key] = "list" in part ? [] : part.value;
  }
  return out;
}

describe("JSON in Stücken", () => {
  const tricky = {
    version: 6,
    "Schlüssel \" mit ] } , \\": [1, "a,b]}", null, true, [1, [2, { x: "}" }]], {}],
    leer: [],
    objekt: { a: [1, 2, { b: "]" }], c: "\\\"" },
    text: "Umlaut äöü 🌳 \u0000 \n Ende\\",
    persons: [person("p1", { notes: 'Er sagte: "[{" \\' }), person("p2")],
    zahl: -1.5e3,
  };

  it.each([1, 2, 3, 7, 64, 100_000])("wie JSON.parse, Stücke zu %i Bytes, mit und ohne Einrückung", async (size) => {
    for (const text of [JSON.stringify(tricky), JSON.stringify(tricky, null, 2), ` \r\n${JSON.stringify(tricky, null, "\t").replaceAll("\n", "\r\n")}\n\n`]) {
      expect(await read(text, size)).toEqual(JSON.parse(text));
    }
    expect(await read("{}", size)).toEqual({});
  });

  it.each(["", "  ", "kein JSON", "[]", "null", '{"a":1,}', '{"a":[1,]}', '{"a":[,1]}', '{"a":[1 2]}', '{"a":[1}', '{"a":1]', '{"a" 1}', "{a:1}", '{"a":}', '{"a":1}}', '{"a":1} x', '{"a":[{"b":1]]}', '{"a":01}', '{"a":1 "b":2}', '{,"a":1}'])(
    "lehnt ab, was JSON.parse ablehnt: %s",
    async (text) => {
      for (const size of [1, 1000]) await expect(read(text, size)).rejects.toThrow(/kein gültiges JSON|unvollständig/);
    },
  );

  it("jede abgeschnittene Datei fällt auf", async () => {
    const text = JSON.stringify(tricky);
    const bytes = Buffer.byteLength(text);
    for (let n = 1; n < bytes; n += 3) await expect(read(Buffer.from(text).subarray(0, n).toString("latin1"), 50), `nach ${n} Bytes`).rejects.toThrow();
  });
});

describe("Sicherung lesen", () => {
  const open = <T>(content: string | Uint8Array, run: (u: ExchangeUpload) => Promise<T>) =>
    withExchangeFile(content, async (file) => {
      const upload = await openExchangeFile(file);
      try {
        return await run(upload);
      } finally {
        await upload.close();
      }
    });
  const ids = async (u: ExchangeUpload) => {
    const out: string[] = [];
    for await (const batch of u.batches("persons")) out.push(...batch.map((p) => p.id));
    return out;
  };
  const workFolders = async () => (await readdir(importWorkRoot()).catch(() => [])).filter((n) => n.startsWith("arbeit-"));
  let before: string[] | null = null;
  afterEach(async () => {
    // Nach jedem Test, auch nach Fehlern: keine Zwischendateien.
    before ??= [];
    expect(await workFolders()).toEqual(before);
  });

  it("Reihenfolge der Abschnitte und unbekannte Felder sind gleichgültig; fehlende Abschnitte gelten als leer", async () => {
    const data = { zukunft: [{ a: 1 }], citations: [{ id: "c", sourceId: "s", eventId: "e", personId: "p1", fact: "EVENT" }], events: [{ id: "e", personId: "p1", type: "BAPTISM" }], relationships: [], persons: [person("p2"), person("p1"), person("p2")], neu: { x: 1 }, version: 3 };
    await open(JSON.stringify(data, null, 4), async (u) => {
      expect(await ids(u)).toEqual(["p2", "p1", "p2"]);
      expect([...u.repeated.persons]).toEqual(["p2"]);
      expect([...u.refs.eventId.citations]).toEqual(["e"]);
      expect(u.media).toEqual([]);
      // Vorgaben des Schemas sind angewendet, beliebig oft lesbar.
      for (let i = 0; i < 2; i++) for await (const [e] of u.batches("events")) expect(e).toEqual({ id: "e", personId: "p1", type: "BAPTISM", media: [] });
      for await (const batch of u.batches("rawRecords")) expect(batch).toEqual([]);
    });
  });

  it("meldet Schemafehler mit Stelle", async () => {
    const bad = (data: unknown) => open(JSON.stringify(data), ids);
    await expect(bad({ version: 6, persons: [person("a"), { id: "b" }], relationships: [] })).rejects.toThrow("Datei entspricht nicht dem Austauschformat: persons.1.givenName Required");
    await expect(bad({ persons: [] })).rejects.toThrow("version Required; relationships Required");
    await expect(bad({ version: "6", persons: {}, relationships: [] })).rejects.toThrow(/version Expected number.*persons Expected array/);
    await expect(open('{"version":6,"persons":[],"relationships":[],"persons":[]}', ids)).rejects.toThrow("„persons“ steht zweimal darin");
  });

  it("Archiv von JSZip (ältere Sicherungen, komprimiert) und aus der App", async () => {
    const image = Buffer.from("x".repeat(100_000));
    const zip = new JSZip();
    zip.file("stammbaum.json", JSON.stringify(minimal, null, 2));
    zip.folder("media")!.file("Bild ä.webp", image).file("unter/ordner.webp", "u");
    const old = [await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), await zip.generateAsync({ type: "nodebuffer", streamFiles: true })];
    const own = await collect(zipStream([
      { name: "stammbaum.json", chunks: inPieces(JSON.stringify(minimal), 10) },
      { name: "media/" },
      { name: "media/Bild ä.webp", content: image },
      { name: "media/unter/ordner.webp", content: Buffer.from("u") },
    ]));
    for (const content of [...old, own]) {
      await open(content, async (u) => {
        expect(await ids(u)).toEqual(["p1"]);
        expect(await u.readFile("Bild ä.webp")).toEqual(image);
        expect(u.hasFile("unter/ordner.webp")).toBe(true);
        expect(u.hasFile("")).toBe(false);
        expect(await u.readFile("fehlt.webp")).toBeNull();
      });
    }
  });

  it("ZIP64: mehr als 65 535 Einträge", async () => {
    const many = function* (): Generator<ZipEntry> {
      for (let i = 0; i < 66_000; i++) yield { name: `media/${i}.webp` };
      yield { name: "stammbaum.json", content: Buffer.from(JSON.stringify(minimal)) };
    };
    await open(await collect(zipStream(many())), async (u) => {
      expect(await ids(u)).toEqual(["p1"]);
      expect(u.hasFile("65999.webp")).toBe(true);
    });
  });

  /** Archiv von Hand: Längen und Stellen auf Wunsch nur im ZIP64-Zusatz, Angaben fälschbar. */
  function handmade(files: { name: string; content: Buffer; claim?: number; flags?: number; method?: number }[], { wide = false } = {}) {
    const parts: Buffer[] = [];
    const directory: Buffer[] = [];
    let offset = 0;
    for (const f of files) {
      const packed = deflateRawSync(f.content);
      const name = Buffer.from(f.name);
      const crc = crc32(f.content);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(name.length, 26);
      const head = Buffer.alloc(46);
      head.writeUInt32LE(0x02014b50, 0);
      head.writeUInt16LE(f.flags ?? 0x800, 8);
      head.writeUInt16LE(f.method ?? 8, 10);
      head.writeUInt32LE(crc, 16);
      const values = [f.claim ?? f.content.length, packed.length, offset];
      head.writeUInt32LE(wide ? 0xffffffff : values[1], 20);
      head.writeUInt32LE(wide ? 0xffffffff : values[0], 24);
      head.writeUInt32LE(wide ? 0xffffffff : values[2], 42);
      head.writeUInt16LE(name.length, 28);
      let extra = Buffer.alloc(0);
      if (wide) {
        // Davor ein fremder Zusatz (Zeitstempel), der übersprungen werden muss.
        extra = Buffer.alloc(9 + 4 + 24);
        extra.writeUInt16LE(0x5455, 0);
        extra.writeUInt16LE(5, 2);
        extra.writeUInt16LE(1, 9);
        extra.writeUInt16LE(24, 11);
        values.forEach((v, i) => extra.writeBigUInt64LE(BigInt(v), 13 + i * 8));
      }
      head.writeUInt16LE(extra.length, 30);
      directory.push(head, name, extra);
      parts.push(local, name, packed);
      offset += 30 + name.length + packed.length;
    }
    const dir = Buffer.concat(directory);
    const end64 = Buffer.alloc(76);
    end64.writeUInt32LE(0x06064b50, 0);
    end64.writeBigUInt64LE(BigInt(files.length), 32);
    end64.writeBigUInt64LE(BigInt(dir.length), 40);
    end64.writeBigUInt64LE(BigInt(offset), 48);
    end64.writeUInt32LE(0x07064b50, 56);
    end64.writeBigUInt64LE(BigInt(offset + dir.length), 64);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(wide ? 0xffffffff : dir.length, 12);
    end.writeUInt32LE(wide ? 0xffffffff : offset, 16);
    return Buffer.concat([...parts, dir, ...(wide ? [end64] : []), end]);
  }
  const json = { name: "stammbaum.json", content: Buffer.from(JSON.stringify(minimal)) };

  it("ZIP64: Längen und Stellen über 4 GB stehen im Zusatzfeld", async () => {
    await open(handmade([{ name: "media/a.webp", content: Buffer.from("Bild") }, json], { wide: true }), async (u) => {
      expect(await ids(u)).toEqual(["p1"]);
      expect((await u.readFile("a.webp"))!.toString()).toBe("Bild");
    });
  });

  it("kaputte und abgeschnittene Archive: klare Meldung", async () => {
    const good = handmade([json, { name: "media/a.webp", content: Buffer.from("Bild") }]);
    for (const n of [2, 10, 100, good.length - 1, good.length - 30]) await expect(open(good.subarray(0, n), ids), `nach ${n} Bytes`).rejects.toThrow(/beschädigt oder unvollständig/);
    // Inhalt verfälscht: Das Entpacken oder die Prüfsumme merkt es.
    const flipped = Buffer.from(good);
    flipped[30 + "stammbaum.json".length + 12] ^= 0xff;
    await expect(open(flipped, ids)).rejects.toThrow(/beschädigt|kein gültiges JSON/);
    await expect(open(handmade([{ ...json, flags: 1 }]), ids)).rejects.toThrow(/verschlüsselt/);
    await expect(open(handmade([{ ...json, method: 14 }]), ids)).rejects.toThrow(/nicht lesen kann/);
    await expect(open(handmade([{ name: "anderes.txt", content: Buffer.from("x") }]), ids)).rejects.toThrow("Im Archiv fehlt stammbaum.json.");
  });

  it("Zip-Bombe: entpackt nie mehr, als das Verzeichnis nennt", async () => {
    const bomb = { name: "media/a.webp", content: Buffer.alloc(50_000_000), claim: 1000 };
    await open(handmade([json, bomb]), async (u) => expect(await u.readFile("a.webp")).toBeNull());
    await expect(open(handmade([{ ...json, claim: 5 * 1024 ** 3 }], { wide: true }), ids)).rejects.toThrow("zu groß");
    await open(handmade([json, { ...bomb, claim: 300 * 1024 * 1024 }]), async (u) => expect(await u.readFile("a.webp")).toBeNull());
  });

  it("Pfade außerhalb von media/ zählen nicht", async () => {
    const evil = ["../boese.webp", "/etc/boese.webp", "media\\boese.webp", "anders/boese.webp", "boese.webp"].map((name) => ({ name, content: Buffer.from("x") }));
    await open(handmade([json, ...evil]), async (u) => {
      for (const { name } of evil) expect(u.hasFile(name), name).toBe(false);
      expect(await u.readFile("../boese.webp")).toBeNull();
    });
  });
});
