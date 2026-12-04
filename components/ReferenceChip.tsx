"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

import { REFERENCE_SELF, type ReferenceSource } from "@/lib/reference";
import { addressWithout, REFERENCE_DROP_PARAMS, rememberReference } from "./reference-cookie";

/**
 * Hinweis auf die Bezugsperson (docs/fachlich/bezugsperson.md).
 *
 * - Vorübergehende Bezugsperson (aus `?bezug=` oder dem Cookie): deutlich als
 *   „Sicht von: <Name>“ mit „zurück zu mir“ (bzw. „aufheben“ ohne eigene
 *   Person). Das setzt die Bezugsperson überall zurück; im Baum rückt dabei
 *   die eigene Person in die Mitte.
 * - Eigene Person: zurückhaltend „Bezugsperson: <Name> (ich)“.
 *
 * Merkt sich eine per Adresse gewählte Bezugsperson im Cookie, damit sie
 * beim Weiterklicken und auf Karte und Fortschritt erhalten bleibt;
 * `?bezug=ich` vergisst sie wieder.
 */
export function ReferenceChip({
  id,
  name,
  source,
  hasSelf,
  param,
}: {
  id: string | null;
  name: string | null;
  source: ReferenceSource | null;
  hasSelf: boolean;
  /** Roher Wert von `?bezug=` (null ohne). */
  param: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (param === REFERENCE_SELF || (param && source === "self")) rememberReference(null);
    else if (param && id === param && source === "param") rememberReference(id);
  }, [param, id, source]);

  if (!id || !name || !source) return null;

  function backToSelf() {
    rememberReference(null);
    const href = addressWithout(REFERENCE_DROP_PARAMS);
    startTransition(() => {
      router.replace(href, { scroll: false });
      router.refresh();
    });
  }

  if (source === "self") {
    return (
      <p
        data-testid="reference-chip"
        data-source="self"
        className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-brass-100 px-3 py-1 text-xs text-brass-700 ring-1 ring-brass-300 dark:bg-brass-700/20 dark:text-brass-300 dark:ring-brass-700"
      >
        <span className="muted">Bezugsperson:</span>
        <span className="truncate font-medium" data-testid="reference-chip-name">{name}</span>
        <span>(ich)</span>
      </p>
    );
  }

  return (
    <div
      role="status"
      data-testid="reference-chip"
      data-source={source}
      aria-busy={pending}
      className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1 rounded-full bg-brass-100 py-0.5 pl-3 pr-1 text-sm text-brass-700 ring-2 ring-brass-400 dark:bg-brass-700/30 dark:text-brass-300 dark:ring-brass-500"
    >
      <span>Sicht von:</span>
      <span className="truncate font-semibold" data-testid="reference-chip-name">{name}</span>
      <span aria-hidden>·</span>
      <button
        type="button"
        onClick={backToSelf}
        disabled={pending}
        data-testid="reference-chip-reset"
        className="rounded-full px-2 py-1 font-medium underline underline-offset-2 hover:bg-white/60 max-md:min-h-11 dark:hover:bg-stone-900/40"
      >
        {hasSelf ? "zurück zu mir" : "aufheben"}
      </button>
    </div>
  );
}
