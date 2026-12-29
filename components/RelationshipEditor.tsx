"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";

import { PersonPicker } from "./PersonPicker";
import { apiFetch, jsonBody } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { DateInput, dateInputError } from "./DateInput";
import { EditMessages } from "./EditConflict";
import { PlaceHint, savePlaceChoices, type PlaceChoice } from "./PlaceHint";
import type { PickerPerson } from "@/lib/picker";
import { formatDateOf } from "@/lib/tree-layout";
import type { FormBase } from "@/lib/form-state";
import { since } from "@/lib/partner-labels";
import {
  RELATIONSHIP_FORM,
  relationDetailLabels,
  relationshipFormValues,
  SUBTYPE_LABEL,
  type RelationshipField,
  type RelationshipFormValues,
} from "@/lib/relationship-form";
import { OriginChips } from "./OriginChips";
import type { OriginChipMap } from "@/lib/origin";
import { personName } from "@/lib/person-name";
import { savedNotice, useEditForm } from "./useEditForm";

export type RelationRow = {
  id: string;
  label: string; // "Elternteil" | "Kind" | "Partner"
  subtype: string;
  startDate: string | null;
  endDate: string | null;
  startDatePrecision?: string;
  startDateQualifier?: string;
  endDatePrecision?: string;
  endDateQualifier?: string;
  startDateTo?: string | null;
  startDateToPrecision?: string;
  startDatePhrase?: string | null;
  startPlace?: string | null;
  endDateTo?: string | null;
  endDateToPrecision?: string;
  endDatePhrase?: string | null;
  endPlace?: string | null;
  otherId: string;
  otherName: string;
  /** Andere Seite ist für den Benutzer nicht sichtbar — kein Verweis. */
  otherRestricted?: boolean;
  /** Zahl der Belege an dieser Beziehung. */
  citationCount?: number;
  /** Stand-Kennungen für das Formular (relationshipFormState); nur für Bearbeiter. */
  base: FormBase<RelationshipField> | null;
};

const PARTNER_CHOICES = ["MARRIED", "UNMARRIED", "DIVORCED", "PARTNER_UNKNOWN"];
const PARENT_CHOICES = ["BIOLOGICAL", "ADOPTIVE", "STEP", "FOSTER"];

/** "verheiratet seit 01.08.1984 · Hildesheim" bzw. "geschieden, um 1984 – 2001" */
function describe(r: RelationRow): string {
  const base = SUBTYPE_LABEL[r.subtype] ?? r.subtype;
  const start = formatDateOf(r, "startDate") || null;
  const end = formatDateOf(r, "endDate") || null;
  const places = [r.startPlace, r.endPlace].filter(Boolean).join(" / ");

  const when = start && end ? `${base}, ${start} – ${end}` : start ? `${base} ${since(start)}` : end ? `${base} bis ${end}` : base;
  return places ? `${when} · ${places}` : when;
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: (id: string) => React.ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {children(id)}
      {error && <span className="field-error">{error}</span>}
    </div>
  );
}

const EMPTY: RelationshipFormValues = {
  subtype: "",
  startDate: "",
  startDateAsPhrase: false,
  startPlace: "",
  endDate: "",
  endDateAsPhrase: false,
  endPlace: "",
};

/**
 * Nachträgliche Korrektur von Art und Zeitraum einer bestehenden Beziehung.
 * Gesendet wird nur, was sich geändert hat; hat jemand anderes inzwischen
 * dasselbe Feld geändert, fragt das Formular nach (components/useEditForm.ts).
 */
