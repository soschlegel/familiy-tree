import type { FileHandle } from "node:fs/promises";
import { pipeline, Readable } from "node:stream";
import { crc32, createInflateRaw } from "node:zlib";

/**
 * ZIP-Archiv von der Platte lesen, ohne es in den Speicher zu nehmen:
 * Gegenstück zu lib/zip-stream.ts. Zuerst das Verzeichnis am Dateiende (auch
 * ZIP64), dann einzelne Einträge als Strom.
 *
 * Eigene kleine Umsetzung, weil JSZip das ganze Archiv im Speicher braucht und
 * oberhalb von 4 GB nicht mehr stimmt. Gelesen wird, was Archive dieser App
 * brauchen: unkomprimiert und DEFLATE, nicht verschlüsselt, nicht geteilt.
 *
 * Namen sind nur Schlüssel zum Nachschlagen — nie ein Pfad auf der Platte.
 */

/** Das Archiv ist unbrauchbar (Meldung für Anwender). */
export class ZipError extends Error {
  constructor(message = "Das Archiv ist beschädigt oder unvollständig — bitte die Datei noch einmal herunterladen oder kopieren.") {
    super(message);
    this.name = "ZipError";
  }
}

export type ZipFileEntry = { method: number; encrypted: boolean; crc: number; packed: number; size: number; offset: number };

const MAX32 = 0xffff_ffff;
const MAX16 = 0xffff;
/** Endsatz samt längstem Kommentar. */
const TAIL = 22 + MAX16;
/** Mehr passt nicht zu einer Sicherung; hält das Verzeichnis im Speicher klein. */
export const MAX_ZIP_ENTRIES = 500_000;
const MAX_DIRECTORY_BYTES = 256 * 1024 * 1024;

async function readAt(fh: FileHandle, position: number, length: number): Promise<Buffer> {
  if (position < 0 || !Number.isSafeInteger(position)) throw new ZipError();
  const out = Buffer.alloc(length);
  let have = 0;
  while (have < length) {
    const { bytesRead } = await fh.read(out, have, length - have, position + have);
    if (!bytesRead) throw new ZipError();
    have += bytesRead;
  }
  return out;
}

const u64 = (b: Buffer, at: number) => {
  if (at + 8 > b.length) throw new ZipError();
  const v = Number(b.readBigUInt64LE(at));
  if (!Number.isSafeInteger(v)) throw new ZipError();
  return v;
};

/**
 * Verzeichnis lesen. `keep` wählt die Einträge aus, die gemerkt werden; bei
 * doppeltem Namen gilt der letzte (wie JSZip).
 */
export async function readZipDirectory(fh: FileHandle, keep: (name: string) => boolean): Promise<Map<string, ZipFileEntry>> {
  const { size: fileSize } = await fh.stat();
  const tailStart = Math.max(0, fileSize - TAIL);
  const tail = await readAt(fh, tailStart, fileSize - tailStart);
  let end = tail.length - 22;
  while (end >= 0 && !(tail.readUInt32LE(end) === 0x06054b50 && end + 22 + tail.readUInt16LE(end + 20) <= tail.length)) end--;
  if (end < 0) throw new ZipError();

  let count = tail.readUInt16LE(end + 10);
  let size = tail.readUInt32LE(end + 12);
  let start = tail.readUInt32LE(end + 16);
  if (count === MAX16 || size === MAX32 || start === MAX32) {
    const at = tailStart + end - 20;
    const locator = at >= 0 ? await readAt(fh, at, 20) : null;
    if (locator?.readUInt32LE(0) === 0x07064b50) {
      const record = await readAt(fh, u64(locator, 8), 56);
      if (record.readUInt32LE(0) !== 0x06064b50) throw new ZipError();
      count = u64(record, 32);
      size = u64(record, 40);
      start = u64(record, 48);
    }
  }
  if (count > MAX_ZIP_ENTRIES || size > MAX_DIRECTORY_BYTES) throw new ZipError("Das Archiv enthält zu viele Dateien.");
  if (start + size > fileSize) throw new ZipError();

  const dir = await readAt(fh, start, size);
  const out = new Map<string, ZipFileEntry>();
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > dir.length || dir.readUInt32LE(at) !== 0x02014b50) throw new ZipError();
    const nameEnd = at + 46 + dir.readUInt16LE(at + 28);
    const extraEnd = nameEnd + dir.readUInt16LE(at + 30);
    const next = extraEnd + dir.readUInt16LE(at + 32);
    if (next > dir.length) throw new ZipError();
    const name = dir.toString("utf8", at + 46, nameEnd);
    if (keep(name)) {
      const entry: ZipFileEntry = {
        encrypted: Boolean(dir.readUInt16LE(at + 8) & 1),
        method: dir.readUInt16LE(at + 10),
        crc: dir.readUInt32LE(at + 16),
        packed: dir.readUInt32LE(at + 20),
        size: dir.readUInt32LE(at + 24),
        offset: dir.readUInt32LE(at + 42),
      };
      wideFields(dir.subarray(nameEnd, extraEnd), entry);
      out.set(name, entry);
    }
    at = next;
  }
  return out;
}

