"use client";

import { useCallback, useEffect, useState } from "react";

import { apiFetch, jsonBody } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { batchTime, fetchImportBatches, isExecutedBatch, RAW_DATA_ANCHOR, RAW_PRUNED_EVENT, type ImportBatchEntry } from "./import-batches";
import { followUpText, waitForImportJob } from "./import-job";
import { plural } from "@/lib/plural";
import { ImportSources } from "./ImportSources";
import { RememberedFold } from "./RememberedFold";
import { DisclosureIcon } from "./DisclosureIcon";

type FollowUpResult = {
  deleted: { count: number }[];
  deleteErrors: string[];
  photos: { stored: number; skipped: number; failed: unknown[] } | null;
};

const STATUS: Record<string, string> = { PENDING: "Vorschau, nicht ausgeführt", COMPLETED: "ausgeführt", FAILED: "fehlgeschlagen" };

/** Sprung zu „Für Fachleute“: die Karte gleich aufklappen, das Scrollen macht der Browser. */
const openRawData = () => {
  const card = document.getElementById(RAW_DATA_ANCHOR);
  if (card instanceof HTMLDetailsElement) card.open = true;
};

/**
 * Importverlauf: ausgeführte Läufe mit Ergebnis und Originaldatei; die
 * Rohdaten stehen gesammelt unter „Für Fachleute“ (ImportRawData), hier nur
 * ein Sprunglink dorthin. Nie ausgeführte Vorschauen stehen zugeklappt
 * darunter und lassen sich verwerfen (samt aufbewahrter Datei); nach 7 Tagen
 * verschwinden sie von selbst. Ein nach dem Schreiben der Daten
 * unterbrochener Lauf lässt sich hier fortsetzen. Nur Admins.
 */
