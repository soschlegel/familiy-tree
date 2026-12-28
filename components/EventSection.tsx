"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";

import { apiFetch } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { DateInput, dateInputError } from "./DateInput";
import { EditMessages } from "./EditConflict";
import { PlaceHint, savePlaceChoices, type PlaceChoice } from "./PlaceHint";
import { PlaceText } from "./PlaceText";
import type { PlaceLinkDto } from "@/lib/services/place-pages";
import type { DatePrecision, DateQualifier } from "@/lib/dates";
import { EVENT_FORM, eventFormValues, isAltOnly, type EventField, type EventFormState, type EventFormValues } from "@/lib/event-form";
import type { FormBase } from "@/lib/form-state";
import {
  EVENT_TYPE_LABEL,
  eventLabelText,
  type EventOwner,
  type EventTypeName,
} from "@/lib/events";
import { eventTypeGroups, valueCaption } from "@/lib/event-labels";
import { plural } from "@/lib/plural";
import { AttachedMedia, type AttachedItem, type InheritedItem, type MediaCandidate } from "./AttachedMedia";
import { OriginChips } from "./OriginChips";
import type { OriginChipMap } from "@/lib/origin";
import { DisclosureIcon } from "./DisclosureIcon";
import { savedNotice, useEditForm } from "./useEditForm";

/** Ereignis, wie die Personenseite es übergibt (EventDto + Träger + Belege). */
export type EventRow = {
  id: string;
  type: EventTypeName;
  label: string | null;
  title: string;
  isAlternative: boolean;
  date: string | null;
  datePrecision: DatePrecision;
  dateQualifier: DateQualifier;
  dateTo: string | null;
  dateToPrecision: DatePrecision;
  datePhrase: string | null;
  /** Fertige Anzeige samt Bereich und Wortlaut. */
  dateText: string;
  place: string | null;
  address: string | null;
  value: string | null;
  cause: string | null;
  age: string | null;
  agency: string | null;
  notes: string | null;
  canEdit: boolean;
  /** Stand-Kennungen für das Formular (eventFormState); nur für Bearbeiter. */
  base: FormBase<EventField> | null;
  /** "person" oder die ID der Beziehung. */
  ownerKey: string;
  /** Bei Ereignissen einer Beziehung, z.B. „mit Margarethe Becker“. */
  ownerLabel: string | null;
  citations: { id: string; sourceId: string; sourceTitle: string; detail: string | null }[];
  /** Bilder am Ereignis. */
  media: AttachedItem[];
  /** Bilder seiner Belege bzw. deren Quellen (nur angezeigt, mit Herkunft). */
  documentImages: InheritedItem[];
};

/** Wo ein neues Ereignis hängen kann: die Person oder eine ihrer Partnerschaften. */
export type EventOwnerOption = { key: string; label: string; owner: EventOwner };

/** Wozu eine abweichende Hauptangabe gehört — für die Kennzeichnung. */
const ALT_OF: Partial<Record<EventTypeName, string>> = {
  BIRTH: "zur Geburt",
  DEATH: "zum Tod",
  MARRIAGE: "zur Hochzeit",
  DIVORCE: "zur Scheidung",
};

const EMPTY: EventFormValues = {
  type: "BAPTISM",
  label: "",
  isAlternative: false,
  date: "",
  dateAsPhrase: false,
  place: "",
  value: "",
  cause: "",
  age: "",
  agency: "",
  address: "",
  notes: "",
};

const MORE_KEYS = ["cause", "age", "agency", "address", "notes"] as const;

/**
 * Ereignis anlegen (ohne `edit`) oder ändern. Beim Ändern gehen nur eigene
 * Änderungen an die API; hat jemand anderes inzwischen dasselbe Feld geändert,
 * fragt das Formular nach (components/useEditForm.ts).
 */