function RelationDateEditor({
  relation,
  base,
  onDone,
  onCancel,
  onGone,
}: {
  relation: RelationRow;
  base: FormBase<RelationshipField>;
  onDone: (notice: string, choiceErrors: string[]) => void;
  onCancel: () => void;
  onGone: () => void;
}) {
  const form = useEditForm(RELATIONSHIP_FORM, { values: relationshipFormValues(relation), base }, EMPTY);
  const { values: v, set, fields, saving: busy } = form;
  const [startChoice, setStartChoice] = useState<PlaceChoice | null>(null);
  const [endChoice, setEndChoice] = useState<PlaceChoice | null>(null);

  const labels = relationDetailLabels(v.subtype);
  const invalid =
    Boolean(labels.startDate && dateInputError(v.startDate, v.startDateAsPhrase)) ||
    Boolean(labels.endDate && dateInputError(v.endDate, v.endDateAsPhrase));
  const isPartner = relation.label === "Partner";
  const choices = isPartner ? PARTNER_CHOICES : PARENT_CHOICES;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (invalid) return;
    const res = await form.save(`/api/relationships/${relation.id}`, relation.id);
    if (!res) return;
    const chosen = [labels.startPlace ? startChoice : null, labels.endPlace ? endChoice : null];
    const choiceErrors = await savePlaceChoices({ relationshipId: relation.id }, chosen);
    onDone(savedNotice(res.changed || chosen.some(Boolean)), choiceErrors);
  }

  return (
    <form
      onSubmit={submit}
      className="mt-2 flex flex-wrap items-end gap-2 border-t border-stone-200 pt-3 max-sm:[&>div]:w-full max-sm:[&_.field]:w-full dark:border-stone-800"
    >
      <EditMessages form={form} testId="relation-conflict" onDiscard={onGone} />

      <Field label="Näheres" error={fields.subtype}>
        {(id) => (
          <select id={id} className="field" value={v.subtype} onChange={(e) => set("subtype", e.target.value)}>
            {choices.map((s) => (
              <option key={s} value={s}>
                {SUBTYPE_LABEL[s]}
              </option>
            ))}
          </select>
        )}
      </Field>

      {labels.startDate && (
        <DateInput
          compact
          className="w-56"
          label={labels.startDate}
          error={fields.startDate || fields.startDatePhrase}
          value={v.startDate}
          onChange={(t) => set("startDate", t)}
          allowPhrase
          asPhrase={v.startDateAsPhrase}
          onAsPhraseChange={(on) => set("startDateAsPhrase", on)}
          phrase={v.startDatePhrase}
        />
      )}

      {labels.startPlace && (
        <Field label={labels.startPlace} error={fields.startPlace}>
          {(id) => (
            <>
              <input id={id} className="field w-48" value={v.startPlace} onChange={(e) => set("startPlace", e.target.value)} />
              <PlaceHint text={v.startPlace} chosen={startChoice} onChoose={setStartChoice} />
            </>
          )}
        </Field>
      )}

      {labels.endDate && (
        <DateInput
          compact
          className="w-56"
          label={labels.endDate}
          error={fields.endDate || fields.endDatePhrase}
          value={v.endDate}
          onChange={(t) => set("endDate", t)}
          allowPhrase
          asPhrase={v.endDateAsPhrase}
          onAsPhraseChange={(on) => set("endDateAsPhrase", on)}
          phrase={v.endDatePhrase}
        />
      )}

      {labels.endPlace && (
        <Field label={labels.endPlace} error={fields.endPlace}>
          {(id) => (
            <>
              <input id={id} className="field w-48" value={v.endPlace} onChange={(e) => set("endPlace", e.target.value)} />
              <PlaceHint text={v.endPlace} chosen={endChoice} onChoose={setEndChoice} />
            </>
          )}
        </Field>
      )}

      <button type="submit" disabled={busy || invalid || form.gone} className="btn-primary">
        {busy ? "Speichert…" : "Speichern"}
      </button>
      <button type="button" disabled={busy} onClick={onCancel} className="btn-secondary">
        Abbrechen
      </button>
    </form>
  );
}

/**
 * Beziehungen einer Person bearbeiten: vorhandene ändern oder entfernen,
 * neue hinzufügen. Die Ansicht der Verwandten selbst steht als Karten auf der
 * Personenseite — hier geht es nur ums Bearbeiten.
 */
