import { apiFetch, jsonBody, type ApiFailure, type ApiSuccess } from "./api-client";

/**
 * Sicherung hochladen und einspielen (Karte „Sicherung einspielen“).
 *
 * Die Datei geht in Stücken an den Server: `file.slice` liest nichts, erst
 * `fetch` holt das jeweilige Stück von der Platte — der Browser hält die Datei
 * nie ganz im Speicher.
 */

export type Uploaded = { upload: string; size: number; name: string };

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Wartezeiten vor den Wiederholungen eines Stücks (kurze Störung der Verbindung). */
const RETRY_MS = [1000, 3000, 10_000];

/** Datei hochladen; `onStart` bekommt die Kennung, `onProgress` den Anteil (0–1). */
export async function uploadBackup(
  file: File,
  { signal, onStart, onProgress }: { signal: AbortSignal; onStart: (upload: string) => void; onProgress: (share: number) => void },
): Promise<ApiSuccess<Uploaded> | ApiFailure> {
  const start = await apiFetch<{ upload: string; pieceBytes: number }>("/api/import/upload", { ...jsonBody("POST", { size: file.size }), signal });
  if (!start.ok) return start;
  const { upload, pieceBytes } = start.data;
  onStart(upload);
  let retries = 0;
  for (let at = 0; at < file.size; ) {
    const piece = file.slice(at, at + pieceBytes);
    const res = await apiFetch(`/api/import/upload/${upload}?offset=${at}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: piece, signal });
    if (res.ok) {
      at += piece.size;
      retries = 0;
      onProgress(at / file.size);
      continue;
    }
    // Keine Verbindung, zu viele Anfragen oder der Proxy meldet eine Störung: dasselbe Stück noch einmal.
    if (signal.aborted || !(res.status === 0 || res.status === 429 || res.status >= 502) || retries >= RETRY_MS.length) {
      discardBackup(upload);
      return res.status === 0 ? { ...res, message: "Das Hochladen ist abgebrochen — keine Verbindung zum Server. Es wurde nichts geändert." } : res;
    }
    await pause(RETRY_MS[retries++]);
  }
  return { ok: true, status: 200, data: { upload, size: file.size, name: file.name } };
}

/** Vorschau oder Einspielen starten und das Ergebnis abwarten, auch wenn es lange dauert. */
export async function runBackupImport<P>(uploaded: Uploaded, apply: boolean): Promise<ApiSuccess<{ plan: P }> | ApiFailure> {
  type Answer = { running?: boolean; plan: P };
  let res = await apiFetch<Answer>("/api/import", jsonBody("POST", { ...uploaded, apply }));
  let lost = 0;
  for (;;) {
    if (res.ok ? res.status !== 202 : !((res.status === 0 || res.status === 429 || res.status >= 502) && lost++ < 5)) return res;
    if (!res.ok) await pause(3000);
    else lost = 0;
    res = await apiFetch<Answer>(`/api/import?upload=${uploaded.upload}`);
  }
}

/** Hochgeladene Datei auf dem Server löschen (auch beim Verlassen der Seite). */
export function discardBackup(upload: string): void {
  void fetch(`/api/import/upload/${upload}`, { method: "DELETE", keepalive: true }).catch(() => {});
}
