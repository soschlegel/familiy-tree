import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";

import type { Scope } from "../scope";
import { trackRequest } from "../search/throttle";
import { conflictError, forbiddenError, notFoundError, ServiceError, validationError } from "./errors";
import { importWorkRoot } from "./exchange-file";
import { applyExchangeImport, previewExchangeImport, type ExchangeImportPlan } from "./exchange-import";

/**
 * Hochladen einer Sicherung und Vorschau bzw. Einspielen daraus. Nur
 * Administratoren.
 *
 * Hochladen in Stücken: Der Browser schickt die Datei in Teilen zu
 * `UPLOAD_PIECE_BYTES` nacheinander; jeder geht als Strom auf die Platte. So
 * hängt weder der Arbeitsspeicher an der Größe der Datei noch die
 * Größengrenze des Reverse-Proxys oder die Zeitgrenze einer einzelnen Anfrage
 * (Node bricht eine Anfrage nach 5 Minuten ab). Ein Stück darf wiederholt
 * werden. Vorschau und Einspielen lesen dieselbe hochgeladene Datei.
 *
 * Aufräumen: Die Datei liegt im Temp-Ordner und verschwindet nach dem
 * Einspielen, wenn sie unbrauchbar ist, beim Verwerfen (andere Datei gewählt,
 * Seite verlassen), beim nächsten Hochladen desselben Benutzers und sonst nach
 * `UPLOAD_TTL_MS` (`startUploadSweeper`, auch nach einem Neustart).
 *
 * Vorschau und Einspielen laufen weiter, auch wenn der Reverse-Proxy oder der
 * Browser nicht so lange wartet: Die Oberfläche fragt nach
 * (`exchangeImportResult`).
 */

/** Größe eines Stücks: unter den üblichen Grenzen eines Reverse-Proxys (20 MB empfohlen). */
export const UPLOAD_PIECE_BYTES = 16 * 1024 * 1024;
/** Größte Sicherung. Vorher begrenzt der freie Platz auf der Platte (`startExchangeUpload`). */
export const MAX_BACKUP_BYTES = 64 * 1024 ** 3;
/** So viel Platz muss neben der Datei frei bleiben. */
const RESERVE_BYTES = 1024 ** 3;
/** So lange bleibt eine nicht eingespielte Datei höchstens liegen. */
export const UPLOAD_TTL_MS = 6 * 60 * 60_000;
/** So lange wartet eine Anfrage auf das Ergebnis, bevor sie „läuft noch“ antwortet. */
export const RESULT_WAIT_MS = 20_000;

const ID = /^[0-9a-f-]{36}$/;
const SUFFIX = ".sicherung";

type Job = { apply: boolean; running: boolean; discard: boolean; result: Promise<ExchangeImportPlan>; endedAt?: number };
const g = globalThis as unknown as { __exchangeImports?: Map<string, Job>; __uploadSweeper?: ReturnType<typeof setInterval> };
/** Läufe je Datei; einer nach dem anderen. */
const jobs = (g.__exchangeImports ??= new Map());

function assertAdmin(scope: Scope): void {
  if (!scope.isAdmin) throw forbiddenError("Daten einspielen");
}

/** Der Dateiname enthält den Benutzer: Niemand kommt an die Datei eines anderen. */
const ownerPrefix = (scope: Scope) => `${createHash("sha256").update(scope.userId).digest("hex").slice(0, 24)}_`;
function fileOf(scope: Scope, id: string): string {
  if (!ID.test(id)) throw notFoundError("Hochgeladene Datei");
  return path.join(importWorkRoot(), `${ownerPrefix(scope)}${id}${SUFFIX}`);
}

const remove = (file: string) => rm(file, { recursive: true, force: true, maxRetries: 3 }).catch((err) => console.error("[einspielen] Datei nicht gelöscht:", err));
const noSpace = () => new ServiceError("CONFLICT", "Auf dem Server ist nicht genug Platz für diese Datei.");
const isNoSpace = (err: unknown) => ["ENOSPC", "EDQUOT"].includes((err as NodeJS.ErrnoException)?.code ?? "");

/** Hochladen beginnen. Eine frühere Datei desselben Benutzers wird verworfen. */
export async function startExchangeUpload(scope: Scope, size: unknown): Promise<{ upload: string; pieceBytes: number }> {
  assertAdmin(scope);
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) throw validationError([{ path: "size", message: "Die Datei ist leer" }]);
  if (size > MAX_BACKUP_BYTES) throw validationError([{ path: "size", message: `Die Datei ist zu groß (höchstens ${MAX_BACKUP_BYTES / 1024 ** 3} GB)` }]);
  const root = importWorkRoot();
  await mkdir(root, { recursive: true, mode: 0o700 });
  const mine = ownerPrefix(scope);
  for (const name of await readdir(root)) {
    if (name.startsWith(mine) && !jobs.get(name.slice(mine.length, -SUFFIX.length))?.running) await remove(path.join(root, name));
  }
  const disk = await statfs(root);
  if (disk.bavail * disk.bsize < size + RESERVE_BYTES) throw noSpace();
  const upload = randomUUID();
  await (await open(fileOf(scope, upload), "wx", 0o600)).close();
  return { upload, pieceBytes: UPLOAD_PIECE_BYTES };
}

/**
 * Ein Stück ab `offset` schreiben. Wiederholen ist erlaubt: Es ersetzt, was ab
 * dort schon steht. Bricht die Verbindung ab, bleibt höchstens ein halbes
 * Stück stehen, das die Wiederholung überschreibt.
 */