export function RelationshipEditor({
  personId,
  relations,
  canEdit,
  newPersonFamilies = [],
  origin,
}: {
  /** Herkunft je Beziehung als Chips (nur für Bearbeiter geladen). */
  origin?: OriginChipMap | null;
  personId: string;
  relations: RelationRow[];
  canEdit: boolean;
  /**
   * Familien, in die eine im Wähler neu angelegte Person kommt: die
   * (bearbeitbaren) Familien der Ausgangsperson. Leer nur bei einer
   * familienlosen Ausgangsperson (sieht nur ein Administrator).
   */
  newPersonFamilies?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [kind, setKind] = useState<"PARENT" | "CHILD" | "PARTNER">("CHILD");
  const [other, setOther] = useState<PickerPerson | null>(null);
  const [subtype, setSubtype] = useState("BIOLOGICAL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [startPlace, setStartPlace] = useState("");
  const [endPlace, setEndPlace] = useState("");
  const [startChoice, setStartChoice] = useState<PlaceChoice | null>(null);
  const [endChoice, setEndChoice] = useState<PlaceChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // Bis die Liste neu geladen ist, stünde im Formular noch der alte Stand.
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());
  const pickerLabel = useId();

  const dateLabels = relationDetailLabels(subtype);

  function begin() {
    setBusy(true);
    setError(null);
    setFields({});
    setNotice(null);
  }

  function resetForm() {
    setOther(null);
    setStartDate("");
    setEndDate("");
    setStartPlace("");
    setEndPlace("");
    setStartChoice(null);
    setEndChoice(null);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!other) {
      setError("Bitte zuerst eine Person auswählen.");
      return;
    }
    if ((dateLabels.startDate && dateInputError(startDate)) || (dateLabels.endDate && dateInputError(endDate))) {
      setError("Bitte das Datum prüfen.");
      return;
    }
    begin();

    // Richtung auflösen: PARENT_OF zeigt immer vom Elternteil zum Kind.
    const body =
      kind === "PARENT"
        ? { type: "PARENT_OF", fromPersonId: other.id, toPersonId: personId }
        : kind === "CHILD"
          ? { type: "PARENT_OF", fromPersonId: personId, toPersonId: other.id }
          : { type: "PARTNER_OF", fromPersonId: personId, toPersonId: other.id };

    const res = await apiFetch<{ id: string }>(
      "/api/relationships",
      jsonBody("POST", {
        ...body,
        subtype,
        startDate: dateLabels.startDate && startDate ? startDate : null,
        endDate: dateLabels.endDate && endDate ? endDate : null,
        startPlace: dateLabels.startPlace ? startPlace.trim() || null : null,
        endPlace: dateLabels.endPlace ? endPlace.trim() || null : null,
      }),
    );
    if (!res.ok) {
      setBusy(false);
      setError(res.message);
      setFields(res.fields);
      return;
    }
    const choiceErrors = await savePlaceChoices({ relationshipId: res.data.id }, [
      dateLabels.startPlace ? startChoice : null,
      dateLabels.endPlace ? endChoice : null,
    ]);
    setBusy(false);
    if (choiceErrors.length) setError(choiceErrors.join(" "));

    setNotice(`Beziehung zu ${personName(other)} hinzugefügt.`);
    resetForm();
    refresh();
  }

  function edited(text: string | null, choiceErrors: string[] = []) {
    setEditing(null);
    setError(choiceErrors.length ? choiceErrors.join(" ") : null);
    setNotice(text);
    refresh();
  }

  async function remove(r: RelationRow) {
    if (busy) return;
    const who = r.otherRestricted ? "einer nicht freigegebenen Person" : `„${r.otherName}“`;
    const ok = await confirm({
      title: `Beziehung zu ${who} (${r.label}) wirklich entfernen?`,
      text: "Mit ihr verschwinden ihre Angaben, Ereignisse und Belege; beide Personen bleiben erhalten.",
      confirmLabel: "Entfernen",
      danger: true,
    });
    if (!ok) return;
    begin();
    const res = await apiFetch(`/api/relationships/${r.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setNotice("Beziehung entfernt.");
    refresh();
  }

  const subtypeOptions = kind === "PARTNER" ? PARTNER_CHOICES : PARENT_CHOICES;

  return (
    <section aria-labelledby="rel-editor-h" className="space-y-3" data-testid="relationship-editor">
      <h3 id="rel-editor-h" className="font-serif text-base font-semibold">
        Beziehungen
      </h3>

      {relations.length === 0 ? (
        <p className="text-sm muted">Keine Beziehungen erfasst.</p>
      ) : (
        <ul className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-surface dark:divide-stone-800 dark:border-stone-800">
          {relations.map((r) => (
            <li key={r.id} className="px-3 py-2 text-sm" data-testid="relation-row">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="w-20 shrink-0 text-xs font-medium uppercase tracking-wide text-stone-500 dark:text-stone-400">
                  {r.label}
                </span>
                {r.otherRestricted ? (
                  <span className="italic text-stone-500 dark:text-stone-400">{r.otherName}</span>
                ) : (
                  <Link href={`/people/${r.otherId}`} className="link-title">
                    {r.otherName}
                  </Link>
                )}
                <span className="text-xs muted">{describe(r)}</span>
                <OriginChips keys={origin?.relationships[r.id]} entries={origin?.entries} />

                {canEdit && (
                  <span className="ml-auto flex shrink-0 gap-3">
                    {/* Belege zu dieser Beziehung stehen im Abschnitt „Quellen“;
                        der Verweis öffnet dort das Formular für genau sie. */}
                    <a href={`#beleg-${r.id}`} className="btn-link" data-testid="relation-citations-link">
                      Belege{r.citationCount ? ` (${r.citationCount})` : ""}
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(editing === r.id ? null : r.id);
                        setError(null);
                        setNotice(null);
                      }}
                      disabled={busy || refreshing}
                      aria-expanded={editing === r.id}
                      className="btn-link"
                    >
                      ändern
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(r)}
                      disabled={busy}
                      className="btn-link-danger"
                      aria-label={`Beziehung zu ${r.otherName} entfernen`}
                    >
                      entfernen
                    </button>
                  </span>
                )}
              </div>

              {canEdit && editing === r.id && r.base && (
                <RelationDateEditor
                  relation={r}
                  base={r.base}
                  onDone={edited}
                  onCancel={() => setEditing(null)}
                  onGone={() => edited(null)}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <form
          onSubmit={add}
          aria-label="Beziehung hinzufügen"
          className="flex flex-wrap items-end gap-2 rounded-xl border border-dashed border-stone-300 p-3 max-sm:[&>div]:w-full max-sm:[&_.field]:w-full dark:border-stone-700"
        >
          <Field label="Art">
            {(id) => (
              <select
                id={id}
                className="field"
                value={kind}
                onChange={(e) => {
                  const next = e.target.value as typeof kind;
                  setKind(next);
                  setSubtype(next === "PARTNER" ? "MARRIED" : "BIOLOGICAL");
                  resetForm();
                }}
              >
                <option value="CHILD">Kind</option>
                <option value="PARENT">Elternteil</option>
                <option value="PARTNER">Partner</option>
              </select>
            )}
          </Field>

          <div>
            <span id={pickerLabel} className="field-label">
              Person
            </span>
            <PersonPicker
              excludeId={personId}
              value={other}
              onChange={setOther}
              allowCreate
              createFamilyIds={newPersonFamilies.map((f) => f.id)}
              createNote={
                newPersonFamilies.length > 0
                  ? `in ${newPersonFamilies.map((f) => f.name).join(", ")}`
                  : "ohne Familie – danach nur für Administratoren sichtbar"
              }
              placeholder="Suchen oder neu anlegen…"
              labelledBy={pickerLabel}
            />
          </div>

          <Field label="Näheres" error={fields.subtype}>
            {(id) => (
              <select id={id} className="field" value={subtype} onChange={(e) => setSubtype(e.target.value)}>
                {subtypeOptions.map((s) => (
                  <option key={s} value={s}>
                    {SUBTYPE_LABEL[s]}
                  </option>
                ))}
              </select>
            )}
          </Field>

          {dateLabels.startDate && (
            <DateInput
              compact
              className="w-48"
              label={dateLabels.startDate}
              error={fields.startDate}
              value={startDate}
              onChange={setStartDate}
            />
          )}

          {dateLabels.startPlace && (
            <Field label={dateLabels.startPlace} error={fields.startPlace}>
              {(id) => (
                <>
                  <input id={id} className="field w-48" value={startPlace} onChange={(e) => setStartPlace(e.target.value)} />
                  <PlaceHint text={startPlace} chosen={startChoice} onChoose={setStartChoice} />
                </>
              )}
            </Field>
          )}

          {dateLabels.endDate && (
            <DateInput
              compact
              className="w-48"
              label={dateLabels.endDate}
              error={fields.endDate}
              value={endDate}
              onChange={setEndDate}
            />
          )}

          {dateLabels.endPlace && (
            <Field label={dateLabels.endPlace} error={fields.endPlace}>
              {(id) => (
                <>
                  <input id={id} className="field w-48" value={endPlace} onChange={(e) => setEndPlace(e.target.value)} />
                  <PlaceHint text={endPlace} chosen={endChoice} onChoose={setEndChoice} />
                </>
              )}
            </Field>
          )}

          <button type="submit" disabled={busy} className="btn-primary">
            {busy ? "Speichert…" : "Hinzufügen"}
          </button>
        </form>
      )}

      <div aria-live="polite">
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        {notice && !error && <p className="alert-success">{notice}</p>}
      </div>
    </section>
  );
}
