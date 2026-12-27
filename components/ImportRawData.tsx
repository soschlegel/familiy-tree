"use client";

import { useCallback, useEffect, useState } from "react";

import { plural } from "@/lib/plural";
import type { ImportSourceDto } from "@/lib/services/origin";
import { apiFetch, jsonBody } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { FoldedCard } from "./DataSection";
import { batchTime, fetchImportBatches, IMPORT_RENAMED_EVENT, isExecutedBatch, RAW_DATA_ANCHOR, RAW_PRUNED_EVENT, type ImportBatchEntry } from "./import-batches";

/**
 * Rohdaten der Importe (Seite „Daten“, Abschnitt „Für Fachleute“): je
 * ausgeführtem Lauf eine Zeile mit Name des Imports und Zahl der
 * Rohdatensätze; überholte lassen sich entfernen. Lädt erst, wenn die Karte
 * zum ersten Mal offen ist. Nur Admins.
 */
export function ImportRawData() {
  const [opened, setOpened] = useState(false);
  return (
    <FoldedCard
      id={RAW_DATA_ANCHOR}
      title="Rohdaten der Importe"
      hint="Was die App aus einer Datei nicht deuten konnte und deshalb unverändert aufbewahrt."
      testId="import-raw"
      onOpen={() => setOpened(true)}
    >
      <p className="text-sm muted">
        Ein erneuter Import ersetzt diese Angaben durch den neuen Stand; die überholten bleiben, bis du sie entfernst.
      </p>
      {opened && <RawDataList />}
    </FoldedCard>
  );
}

function RawDataList() {
  const confirm = useConfirm();
  const [entries, setEntries] = useState<ImportBatchEntry[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [batches, sources] = await Promise.all([fetchImportBatches(), apiFetch<ImportSourceDto[]>("/api/import/sources")]);
    // Ohne die Namen bleibt der Dateiname — kein Grund für eine Fehlermeldung.
    if (sources.ok) setNames(new Map(sources.data.flatMap((s) => (s.displayName ? [[s.sourceTreeId, s.displayName] as const] : []))));
    if (batches.ok) setEntries(batches.data.filter(isExecutedBatch));
    else setError(batches.message);
  }, []);

  useEffect(() => {
    void load();
    const on = () => void load();
    const events = ["import-finished", IMPORT_RENAMED_EVENT];
    for (const e of events) window.addEventListener(e, on);
    return () => {
      for (const e of events) window.removeEventListener(e, on);
    };
  }, [load]);

  async function prune(e: ImportBatchEntry) {
    const what = plural(e.supersededRawRecords, "überholten Rohdatensatz", "überholte Rohdatensätze");
    const ok = await confirm({
      title: `${what} dieses Laufs endgültig entfernen?`,
      text: "Die Originaldatei bleibt.",
      confirmLabel: "Endgültig entfernen",
      danger: true,
    });
    if (!ok) return;
    setError(null);
    const res = await apiFetch<{ count: number }>("/api/import/batches/prune", jsonBody("POST", { batchId: e.id }));
    if (!res.ok) return setError(res.message);
    setMessage(`${plural(res.data.count, "überholter Rohdatensatz", "überholte Rohdatensätze")} entfernt.`);
    window.dispatchEvent(new Event(RAW_PRUNED_EVENT));
    void load();
  }

  return (
    <>
      {error && (
        <p role="alert" className="alert-error text-sm">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="alert-success text-sm">
          {message}
        </p>
      )}
      {entries === null ? (
        !error && <p className="text-sm muted">Lädt …</p>
      ) : entries.length === 0 ? (
        <p className="text-sm muted">Noch keine ausgeführten Importe.</p>
      ) : (
        <ul className="divide-y divide-stone-100 text-sm dark:divide-stone-800">
          {entries.map((e) => {
            const name = e.sourceTreeId ? names.get(e.sourceTreeId) : undefined;
            return (
              <li key={e.id} data-testid="import-raw-entry" data-batch-id={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className={`font-medium ${name ? "break-words" : "break-all"}`}>{name ?? e.fileName}</p>
                  <p className="break-words muted">
                    {name ? `Datei ${e.fileName} · ` : ""}
                    {batchTime(e.createdAt)}
                  </p>
                  <p>
                    {plural(e.rawRecords, "Rohdatensatz", "Rohdatensätze")}
                    {e.supersededRawRecords ? `, davon ${e.supersededRawRecords} überholt` : ""}
                  </p>
                </div>
                {e.supersededRawRecords > 0 && (
                  <button type="button" className="btn-secondary btn-sm" onClick={() => void prune(e)}>
                    Überholte Rohdaten entfernen
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
