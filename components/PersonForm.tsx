"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiFetch, jsonBody } from "./api-client";
import { DateInput, dateInputError, datePayload } from "./DateInput";
import { PlaceHint, savePlaceChoices, type PlaceChoice } from "./PlaceHint";
import { parseFuzzyDate } from "@/lib/dates";
import { personDateIssues } from "@/lib/validation";
import { DisclosureIcon } from "./DisclosureIcon";

export type PersonFormValues = {
  id?: string;
  givenName: string;
  familyName: string | null;
  birthName: string | null;
  gender: "MALE" | "FEMALE" | "OTHER" | "UNKNOWN";
  /** Datum als Eingabetext (z.B. „12.03.1850“, „um 1850“), siehe lib/dates.ts. */
  birthDate: string | null;
  birthPlace: string | null;
  deathDate: string | null;
  deathPlace: string | null;
  deathCause: string | null;
  /**
   * Häkchen „verstorben“ — auch ohne Sterbedatum und -ort. Mit einer
   * Sterbeangabe immer gesetzt (lib/life-status.ts).
   */
  deceased?: boolean;
  nickname: string | null;
  namePrefix: string | null;
  nameSuffix: string | null;
  notes: string | null;
  /** Unlesbarer Text im Datumsfeld wird als Wortlaut gespeichert. */
  birthDateAsPhrase?: boolean;
  deathDateAsPhrase?: boolean;
  /** Gespeicherter Wortlaut neben einem Datum (nur Anzeige). */
  birthDatePhrase?: string | null;
  deathDatePhrase?: string | null;
};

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
  "id" | "gender" | "deceased" | "birthDateAsPhrase" | "deathDateAsPhrase" | "birthDatePhrase" | "deathDatePhrase"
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

export function PersonForm({
  initial,
  families = [],
}: {
  initial?: PersonFormValues;
  families?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [values, setValues] = useState<PersonFormValues>(initial ?? EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  // Beim Anlegen entscheidet die Familie darüber, wer die Person sieht.
  // Vorbelegt mit der ersten, damit sie nicht versehentlich unsichtbar wird.
  const [familyIds, setFamilyIds] = useState<string[]>(
    families.length > 0 ? [families[0].id] : [],
  );
  const isEdit = Boolean(initial?.id);
  // Im Ortsfeld ausgewählte Orte (gespeichert nach der Person).
  const [placeChoice, setPlaceChoice] = useState<Partial<Record<"birthPlace" | "deathPlace", PlaceChoice | null>>>({});

  const set = <K extends keyof PersonFormValues>(
    key: K,
    value: PersonFormValues[K],
  ) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (fields[key as string]) setFields((f) => ({ ...f, [key]: "" }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;

    const local = localIssues(values);
    if (Object.keys(local).length > 0) {
      setFields(local);
      setError("Bitte die markierten Felder prüfen.");
      return;
    }

    setSaving(true);
    setError(null);
    setFields({});

    // Leere Felder als null schicken, damit sie beim Bearbeiten wirklich
    // geleert werden.
    const skip = new Set(["id", "deceased", "birthDate", "deathDate", "birthDateAsPhrase", "deathDateAsPhrase", "birthDatePhrase", "deathDatePhrase"]);
    const payload = {
      ...Object.fromEntries(
        Object.entries(values)
          .filter(([k]) => !skip.has(k))
          .map(([k, v]) => [k, typeof v === "string" && v.trim() === "" && k !== "givenName" ? null : v]),
      ),
      ...datePayload("birthDate", values.birthDate ?? "", values.birthDateAsPhrase),
      ...datePayload("deathDate", values.deathDate ?? "", values.deathDateAsPhrase),
      deceased,
    };

    const res = await apiFetch<{ id: string }>(
      isEdit ? `/api/persons/${initial!.id}` : "/api/persons",
      jsonBody(isEdit ? "PATCH" : "POST", isEdit ? payload : { ...payload, familyIds }),
    );

    if (!res.ok) {
      setSaving(false);
      setError(res.message);
      setFields(res.fields);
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
  const deathRecorded = [values.deathDate, values.deathPlace, values.deathCause].some((v) => Boolean(v?.trim()));
  const deceased = deathRecorded || Boolean(values.deceased);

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
        open={MORE_KEYS.some((k) => Boolean(initial?.[k])) || MORE_KEYS.some((k) => Boolean(fields[k]))}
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
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-stone-200 pt-4 dark:border-stone-800">
        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? "Speichert…" : isEdit ? "Änderungen speichern" : "Person anlegen"}
        </button>
        <Link href={isEdit ? `/people/${initial!.id}` : "/people"} className="btn-secondary">
          Abbrechen
        </Link>
      </div>
    </form>
  );
}
