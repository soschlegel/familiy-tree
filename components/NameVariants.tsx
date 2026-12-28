"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";

import { apiFetch } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { PERSON_NAME_TYPES, PERSON_NAME_TYPE_LABEL, type PersonNameTypeName } from "@/lib/events";
import type { FormBase } from "@/lib/form-state";
import { NAME_FORM, nameFormValues, type NameField, type NameFormState, type NameFormValues } from "@/lib/name-form";
import { EditMessages } from "./EditConflict";
import { OriginChips } from "./OriginChips";
import { savedNotice, useEditForm } from "./useEditForm";
import type { OriginChipMap } from "@/lib/origin";

/** Weiterer Name, wie die Personenseite ihn übergibt (PersonNameDto). */
export type NameRow = {
  id: string;
  type: PersonNameTypeName;
  typeLabel: string;
  givenName: string | null;
  familyName: string | null;
  prefix: string | null;
  suffix: string | null;
  nickname: string | null;
  label: string | null;
  notes: string | null;
  display: string;
  /** Stand-Kennungen für das Formular (nameFormState); nur für Bearbeiter. */
  base: FormBase<NameField> | null;
};

const EMPTY: NameFormValues = {
  type: "MARRIED",
  givenName: "",
  familyName: "",
  prefix: "",
  suffix: "",
  nickname: "",
  label: "",
  notes: "",
};

