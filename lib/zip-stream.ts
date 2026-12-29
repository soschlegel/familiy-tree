import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32, createDeflateRaw } from "node:zlib";

/**
 * ZIP-Archiv in Stücken schreiben: ein Eintrag nach dem anderen, nie das ganze
 * Archiv im Speicher. Eigene kleine Umsetzung, weil JSZip alle Einträge vorab
 * kennen will und kein ZIP64 schreibt — ein Archiv ab 4 GB oder mit mehr als
 * 65 535 Dateien wäre dort still kaputt.
 *
 * - `content`: fertiger Inhalt, unkomprimiert abgelegt (für Bilder — sie sind
 *   schon komprimiert), Länge und Prüfsumme stehen vor den Daten.
 * - `chunks`: Inhalt unbekannter Länge, komprimiert; Länge und Prüfsumme
 *   folgen den Daten („data descriptor“) und stehen im Verzeichnis am Ende.
 * - Name mit „/“ am Ende ohne Inhalt: Ordner.
 *
 * Ohne das Verzeichnis am Ende lässt sich ein ZIP nicht öffnen: Bricht der
 * Strom vorher ab, ist die Datei erkennbar unbrauchbar.
 */
export type ZipEntry = { name: string; content?: Uint8Array } | { name: string; chunks: AsyncIterable<Uint8Array> };

const MAX32 = 0xffff_ffff;
const MAX16 = 0xffff;
/** Namen in UTF-8. */
const FLAG_UTF8 = 0x0800;
/** Prüfsumme und Längen folgen den Daten. */
const FLAG_DESCRIPTOR = 0x0008;

type Written = { name: Buffer; flags: number; method: number; crc: number; packed: number; size: number; offset: number; directory: boolean };

/** Felder hintereinander: [Bytes (2, 4 oder 8), Wert]. */
function fields(...list: [2 | 4 | 8, number][]): Buffer {
  const out = Buffer.alloc(list.reduce((n, [bytes]) => n + bytes, 0));
  let at = 0;
  for (const [bytes, value] of list) {
    if (bytes === 8) out.writeBigUInt64LE(BigInt(value), at);
    else out.writeUIntLE(value, at, bytes);
    at += bytes;
  }
  return out;
}

/** Datum und Uhrzeit in der Form von ZIP (UTC, auf zwei Sekunden genau). */
function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

/** Komprimiert die Stücke und zählt dabei Längen und Prüfsumme in `entry` mit. */
async function* deflate(chunks: AsyncIterable<Uint8Array>, entry: Written): AsyncGenerator<Uint8Array> {
  const counted = async function* () {
    for await (const chunk of chunks) {
      entry.crc = crc32(chunk, entry.crc);
      entry.size += chunk.length;
      yield chunk;
    }
  };
  // Stufe 1: höhere Stufen kosten viel Zeit und bringen wenig.
  const packer = createDeflateRaw({ level: 1 });
  const pumped = pipeline(Readable.from(counted()), packer);
  // Ein Fehler der Quelle kommt unten beim Lesen an; hier nur nicht als „unbehandelt“ melden.
  pumped.catch(() => {});
  for await (const chunk of packer as AsyncIterable<Buffer>) {
    entry.packed += chunk.length;
    yield chunk;
  }
  await pumped;
}

export async function* zipStream(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>, now = new Date()): AsyncGenerator<Uint8Array> {
  const { time, date } = dosTime(now);
  const written: Written[] = [];
  let offset = 0;

  for await (const source of entries) {
    const streamed = "chunks" in source;
    const content = streamed ? new Uint8Array() : (source.content ?? new Uint8Array());
    const entry: Written = {
      name: Buffer.from(source.name, "utf8"),
      flags: FLAG_UTF8 | (streamed ? FLAG_DESCRIPTOR : 0),
      method: streamed ? 8 : 0,
      crc: streamed ? 0 : crc32(content),
      packed: content.length,
      size: content.length,
      offset,
      directory: source.name.endsWith("/"),
    };
    written.push(entry);
    const head = Buffer.concat([
      fields([4, 0x04034b50], [2, 20], [2, entry.flags], [2, entry.method], [2, time], [2, date], [4, entry.crc], [4, entry.packed], [4, entry.size], [2, entry.name.length], [2, 0]),
      entry.name,
    ]);
    yield head;
    offset += head.length;
    if (streamed) {
      yield* deflate(source.chunks, entry);
      const wide: 4 | 8 = entry.packed > MAX32 || entry.size > MAX32 ? 8 : 4;
      const tail = fields([4, 0x08074b50], [4, entry.crc], [wide, entry.packed], [wide, entry.size]);
      yield tail;
      offset += tail.length;
    } else if (content.length) yield content;
    offset += entry.packed;
  }

  // Verzeichnis: je Eintrag ein Kopf; zu große Werte stehen im ZIP64-Zusatz.
  const start = offset;
  for (const e of written) {
    const large = [e.size, e.packed, e.offset].filter((v) => v >= MAX32);
    const extra = large.length ? Buffer.concat([fields([2, 0x0001], [2, large.length * 8]), ...large.map((v) => fields([8, v]))]) : Buffer.alloc(0);
    const clip = (v: number) => Math.min(v, MAX32);
    const record = Buffer.concat([
      fields([4, 0x02014b50], [2, large.length ? 45 : 20], [2, large.length ? 45 : 20], [2, e.flags], [2, e.method], [2, time], [2, date], [4, e.crc]),
      fields([4, clip(e.packed)], [4, clip(e.size)], [2, e.name.length], [2, extra.length], [2, 0], [2, 0], [2, 0], [4, e.directory ? 0x10 : 0], [4, clip(e.offset)]),
      e.name,
      extra,
    ]);
    yield record;
    offset += record.length;
  }
  const size = offset - start;
  const count = written.length;
  if (count >= MAX16 || size >= MAX32 || start >= MAX32) {
    yield fields([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, size], [8, start]);
    yield fields([4, 0x07064b50], [4, 0], [8, offset], [4, 1]);
  }
  yield fields([4, 0x06054b50], [2, 0], [2, 0], [2, Math.min(count, MAX16)], [2, Math.min(count, MAX16)], [4, Math.min(size, MAX32)], [4, Math.min(start, MAX32)], [2, 0]);
}