function EventForm({
  personId,
  edit,
  owners,
  onDone,
  onCancel,
  onGone,
}: {
  personId: string;
  edit?: { id: string; ownerKey: string; initial: EventFormState };
  owners: EventOwnerOption[];
  onDone: (notice: string) => void;
  onCancel: () => void;
  onGone: () => void;
}) {
  const id = useId();
  const editing = Boolean(edit);
  const form = useEditForm(EVENT_FORM, edit?.initial, EMPTY);
  const { values: v, set, loaded, fields, setFields, saving: busy } = form;
  // Beim Ändern bleibt der Träger fest.
  const [ownerKey, setOwnerKey] = useState(edit?.ownerKey ?? "person");
  // Im Ortsfeld ausgewählter Ort (nicht Teil der Ereignisdaten, gespeichert danach).
  const [placeChoice, setPlaceChoice] = useState<PlaceChoice | null>(null);
  const owner = owners.find((o) => o.key === ownerKey) ?? owners[0];
  const groups = eventTypeGroups(owner.owner);
  const altOnly = isAltOnly(v.type);
  const more = MORE_KEYS.some((k) => Boolean(loaded?.values[k]) || Boolean(fields[k]));
  const err = (k: string) => fields[k];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const issues: Record<string, string> = {};
    const dateError = dateInputError(v.date, v.dateAsPhrase);
    if (dateError) issues.date = dateError;
    if (v.type === "CUSTOM" && !v.label.trim()) issues.label = "Bitte eine Bezeichnung für das eigene Ereignis angeben.";
    if (Object.keys(issues).length > 0) {
      setFields(issues);
      return;
    }
    const res = edit
      ? await form.save(`/api/events/${edit.id}`, edit.id)
      : await form.create(ownerKey === "person" ? `/api/persons/${personId}/events` : `/api/relationships/${ownerKey}/events`);
    if (!res) return;
    const choiceErrors = await savePlaceChoices({ eventId: res.data.id }, [placeChoice]);
    onDone([edit ? savedNotice(res.changed || Boolean(placeChoice)) : "Ereignis gespeichert.", ...choiceErrors].filter(Boolean).join(" "));
  }

  const input = (k: "place" | "value" | "cause" | "age" | "agency" | "address" | "label", label: string, className = "") => (
    <div className={className}>
      <label htmlFor={`${id}-${k}`} className="field-label">
        {label}
      </label>
      <input
        id={`${id}-${k}`}
        className={`field w-full ${err(k) ? "field-invalid" : ""}`}
        value={v[k]}
        aria-invalid={err(k) ? true : undefined}
        onChange={(e) => set(k, e.target.value)}
      />
      {k === "place" && <PlaceHint text={v.place} chosen={placeChoice} onChoose={setPlaceChoice} />}
      {err(k) && <span className="field-error">{err(k)}</span>}
    </div>
  );

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={editing ? "Ereignis ändern" : "Ereignis hinzufügen"}
      className="space-y-3 rounded-xl border border-dashed border-stone-300 p-3 dark:border-stone-700"
      data-testid="event-form"
    >
      <EditMessages form={form} testId="event-conflict" onDiscard={onGone} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {!editing && owners.length > 1 && (
          <div>
            <label htmlFor={`${id}-owner`} className="field-label">
              Gehört zu
            </label>
            <select
              id={`${id}-owner`}
              className="field w-full"
              value={ownerKey}
              onChange={(e) => {
                const next = owners.find((o) => o.key === e.target.value) ?? owners[0];
                const g = eventTypeGroups(next.owner);
                setOwnerKey(next.key);
                set("type", g.common[0] ?? g.more[0] ?? "CUSTOM");
                set("isAlternative", false);
              }}
            >
              {owners.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-type`} className="field-label">
            Art
          </label>
          <select
            id={`${id}-type`}
            className={`field w-full ${err("type") ? "field-invalid" : ""}`}
            value={v.type}
            onChange={(e) => {
              const t = e.target.value as EventTypeName;
              set("type", t);
              if (isAltOnly(t)) set("isAlternative", true);
            }}
          >
            {groups.common.map((t) => (
              <option key={t} value={t}>
                {EVENT_TYPE_LABEL[t]}
              </option>
            ))}
            <option value="CUSTOM">Eigenes Ereignis …</option>
            <optgroup label="Weitere">
              {groups.more.map((t) => (
                <option key={t} value={t}>
                  {EVENT_TYPE_LABEL[t]}
                </option>
              ))}
            </optgroup>
            {groups.alternativeOnly.length > 0 && (
              <optgroup label="Abweichende Angabe">
                {groups.alternativeOnly.map((t) => (
                  <option key={t} value={t}>
                    {EVENT_TYPE_LABEL[t]} (abweichende Angabe)
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {err("type") && <span className="field-error">{err("type")}</span>}
        </div>
        {(v.type === "CUSTOM" || v.label) &&
          input("label", v.type === "CUSTOM" ? "Bezeichnung des Ereignisses" : "Bezeichnung (Präzisierung)")}
        <DateInput
          id={`${id}-date`}
          label="Datum"
          compact
          value={v.date}
          onChange={(t) => set("date", t)}
          error={err("date") || fields.datePhrase}
          allowPhrase
          asPhrase={v.dateAsPhrase}
          onAsPhraseChange={(on) => {
            set("dateAsPhrase", on);
            setFields((f) => ({ ...f, date: "" }));
          }}
          phrase={v.datePhrase}
        />
        {input("place", "Ort")}
        {input("value", valueCaption(v.type))}
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={altOnly || v.isAlternative}
          disabled={altOnly}
          onChange={(e) => set("isAlternative", e.target.checked)}
        />
        <span>
          Abweichende Angabe
          <span className="block text-xs muted">
            {altOnly
              ? "Die Hauptangabe steht bei der Person bzw. Partnerschaft — hier nur eine zweite, abweichende Überlieferung."
              : "Widerspricht einer anderen Angabe derselben Art; zählt nicht für Zeitleiste und Prüfungen."}
          </span>
        </span>
      </label>

      <details className="rounded-lg bg-stone-100/60 px-3 py-2 dark:bg-stone-900/40" open={more}>
        <summary className="disclosure text-xs font-medium text-accent-700 max-md:py-3 max-md:text-sm dark:text-accent-300">
          <DisclosureIcon />
          Weitere Felder (Ursache, Alter, Institution, Anschrift, Notizen)
        </summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {input("cause", "Ursache")}
          {input("age", "Alter laut Quelle")}
          {input("agency", "Institution / Behörde / Pfarrei")}
          {input("address", "Anschrift")}
          <div className="sm:col-span-2">
            <label htmlFor={`${id}-notes`} className="field-label">
              Notizen
            </label>
            <textarea
              id={`${id}-notes`}
              rows={3}
              className="field w-full"
              value={v.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </div>
        </div>
      </details>

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || form.gone} className="btn-primary">
          {busy ? "Speichert…" : editing ? "Speichern" : "Ereignis speichern"}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className="btn-secondary">
          Abbrechen
        </button>
      </div>
    </form>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="mr-3 inline-block">
      <span className="muted">{label}:</span> {children}
    </span>
  );
}

function EventItem({
  e,
  canEdit,
  busy,
  onEdit,
  onDelete,
  mediaCandidates,
  placeLinks,
  origin,
  children,
}: {
  origin?: OriginChipMap | null;
  e: EventRow;
  canEdit: boolean;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  mediaCandidates: MediaCandidate[];
  placeLinks?: Record<string, PlaceLinkDto>;
  children?: React.ReactNode;
}) {
  const altOf = e.isAlternative ? ALT_OF[e.type] : undefined;
  return (
    <li
      id={`ereignis-${e.id}`}
      className="scroll-mt-4 py-3 sm:grid sm:grid-cols-[8.5rem_1fr] sm:gap-4"
      data-testid="event-row"
      data-event-id={e.id}
      data-alternative={e.isAlternative ? "true" : undefined}
    >
      <div className="text-sm tabular-nums text-stone-600 dark:text-stone-400" data-testid="event-date">
        {e.dateText || <span className="italic">ohne Datum</span>}
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-semibold" data-testid="event-title">
            {e.title}
          </span>
          {e.type !== "CUSTOM" && e.label && eventLabelText(e.label) !== e.title && (
            <span className="text-sm muted">({eventLabelText(e.label)})</span>
          )}
          {e.value && <span className="text-sm">— {e.value}</span>}
          {e.isAlternative && (
            <span className="badge-alt" data-testid="event-alternative">
              abweichende Angabe{altOf ? ` ${altOf}` : ""}
            </span>
          )}
          {e.ownerLabel && <span className="text-xs muted">· {e.ownerLabel}</span>}
          <OriginChips keys={origin?.events[e.id]} entries={origin?.entries} />
          {canEdit && e.canEdit && (
            <span className="ml-auto flex shrink-0 gap-3">
              <a href={`#beleg-event:${e.id}`} className="btn-link" data-testid="event-cite">
                Beleg{e.citations.length ? ` (${e.citations.length})` : " hinzufügen"}
              </a>
              <button type="button" className="btn-link" disabled={busy} onClick={onEdit} aria-label={`${e.title} ändern`}>
                ändern
              </button>
              <button
                type="button"
                className="btn-link-danger"
                disabled={busy}
                onClick={onDelete}
                aria-label={`${e.title} entfernen`}
              >
                entfernen
              </button>
            </span>
          )}
        </div>
        {(e.place || e.address || e.cause || e.age || e.agency) && (
          <p className="mt-0.5 text-sm">
            {e.place && (
              <Detail label="Ort">
                <PlaceText text={e.place} links={placeLinks} />
              </Detail>
            )}
            {e.address && <Detail label="Anschrift">{e.address}</Detail>}
            {e.cause && <Detail label="Ursache">{e.cause}</Detail>}
            {e.age && <Detail label="Alter">{e.age}</Detail>}
            {e.agency && <Detail label="Institution">{e.agency}</Detail>}
          </p>
        )}
        {e.notes && <p className="mt-1 whitespace-pre-wrap text-sm muted">{e.notes}</p>}
        {e.citations.length > 0 && (
          <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs" data-testid="event-citations">
            {e.citations.map((c) => (
              <li key={c.id}>
                <span className="muted">Quelle:</span>{" "}
                <Link href={`/sources/${c.sourceId}`} className="link-title">
                  {c.sourceTitle}
                </Link>
                {c.detail && <span className="muted"> · {c.detail}</span>}
              </li>
            ))}
          </ul>
        )}
        <AttachedMedia
          target={{ kind: "event", id: e.id }}
          items={e.media}
          inherited={e.documentImages}
          canEdit={canEdit && e.canEdit}
          candidates={mediaCandidates}
          label={[e.title, e.dateText].filter(Boolean).join(" ")}
          fallbackAlt={`Bild zu ${[e.title, e.dateText].filter(Boolean).join(" ")}`}
          testId="event-media"
        />
        {children}
      </div>
    </li>
  );
}