export async function writeExchangePiece(scope: Scope, id: string, offset: number, body: AsyncIterable<Uint8Array> | null): Promise<{ received: number }> {
  assertAdmin(scope);
  const file = fileOf(scope, id);
  if (!Number.isSafeInteger(offset) || offset < 0) throw validationError([{ path: "offset", message: "Ungültige Stelle in der Datei" }]);
  if (jobs.get(id)?.running) throw conflictError("Diese Datei wird gerade gelesen.");
  const fh = await open(file, "r+").catch(() => {
    throw notFoundError("Hochgeladene Datei");
  });
  try {
    if (offset > (await fh.stat()).size) throw conflictError("Beim Hochladen fehlt ein Stück der Datei — bitte noch einmal versuchen.");
    await fh.truncate(offset);
    let at = offset;
    for await (const part of body ?? []) {
      if (at + part.byteLength > Math.min(offset + UPLOAD_PIECE_BYTES, MAX_BACKUP_BYTES)) throw validationError([{ path: "file", message: "Das Stück der Datei ist zu groß" }]);
      for (let done = 0; done < part.byteLength; ) done += (await fh.write(part, done, part.byteLength - done, at + done)).bytesWritten;
      at += part.byteLength;
    }
    return { received: at };
  } catch (err) {
    if (isNoSpace(err)) throw noSpace();
    throw err;
  } finally {
    await fh.close();
  }
}

/** Datei verwerfen. Läuft gerade etwas mit ihr, verschwindet sie danach. */
export async function discardExchangeUpload(scope: Scope, id: string): Promise<void> {
  assertAdmin(scope);
  const file = fileOf(scope, id);
  const job = jobs.get(id);
  if (job?.running) job.discard = true;
  else {
    jobs.delete(id);
    await remove(file);
  }
}

/**
 * Vorschau (`apply: false`) oder Einspielen starten. Läuft dasselbe schon,
 * gibt es keinen zweiten Lauf. `size` ist die Größe der Datei im Browser: Ist
 * sie hier kleiner, fehlt etwas.
 */
export async function startExchangeImport(scope: Scope, input: { upload: string; size: number; name: string; apply: boolean }): Promise<void> {
  assertAdmin(scope);
  const { upload: id, apply } = input;
  const file = fileOf(scope, id);
  const size = await stat(file).then((s) => s.size, () => null);
  // Ab hier ohne Pause bis zum Eintragen: Zwei Anfragen starten nie zwei Läufe.
  const current = jobs.get(id);
  if (current?.running) {
    if (current.apply === apply) return;
    throw conflictError("Diese Datei wird gerade gelesen.");
  }
  if (size === null) throw new ServiceError("NOT_FOUND", "Die hochgeladene Datei ist nicht mehr da — bitte die Vorschau noch einmal ansehen.");
  if (size !== input.size) throw conflictError("Die Datei ist nicht vollständig angekommen — bitte noch einmal versuchen.");

  const job: Job = { apply, running: true, discard: false, result: null as never };
  const run = async () => {
    const endRequest = trackRequest();
    let keep = false;
    try {
      const plan = apply ? await applyExchangeImport(scope, file, input.name) : await previewExchangeImport(scope, file);
      keep = !apply;
      return plan;
    } catch (err) {
      if (isNoSpace(err)) throw noSpace();
      // Unbrauchbare Datei: weg. Sonst (Konflikt, Störung) lässt sich dieselbe noch einmal verwenden.
      keep = !(err instanceof ServiceError && err.code === "VALIDATION");
      throw err;
    } finally {
      endRequest();
      if (!keep || job.discard) await remove(file);
      job.running = false;
      job.endedAt = Date.now();
    }
  };
  job.result = run();
  job.result.catch(() => {}); // gemeldet wird er beim Abholen
  jobs.set(id, job);
}

/** Ergebnis des Laufs — wartet höchstens `waitMs`; null: läuft noch. */
export async function exchangeImportResult(scope: Scope, id: string, waitMs = RESULT_WAIT_MS): Promise<{ apply: boolean; plan: ExchangeImportPlan } | null> {
  assertAdmin(scope);
  fileOf(scope, id);
  const job = jobs.get(id);
  if (!job) throw new ServiceError("NOT_FOUND", "Dieser Lauf ist nicht mehr bekannt — der Server wurde inzwischen neu gestartet. Ob die Sicherung eingespielt ist, steht in der Änderungsgeschichte.");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), waitMs)));
  try {
    const plan = await Promise.race([job.result, late]);
    return plan && { apply: job.apply, plan };
  } finally {
    clearTimeout(timer);
  }
}

/** Liegen gebliebene Dateien und alte Ergebnisse entfernen. */
export async function sweepExchangeUploads(now = Date.now()): Promise<void> {
  for (const [id, job] of jobs) if (!job.running && now - (job.endedAt ?? now) > UPLOAD_TTL_MS) jobs.delete(id);
  // Während eines Laufs nichts löschen: Seine Zwischendateien sind womöglich alt.
  if ([...jobs.values()].some((j) => j.running)) return;
  const root = importWorkRoot();
  for (const name of await readdir(root).catch(() => [] as string[])) {
    const full = path.join(root, name);
    const s = await stat(full).catch(() => null);
    if (s && now - s.mtimeMs > UPLOAD_TTL_MS) await remove(full);
  }
}

/** Beim Serverstart und dann stündlich aufräumen (instrumentation.ts). */
export function startUploadSweeper(): void {
  if (g.__uploadSweeper) return;
  const sweep = () => void sweepExchangeUploads().catch((err) => console.error("[einspielen] Aufräumen:", err));
  sweep();
  g.__uploadSweeper = setInterval(sweep, 60 * 60_000);
  g.__uploadSweeper.unref?.();
}
