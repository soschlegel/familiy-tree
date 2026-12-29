import { open, type FileHandle } from "node:fs/promises";

import { pace } from "./pace";

/**
 * Datensätze auf der Platte zwischenlagern statt im Speicher: eine Zeile JSON
 * je Satz, der Reihe nach geschrieben und (beliebig oft) in Teilen gelesen.
 * Die Datei gehört dem Aufrufer; er löscht sie mit ihrem Ordner.
 */

/** So viel Text sammelt der Schreiber, bevor er schreibt. */
const WRITE_BYTES = 1024 * 1024;
const READ_BYTES = 256 * 1024;
/** Teile höchstens so groß — auch wenn einzelne Sätze lang sind. */
const BATCH_BYTES = 8 * 1024 * 1024;

export class Spool<T> {
  private fh: FileHandle | null = null;
  private buffer: string[] = [];
  private buffered = 0;
  private written = 0;
  /** Anzahl der Sätze. */
  count = 0;

  constructor(private readonly file: string) {}

  async add(row: T): Promise<void> {
    const line = `${JSON.stringify(row)}\n`;
    this.buffer.push(line);
    this.buffered += line.length;
    this.count++;
    if (this.buffered >= WRITE_BYTES) await this.flush();
  }

  private async flush(): Promise<void> {
    if (!this.buffer.length) return;
    this.fh ??= await open(this.file, "wx+", 0o600);
    const bytes = Buffer.from(this.buffer.join(""), "utf8");
    this.buffer = [];
    this.buffered = 0;
    for (let at = 0; at < bytes.length; ) at += (await this.fh.write(bytes, at, bytes.length - at, this.written + at)).bytesWritten;
    this.written += bytes.length;
  }

  /** Alle Sätze in Teilen zu höchstens `size`, in der Reihenfolge des Schreibens. */
  async *batches(size = 500): AsyncGenerator<T[]> {
    await this.flush();
    let batch: T[] = [];
    let batchBytes = 0;
    let rest: Buffer[] = [];
    for (let at = 0; at < this.written; ) {
      const chunk = Buffer.alloc(Math.min(READ_BYTES, this.written - at));
      const { bytesRead } = await this.fh!.read(chunk, 0, chunk.length, at);
      if (!bytesRead) throw new Error("Zwischendatei ist kürzer als erwartet.");
      at += bytesRead;
      let from = 0;
      for (let nl = chunk.indexOf(10); nl >= 0 && nl < bytesRead; nl = chunk.indexOf(10, from)) {
        const line = rest.length ? Buffer.concat([...rest, chunk.subarray(from, nl)]) : chunk.subarray(from, nl);
        rest = [];
        from = nl + 1;
        batch.push(JSON.parse(line.toString("utf8")) as T);
        batchBytes += line.length;
        if (batch.length >= size || batchBytes >= BATCH_BYTES) {
          yield batch;
          batch = [];
          batchBytes = 0;
        }
        await pace();
      }
      if (from < bytesRead) rest.push(chunk.subarray(from, bytesRead));
    }
    if (batch.length) yield batch;
  }

  async close(): Promise<void> {
    const fh = this.fh;
    this.fh = null;
    await fh?.close();
  }
}
