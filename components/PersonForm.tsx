"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { apiFetch, jsonBody } from "./api-client";
import { DateInput, dateInputError } from "./DateInput";
import { PlaceHint, savePlaceChoices, type PlaceChoice } from "./PlaceHint";
import { parseFuzzyDate } from "@/lib/dates";
import { personDateIssues } from "@/lib/validation";
import {
  changedPersonFields,
  copyPersonField,
  deathRecordedIn,
  deceasedIn,
  PERSON_FIELD_LABEL,
  personFieldText,
  personPayload,
  rebasePersonForm,
  type PersonField,
  type PersonFieldConflict,
  type PersonFormState,
  type PersonFormValues,
} from "@/lib/person-form";
import { DisclosureIcon } from "./DisclosureIcon";
import { HelpLink } from "./HelpLink";

const EMPTY: PersonFormValues = {
  givenName: "",
  familyName: "",
  birthName: "",
  gender: "UNKNOWN",
  birthDate: "",
  birthPlace: "",
  deathDate: "",
  deathPlace: "",
  deathCause: "",
  nickname: "",
  namePrefix: "",
  nameSuffix: "",
  notes: "",
};

type TextKey = Exclude<
  keyof PersonFormValues,
  "gender" | "deceased" | "birthDateAsPhrase" | "deathDateAsPhrase" | "birthDatePhrase" | "deathDatePhrase"
>;

/** Felder unter „Weitere Angaben“ — aufgeklappt, sobald eines davon belegt ist. */
const MORE_KEYS = ["nickname", "namePrefix", "nameSuffix", "deathCause"] as const;

/**
 * Dieselben Datumsregeln wie im Server schon vor dem Absenden prüfen — der
 * Server bleibt maßgeblich, aber so steht der Hinweis gleich am Feld.
 */
function localIssues(v: PersonFormValues): Record<string, string> {
  const issues: Record<string, string> = {};
  if (!v.givenName.trim()) issues.givenName = "Bitte einen Vornamen angeben.";
  const birthError = dateInputError(v.birthDate ?? "", v.birthDateAsPhrase);
  const deathError = dateInputError(v.deathDate ?? "", v.deathDateAsPhrase);
  if (birthError) issues.birthDate = birthError;
  if (deathError) issues.deathDate = deathError;
  const birth = parseFuzzyDate(v.birthDate);
  const death = parseFuzzyDate(v.deathDate);
  if (birth.ok && death.ok) {
    for (const issue of personDateIssues({ birthDate: birth.value, deathDate: death.value })) {
      issues[issue.path] ??= `${issue.message}.`;
    }
  }
  return issues;
}

/** Offener Konflikt im Formular: die eigene Eingabe und die Entscheidung dazu. */
type OpenConflict = PersonFieldConflict & { choice: "mine" | "current" | null };

