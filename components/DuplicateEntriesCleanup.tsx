"use client";

import { useState } from "react";

import { apiFetch, jsonBody } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { FoldedCard } from "./DataSection";
import { HelpLink } from "./HelpLink";
import { plural } from "@/lib/plural";

type Kind = "sources" | "events" | "citations";
type Preview = Record<Kind, { groups: number; removable: number; examples: { label: string; count: number }[] }> & { computedAt: string };
type Result = Record<Kind, number> & { skipped: Record<Kind, { groups: number; examples: string[] }> };

const KINDS: { kind: Kind; label: string; one: string; many: string }[] = [
  { kind: "sources", label: "Quellen", one: "doppelte Quelle", many: "doppelte Quellen" },
  { kind: "events", label: "Ereignisse", one: "doppeltes Ereignis", many: "doppelte Ereignisse" },
  { kind: "citations", label: "Belege", one: "doppelter Beleg", many: "doppelte Belege" },
];

/**
 * Admin-Aktion „Doppelte Einträge zusammenlegen“ (lib/services/import-cleanup.ts):
 * erst suchen (Vorschau, schreibt nichts), dann nur die angekreuzten Arten
 * zusammenlegen — vorausgewählt ist nichts. Nur Admins (Seite /admin/data).
 */
export function DuplicateEntriesCleanup() {
  const confirm = useConfirm();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [chosen, setChosen] = useState<Record<Kind, boolean>>({ sources: false, events: false, citations: false });
  const [busy, setBusy] = useState<"search" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Result["skipped"] | null>(null);

  async function search() {
    setBusy("search");
    setError(null);
    setMessage(null);
    setSkipped(null);
    const res = await apiFetch<Preview>("/api/import/duplicates");
    setBusy(null);
    if (!res.ok) return setError(res.message);
    setPreview(res.data);
    setChosen({ sources: false, events: false, citations: false });
  }

  async function apply() {
    const what = KINDS.filter((k) => chosen[k.kind]).map((k) => k.label).join(", ");
    if (!what) return;
    const ok = await confirm({
      title: `${what}: doppelte Einträge jetzt zusammenlegen?`,
      text: "Von jeder Gruppe bleibt ein Eintrag.",
      confirmLabel: "Zusammenlegen",
      danger: true,
    });
    if (!ok) return;
    setBusy("apply");
    setError(null);
    const res = await apiFetch<Result>("/api/import/duplicates", jsonBody("POST", chosen));
    setBusy(null);
    if (!res.ok) return setError(res.message);
    const parts = KINDS.filter((k) => chosen[k.kind]).map((k) => `${plural(res.data[k.kind], k.one, k.many)} entfernt`);
    setMessage(`Zusammengelegt: ${parts.join(", ")}.`);
    setSkipped(KINDS.some((k) => res.data.skipped[k.kind].groups > 0) ? res.data.skipped : null);
    setPreview(null);
  }

  const nothing = preview && KINDS.every((k) => preview[k.kind].groups === 0);

  return (
    <FoldedCard
      title="Doppelte Einträge zusammenlegen"
      hint="Wenn nach einem Import ein Ereignis, eine Quelle oder ein Beleg doppelt dasteht — selten nötig."
      testId="duplicate-cleanup"
    >
      <p className="text-sm muted">
        Findet Ereignisse, Quellen und Belege, die ältere Importe an derselben Person doppelt angelegt haben — nur genau gleiche. Zusammengelegt wird erst, was du ankreuzt.{" "}
        <HelpLink to="doppelteEintraege" compact label="Wie funktioniert das Zusammenlegen?" className="align-middle" />
      </p>
      <button type="button" className="btn-secondary btn-sm" onClick={search} disabled={busy !== null} data-testid="duplicate-cleanup-search">
        {busy === "search" ? "Suche läuft …" : "Doppelte Einträge suchen"}
      </button>
      {error && <p className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      {message && (
        <p role="status" className="alert-success text-sm" data-testid="duplicate-cleanup-result">
          {message}
        </p>
      )}
      {skipped && (
        <div role="status" className="alert-warning text-sm" data-testid="duplicate-cleanup-skipped">
          <p>Ausgelassen, weil sich inzwischen ein Eintrag geändert hat oder gelöscht wurde. Dort ist alles geblieben, wie es war; suche erneut, um den neuen Stand zu sehen.</p>
          <ul className="mt-1 list-disc pl-5">
            {KINDS.filter(({ kind }) => skipped[kind].groups > 0).map(({ kind, label }) => {
              const { groups, examples } = skipped[kind];
              return (
                <li key={kind} className="break-words">
                  <details>
                    <summary className="cursor-pointer">
                      {label}: {plural(groups, "Gruppe", "Gruppen")}
                    </summary>
                    <ul className="mt-1 max-h-64 list-disc overflow-y-auto pl-5">
                      {examples.map((text, i) => (
                        <li key={i}>{text}</li>
                      ))}
                    </ul>
                  </details>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {nothing && <p className="text-sm" data-testid="duplicate-cleanup-none">Keine doppelten Einträge gefunden.</p>}
      {preview && !nothing && (
        <div className="space-y-3" data-testid="duplicate-cleanup-preview">
          {KINDS.map(({ kind, label, one, many }) => {
            const p = preview[kind];
            return (
              <div key={kind} className="text-sm">
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={chosen[kind]}
                    disabled={p.groups === 0 || busy !== null}
                    onChange={(e) => setChosen({ ...chosen, [kind]: e.target.checked })}
                    data-testid={`duplicate-cleanup-${kind}`}
                  />
                  <span>
                    <span className="font-medium">{label}:</span> {p.groups === 0 ? "keine doppelten" : `${plural(p.removable, one, many)} in ${plural(p.groups, "Gruppe", "Gruppen")}`}
                  </span>
                </label>
                {p.examples.length > 0 && (
                  <ul className="mt-1 list-disc pl-10 text-xs muted">
                    {p.examples.map((x, i) => (
                      <li key={i}>
                        {x.label} ({x.count}×)
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
          <p className="text-xs muted">Belege, die erst durch zusammengelegte Quellen oder Ereignisse gleich werden, sind mitgezählt.</p>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={apply}
            disabled={busy !== null || !KINDS.some((k) => chosen[k.kind])}
            data-testid="duplicate-cleanup-apply"
          >
            {busy === "apply" ? "Wird zusammengelegt …" : "Zusammenlegen"}
          </button>
        </div>
      )}
    </FoldedCard>
  );
}