/** Namen anlegen (ohne `edit`) oder ändern; gesendet wird nur Geändertes (components/useEditForm.ts). */
function NameForm({
  personId,
  edit,
  onDone,
  onCancel,
  onGone,
}: {
  personId: string;
  edit?: { id: string; initial: NameFormState };
  onDone: (notice: string) => void;
  onCancel: () => void;
  onGone: () => void;
}) {
  const id = useId();
  const editing = Boolean(edit);
  const form = useEditForm(NAME_FORM, edit?.initial, EMPTY);
  const { values: v, set, fields, saving: busy } = form;
  const [local, setLocal] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!v.givenName.trim() && !v.familyName.trim() && !v.nickname.trim()) {
      setLocal("Bitte mindestens Vorname, Nachname oder Rufname angeben.");
      return;
    }
    const res = edit ? await form.save(`/api/names/${edit.id}`, edit.id) : await form.create(`/api/persons/${personId}/names`);
    if (res) onDone(edit ? savedNotice(res.changed) : "Name gespeichert.");
  }

  const input = (k: Exclude<NameField, "type">, label: string) => (
    <div>
      <label htmlFor={`${id}-${k}`} className="field-label">
        {label}
      </label>
      <input
        id={`${id}-${k}`}
        className={`field w-full ${fields[k] ? "field-invalid" : ""}`}
        value={v[k]}
        onChange={(e) => {
          set(k, e.target.value);
          setLocal(null);
        }}
      />
      {fields[k] && <span className="field-error">{fields[k]}</span>}
    </div>
  );
  return (
    <form
      noValidate
      aria-label={editing ? "Namen ändern" : "Namen hinzufügen"}
      className="space-y-3 rounded-xl border border-dashed border-stone-300 p-3 dark:border-stone-700"
      data-testid="name-form"
      onSubmit={submit}
    >
      <EditMessages form={form} testId="name-conflict" onDiscard={onGone} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-type`} className="field-label">
            Art des Namens
          </label>
          <select
            id={`${id}-type`}
            className="field w-full"
            value={v.type}
            onChange={(e) => set("type", e.target.value as PersonNameTypeName)}
          >
            {PERSON_NAME_TYPES.map((t) => (
              <option key={t} value={t}>
                {PERSON_NAME_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </div>
        {v.type === "OTHER" ? input("label", "Bezeichnung (z.B. Künstlername)") : <div className="hidden sm:block" />}
        {input("givenName", "Vorname")}
        {input("familyName", "Nachname")}
        {input("prefix", "Zusatz vorn")}
        {input("suffix", "Zusatz hinten")}
        {input("nickname", "Rufname")}
        {input("notes", "Notiz (z.B. wo belegt)")}
      </div>
      {local && <p className="field-error">{local}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || form.gone} className="btn-primary">
          {busy ? "Speichert…" : editing ? "Speichern" : "Namen speichern"}
        </button>
        <button type="button" disabled={busy} className="btn-secondary" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

/**
 * Weitere Namen der Person (Ehename, Schreibvariante, „auch bekannt als“ …).
 * Lesende sehen die Liste, Bearbeiter können ergänzen, ändern und entfernen.
 * Ohne Namen und ohne Bearbeitungsrecht erscheint nichts.
 */
export function NameVariants({
  personId,
  names,
  canEdit,
  origin,
}: {
  personId: string;
  names: NameRow[];
  canEdit: boolean;
  /** Herkunft je Name als Chips (nur für Bearbeiter geladen). */
  origin?: OriginChipMap | null;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const headingId = useId();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Bis die Liste neu geladen ist, stünde im Formular noch der alte Stand.
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());

  if (!canEdit && names.length === 0) return null;

  function done(text: string | null) {
    setAdding(false);
    setEditing(null);
    setError(null);
    setNotice(text);
    refresh();
  }

  async function remove(n: NameRow) {
    const ok = await confirm({
      title: `Namen „${n.display}“ (${n.typeLabel}) wirklich entfernen?`,
      text: "Alle anderen Namen bleiben erhalten.",
      confirmLabel: "Entfernen",
      danger: true,
    });
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await apiFetch(`/api/names/${n.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setNotice("Name entfernt.");
    refresh();
  }

  return (
    <section aria-labelledby={headingId} className="card space-y-3 p-5" data-testid="person-names">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 id={headingId} className="section-title">
            Weitere Namen
          </h2>
          <p className="text-sm muted">
            Ehename, Schreibvarianten und andere Namen.
          </p>
        </div>
        {canEdit && !adding && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setAdding(true);
              setEditing(null);
              setError(null);
              setNotice(null);
            }}
          >
            Namen hinzufügen
          </button>
        )}
      </div>
      {names.length === 0 ? (
        !adding && <p className="text-sm muted">Keine weiteren Namen erfasst.</p>
      ) : (
        <ul className="divide-y divide-stone-200 dark:divide-stone-800">
          {names.map((n) => (
            <li key={n.id} className="py-2 text-sm" data-testid="name-row">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-medium">{n.display}</span>
                <span className="badge px-2 py-0 text-[11px]">{n.typeLabel}</span>
                <OriginChips keys={origin?.names[n.id]} entries={origin?.entries} />
                {n.notes && <span className="text-xs muted">· {n.notes}</span>}
                {canEdit && (
                  <span className="ml-auto flex shrink-0 gap-3">
                    <button
                      type="button"
                      className="btn-link"
                      disabled={busy || refreshing}
                      aria-expanded={editing === n.id}
                      aria-label={`Namen ${n.display} ändern`}
                      onClick={() => {
                        setEditing(editing === n.id ? null : n.id);
                        setAdding(false);
                        setError(null);
                        setNotice(null);
                      }}
                    >
                      ändern
                    </button>
                    <button
                      type="button"
                      className="btn-link-danger"
                      disabled={busy}
                      aria-label={`Namen ${n.display} entfernen`}
                      onClick={() => void remove(n)}
                    >
                      entfernen
                    </button>
                  </span>
                )}
              </div>
              {canEdit && editing === n.id && n.base && (
                <div className="mt-2">
                  <NameForm
                    personId={personId}
                    edit={{ id: n.id, initial: { values: nameFormValues(n), base: n.base } }}
                    onDone={done}
                    onCancel={() => setEditing(null)}
                    onGone={() => done(null)}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && adding && (
        <NameForm personId={personId} onDone={done} onCancel={() => setAdding(false)} onGone={() => done(null)} />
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
