"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiFetch } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { FoldedCard } from "./DataSection";

type Plan = {
  persons: { create: number; update: number };
  relationships: { create: number; update: number };
  media: { create: number; skip: number; withoutFile: number };
  sources?: { create: number; update: number };
  citations?: { create: number; update: number };
  // Austauschformat 3: Lebensereignisse und weitere Namen (ältere Server liefern sie nicht).
  events?: { create: number; update: number };
  personNames?: { create: number; update: number };
  /** Personen der Datei, die inzwischen in einer anderen aufgegangen sind. */
  merged?: { into: { id: string; name: string }; from: { id: string; name: string | null }[]; filled: string[]; kept: string[] }[];
  warnings: string[];
};

/**
 * Karte „Sicherung einspielen“ (Seite „Daten“, nur Admins): Exportdatei der
 * App (JSON/ZIP) wieder einlesen, erst Vorschau, dann ausführen. Eingeklappt,
 * weil selten gebraucht und eine alte Datei neuere Angaben ersetzen kann.
 */
export function BackupImport() {
  const router = useRouter();
  const confirm = useConfirm();
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(apply: boolean) {
    if (!file || busy) return;
    if (apply) {
      const ok = await confirm({
        title: "Import jetzt ausführen?",
        text: "Bestehende Einträge mit gleicher ID bekommen die Angaben aus der Datei; was dort fehlt oder leer ist, bleibt.",
        confirmLabel: "Import ausführen",
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);

    const form = new FormData();
    form.append("file", file);

    const res = await apiFetch<{ plan: Plan }>(`/api/import?apply=${apply}`, {
      method: "POST",
      body: form,
    });

    setBusy(false);

    if (!res.ok) {
      setError(res.message);
      setPlan(null);
      return;
    }

    setPlan(res.data.plan);
    setApplied(apply);
    if (apply) {
      setFile(null);
      router.refresh();
    }
  }

  const total = plan
    ? plan.persons.create +
      plan.persons.update +
      plan.relationships.create +
      plan.relationships.update +
      plan.media.create +
      (plan.sources?.create ?? 0) +
      (plan.sources?.update ?? 0) +
      (plan.citations?.create ?? 0) +
      (plan.citations?.update ?? 0) +
      (plan.events?.create ?? 0) +
      (plan.events?.update ?? 0) +
      (plan.personNames?.create ?? 0) +
      (plan.personNames?.update ?? 0) +
      (plan.merged?.length ?? 0)
    : 0;
  const mergedPersons = plan?.merged?.reduce((n, m) => n + m.from.length, 0) ?? 0;

  return (
    <FoldedCard
      title="Sicherung einspielen"
      hint="Eine Sicherung dieser App (ZIP oder JSON) zurückholen — selten nötig, etwa nach einem Umzug."
      testId="backup-import"
    >
      <p className="text-sm muted">
        Wähle eine Datei, die mit „ZIP mit Bildern“ oder „Nur JSON“ heruntergeladen wurde. Einträge, die es schon
        gibt, bekommen die Angaben aus der Datei — auch wenn du sie seitdem berichtigt hast; unbekannte kommen dazu.
        Was in der Datei fehlt oder leer ist, bleibt unverändert.{" "}
        <strong className="font-medium">Nichts wird gelöscht.</strong>
      </p>

      <label htmlFor="import-file" className="field-label">
        Exportdatei (JSON oder ZIP)
      </label>
      <input
        id="import-file"
        type="file"
        accept=".json,.zip,application/json,application/zip"
        onChange={(e) => {
          setFile(e.target.files?.[0] ?? null);
          setPlan(null);
          setApplied(false);
          setError(null);
        }}
        className="file-input"
      />

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void send(false)}
          disabled={!file || busy}
          className="btn-secondary"
        >
          {busy ? "Prüfe…" : "Vorschau der JSON/ZIP-Datei"}
        </button>
        <button
          type="button"
          onClick={() => void send(true)}
          disabled={!file || busy || !plan || applied}
          title={!plan ? "Erst die Vorschau ansehen" : undefined}
          className="btn-primary"
        >
          Import ausführen
        </button>
      </div>

      {error && (
        <p role="alert" className="alert-error mt-3">
          {error}
        </p>
      )}

      {plan && (
        <div role="status" className={`mt-3 text-sm ${applied ? "alert-success" : "alert-info"}`}>
          <p className="mb-2 font-medium">
            {applied
              ? "Import abgeschlossen"
              : total === 0
                ? "Es gibt nichts zu übernehmen"
                : "Vorschau — noch nichts geändert"}
          </p>
          <ul className="space-y-0.5">
            <li>
              Personen: {plan.persons.create} neu, {plan.persons.update}{" "}
              aktualisiert
            </li>
            <li>
              Beziehungen: {plan.relationships.create} neu,{" "}
              {plan.relationships.update} aktualisiert
            </li>
            <li>
              Bilder: {plan.media.create} neu, {plan.media.skip} bereits
              vorhanden
            </li>
            {plan.events && (
              <li>
                Lebensereignisse: {plan.events.create} neu, {plan.events.update} aktualisiert
              </li>
            )}
            {plan.personNames && (
              <li>
                Weitere Namen: {plan.personNames.create} neu, {plan.personNames.update} aktualisiert
              </li>
            )}
            {plan.sources && (
              <li>
                Quellen: {plan.sources.create} neu, {plan.sources.update} aktualisiert
              </li>
            )}
            {plan.citations && (
              <li>
                Belege: {plan.citations.create} neu, {plan.citations.update} aktualisiert
              </li>
            )}
          </ul>

          {mergedPersons > 0 && (
            <div className="mt-2" data-testid="import-merged">
              <p>
                {mergedPersons === 1
                  ? "1 Person der Datei ist inzwischen zusammengeführt und wird nicht neu angelegt:"
                  : `${mergedPersons} Personen der Datei sind inzwischen zusammengeführt und werden nicht neu angelegt:`}
              </p>
              <ul className="mt-1 max-h-64 space-y-0.5 overflow-y-auto break-words">
                {plan.merged!.map((m) => (
                  <li key={m.into.id}>
                    {m.from.map((f) => (f.name ? `„${f.name}“` : f.id)).join(", ")} → „{m.into.name}“
                    {m.filled.length > 0 && ` · ergänzt: ${m.filled.join(", ")}`}
                    {m.kept.length > 0 && ` · weicht ab, bleibt wie vorhanden: ${m.kept.join(", ")}`}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {plan.warnings.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-brass-700 dark:text-brass-300">
              {plan.warnings.slice(0, 8).map((w, i) => (
                <li key={i}>⚠ {w}</li>
              ))}
              {plan.warnings.length > 8 && (
                <li>… und {plan.warnings.length - 8} weitere</li>
              )}
            </ul>
          )}
        </div>
      )}
    </FoldedCard>
  );
}