/** Zu große Werte stehen im ZIP64-Zusatz — nur diese, in fester Reihenfolge. */
function wideFields(extra: Buffer, entry: ZipFileEntry): void {
  const wide = (["size", "packed", "offset"] as const).filter((k) => entry[k] === MAX32);
  if (!wide.length) return;
  for (let at = 0; at + 4 <= extra.length; ) {
    const data = at + 4;
    const length = extra.readUInt16LE(at + 2);
    if (extra.readUInt16LE(at) === 0x0001) {
      const field = extra.subarray(data, data + length);
      wide.forEach((k, i) => (entry[k] = u64(field, i * 8)));
      return;
    }
    at = data + length;
  }
}

/**
 * Inhalt eines Eintrags in Stücken, entpackt. Wirft `ZipError`, wenn der
 * Inhalt nicht zum Verzeichnis passt: länger als angegeben (dann sofort, ein
 * „Zip-Bombe“ entpackt also nie mehr als `entry.size`), kürzer oder mit
 * falscher Prüfsumme.
 */
export async function* readZipEntry(fh: FileHandle, entry: ZipFileEntry): AsyncGenerator<Buffer> {
  if (entry.encrypted) throw new ZipError("Das Archiv ist verschlüsselt — bitte die Datei so einspielen, wie die App sie geschrieben hat.");
  if (entry.method !== 0 && entry.method !== 8) throw new ZipError("Das Archiv ist auf eine Weise gepackt, die die App nicht lesen kann.");
  const head = await readAt(fh, entry.offset, 30);
  if (head.readUInt32LE(0) !== 0x04034b50) throw new ZipError();
  const start = entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);

  const raw = async function* () {
    for (let at = 0; at < entry.packed; ) {
      const part = await readAt(fh, start + at, Math.min(256 * 1024, entry.packed - at));
      at += part.length;
      yield part;
    }
  };
  let content: AsyncIterable<Buffer> = raw();
  if (entry.method === 8) {
    // Ein Fehler (Lesen, Entpacken) kommt unten beim Lesen an; ein vorzeitiges Ende räumt beide Ströme auf.
    content = pipeline(Readable.from(raw()), createInflateRaw({ chunkSize: 256 * 1024 }), () => {}) as AsyncIterable<Buffer>;
  }
  let size = 0;
  let crc = 0;
  try {
    for await (const part of content) {
      size += part.length;
      if (size > entry.size) throw new ZipError();
      crc = crc32(part, crc);
      yield part;
    }
  } catch (err) {
    // Fehler von zlib (Z_DATA_ERROR …) sind ein kaputtes Archiv.
    if ((err as NodeJS.ErrnoException).code?.startsWith("Z_")) throw new ZipError();
    throw err;
  }
  if (size !== entry.size || crc !== entry.crc) throw new ZipError();
}