/**
 * Abschnitt „Lebensereignisse“ der Personenseite: Ereignisse der Person und
 * ihrer Partnerschaften in einer chronologischen Liste (undatierte nach
 * Reihenfolge am Ende), abweichende Hauptangaben (zweite Geburt, …) in einer
 * eigenen Gruppe. Bearbeiter können hier anlegen, ändern und löschen; ein
 * Verweis `#ereignis-<id>` springt zur Zeile.
 */
export function EventSection({
  personId,
  events,
  owners,
  canEdit,
  mediaCandidates = [],
  placeLinks,
  origin,
}: {
  /** Herkunft je Ereignis als Chips (nur für Bearbeiter geladen). */
  origin?: OriginChipMap | null;
  personId: string;
  events: EventRow[];
  owners: EventOwnerOption[];
  canEdit: boolean;
  /** Bilder dieser Seite, die sich an ein Ereignis hängen lassen. */
  mediaCandidates?: MediaCandidate[];
  /** Ortsverweise der Seite (placeLinksFor), Schlüssel = placeKey. */
  placeLinks?: Record<string, PlaceLinkDto>;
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

  // Aus dem Kopf verlinkt (#ereignis-<id>): Zeile kurz hervorheben.
  useEffect(() => {
    const m = window.location.hash.match(/^#ereignis-(.+)$/);
    if (m) document.getElementById(`ereignis-${m[1]}`)?.scrollIntoView({ block: "center" });
  }, []);

  const main = events.filter((e) => !(e.isAlternative && isAltOnly(e.type)));
  const alternatives = events.filter((e) => e.isAlternative && isAltOnly(e.type));

  if (!canEdit && events.length === 0) return null;

  function begin() {
    setBusy(true);
    setError(null);
    setNotice(null);
  }

  function done(text: string | null) {
    setAdding(false);
    setEditing(null);
    setError(null);
    setNotice(text);
    refresh();
  }

  async function remove(e: EventRow) {
    if (busy) return;
    const ok = await confirm({
      title: `Ereignis „${e.title}${e.dateText ? ` (${e.dateText})` : ""}“ wirklich entfernen?`,
      text:
        e.citations.length > 0
          ? `${plural(e.citations.length, "Beleg wird", "Belege werden")} mit entfernt; die Quellen bleiben erhalten.`
          : "Alle anderen Ereignisse bleiben erhalten.",
      confirmLabel: "Entfernen",
      danger: true,
    });
    if (!ok) return;
    begin();
    const res = await apiFetch(`/api/events/${e.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setNotice("Ereignis entfernt.");
    refresh();
  }

  const item = (e: EventRow) => (
    <EventItem
      key={e.id}
      e={e}
      canEdit={canEdit}
      busy={busy || refreshing}
      mediaCandidates={mediaCandidates}
      placeLinks={placeLinks}
      origin={origin}
      onEdit={() => {
        setEditing(editing === e.id ? null : e.id);
        setAdding(false);
        setError(null);
        setNotice(null);
      }}
      onDelete={() => void remove(e)}
    >
      {editing === e.id && e.base && (
        <div className="mt-2">
          <EventForm
            personId={personId}
            edit={{ id: e.id, ownerKey: e.ownerKey, initial: { values: eventFormValues(e), base: e.base } }}
            owners={owners.some((o) => o.key === e.ownerKey) ? owners : [...owners, ownerFallback(e)]}
            onDone={done}
            onCancel={() => setEditing(null)}
            onGone={() => done(null)}
          />
        </div>
      )}
    </EventItem>
  );

  return (
    <section aria-labelledby={headingId} className="card space-y-3 p-5" data-testid="person-events">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 id={headingId} className="section-title">
            Lebensereignisse
          </h2>
          <p className="text-sm muted">Taufe, Beruf, Wohnorte, Beerdigung — alles außer Geburt, Tod und Heirat.</p>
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
            Ereignis hinzufügen
          </button>
        )}
      </div>

      {events.length === 0 ? (
        <p className="text-sm muted">Noch keine Lebensereignisse erfasst.</p>
      ) : (
        <div className="-mb-2 border-t border-stone-200 dark:border-stone-800">
          {main.length > 0 && (
            <ul className="divide-y divide-stone-200 dark:divide-stone-800" data-testid="event-list">
              {main.map(item)}
            </ul>
          )}
          {alternatives.length > 0 && (
            <div className={main.length > 0 ? "border-t border-stone-200 dark:border-stone-800" : ""} data-testid="event-alternatives">
              <h3 className="eyebrow pt-3">Abweichende Angaben zu Hauptdaten</h3>
              <ul className="divide-y divide-stone-200 dark:divide-stone-800">{alternatives.map(item)}</ul>
            </div>
          )}
        </div>
      )}

      {canEdit && adding && (
        <EventForm
          personId={personId}
          owners={owners}
          onDone={done}
          onCancel={() => setAdding(false)}
          onGone={() => done(null)}
        />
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

/** Träger eines Ereignisses, das nicht in der Auswahl steht (z.B. Eltern-Kind-Beziehung). */
function ownerFallback(e: EventRow): EventOwnerOption {
  return {
    key: e.ownerKey,
    label: e.ownerLabel ?? "Beziehung",
    owner: e.ownerKey === "person" ? { kind: "person" } : { kind: "relationship", type: "PARENT_OF" },
  };
}