export function PersonForm({
  personId,
  initial,
  families = [],
}: {
  /** Mit `personId` und `initial` wird bearbeitet, sonst angelegt. */
  personId?: string;
  initial?: PersonFormState;
  families?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [values, setValues] = useState<PersonFormValues>(initial?.values ?? EMPTY);
  // Gespeicherter Stand, auf dem die Eingaben beruhen; nach einem Konflikt
  // der heutige.
  const [loaded, setLoaded] = useState<PersonFormState | undefined>(initial);
  const [conflicts, setConflicts] = useState<OpenConflict[]>([]);
  // Eigene Eingaben zu den Konflikten — bleiben erhalten, auch wenn gerade
  // der heutige Wert im Feld steht.
  const [mine, setMine] = useState<PersonFormValues>(EMPTY);
  // Zählt die Konfliktmeldungen: jede neue bekommt den Fokus.
  const [conflictRound, setConflictRound] = useState(0);
  const [alsoAdopted, setAlsoAdopted] = useState("");
  const conflictRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (conflictRound > 0) conflictRef.current?.focus();
  }, [conflictRound]);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  // Beim Anlegen entscheidet die Familie darüber, wer die Person sieht.
  // Vorbelegt mit der ersten, damit sie nicht versehentlich unsichtbar wird.
  const [familyIds, setFamilyIds] = useState<string[]>(
    families.length > 0 ? [families[0].id] : [],
  );
  const isEdit = Boolean(personId);
  // Im Ortsfeld ausgewählte Orte (gespeichert nach der Person).
  const [placeChoice, setPlaceChoice] = useState<Partial<Record<"birthPlace" | "deathPlace", PlaceChoice | null>>>({});

  const set = <K extends keyof PersonFormValues>(
    key: K,
    value: PersonFormValues[K],
  ) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (fields[key as string]) setFields((f) => ({ ...f, [key]: "" }));
    // Weiterschreiben in einem strittigen Feld heißt: eigene Eingabe behalten.
    const field = key.replace(/AsPhrase$/, "") as PersonField;
    if (conflicts.some((c) => c.field === field && !c.fixed)) {
      setMine({ ...copyPersonField(mine, values, field), [key]: value });
      setConflicts((cs) => cs.map((c) => (c.field === field ? { ...c, choice: "mine" } : c)));
    }
  };

  function decide(field: PersonField, choice: "mine" | "current") {
    if (!loaded) return;
    setValues((v) => copyPersonField(v, choice === "mine" ? mine : loaded.values, field));
    setConflicts((cs) => cs.map((c) => (c.field === field ? { ...c, choice } : c)));
    setFields((f) => ({ ...f, [field]: "" }));
  }

  /**
   * Der Server hat einen neueren Stand gemeldet: Eigene Eingaben bleiben,
   * alles Übrige zeigt den heutigen Wert. Liefert die Felder, die sich dabei
   * im Formular geändert haben.
   */
  function adopt(current: PersonFormState): string[] {
    if (!loaded) return [];
    const own = changedPersonFields(loaded.values, values);
    const next = rebasePersonForm(loaded.values, values, current.values);
    setLoaded(current);
    setValues(next);
    setMine(next);
    return changedPersonFields(loaded.values, current.values)
      .filter((f) => !own.includes(f))
      .map((f) => PERSON_FIELD_LABEL[f]);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;

    const local = localIssues(values);
    if (Object.keys(local).length > 0) {
      setFields(local);
      setError("Bitte die markierten Felder prüfen.");
      return;
    }

    if (conflicts.some((c) => !c.choice && !c.fixed)) {
      setError("Bitte entscheide bei jedem genannten Feld, welcher Wert gelten soll.");
      setConflictRound((n) => n + 1);
      return;
    }

    setSaving(true);
    setError(null);
    setFields({});

    // Beim Bearbeiten nur, was der Benutzer geändert hat, samt dem Stand, auf
    // dem es beruht — sonst überschriebe das Formular, was andere inzwischen
    // eingetragen haben. Ohne Änderung gibt es nichts zu senden.
    const changed = loaded ? changedPersonFields(loaded.values, values) : [];
    const res =
      !loaded || !personId
        ? await apiFetch<{ id: string }>("/api/persons", jsonBody("POST", { ...personPayload(values), familyIds }))
        : changed.length > 0
          ? await apiFetch<{ id: string }>(
              `/api/persons/${personId}`,
              jsonBody("PATCH", { ...personPayload(values, changed), base: loaded.base }),
            )
          : { ok: true as const, data: { id: personId } };

    if (!res.ok) {
      setSaving(false);
      setFields(res.fields);
      const current = res.body.current as PersonFormState | undefined;
      const adopted = current ? adopt(current) : [];
      const adoptedNote = adopted.length > 0 ? `Ebenfalls inzwischen geändert und hier übernommen: ${adopted.join(", ")}.` : "";
      const found = Array.isArray(res.body.conflicts) ? (res.body.conflicts as PersonFieldConflict[]) : [];
      setConflicts(found.map((c) => ({ ...c, choice: null })));
      setAlsoAdopted(adoptedNote);
      if (found.length > 0) setConflictRound((n) => n + 1);
      else setError([res.message, adoptedNote].filter(Boolean).join(" "));
      return;
    }

    const choiceErrors = await savePlaceChoices({ personId: res.data.id }, [placeChoice.birthPlace, placeChoice.deathPlace]);
    if (choiceErrors.length) window.alert(`Gespeichert. ${choiceErrors.join(" ")}`);

    // `saving` bleibt gesetzt, bis die Folgeseite da ist — kein Doppelklick.
    router.push(`/people/${res.data.id}`);
    router.refresh();
  }

  // Mit Sterbedatum, -ort oder Todesursache gilt die Person ohnehin als
  // verstorben: Häkchen dann gesetzt und nicht abwählbar (der Server setzt
  // es ebenso, lib/life-status.ts).
  const deathRecorded = deathRecordedIn(values);
  const deceased = deceasedIn(values);

  const date = (key: "birthDate" | "deathDate", label: string) => (
    <DateInput
      id={`person-${key}`}
      label={label}
      value={values[key] ?? ""}
      error={fields[key] || fields[`${key}Phrase`]}
      onChange={(v) => set(key, v)}
      allowPhrase
      asPhrase={Boolean(values[`${key}AsPhrase`])}
      onAsPhraseChange={(on) => {
        set(`${key}AsPhrase`, on);
        setFields((f) => ({ ...f, [key]: "" }));
      }}
      phrase={values[`${key}Phrase`]}
    />
  );

  const text = (key: TextKey, label: string, opts: { type?: string; required?: boolean; autoComplete?: string; place?: boolean } = {}) => {
    const id = `person-${key}`;
    const err = fields[key];
    const raw = values[key] ?? "";
    return (
      <div>
        <label htmlFor={id} className="field-label">
          {label}
          {opts.required && <span aria-hidden className="text-red-700 dark:text-red-400"> *</span>}
        </label>
        <input
          id={id}
          type={opts.type ?? "text"}
          required={opts.required}
          autoComplete={opts.autoComplete ?? "off"}
          aria-invalid={err ? true : undefined}
          aria-describedby={err ? `${id}-error` : undefined}
          className={`field w-full ${err ? "field-invalid" : ""}`}
          value={raw}
          onChange={(e) => set(key, e.target.value)}
        />
        {opts.place && (
          <PlaceHint
            text={raw}
            chosen={placeChoice[key as "birthPlace" | "deathPlace"]}
            onChoose={(c) => setPlaceChoice((pc) => ({ ...pc, [key]: c }))}
          />
        )}
        {err && (
          <span id={`${id}-error`} className="field-error">
            {err}
          </span>
        )}
      </div>
    );
  };

  return (
    <form onSubmit={submit} noValidate className="card max-w-2xl space-y-5 p-5 sm:p-6" aria-label={isEdit ? "Person bearbeiten" : "Person anlegen"}>
      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}

      {conflicts.length > 0 && (
        <div className="alert-warning space-y-3" data-testid="person-conflict">
          <div role="alert" ref={conflictRef} tabIndex={-1} className="scroll-mt-20 space-y-1 outline-none">
            <p className="font-semibold">Inzwischen von jemand anderem geändert</p>
            <p>
              Während du bearbeitet hast, wurde hier etwas anderes gespeichert:{" "}
              {conflicts.map((c) => c.label).join(", ")}. Deine Eingaben sind noch da, gespeichert ist davon noch nichts.
              Entscheide, was gelten soll, und speichere dann noch einmal.
            </p>
            {alsoAdopted && <p>{alsoAdopted}</p>}
          </div>
          {conflicts.map((c) => (
            <ConflictChoice
              key={c.field}
              conflict={c}
              mine={personFieldText(mine, c.field)}
              onDecide={(choice) => decide(c.field, choice)}
            />
          ))}
          <HelpLink to="gleichzeitigGeaendert" newTab />
        </div>
      )}

      <fieldset className="space-y-3">
        <legend className="eyebrow mb-2">Name</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {text("givenName", "Vorname", { required: true })}
          {text("familyName", "Nachname")}
          {text("birthName", "Geburtsname")}
          <div>
            <label htmlFor="person-gender" className="field-label">
              Geschlecht
            </label>
            <select
              id="person-gender"
              className="field w-full"
              value={values.gender}
              onChange={(e) => set("gender", e.target.value as PersonFormValues["gender"])}
            >
              <option value="UNKNOWN">unbekannt</option>
              <option value="FEMALE">weiblich</option>
              <option value="MALE">männlich</option>
              <option value="OTHER">divers</option>
            </select>
            {fields.gender && <span className="field-error">{fields.gender}</span>}
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="eyebrow mb-2">Lebensdaten</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {date("birthDate", "Geburtsdatum")}
          {text("birthPlace", "Geburtsort", { place: true })}
          {date("deathDate", "Sterbedatum")}
          {text("deathPlace", "Sterbeort", { place: true })}
          <div className="sm:col-span-2">
            <label className="inline-flex items-center gap-2 text-sm font-medium max-md:min-h-11">
              <input
                type="checkbox"
                id="person-deceased"
                data-testid="person-deceased"
                checked={deceased}
                disabled={deathRecorded}
                aria-describedby="person-deceased-hint"
                onChange={(e) => set("deceased", e.target.checked)}
              />
              verstorben
            </label>
            <p id="person-deceased-hint" className="text-xs muted">
              {deathRecorded
                ? "Mit Sterbedatum, Sterbeort oder Todesursache gilt die Person ohnehin als verstorben."
                : "Für Verstorbene ohne bekannte Sterbedaten — Datum und Ort können leer bleiben."}
            </p>
          </div>
        </div>
      </fieldset>

      <details
        className="rounded-xl border border-stone-200 px-3 py-2 dark:border-stone-800"
        open={MORE_KEYS.some((k) => Boolean(loaded?.values[k])) || MORE_KEYS.some((k) => Boolean(fields[k]))}
        data-testid="person-more"
      >
        <summary className="disclosure text-sm font-medium text-accent-700 max-md:py-1 dark:text-accent-300">
          <DisclosureIcon />
          <span className="min-w-0">
            Weitere Angaben
            <span className="ml-2 text-xs font-normal muted">Rufname, Namenszusätze, Todesursache</span>
          </span>
        </summary>
        <div className="mt-3 grid gap-3 pb-1 sm:grid-cols-2">
          {text("nickname", "Rufname / Spitzname")}
          {text("namePrefix", "Namenszusatz vorn (z.B. Dr., Freiherr)")}
          {text("nameSuffix", "Namenszusatz hinten (z.B. jun., III.)")}
          {text("deathCause", "Todesursache")}
        </div>
      </details>

      {!isEdit && families.length > 0 && (
        <fieldset>
          <legend className="eyebrow mb-1">Familien</legend>
          <p className="mb-2 text-sm muted">Bestimmen, wer diese Person sehen kann.</p>
          <div className="flex flex-wrap gap-2">
            {families.map((f) => {
              const active = familyIds.includes(f.id);
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setFamilyIds((prev) =>
                      active ? prev.filter((id) => id !== f.id) : [...prev, f.id],
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition max-md:min-h-11 max-md:px-4 ${
                    active
                      ? "border-accent-700 bg-accent-700 text-white dark:border-accent-300 dark:bg-accent-300 dark:text-stone-950"
                      : "border-stone-300 bg-surface text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
                  }`}
                >
                  <span aria-hidden>{active ? "✓" : "+"}</span>
                  {f.name}
                </button>
              );
            })}
          </div>
          {familyIds.length === 0 && (
            <p className="alert-warning mt-2">
              Ohne Familie ist die Person nur für Administratoren sichtbar.
            </p>
          )}
          {fields.familyIds && <span className="field-error">{fields.familyIds}</span>}
        </fieldset>
      )}

      <div>
        <label htmlFor="person-notes" className="field-label">
          Notizen
        </label>
        <textarea
          id="person-notes"
          rows={4}
          className="field w-full"
          value={values.notes ?? ""}
          onChange={(e) => set("notes", e.target.value)}
        />
        {fields.notes && <span className="field-error">{fields.notes}</span>}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-stone-200 pt-4 dark:border-stone-800">
        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? "Speichert…" : isEdit ? "Änderungen speichern" : "Person anlegen"}
        </button>
        <Link href={isEdit ? `/people/${personId}` : "/people"} className="btn-secondary">
          Abbrechen
        </Link>
      </div>
    </form>
  );
}

/** Ein strittiges Feld: heutiger Wert und eigene Eingabe zur Auswahl. */
function ConflictChoice({
  conflict: c,
  mine,
  onDecide,
}: {
  conflict: OpenConflict;
  mine: string | null;
  onDecide: (choice: "mine" | "current") => void;
}) {
  if (c.fixed) {
    return (
      <p data-testid={`conflict-${c.field}`}>
        <span className="font-semibold">{c.label}:</span> Inzwischen ist eine Sterbeangabe eingetragen. Damit gilt die Person
        als verstorben; das Häkchen lässt sich erst entfernen, wenn die Sterbeangaben leer sind.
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
