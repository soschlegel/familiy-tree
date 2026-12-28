"use client";

import { useEffect, useRef } from "react";

import { HelpLink } from "./HelpLink";
import type { EditForm, OpenConflict } from "./useEditForm";

/**
 * Kasten „Inzwischen von jemand anderem geändert“ in einem
 * Bearbeitungsformular (components/useEditForm.ts): je strittigem Feld der
 * heutige Wert und die eigene Eingabe zur Auswahl, nichts vorausgewählt. Der
 * Text ist `role="alert"` und bekommt bei jeder neuen Meldung den Fokus.
 */
export function EditConflict<V extends object, F extends string>({
  form,
  testId,
  fixedText,
  show,
}: {
  form: EditForm<V, F>;
  testId: string;
  /** Erklärung, wenn von einem Feld nur der heutige Wert bleibt. */
  fixedText?: string;
  /** Anzeige eines Felds, die der Dienst nicht kennt (undefined = übliche). */
  show?: (values: V, field: F) => string | null | undefined;
}) {
  const { conflicts, round, loaded, mine, rules, alsoAdopted, decide } = form;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (round > 0) ref.current?.focus();
  }, [round]);

  if (conflicts.length === 0) return null;
  return (
    <div className="alert-warning w-full space-y-3" data-testid={testId}>
      <div role="alert" ref={ref} tabIndex={-1} className="scroll-mt-20 space-y-1 outline-none">
        <p className="font-semibold">Inzwischen von jemand anderem geändert</p>
        <p>
          Während du bearbeitet hast, wurde hier etwas anderes gespeichert:{" "}
          {conflicts.map((c) => c.label).join(", ")}. Deine Eingaben sind noch da, gespeichert ist davon noch nichts.
          Entscheide, was gelten soll, und speichere dann noch einmal.
        </p>
        {alsoAdopted && <p>{alsoAdopted}</p>}
      </div>
      {conflicts.map((c) => {
        const own = show?.(mine, c.field);
        const current = loaded && show?.(loaded.values, c.field);
        return (
          <ConflictChoice
            key={c.field}
            conflict={current === undefined ? c : { ...c, current }}
            fixedText={fixedText}
            mine={own === undefined ? rules.text(mine, c.field) : own}
            onDecide={(choice) => decide(c.field, choice)}
          />
        );
      })}
      <HelpLink to="gleichzeitigGeaendert" />
    </div>
  );
}

/** Ein strittiges Feld: heutiger Wert und eigene Eingabe zur Auswahl. */
function ConflictChoice<F extends string>({
  conflict: c,
  mine,
  fixedText,
  onDecide,
}: {
  conflict: OpenConflict<F>;
  mine: string | null;
  fixedText?: string;
  onDecide: (choice: "mine" | "current") => void;
}) {
  if (c.fixed) {
    return (
      <p data-testid={`conflict-${c.field}`}>
        <span className="font-semibold">{c.label}:</span> {fixedText}
      </p>
    );
  }
  const option = (choice: "mine" | "current", label: string, value: string | null) => (
    <label className="flex items-start gap-2 max-md:min-h-11 max-md:py-1">
      <input
        type="radio"
        name={`conflict-${c.field}`}
        className="mt-1 shrink-0"
        checked={c.choice === choice}
        onChange={() => onDecide(choice)}
      />
      <span className="min-w-0 flex-1">
        {label}
        <span className="block max-h-48 overflow-auto whitespace-pre-wrap font-medium text-stone-900 [overflow-wrap:anywhere] dark:text-stone-100">
          {value ?? "(leer)"}
        </span>
      </span>
    </label>
  );
  return (
    <fieldset className="rounded-lg bg-surface p-3 text-stone-700 dark:text-stone-300" data-testid={`conflict-${c.field}`}>
      <legend className="float-left mb-1 w-full font-semibold">{c.label}</legend>
      <div className="clear-both grid gap-2 sm:grid-cols-2">
        {option("current", "Heutigen Wert übernehmen", c.current)}
        {option("mine", "Meine Eingabe behalten", mine)}
      </div>
    </fieldset>
  );
}

/**
 * Meldungen eines Bearbeitungsformulars: Fehler, Konfliktkasten oder — wenn
 * es den Eintrag nicht mehr gibt — der Hinweis mit „Eingaben verwerfen“. Die
 * Eingaben bleiben bis dahin lesbar; neu angelegt wird nie etwas.
 */
export function EditMessages<V extends object, F extends string>({
  form,
  testId,
  show,
  onDiscard,
}: {
  form: EditForm<V, F>;
  testId: string;
  show?: (values: V, field: F) => string | null | undefined;
  onDiscard: () => void;
}) {
  const goneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (form.gone) goneRef.current?.focus();
  }, [form.gone]);

  if (form.gone) {
    return (
      <div className="alert-warning w-full space-y-3" data-testid={`${testId}-gone`}>
        <div role="alert" ref={goneRef} tabIndex={-1} className="scroll-mt-20 space-y-1 outline-none">
          <p className="font-semibold">Diesen Eintrag gibt es nicht mehr</p>
          <p>
            Er wurde inzwischen gelöscht oder mit einem anderen zusammengelegt. Deine Änderung wurde nicht gespeichert.
            Was du noch brauchst, kannst du dir hier herauskopieren.
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={onDiscard}>
          Eingaben verwerfen
        </button>
      </div>
    );
  }
  return (
    <>
      {form.error && (
        <p role="alert" className="alert-error w-full">
          {form.error}
        </p>
      )}
      <EditConflict form={form} testId={testId} show={show} />
    </>
  );
}
