"use client";

import { useCallback, useEffect, useState } from "react";

import { apiFetch, jsonBody } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { HelpLink } from "./HelpLink";
import { LocalTime } from "./LocalTime";
import type { SearchIndexInfo } from "@/lib/services/search";

const PHASE_LABEL = { abgleich: "Texte werden abgeglichen", einbetten: "Bedeutung wird berechnet", fertig: "Abschluss" } as const;

/**
 * Stand des Suchindex (/admin/settings, nur Administratoren): Zahl der
 * Abschnitte, davon mit Vektor („Bedeutung berechnet“), letzter Abgleich,
 * Modellstatus; Knöpfe „Jetzt abgleichen“ und „Neu aufbauen“. Während eines
 * Laufs fragt die Karte alle zwei Sekunden den Fortschritt ab — auch, solange
 * der Abgleich wegen eines laufenden Imports wartet (lib/search/hold.ts).
 */
export function SearchIndexAdmin({ initial }: { initial: SearchIndexInfo }) {
  const [info, setInfo] = useState(initial);
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await apiFetch<SearchIndexInfo>("/api/search-index");
    if (res.ok) setInfo(res.data);
  }, []);

  const running = info.indexer.running;
  const waiting = !running && info.indexer.waiting;
  useEffect(() => {
    if (!running && !waiting) return;
    const t = setInterval(() => void refresh(), 2000);
    return () => clearInterval(t);
  }, [running, waiting, refresh]);

  async function start(rebuild: boolean) {
    if (busy) return;
    if (rebuild) {
      const ok = await confirm({
        title: "Den Suchindex komplett neu aufbauen?",
        text: "Bis der Lauf fertig ist, findet die Suche weniger.",
        confirmLabel: "Neu aufbauen",
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    const res = await apiFetch<SearchIndexInfo>("/api/search-index", jsonBody("POST", { rebuild }));
    setBusy(false);
    if (!res.ok) setError(res.message);
    else setInfo({ ...res.data, indexer: { ...res.data.indexer, running: true } });
  }

  const p = info.indexer.progress;
  const last = info.indexer.lastResult;
  return (
    <section className="card space-y-3 p-4" aria-labelledby="search-index-title" data-testid="search-index-admin">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="search-index-title" className="font-serif text-lg font-semibold">
          Suchindex
        </h2>
        <HelpLink to="sucheVerwalten" label="Was ist das?" />
      </div>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div>
          <dt className="inline muted">Einträge mit Text: </dt>
          <dd className="inline" data-testid="search-index-entries">{info.entries}</dd>
        </div>
        <div>
          <dt className="inline muted">Abschnitte: </dt>
          <dd className="inline">
            {info.chunks}, davon mit berechneter Bedeutung {info.embedded}
          </dd>
        </div>
        <div>
          <dt className="inline muted">Suche nach Bedeutung: </dt>
          <dd className="inline">
            {!info.embeddings.enabled ? "abgeschaltet (SEARCH_EMBEDDINGS=off)" : info.embeddings.error ? `Modell nicht geladen: ${info.embeddings.error}` : "eingeschaltet"}
          </dd>
        </div>
        <div>
          <dt className="inline muted">Letzter Abgleich: </dt>
          <dd className="inline">
            {info.indexer.lastRunAt ? <LocalTime iso={info.indexer.lastRunAt} /> : "seit dem Start noch keiner"}
            {last
              ? ` (${last.changed} geändert, ${last.removed} entfernt, ${last.embedded} berechnet, ${(last.ms / 1000).toFixed(1)} s${last.deferred ? ", wegen eines Imports unterbrochen" : ""})`
              : ""}
          </dd>
        </div>
      </dl>
      {running && (
        <p role="status" className="alert-info text-sm" data-testid="search-index-progress">
          Läuft: {p ? `${PHASE_LABEL[p.phase]}${p.total ? ` — ${p.done} von ${p.total}` : ""}` : "wird gestartet"} …
        </p>
      )}
      {waiting && (
        <p role="status" className="alert-info text-sm" data-testid="search-index-waiting">
          Wartet, solange ein Import läuft — danach geht es von selbst weiter.
        </p>
      )}
      {info.indexer.lastError && !running && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          Letzter Lauf fehlgeschlagen: {info.indexer.lastError}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" disabled={busy || running || waiting} onClick={() => void start(false)}>
          Jetzt abgleichen
        </button>
        <button type="button" className="btn-link" disabled={busy || running || waiting} onClick={() => void start(true)}>
          Neu aufbauen
        </button>
      </div>
    </section>
  );
}
