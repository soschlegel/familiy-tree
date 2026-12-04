"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import type { ReferenceSummary } from "@/lib/reference";
import { HelpLink } from "./HelpLink";
import { ReferenceChip } from "./ReferenceChip";
import { ReferenceChooser } from "./ReferenceChooser";
import { addressWithout, REFERENCE_DROP_PARAMS, rememberReference } from "./reference-cookie";

/**
 * Leiste „Bezugsperson“ — dieselbe auf Baum (alle Ansichten), Karte (samt
 * Lebensweg) und Forschungs-Fortschritt (docs/fachlich/bezugsperson.md):
 *
 * - zeigt die wirksame Bezugsperson (ReferenceChip: „Bezugsperson: <Name>
 *   (ich)“ bzw. „Sicht von: <Name> · zurück zu mir“), ohne eine
 *   „Bezugsperson: keine“;
 * - „Andere Person …“ (ohne Bezugsperson „Person wählen …“) wählt eine neue,
 *   merkt sie im Cookie und zeigt die Seite neu — ohne `bezug`, `focus` und
 *   `person` in der Adresse, im Baum also mit ihr in der Mitte. Wer seine
 *   eigene Person wählt, kehrt damit zu sich zurück (Cookie gelöscht);
 * - `shown`: eine einmalige Ansicht per Adresse (`?person=` auf Karte und
 *   Fortschritt, etwa „Lebensweg auf der Karte“ von der Personenseite). Sie
 *   ändert die Bezugsperson nicht und sagt das deutlich, mit „als
 *   Bezugsperson übernehmen“ und „zurück zur Bezugsperson“.
 *
 * Datenschutz: Die Suche liefert nur sichtbare Personen; der Server prüft die
 * gemerkte Kennung bei jedem Aufruf erneut (resolveReference).
 */
export function ReferenceBar({
  reference,
  param = null,
  shown = null,
}: {
  reference: ReferenceSummary | null;
  /** Roher Wert von `?bezug=` (nur Baum). */
  param?: string | null;
  /** Einmalige Ansicht einer anderen Person per Adresse. */
  shown?: { id: string; name: string } | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function go(href: string) {
    startTransition(() => {
      router.push(href, { scroll: false });
      router.refresh();
    });
  }

  function choose(id: string) {
    rememberReference(reference?.selfId && id === reference.selfId ? null : id);
    go(addressWithout(REFERENCE_DROP_PARAMS));
  }

  return (
    <div
      className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-sm"
      data-testid="reference-bar"
      aria-busy={pending}
    >
      {shown ? (
        <div
          role="status"
          data-testid="reference-oneoff"
          className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1 rounded-2xl bg-stone-100 py-0.5 pl-3 pr-1 ring-1 ring-stone-300 dark:bg-stone-800 dark:ring-stone-600"
        >
          <span className="muted">Nur hier:</span>
          <span className="truncate font-semibold" data-testid="reference-oneoff-name">
            {shown.name}
          </span>
          <span aria-hidden>·</span>
          <button
            type="button"
            onClick={() => choose(shown.id)}
            disabled={pending}
            data-testid="reference-oneoff-adopt"
            className="rounded-full px-2 py-1 font-medium underline underline-offset-2 hover:bg-white/60 max-md:min-h-11 dark:hover:bg-stone-900/40"
          >
            als Bezugsperson übernehmen
          </button>
          {reference && (
            <>
              <span aria-hidden>·</span>
              <button
                type="button"
                onClick={() => go(addressWithout(["person"]))}
                disabled={pending}
                data-testid="reference-oneoff-back"
                className="rounded-full px-2 py-1 font-medium underline underline-offset-2 hover:bg-white/60 max-md:min-h-11 dark:hover:bg-stone-900/40"
              >
                zurück zur Bezugsperson
              </button>
            </>
          )}
        </div>
      ) : reference ? (
        <ReferenceChip
          id={reference.id}
          name={reference.name}
          source={reference.source}
          hasSelf={reference.selfId !== null}
          param={param}
        />
      ) : (
        <>
          {/* Ohne wirksame Bezugsperson nur, um `?bezug=ich` ein gemerktes Cookie vergessen zu lassen. */}
          {param && <ReferenceChip id={null} name={null} source={null} hasSelf={false} param={param} />}
          <span className="muted" data-testid="reference-none">
            Bezugsperson: keine
          </span>
        </>
      )}
      <ReferenceChooser
        label={reference || shown ? "Andere Person …" : "Person wählen …"}
        onPick={choose}
        disabled={pending}
      />
      <HelpLink to="bezugspersonWaehlen" compact label="Wie funktioniert die Bezugsperson?" testId="reference-help" />
    </div>
  );
}
