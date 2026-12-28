"use client";

import Link from "next/link";
import { CitationLink } from "./CitationLink";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";

import { apiFetch, jsonBody } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { AttachedMedia, type AttachedItem, type MediaCandidate } from "./AttachedMedia";
import {
  CITATION_FACT_LABEL,
  CONFIDENCE_LABEL,
  DERIVED_SOURCE_KINDS,
  SOURCE_KIND_HINT,
  SOURCE_KIND_LABEL,
} from "@/lib/source-labels";
import {
  CITATION_CONFIDENCES,
  CITATION_FACTS,
  SOURCE_KINDS,
  type CitationConfidenceName,
  type CitationFactName,
  type SourceKindName,
} from "@/lib/validation";
import { CITATION_FORM, citationFormValues, type CitationField, type CitationFormValues } from "@/lib/citation-form";
import type { FormBase } from "@/lib/form-state";
import { EditMessages } from "./EditConflict";
import { OriginChips } from "./OriginChips";
import { SourcePicker, type PickedSource } from "./SourcePicker";
import type { OriginChipMap } from "@/lib/origin";
import { savedNotice, useEditForm } from "./useEditForm";

/** Beleg in der Form, die die Personenseite übergibt (PersonCitation). */
export type CitationRow = {
  id: string;
  fact: CitationFactName;
  detail: string | null;
  /** Internetadresse des Eintrags (geprüft). */
  url?: string | null;
  confidence: CitationConfidenceName | null;
  canEdit: boolean;
  source: { id: string; title: string; kind: SourceKindName };
  relationshipId: string | null;
  /** Bezug bei Belegen an einer Beziehung, z.B. „Ehe mit Anna Becker“. */
  relationLabel: string | null;
  /** Beleg für ein Lebensereignis. */
  eventId?: string | null;
  /** Bezug bei Belegen für ein Ereignis, z.B. „Taufe 1858“. */
  eventLabel?: string | null;
  /** Bilder am Beleg. */
  media?: AttachedItem[];
  /** Bilder der Quelle, die hier als Belegbild erscheinen (nur angezeigt). */
  sourceMedia?: AttachedItem[];
  /** Beleg eines Ereignisses: Zahl seiner Bilder, die in der Ereigniszeile stehen. */
  imagesAtEvent?: number;
  /** Stand-Kennungen für das Formular (citationFormState); nur für Bearbeiter. */
  base: FormBase<CitationField> | null;
};

/**
 * Wofür sich hier etwas belegen lässt: die Person selbst, eine ihrer
 * Beziehungen oder eines der Lebensereignisse.
 */
export type CitationTargetOption = {
  /** "person", die ID der Beziehung oder "event:<ID des Ereignisses>". */
  value: string;
  label: string;
  facts: CitationFactName[];
};

const FACT_ORDER = CITATION_FACTS;

const confidenceBadge: Record<CitationConfidenceName, string> = {
  HIGH: "badge-accent",
  MEDIUM: "badge",
  LOW: "badge border-brass-300 bg-brass-100 text-brass-700 dark:border-brass-700 dark:bg-brass-700/20 dark:text-brass-300",
};

const EMPTY: CitationFormValues = { fact: "OTHER", detail: "", confidence: "" };

