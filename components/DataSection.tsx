import type { ReactNode } from "react";

import type { DataFold } from "@/lib/open-folds";
import { DisclosureIcon } from "./DisclosureIcon";
import { RememberedFold } from "./RememberedFold";

/**
 * Abschnitt der Seite „Daten“: Überschrift nach dem, was man vorhat, und ein
 * Satz in Anwendersprache, was er tut und wann man ihn braucht. Darunter die
 * Karten (Überschriften `h3`).
 */
export function DataSection({ id, title, intro, children }: { id: string; title: string; intro: ReactNode; children?: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} data-testid={`data-section-${id}`} className="space-y-4">
      <div>
        <h2 id={`${id}-title`} className="section-title text-xl">
          {title}
        </h2>
        <p className="mt-0.5 max-w-3xl text-sm muted">{intro}</p>
      </div>
      {children}
    </section>
  );
}

/**
 * Eingeklappte Karte für selten Gebrauchtes; `hint` sagt schon zugeklappt,
 * wann man sie braucht. Ob sie offen ist, merkt sich das Gerät unter `testId`
 * (RememberedFold). `id` ist ein Sprungziel, `onOpen` läuft, wenn sie offen
 * erscheint oder aufgeklappt wird (nur aus Client-Komponenten).
 */
export function FoldedCard({
  title,
  hint,
  testId,
  id,
  onOpen,
  children,
}: {
  title: string;
  hint: string;
  testId: DataFold;
  id?: string;
  onOpen?: () => void;
  children: ReactNode;
}) {
  return (
    <RememberedFold fold={testId} id={id} className="card scroll-mt-4" data-testid={testId} onOpen={onOpen}>
      <summary className="disclosure rounded-xl px-5 py-3.5 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 max-md:min-h-11 dark:hover:bg-stone-900/70">
        <DisclosureIcon />
        <span className="min-w-0">
          <h3 className="section-title">{title}</h3>
          <span className="block text-sm muted">{hint}</span>
        </span>
      </summary>
      <div className="space-y-3 px-5 pb-5 pt-1">{children}</div>
    </RememberedFold>
  );
}
