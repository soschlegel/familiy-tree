import { apiFetch } from "./api-client";

/** Vorgemerkte Nacharbeiten eines GEDCOM-Imports (Löschungen, Fotos). */
export type OpenFollowUp = { deletions: number; photos: number };

type JobState<R> = {
  state: "idle" | "running" | "done" | "interrupted" | "error";
  result?: R;
  message?: string;
  linkIssues?: unknown;
  open?: OpenFollowUp;
};

/** Stand eines laufenden GEDCOM-Imports einmal je Sekunde abfragen, bis er nicht mehr läuft. */
export async function waitForImportJob<R>(batchId: string): Promise<{ ok: true; job: JobState<R> } | { ok: false; message: string }> {
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = await apiFetch<JobState<R>>(`/api/import/gedcom/${batchId}/apply`);
    if (!s.ok) return { ok: false, message: s.message };
    if (s.data.state !== "running") return { ok: true, job: s.data };
  }
}

/** „3 Löschungen, 5 Fotos“; ohne beides nur der Abschluss. */
export function followUpText(open: OpenFollowUp): string {
  const parts = [
    open.deletions ? `${open.deletions} ${open.deletions === 1 ? "Löschung" : "Löschungen"}` : "",
    open.photos ? `${open.photos} ${open.photos === 1 ? "Foto" : "Fotos"}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" und ") : "nur der Abschluss";
}