export function ImportHistory() {
  const confirm = useConfirm();
  const [entries, setEntries] = useState<ImportBatchEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [resuming, setResuming] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetchImportBatches();
    if (res.ok) setEntries(res.data);
    else setError(res.message);
  }, []);

  useEffect(() => {
    void load();
    const on = () => void load();
    const events = ["import-finished", RAW_PRUNED_EVENT];
    for (const e of events) window.addEventListener(e, on);
    return () => {
      for (const e of events) window.removeEventListener(e, on);
    };
  }, [load]);

  async function reread(e: ImportBatchEntry) {
    setError(null);
    setMessage("Originaldatei wird neu eingelesen …");
    const res = await apiFetch<unknown>(`/api/import/gedcom/${e.id}/reread`, { method: "POST" });
    if (!res.ok) {
      setMessage(null);
      return setError(res.message);
    }
    setMessage("Neue Vorschau steht oben im GEDCOM-Import bereit — erst nach „Importieren“ wird etwas übernommen.");
    window.dispatchEvent(new CustomEvent("import-preview-started", { detail: res.data }));
    window.scrollTo({ top: 0, behavior: "smooth" });
    void load();
  }

  /** Nach einem Neustart offen gebliebene Löschungen und Fotos nachholen (der Lauf hat sich die Wahl gemerkt). */
  async function resume(e: ImportBatchEntry) {
    if (!e.followUp || resuming) return;
    const del = e.followUp.deletions > 0;
    const ok = await confirm({
      title: `Nacharbeiten von „${e.fileName}“ fortsetzen?`,
      text: (
        <>
          <p>Noch offen: {followUpText(e.followUp)}.</p>
          {del && (
            <p className="font-medium text-red-700 dark:text-red-300">
              Achtung: Die beim Import zum Löschen gewählten Einträge werden endgültig gelöscht.
            </p>
          )}
        </>
      ),
      confirmLabel: "Fortsetzen",
      danger: del,
    });
    if (!ok) return;
    setError(null);
    setResuming(e.id);
    setMessage("Nacharbeiten laufen …");
    const start = await apiFetch(`/api/import/gedcom/${e.id}/apply`, jsonBody("POST", {}));
    const end = start.ok ? await waitForImportJob<FollowUpResult>(e.id) : start;
    setResuming(null);
    setMessage(null);
    void load();
    if (!end.ok) return setError(end.message);
    const r = "job" in end && end.job.state === "done" ? end.job.result : undefined;
    if (!r) return setError("Die Nacharbeiten sind nicht fertig geworden. Du kannst sie noch einmal fortsetzen.");
    const deleted = r.deleted.reduce((n, d) => n + d.count, 0);
    setMessage(
      `Nacharbeiten abgeschlossen: ${plural(deleted, "Eintrag", "Einträge")} gelöscht` +
        (r.photos ? `, ${plural(r.photos.stored, "Foto", "Fotos")} gespeichert, ${r.photos.skipped} schon vorhanden, ${r.photos.failed.length} fehlgeschlagen` : "") +
        ".",
    );
    if (r.deleteErrors.length) setError(`Nicht gelöscht: ${r.deleteErrors.join("; ")}`);
  }

  async function discard(e: ImportBatchEntry) {
    const ok = await confirm({
      title: `Vorschau „${e.fileName}“ verwerfen?`,
      text: "Die aufbewahrte Kopie der Datei wird gelöscht.",
      confirmLabel: "Verwerfen",
      danger: true,
    });
    if (!ok) return;
    const res = await apiFetch(`/api/import/gedcom/${e.id}`, { method: "DELETE" });
    if (!res.ok) return setError(res.message);
    setMessage("Vorschau verworfen.");
    void load();
  }

  const done = entries?.filter(isExecutedBatch) ?? [];
  const previews = entries?.filter((e) => e.format === "GEDCOM" && e.status !== "COMPLETED") ?? [];

  return (
    <section id="importe" className="card p-5" aria-labelledby="import-history-title">
      <h3 id="import-history-title" className="section-title">
        Importe
      </h3>
      <p className="mt-1 text-sm muted">
        Was schon eingespielt wurde, wann und von wem. Hier holst du die Originaldatei zurück und gibst den Importen
        verständliche Namen.
      </p>
      {error && (
        <p role="alert" className="alert-error mt-3 text-sm">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="alert-success mt-3 text-sm">
          {message}
        </p>
      )}
      {entries === null ? (
        <p className="mt-3 text-sm muted">Lädt …</p>
      ) : done.length === 0 ? (
        <p className="mt-3 text-sm muted">Noch keine ausgeführten Importe.</p>
      ) : (
        <ul className="mt-3 divide-y divide-stone-100 text-sm dark:divide-stone-800">
          {done.map((e) => (
            <li key={e.id} data-testid="import-entry" data-batch-id={e.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="break-all font-medium">{e.fileName}</p>
                <p className="muted">
                  {batchTime(e.createdAt)} · {e.format}
                  {e.sourceSystemName ? ` (${e.sourceSystemName})` : ""} · {e.userName ?? "unbekannt"} · {STATUS[e.status] ?? e.status}
                </p>
                {e.summary && (
                  <p>
                    {e.summary.created} neu, {e.summary.updated} aktualisiert, {e.summary.unchanged} unverändert
                    {e.summary.skippedEdited ? `, ${e.summary.skippedEdited} App-Version behalten` : ""}
                    {e.summary.invalid ? `, ${e.summary.invalid} ausgelassen` : ""}
                  </p>
                )}
                {e.followUp && (
                  <p className="alert-warning mt-1" data-testid="import-follow-up">
                    {e.followUp.running || resuming === e.id
                      ? `Daten übernommen, Nacharbeiten laufen noch (${followUpText(e.followUp)}).`
                      : `Daten übernommen, aber danach unterbrochen. Noch offen: ${followUpText(e.followUp)}.`}
                  </p>
                )}
                {e.rawRecords > 0 && (
                  <p className="mt-1">
                    <a href={`#${RAW_DATA_ANCHOR}`} className="btn-link inline-flex min-h-6 items-center" data-testid="import-raw-link" onClick={openRawData}>
                      Rohdaten: unten unter „Für Fachleute“
                    </a>
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {e.followUp && !e.followUp.running && (
                  <button type="button" className="btn-primary btn-sm" disabled={resuming !== null} onClick={() => void resume(e)} data-testid="import-resume">
                    Nacharbeiten fortsetzen
                  </button>
                )}
                {e.hasFile && (
                  <a className="btn-secondary btn-sm" href={`/api/import/batches/${e.id}/file`}>
                    Originaldatei
                  </a>
                )}
                {e.hasFile && e.format === "GEDCOM" && e.status === "COMPLETED" && (
                  <button type="button" className="btn-secondary btn-sm" onClick={() => void reread(e)} data-testid="import-reread">
                    Aus der aufbewahrten Datei neu einlesen
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {previews.length > 0 && (
        <RememberedFold fold="import-previews" className="mt-3 text-sm">
          <summary className="disclosure max-md:min-h-11">
            <DisclosureIcon />
            <span className="min-w-0">
              {plural(previews.length, "nicht ausgeführte Vorschau", "nicht ausgeführte Vorschauen")} (werden nach 7 Tagen verworfen)
            </span>
          </summary>
          <ul className="mt-1 divide-y divide-stone-100 dark:divide-stone-800">
            {previews.map((e) => (
              <li key={e.id} data-testid="import-preview-entry" data-batch-id={e.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 break-all">
                  {e.fileName} <span className="muted">· {batchTime(e.createdAt)} · {STATUS[e.status] ?? e.status}</span>
                </span>
                <button type="button" className="btn-secondary btn-sm" onClick={() => void discard(e)}>
                  Verwerfen
                </button>
              </li>
            ))}
          </ul>
        </RememberedFold>
      )}
      <ImportSources />
    </section>
  );
}
