import { randomUUID } from "node:crypto";
import { mkdir, open, rm, type FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import { exchangeSchema, type ExchangeFile } from "../exchange";
import { JsonStreamError, readJsonObject } from "../json-stream";
import { Spool } from "../spool";
import { readZipDirectory, readZipEntry, ZipError, type ZipFileEntry } from "../zip-read";
import { ServiceError } from "./errors";

/**
 * Eine Sicherung (JSON oder ZIP) von der Platte lesen, ohne sie je ganz im
 * Speicher zu halten.
 *
 * `openExchangeFile` liest das JSON einmal durch, prüft jeden Datensatz gegen
 * das Schema und legt die Datensätze je Abschnitt in einer Zwischendatei ab.
 * Danach lassen sich die Abschnitte in jeder Reihenfolge und beliebig oft in
 * Teilen lesen — die Auswertung (exchange-import.ts) braucht sie nach
 * Abhängigkeit, die Datei darf sie in beliebiger Reihenfolge nennen. Im
 * Speicher bleiben nur Kennungen, Verweise, die Bildliste und die
 * Ortszuordnungen.
 */

type Rows<K extends keyof ExchangeFile> = ExchangeFile[K] extends (infer R)[] ? R : never;

/** Abschnitte mit vielen Datensätzen — sie liegen in Zwischendateien. */
export const SPOOLED = ["persons", "relationships", "sources", "events", "personNames", "citations", "externalIds", "rawRecords"] as const;
export type SpooledSection = (typeof SPOOLED)[number];

/** Beziehung, soweit Umleitungen und Regeln sie brauchen. */
export type SlimRelationship = Pick<Rows<"relationships">, "id" | "type" | "fromPersonId" | "toPersonId">;

export type ExchangeUpload = {
  /** Datensätze eines Abschnitts in Teilen, in der Reihenfolge der Datei. */
  batches<K extends SpooledSection>(section: K): AsyncGenerator<Rows<K>[]>;
  media: ExchangeFile["media"];
  places: ExchangeFile["places"];
  relationships: SlimRelationship[];
  /** Kennungen, die ein Abschnitt mehrfach nennt. */
  repeated: Record<SpooledSection, Set<string>>;
  /** Kennungen, auf die ein Abschnitt verweist (`persons`: seine eigenen). */
  refs: Record<"personId" | "sourceId" | "eventId", Record<SpooledSection, Set<string>>>;
  /** Liegt die Bilddatei im Archiv? */
  hasFile(fileName: string): boolean;
  /** Eine Bilddatei; null, wenn sie fehlt, beschädigt oder zu groß ist. */
  readFile(fileName: string): Promise<Buffer | null>;
  /** Neue Zwischendatei im selben Arbeitsordner. */
  spool<T>(name: string): Spool<T>;
  /** Alles schließen und die Zwischendateien löschen — immer aufrufen. */
  close(): Promise<void>;
};

const GIB = 1024 ** 3;
/** Größter entpackter Umfang von stammbaum.json — Schutz vor „Zip-Bomben“. */
export const MAX_JSON_BYTES = 4 * GIB;
/** Größte einzelne Bilddatei im Archiv; sie liegt beim Umrechnen ganz im Speicher. */
export const MAX_ARCHIVE_IMAGE_BYTES = 200 * 1024 * 1024;
/** Höchstzahl der Datensätze: Ihre Kennungen bleiben im Speicher. */
export const MAX_EXCHANGE_RECORDS = 3_000_000;

const JSON_NAME = "stammbaum.json";
const MEDIA_FOLDER = "media/";

/** Ordner für hochgeladene Sicherungen und Zwischendateien (exchange-upload.ts räumt ihn auf). */
export const importWorkRoot = () => path.join(os.tmpdir(), "familytree-einspielen");

const invalid = (message: string) => new ServiceError("VALIDATION", message);

/** Liste bzw. Eintrag aus dem Schema — `.default([])` darum herum abgenommen. */
function itemSchema(section: string): z.ZodTypeAny | null {
  const field = (exchangeSchema.shape as Record<string, z.ZodTypeAny>)[section];
  const list = field instanceof z.ZodDefault ? (field._def.innerType as z.ZodTypeAny) : field;
  return list instanceof z.ZodArray ? (list.element as z.ZodTypeAny) : null;
}

/** Sammelt die ersten Schemafehler und bricht beim dritten ab — mehr zeigt die Meldung nicht. */
class Issues {
  private readonly list: string[] = [];
  add(prefix: (string | number)[], error: z.ZodError): void {
    for (const i of error.issues) this.list.push(`${[...prefix, ...i.path].join(".")} ${i.message}`);
    if (this.list.length >= 3) this.check();
  }
  check(): void {
    if (this.list.length) throw invalid(`Datei entspricht nicht dem Austauschformat: ${this.list.slice(0, 3).join("; ")}`);
  }
}

async function* limited(source: AsyncIterable<Buffer>, max: number): AsyncGenerator<Buffer> {
  let size = 0;
  for await (const part of source) {
    size += part.length;
    if (size > max) throw invalid("Die Stammbaumdaten in der Datei sind zu groß.");
    yield part;
  }
}

async function* plainFile(fh: FileHandle): AsyncGenerator<Buffer> {
  for (let at = 0; ; ) {
    const chunk = Buffer.alloc(256 * 1024);
    const { bytesRead } = await fh.read(chunk, 0, chunk.length, at);
    if (!bytesRead) return;
    at += bytesRead;
    yield chunk.subarray(0, bytesRead);
  }
}

/** Öffnet und prüft die Datei. Unbrauchbares wird als VALIDATION gemeldet; zurück bleibt dann nichts. */
export async function openExchangeFile(file: string): Promise<ExchangeUpload> {
  const dir = path.join(importWorkRoot(), `arbeit-${randomUUID()}`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const spools: Spool<unknown>[] = [];
  let fh: FileHandle | null = null;
  const close = async () => {
    for (const s of spools) await s.close().catch(() => {});
    await fh?.close().catch(() => {});
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch((err) => console.error("[einspielen] Zwischendateien nicht gelöscht:", err));
  };
  try {
    fh = await open(file, "r");
    return await read(fh, dir, spools, close);
  } catch (err) {
    await close();
    if (err instanceof JsonStreamError || err instanceof ZipError) throw invalid(err.message);
    throw err;
  }
}

async function read(fh: FileHandle, dir: string, spools: Spool<unknown>[], close: () => Promise<void>): Promise<ExchangeUpload> {
  const spool = <T>(name: string): Spool<T> => {
    const s = new Spool<T>(path.join(dir, `${name}.ndjson`));
    spools.push(s as Spool<unknown>);
    return s;
  };

  // ZIP beginnt mit "PK" — verlässlicher als der Dateiname.
  const magic = Buffer.alloc(2);
  await fh.read(magic, 0, 2, 0);
  let archive = new Map<string, ZipFileEntry>();
  let json: AsyncIterable<Buffer>;
  if (magic.toString("latin1") === "PK") {
    // Nur diese Namen zählen; alles andere (auch „../…“) wird nie angefasst.
    archive = await readZipDirectory(fh, (name) => name === JSON_NAME || (name.startsWith(MEDIA_FOLDER) && !name.endsWith("/")));
    const entry = archive.get(JSON_NAME);
    if (!entry) throw invalid("Im Archiv fehlt stammbaum.json.");
    if (entry.size > MAX_JSON_BYTES) throw invalid("Die Stammbaumdaten in der Datei sind zu groß.");
    json = readZipEntry(fh, entry);
  } else json = plainFile(fh);

  const perSection = <T>(make: () => T) => Object.fromEntries(SPOOLED.map((s) => [s, make()])) as Record<SpooledSection, T>;
  const newSets = () => perSection(() => new Set<string>());
  const sections = Object.fromEntries(SPOOLED.map((s) => [s, spool<Record<string, unknown>>(s)])) as Record<SpooledSection, Spool<Record<string, unknown>>>;
  const ids = newSets();
  const repeated = newSets();
  const refs = { personId: newSets(), sourceId: newSets(), eventId: newSets() };
  const media: ExchangeFile["media"] = [];
  const places: ExchangeFile["places"] = [];
  const relationships: SlimRelationship[] = [];

  const issues = new Issues();
  const seen = new Set<string>();
  let schema: z.ZodTypeAny | null = null;
  let records = 0;
  for await (const part of readJsonObject(limited(json, MAX_JSON_BYTES))) {
    if (!("item" in part)) {
      const known = Object.hasOwn(exchangeSchema.shape, part.key);
      // Zweimal derselbe Abschnitt: nicht raten, welcher gilt.
      if (known && seen.has(part.key)) throw invalid(`Datei entspricht nicht dem Austauschformat: „${part.key}“ steht zweimal darin.`);
      seen.add(part.key);
      schema = known ? itemSchema(part.key) : null;
      if (known && !("list" in part && schema)) {
        const field = (exchangeSchema.shape as Record<string, z.ZodTypeAny>)[part.key];
        const parsed = field.safeParse("list" in part ? [] : part.value);
        if (!parsed.success) issues.add([part.key], parsed.error);
      }
      continue;
    }
    if (!schema) continue; // unbekannter Abschnitt
    if (++records > MAX_EXCHANGE_RECORDS) throw invalid("Die Datei enthält zu viele Einträge.");
    const parsed = schema.safeParse(part.item);
    if (!parsed.success) {
      issues.add([part.key, part.index], parsed.error);
      continue;
    }
    if (part.key === "media") media.push(parsed.data);
    else if (part.key === "places") places.push(parsed.data);
    else {
      const section = part.key as SpooledSection;
      const row = parsed.data as Record<string, unknown> & { id: string };
      if (ids[section].has(row.id)) repeated[section].add(row.id);
      ids[section].add(row.id);
      for (const col of ["personId", "sourceId", "eventId"] as const) if (typeof row[col] === "string" && row[col]) refs[col][section].add(row[col] as string);
      if (section === "relationships") {
        const { id, type, fromPersonId, toPersonId } = parsed.data as Rows<"relationships">;
        relationships.push({ id, type, fromPersonId, toPersonId });
      }
      await sections[section].add(row);
    }
  }
  for (const key of ["version", "persons", "relationships"] as const) {
    if (seen.has(key)) continue;
    const missing = (exchangeSchema.shape[key] as z.ZodTypeAny).safeParse(undefined);
    if (!missing.success) issues.add([key], missing.error);
  }
  issues.check();
  refs.personId.persons = ids.persons;

  return {
    batches: (section) => sections[section].batches() as AsyncGenerator<never[]>,
    media,
    places,
    relationships,
    repeated,
    refs,
    hasFile: (fileName) => archive.has(MEDIA_FOLDER + fileName),
    async readFile(fileName) {
      const entry = archive.get(MEDIA_FOLDER + fileName);
      if (!entry || entry.size > MAX_ARCHIVE_IMAGE_BYTES) return null;
      const parts: Buffer[] = [];
      try {
        for await (const part of readZipEntry(fh, entry)) parts.push(part);
      } catch (err) {
        if (err instanceof ZipError) return null;
        throw err;
      }
      return Buffer.concat(parts);
    },
    spool,
    close,
  };
}