/** Beleg ändern; gesendet wird nur Geändertes (components/useEditForm.ts). */
function CitationEditor({
  row,
  base,
  facts,
  onDone,
  onCancel,
  onGone,
}: {
  row: CitationRow;
  base: FormBase<CitationField>;
  facts: CitationFactName[];
  onDone: (notice: string) => void;
  onCancel: () => void;
  onGone: () => void;
}) {
  const form = useEditForm(CITATION_FORM, { values: citationFormValues(row), base }, EMPTY);
  const { values: v, set, fields, saving: busy } = form;
  const id = useId();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await form.save(`/api/citations/${row.id}`, row.id);
        if (res) onDone(savedNotice(res.changed));
      }}
      className="mt-2 flex flex-wrap items-end gap-2 border-t border-stone-200 pt-3 dark:border-stone-800"
      aria-label="Beleg ändern"
    >
      <EditMessages form={form} testId="citation-conflict" onDiscard={onGone} />
      <div>
        <label htmlFor={`${id}-fact`} className="field-label">
          Belegt
        </label>
        <select id={`${id}-fact`} className="field" value={v.fact} onChange={(e) => set("fact", e.target.value as CitationFactName)}>
          {facts.map((f) => (
            <option key={f} value={f}>
              {CITATION_FACT_LABEL[f]}
            </option>
          ))}
        </select>
        {fields.fact && <span className="field-error">{fields.fact}</span>}
      </div>
      <div className="min-w-0 flex-1 basis-48">
        <label htmlFor={`${id}-detail`} className="field-label">
          Fundstelle
        </label>
        <input id={`${id}-detail`} className="field w-full" value={v.detail} onChange={(e) => set("detail", e.target.value)} />
        {fields.detail && <span className="field-error">{fields.detail}</span>}
      </div>
      <div>
        <label htmlFor={`${id}-conf`} className="field-label">
          Verlässlichkeit
        </label>
        <select
          id={`${id}-conf`}
          className="field"
          value={v.confidence}
          onChange={(e) => set("confidence", e.target.value as CitationFormValues["confidence"])}
        >
          <option value="">nicht bewertet</option>
          {CITATION_CONFIDENCES.map((c) => (
            <option key={c} value={c}>
              {CONFIDENCE_LABEL[c]}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" disabled={busy || form.gone} className="btn-primary">
        {busy ? "Speichert…" : "Speichern"}
      </button>
      <button type="button" disabled={busy} onClick={onCancel} className="btn-secondary">
        Abbrechen
      </button>
    </form>
  );
}

/**
 * Abschnitt „Quellen“ auf der Personenseite: Belege nach Angabe gruppiert,
 * für Bearbeiter mit Ändern, Entfernen und Hinzufügen — auch für die
 * Beziehungen der Person (Heirat, Abstammung). Ein Verweis auf
 * `#beleg-<Beziehungs-ID>` öffnet das Formular direkt für diese Beziehung.
 */
export function CitationSection({
  personId,
  citations,
  targets,
  hasSources,
  canEdit,
  canCreateSource,
  mediaCandidates = [],
  origin,
}: {
  /** Herkunft je Beleg als Chips (nur für Bearbeiter geladen). */
  origin?: OriginChipMap | null;
  personId: string;
  citations: CitationRow[];
  targets: CitationTargetOption[];
  /** Gibt es schon (sichtbare) Quellen? Sonst beginnt das Formular mit „neue Quelle“. */
  hasSources: boolean;
  canEdit: boolean;
  canCreateSource: boolean;
  /** Bilder dieser Seite, die sich an einen Beleg hängen lassen. */
  mediaCandidates?: MediaCandidate[];
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const sectionRef = useRef<HTMLElement>(null);
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState(`person|BIRTH`);
  const [source, setSource] = useState<PickedSource | null>(null);
  const [isNew, setIsNew] = useState(!hasSources && canCreateSource);
  const [newTitle, setNewTitle] = useState("");
  const [newKind, setNewKind] = useState<SourceKindName>("CHURCH_BOOK");
  const [detail, setDetail] = useState("");
  const [confidence, setConfidence] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  // Bis die Liste neu geladen ist, stünde im Formular noch der alte Stand.
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  // Aus der Beziehungsliste verlinkt (#beleg-<id>): Formular für diese
  // Beziehung öffnen und hierher scrollen.
  useEffect(() => {
    const apply = () => {
      const m = window.location.hash.match(/^#beleg-(.+)$/);
      if (!m) return;
      const target = targets.find((t) => t.value === decodeURIComponent(m[1]));
      if (!target || !canEdit) return;
      setOpen(true);
      setChoice(`${target.value}|${target.facts[0]}`);
      sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [targets, canEdit]);

  const factsFor = (row: CitationRow) =>
    row.eventId
      ? (["EVENT"] as CitationFactName[])
      : (row.relationshipId
      ? targets.find((t) => t.value === row.relationshipId)?.facts
      : targets.find((t) => t.value === "person")?.facts) ?? [row.fact];

  function begin() {
    setBusy(true);
    setError(null);
    setFields({});
    setNotice(null);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const [target, fact] = choice.split("|");
    if (!source && !isNew) {
      setError("Bitte eine Quelle wählen oder eine neue anlegen.");
      setFields({ sourceId: "Bitte eine Quelle wählen." });
      return;
    }
    if (isNew && !newTitle.trim()) {
      setError("Bitte die markierten Felder prüfen.");
      setFields({ title: "Bitte einen Titel für die neue Quelle angeben." });
      return;
    }
    begin();

    let useSource = source;
    if (isNew) {
      const created = await apiFetch<PickedSource>(
        "/api/sources",
        jsonBody("POST", { title: newTitle, kind: newKind }),
      );
      if (!created.ok) {
        setBusy(false);
        setError(created.message);
        setFields(created.fields);
        return;
      }
      useSource = created.data;
      // Schon jetzt wählen: Scheitert der Beleg, entsteht sie nicht doppelt.
      setSource(useSource);
      setIsNew(false);
    }

    const res = await apiFetch(
      "/api/citations",
      jsonBody("POST", {
        sourceId: useSource!.id,
        ...(target === "person"
          ? { personId }
          : target.startsWith("event:")
            ? { eventId: target.slice("event:".length) }
            : { relationshipId: target }),
        fact,
        detail: detail.trim() || null,
        confidence: confidence || null,
      }),
    );
    setBusy(false);
    if (!res.ok) {
      setError(
        isNew
          ? `${res.message} (Die neue Quelle wurde angelegt und ist jetzt gewählt.)`
          : res.message,
      );
      setFields(res.fields);
      refresh();
      return;
    }
    setNotice("Beleg gespeichert.");
    setDetail("");
    setConfidence("");
    setNewTitle("");
    refresh();
  }

  function edited(text: string | null) {
    setEditing(null);
    setError(null);
    setNotice(text);
    refresh();
  }

  async function remove(row: CitationRow) {
    if (busy) return;
    const ok = await confirm({
      title: `Beleg „${row.source.title}“ (${CITATION_FACT_LABEL[row.fact]}) wirklich entfernen?`,
      text: "Die Quelle selbst bleibt erhalten.",
      confirmLabel: "Entfernen",
      danger: true,
    });
    if (!ok) return;
    begin();
    const res = await apiFetch(`/api/citations/${row.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setNotice("Beleg entfernt.");
    refresh();
  }

  const groups = FACT_ORDER.map((fact) => ({
    fact,
    rows: citations.filter((c) => c.fact === fact),
  })).filter((g) => g.rows.length > 0);

  return (
    <section
      ref={sectionRef}
      id="quellen"
      aria-labelledby={`${formId}-h`}
      className="card scroll-mt-4 space-y-3 p-5"
      data-testid="person-sources"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 id={`${formId}-h`} className="section-title">
            Quellen
          </h2>
          <p className="text-sm muted">Woher die Angaben stammen — Kirchenbücher, Urkunden, Grabsteine, Erzählungen.</p>
        </div>
        {canEdit && !open && (
          <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>
            Beleg hinzufügen
          </button>
        )}
      </div>

      {groups.length === 0 ? (
        <p className="text-sm muted">Noch keine Belege erfasst.</p>
      ) : (
        <div className="-mb-2 divide-y divide-stone-200 border-t border-stone-200 dark:divide-stone-800 dark:border-stone-800">
          {groups.map((g) => (
            <div key={g.fact} className="py-3" data-testid={`citations-${g.fact.toLowerCase()}`}>
              <h3 className="eyebrow mb-1.5">{CITATION_FACT_LABEL[g.fact]}</h3>
              <ul className="space-y-1.5">
                {g.rows.map((row) => (
                  <li key={row.id} className="text-sm" data-testid="citation-row">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                      <Link href={`/sources/${row.source.id}`} className="link-title">
                        {row.source.title}
                      </Link>
                      <span className="badge px-2 py-0 text-[11px]">{SOURCE_KIND_LABEL[row.source.kind]}</span>
                      {row.eventLabel && <span className="text-xs muted">· {row.eventLabel}</span>}
                      {!row.eventLabel && row.relationLabel && <span className="text-xs muted">· {row.relationLabel}</span>}
                      {row.detail && <span className="text-xs muted">· {row.detail}</span>}
                      <CitationLink url={row.url} />
                      <OriginChips keys={origin?.citations[row.id]} entries={origin?.entries} />
                      {row.confidence && !DERIVED_SOURCE_KINDS.includes(row.source.kind) ? (
                        <span className={`${confidenceBadge[row.confidence]} px-2 py-0 text-[11px]`}>
                          {CONFIDENCE_LABEL[row.confidence]}
                        </span>
                      ) : (
                        DERIVED_SOURCE_KINDS.includes(row.source.kind) && (
                          <span className="badge-alt px-2 py-0 text-[11px]" title={SOURCE_KIND_HINT[row.source.kind]}>
                            aus einem Online-Stammbaum — keine unabhängige Quelle
                          </span>
                        )
                      )}
                      {row.canEdit && (
                        <span className="ml-auto flex shrink-0 gap-3">
                          <button
                            type="button"
                            className="btn-link"
                            disabled={busy || refreshing}
                            aria-expanded={editing === row.id}
                            onClick={() => {
                              setEditing(editing === row.id ? null : row.id);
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
                            onClick={() => void remove(row)}
                            aria-label={`Beleg ${row.source.title} entfernen`}
                          >
                            entfernen
                          </button>
                        </span>
                      )}
                    </div>
                    {row.eventId && (row.imagesAtEvent ?? 0) > 0 && (
                      <a href={`#ereignis-${row.eventId}`} className="btn-link mt-1 inline-block" data-testid="citation-images-at-event">
                        {row.imagesAtEvent === 1 ? "1 Bild" : `${row.imagesAtEvent} Bilder`} beim Ereignis
                      </a>
                    )}
                    <AttachedMedia
                      target={{ kind: "citation", id: row.id }}
                      items={row.media ?? []}
                      inherited={(row.sourceMedia ?? []).map((m) => ({ ...m, note: "Bild der Quelle" }))}
                      canEdit={canEdit && row.canEdit}
                      candidates={mediaCandidates}
                      label={`Beleg ${row.source.title}${row.detail ? `, ${row.detail}` : ""}`}
                      fallbackAlt={`Belegbild: ${row.source.title}${row.detail ? `, ${row.detail}` : ""}`}
                      testId="citation-media"
                    />
                    {row.canEdit && editing === row.id && row.base && (
                      <CitationEditor
                        row={row}
                        base={row.base}
                        facts={factsFor(row)}
                        onDone={edited}
                        onCancel={() => setEditing(null)}
                        onGone={() => edited(null)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {canEdit && open && (
        <form
          onSubmit={add}
          aria-label="Beleg hinzufügen"
          className="space-y-3 rounded-xl border border-dashed border-stone-300 p-3 dark:border-stone-700"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${formId}-what`} className="field-label">
                Was wird belegt?
              </label>
              <select
                id={`${formId}-what`}
                className="field w-full"
                value={choice}
                onChange={(e) => setChoice(e.target.value)}
              >
                {targets
                  .filter((t) => !t.value.startsWith("event:"))
                  .map((t) => (
                    <optgroup key={t.value} label={t.label}>
                      {t.facts.map((f) => (
                        <option key={f} value={`${t.value}|${f}`}>
                          {t.value === "person" ? CITATION_FACT_LABEL[f] : `${t.label} – ${CITATION_FACT_LABEL[f]}`}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                {targets.some((t) => t.value.startsWith("event:")) && (
                  <optgroup label="Lebensereignisse">
                    {targets
                      .filter((t) => t.value.startsWith("event:"))
                      .map((t) => (
                        <option key={t.value} value={`${t.value}|EVENT`}>
                          {t.label}
                        </option>
                      ))}
                  </optgroup>
                )}
              </select>
              {fields.fact && <span className="field-error">{fields.fact}</span>}
            </div>
            <div>
              <span id={`${formId}-source`} className="field-label">
                Quelle
              </span>
              {isNew ? (
                <div className="field flex items-center gap-2" role="group" aria-labelledby={`${formId}-source`}>
                  <span className="truncate font-medium">Neue Quelle</span>
                  <button
                    type="button"
                    className="btn-link ml-auto shrink-0"
                    onClick={() => {
                      setIsNew(false);
                      setFields({});
                    }}
                  >
                    vorhandene wählen
                  </button>
                </div>
              ) : (
                <SourcePicker
                  value={source}
                  onChange={(s) => {
                    setSource(s);
                    setFields({});
                  }}
                  onNew={
                    canCreateSource
                      ? (q) => {
                          setIsNew(true);
                          if (q) setNewTitle(q);
                          setFields({});
                        }
                      : undefined
                  }
                  labelledBy={`${formId}-source`}
                  invalid={Boolean(fields.sourceId)}
                />
              )}
              {fields.sourceId && <span className="field-error">{fields.sourceId}</span>}
            </div>
          </div>

          {isNew && (
            <div className="grid gap-3 rounded-lg bg-stone-100/60 p-3 sm:grid-cols-[1fr_auto] dark:bg-stone-900/40">
              <div>
                <label htmlFor={`${formId}-title`} className="field-label">
                  Titel der neuen Quelle
                </label>
                <input
                  id={`${formId}-title`}
                  className={`field w-full ${fields.title ? "field-invalid" : ""}`}
                  placeholder="z.B. Kirchenbuch St. Marien Celle, Taufen 1850–1870"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
                {fields.title && <span className="field-error">{fields.title}</span>}
              </div>
              <div>
                <label htmlFor={`${formId}-kind`} className="field-label">
                  Art
                </label>
                <select
                  id={`${formId}-kind`}
                  className="field w-full"
                  value={newKind}
                  onChange={(e) => setNewKind(e.target.value as SourceKindName)}
                >
                  {SOURCE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {SOURCE_KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-xs muted sm:col-span-2">
                Archiv, Signatur, Abschrift und Scan lassen sich danach auf der Seite der Quelle ergänzen.
              </p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <div>
              <label htmlFor={`${formId}-detail`} className="field-label">
                Fundstelle
              </label>
              <input
                id={`${formId}-detail`}
                className="field w-full"
                placeholder="z.B. Taufen 1858, Nr. 12, S. 34"
                value={detail}
                onChange={(e) => setDetail(e.target.value)}
              />
              {fields.detail && <span className="field-error">{fields.detail}</span>}
            </div>
            <div>
              <label htmlFor={`${formId}-conf`} className="field-label">
                Verlässlichkeit
              </label>
              <select
                id={`${formId}-conf`}
                className="field w-full"
                value={confidence}
                onChange={(e) => setConfidence(e.target.value)}
              >
                <option value="">nicht bewertet</option>
                {CITATION_CONFIDENCES.map((c) => (
                  <option key={c} value={c}>
                    {CONFIDENCE_LABEL[c]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="btn-primary">
              {busy ? "Speichert…" : "Beleg speichern"}
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-secondary"
              onClick={() => {
                setOpen(false);
                setError(null);
                setFields({});
              }}
            >
              Schließen
            </button>
          </div>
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
