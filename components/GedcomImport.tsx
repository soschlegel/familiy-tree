"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { apiFetch, jsonBody } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { ImportDoubtful, type Decide, type DoubtfulCases } from "./ImportDoubtful";
import { ImportLinkSuggestions, type LinkIssue, type LinkSuggestion, type LinkSummary } from "./ImportLinkSuggestions";
import { followUpText, waitForImportJob } from "./import-job";
import { plural } from "@/lib/plural";
import { DisclosureIcon } from "./DisclosureIcon";
import { HelpLink } from "./HelpLink";

/**
 * GEDCOM-Import mit Vorschau: Datei hochladen → Vorschau (Quell-Baum,
 * Familienzuordnung, Abgleich je Gruppe, Hinweise) → bestätigen → Ergebnis.
 * Die Vorschau ändert nichts; Einträge werden seitenweise nachgeladen, damit
 * auch Dateien mit Tausenden Personen bedienbar bleiben.
 */

type Kind = "persons" | "names" | "relationships" | "events" | "sources" | "citations";
type Group = "new" | "changed" | "unchanged" | "edited" | "missing" | "existing" | "invalid";

type Summary = {
  batchId: string;
  fileName: string;
  durationMs: number;
  sourceTreeId: string;
  treeMode: "detected" | "existing" | "overlap" | "new";
  isUpdate: boolean;
  treeCandidates: { sourceTreeId: string; label: string; lastImportAt: string; batches: number; uidOverlap: number }[];
  header: { producer: string | null; producerName: string | null; gedcomVersion: string | null; charset: string | null; exportDate: string | null };
  counts: Record<Kind, Record<Group, number>>;
  /** Davon unter „Schon vorhanden“: genau gleich an einer vorhandenen Person, wird wiederverwendet. */
  reused?: Record<Kind, number>;
  diagnostics: { code: string; severity: string; count: number; examples: string[] }[];
  warnings: { code: string; count: number; examples: string[] }[];
  mappingNotes: { code: string; count: number; examples: string[] }[];
  unknownTags: { tag: string; count: number; examplePath: string }[];
  lossless: { nodes: number; consumed: number; preserved: number; lost: number; linesBalanced: boolean };
  records: { persons: number; families: number; sources: number };
  privacy: { marked: number; markedNew: number; recentWithoutDeath: number; recentWithoutDeathNew: number };
  photos: { total: number; newPersons: number; alreadyStored: number; localPaths: number };
  suggestions: number;
  links: LinkSummary;
  otherTreeHits: number;
  /** Personen, unter deren Nummer in der App jemand anderes steht (falscher Baum, neu nummerierte Datei). */
  treeMismatch?: { checked: number; mismatched: number; warn: boolean; examples: { xref: string; file: string; existing: string }[] };
  /** Jede davon verlangt eine Entscheidung, bevor sich der Import ausführen lässt. */
  doubtful?: DoubtfulCases;
  /** Davon ähneln so viele einer weiteren vorhandenen Person. */
  doubtfulSuggested?: number;
};

type Item = {
  ref: string;
  kind: Kind;
  group: Group;
  label: string;
  appId?: string;
  fields?: string[];
  conflict?: boolean;
  reason?: string;
  suggestions?: LinkSuggestion[];
  /** Zweifelsfall (Angaben dazu lädt `ImportDoubtful`). */
  doubtful?: unknown;
};

type Result = {
  durationMs: number;
  counts: Record<Kind, Record<string, number>>;
  invalid: number;
  markedMissing: number;
  deleted: { kind: Kind; count: number }[];
  deleteErrors: string[];
  familyId: string | null;
  alreadyApplied: boolean;
  /** Nacharbeiten eines unterbrochenen Laufs nachgeholt. */
  resumed?: boolean;
  photos: { requested: number; stored: number; skipped: number; failed: { url: string; message?: string }[] } | null;
};

const KIND_LABEL: Record<Kind, string> = {
  persons: "Personen",
  relationships: "Beziehungen",
  events: "Ereignisse",
  names: "Weitere Namen",
  sources: "Quellen",
  citations: "Belege",
};
const KINDS: Kind[] = ["persons", "relationships", "events", "names", "sources", "citations"];

const GROUP_INFO: Record<Group, { label: string; help: string }> = {
  new: { label: "Neu", help: "Wird angelegt." },
  changed: { label: "In der Datei geändert", help: "Wird mit den Werten der Datei aktualisiert." },
  edited: {
    label: "In der App geändert",
    help: "Seit dem letzten Import hier bearbeitet. Standard: die App-Version bleibt.",
  },
  missing: {
    label: "Fehlt in der Datei",
    help: "Früher importiert, im neuen Stand nicht mehr enthalten. Standard: bleibt erhalten und wird markiert.",
  },
  invalid: { label: "Nicht übernehmbar", help: "Verstößt gegen eine Regel der App und wird ausgelassen — das Original geht nicht verloren." },
  existing: { label: "Schon vorhanden", help: "Gibt es in der App bereits (von Hand angelegt oder genau gleich aus einem anderen Import) — wird nicht doppelt angelegt." },
  unchanged: { label: "Unverändert", help: "Datei und App stimmen überein." },
};
const GROUP_ORDER: Group[] = ["new", "changed", "edited", "missing", "invalid", "existing", "unchanged"];

const FIELD_LABEL: Record<string, string> = {
  givenName: "Vorname",
  familyName: "Nachname",
  birthName: "Geburtsname",
  nickname: "Rufname",
  namePrefix: "Titel",
  nameSuffix: "Namenszusatz",
  gender: "Geschlecht",
  birthDate: "Geburtsdatum",
  birthPlace: "Geburtsort",
  deathDate: "Sterbedatum",
  deathPlace: "Sterbeort",
  deathCause: "Todesursache",
  deceased: "Verstorben",
  notes: "Notizen",
  subtype: "Art",
  startDate: "Beginn",
  startPlace: "Ort des Beginns",
  endDate: "Ende",
  endPlace: "Ort des Endes",
  type: "Art",
  label: "Bezeichnung",
  isAlternative: "Zweitangabe",
  date: "Datum",
  place: "Ort",
  address: "Anschrift",
  value: "Wert",
  cause: "Ursache",
  age: "Alter",
  agency: "Stelle",
  sortOrder: "Reihenfolge",
  title: "Titel",
  kind: "Art",
  kindLabel: "Art",
  author: "Verfasser",
  repository: "Archiv",
  callNumber: "Signatur",
  url: "Adresse",
  sourceId: "Quelle",
  personId: "Person",
  relationshipId: "Beziehung",
  eventId: "Ereignis",
  detail: "Fundstelle",
  confidence: "Sicherheit",
  text: "Text",
  prefix: "Titel",
  suffix: "Zusatz",
};
const fieldLabels = (fields: string[] = []) =>
  [...new Set(fields.map((f) => FIELD_LABEL[f.replace(/(Precision|Qualifier|ToPrecision|To|Phrase)$/, "")] ?? f))].join(", ");

const DIAG_LABEL: Record<string, string> = {
  MISSING_RECORD: "Verweis auf fehlenden Datensatz",
  OWN_ANCESTOR: "Person wäre ihr eigener Vorfahr",
  CHILD_BORN_BEFORE_PARENT: "Kind vor einem Elternteil geboren",
  CHILD_BORN_AFTER_PARENT_DEATH: "Kind lange nach dem Tod eines Elternteils geboren",
  DEATH_BEFORE_BIRTH: "Tod vor der Geburt",
  EMPTY_FAMILY: "Leere Familie",
  TOO_MANY_BIOLOGICAL_PARENTS: "Mehr als zwei leibliche Eltern",
  SELF_RELATION: "Beziehung einer Person zu sich selbst",
  DUPLICATE_UID: "Doppelte Kennung",
  PERSON_WITHOUT_NAME: "Personen ohne Namen",
  PRIVACY_MARKED: "Als privat bzw. lebend markiert",
  DATE_LOSSY: "Datum mit Originalwortlaut übernommen",
  DATE_REJECTED: "Unplausibles Datum nur als Wortlaut übernommen",
  NAME_MISSING: "Ohne Vornamen (als „N.N.“ übernommen)",
  DUPLICATE_KEY: "Doppelte Kennung — über die Xref zugeordnet",
  FAMILY_WITHOUT_PARTNERS: "Familie ohne Partner",
  SINGLE_PARENT_FAMILY_EVENTS: "Ereignisse einer Ein-Eltern-Familie (nur Rohdaten)",
  DUPLICATE_COUPLE: "Dasselbe Paar in mehreren Familien",
  EVENT_TYPE_ADJUSTED: "Ereignisart angepasst",
  LOCAL_MEDIA_PATH: "Verweise auf lokale Bilddateien (werden nie gelesen)",
  OTHER_CHILD_KIND: "Unbekannte Eltern-Kind-Art (als leiblich übernommen)",
};


const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });

type FamilyChoice = { mode: "none" } | { mode: "existing"; familyIds: string[] } | { mode: "new"; name: string };

export function GedcomImport({ families }: { families: { id: string; name: string }[] }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [file, setFile] = useState<File | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  // Entscheidungen
  const [editedDefault, setEditedDefault] = useState<"keep" | "file">("keep");
  const [overrides, setOverrides] = useState<Record<string, "keep" | "file">>({});
  const [toDelete, setToDelete] = useState<Record<string, string>>({});
  // Verknüpfungen: ref der neuen Person → vorhandene Person (ohne Eintrag: neu anlegen).
  const [suggestions, setSuggestions] = useState<Record<string, string>>({});
  // Zweifelsfälle, als „andere Person“ entschieden: ref → gezeigte vorhandene Personen.
  // Nie zugleich in `suggestions`.
  const [different, setDifferent] = useState<Record<string, string[]>>({});
  const [linkIssues, setLinkIssues] = useState<LinkIssue[] | null>(null);
  const [family, setFamily] = useState<FamilyChoice>({ mode: "none" });
  const [familyError, setFamilyError] = useState<string | null>(null);
  const [privacyUnassigned, setPrivacyUnassigned] = useState(true);
  const [downloadPhotos, setDownloadPhotos] = useState(false);
  const [confirmMismatch, setConfirmMismatch] = useState(false);

  // „Aus der aufbewahrten Datei neu einlesen“ im Importverlauf
  useEffect(() => {
    const on = (ev: Event) => {
      const data = (ev as CustomEvent<Summary>).detail;
      if (!data) return;
      reset();
      setSummary(data);
    };
    window.addEventListener("import-preview-started", on);
    return () => window.removeEventListener("import-preview-started", on);
  }, []);

  function reset() {
    setSummary(null);
    setResult(null);
    setOverrides({});
    setToDelete({});
    setSuggestions({});
    setDifferent({});
    setLinkIssues(null);
    setEditedDefault("keep");
    setFamily({ mode: "none" });
    setFamilyError(null);
    setDownloadPhotos(false);
    setConfirmMismatch(false);
    setError(null);
  }

  async function upload() {
    if (!file || busy) return;
    reset();
    setBusy("Datei wird gelesen und abgeglichen …");
    const form = new FormData();
    form.append("file", file);
    const res = await apiFetch<Summary>("/api/import/gedcom", { method: "POST", body: form });
    setBusy(null);
    if (!res.ok) return setError(res.message);
    setSummary(res.data);
  }

  async function chooseTree(value: string) {
    if (!summary) return;
    const body = value === "auto" ? { mode: "auto" } : value === "new" ? { mode: "new" } : { mode: "existing", sourceTreeId: value };
    setBusy("Vorschau wird neu berechnet …");
    setError(null);
    const res = await apiFetch<Summary>(`/api/import/gedcom/${summary.batchId}`, jsonBody("POST", body));
    setBusy(null);
    if (!res.ok) return setError(res.message);
    setOverrides({});
    setToDelete({});
    setSuggestions({});
    setDifferent({});
    setLinkIssues(null);
    setConfirmMismatch(false);
    setSummary(res.data);
  }

  const doubtful = summary?.doubtful ?? {};
  const decide: Decide = (ref, choice) => {
    const without = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== ref));
    setSuggestions((o) => (choice && choice !== "new" ? { ...o, [ref]: choice.personId } : without(o)));
    setDifferent((o) => (choice === "new" && doubtful[ref] ? { ...o, [ref]: doubtful[ref] } : without(o)));
  };
  const openCases = Object.keys(doubtful).filter((ref) => !suggestions[ref] && !different[ref]);

  /** Abweichende Verknüpfungen: melden und genau diese Auswahl zurücksetzen (neu entscheiden). */
  function showLinkIssues(raw: unknown) {
    const issues = Array.isArray(raw) ? (raw as LinkIssue[]) : null;
    if (!issues?.length) return false;
    setLinkIssues(issues);
    setSuggestions((o) => {
      const n = { ...o };
      for (const i of issues) delete n[i.ref];
      return n;
    });
    setDifferent((o) => {
      const n = { ...o };
      for (const i of issues) delete n[i.ref];
      return n;
    });
    document.querySelector(`[data-testid=${issues.some((i) => doubtful[i.ref]) ? "gedcom-doubtful" : "gedcom-links"}]`)?.scrollIntoView({ block: "start" });
    return true;
  }

  /** Was an der Familienzuordnung noch fehlt — vor der Rückfrage, damit danach nichts mehr offen ist. */
  function familyIssue(): string | null {
    if (family.mode === "existing" && family.familyIds.length === 0) return "Bitte mindestens eine Familie wählen.";
    if (family.mode !== "new") return null;
    const name = family.name.trim();
    if (!name) return "Bitte einen Namen für die neue Familie angeben.";
    return families.some((f) => f.name === name) ? "Eine Familie mit diesem Namen gibt es schon — wähle sie oben unter „Vorhandenen Familien zuordnen“ oder nimm einen anderen Namen." : null;
  }

  async function apply() {
    if (!summary || busy) return;
    const issue = familyIssue();
    setFamilyError(issue);
    if (issue) {
      document.getElementById(family.mode === "new" ? "new-family-name" : "family-choice-0")?.focus();
      return;
    }
    const del = Object.keys(toDelete).length;
    const { sameCount, linkCount } = countLinks(suggestions, doubtful);
    const newCount = Object.keys(different).length;
    const overwrite = countOverwrites(total("edited"), editedDefault, overrides);
    const ok = await confirm({
      title: "Import jetzt ausführen?",
      text: (
        <>
          <p>Die Angaben der Datei werden in den Stammbaum übernommen.</p>
          {(sameCount > 0 || newCount > 0) && (
            <p>
              Zweifelsfälle: {sameCount} als dieselbe Person aktualisieren, {newCount} als andere Person neu anlegen.
            </p>
          )}
          {linkCount > 0 && (
            <p>
              {plural(linkCount, "Person der Datei wird", "Personen der Datei werden")} mit vorhandenen Personen verknüpft
              (ergänzt, nicht überschrieben).
            </p>
          )}
          {overwrite > 0 && (
            <p className="font-medium text-red-700 dark:text-red-300">
              Achtung: Bei {plural(overwrite, "Eintrag", "Einträgen")} ersetzt die Datei, was in der App geändert wurde.
            </p>
          )}
          {del > 0 && (
            <p className="font-medium text-red-700 dark:text-red-300">
              Achtung: {plural(del, "Eintrag wird", "Einträge werden")} endgültig gelöscht.
            </p>
          )}
          {downloadPhotos && <p>Fotos werden von fremden Servern heruntergeladen.</p>}
        </>
      ),
      confirmLabel: "Import ausführen",
      danger: del > 0 || overwrite > 0,
    });
    if (!ok) return;
    setError(null);
    setLinkIssues(null);
    setBusy("Import läuft …");
    const decisions = {
      edited: { default: editedDefault, overrides },
      missing: { delete: Object.keys(toDelete) },
      suggestions: Object.fromEntries(Object.entries(suggestions).filter(([, v]) => v).map(([ref, personId]) => [ref, { personId }])),
      family,
      privacyUnassigned,
      downloadPhotos,
      confirmTreeMismatch: confirmMismatch,
      different,
    };
    const start = await apiFetch(`/api/import/gedcom/${summary.batchId}/apply`, jsonBody("POST", decisions));
    if (!start.ok) {
      setBusy(null);
      if (showLinkIssues(start.body.linkIssues)) return;
      return setError(start.message);
    }
    const end = await waitForImportJob<Result>(summary.batchId);
    setBusy(null);
    if (!end.ok) return setError(end.message);
    const { job } = end;
    if (job.state === "done" && job.result) {
      setResult(job.result);
      window.dispatchEvent(new Event("import-finished"));
      router.refresh();
    } else if (job.state === "interrupted" && job.open) {
      // Daten geschrieben, danach unterbrochen: fortsetzen geht im Importverlauf.
      setSummary(null);
      setError(`Die Daten sind übernommen, der Import wurde danach aber unterbrochen. Noch offen: ${followUpText(job.open)}. Unten bei „Importe“ kannst du ihn mit „Nacharbeiten fortsetzen“ abschließen.`);
      window.dispatchEvent(new Event("import-finished"));
      router.refresh();
    } else if (!showLinkIssues(job.linkIssues)) setError(job.message ?? "Der Import ist fehlgeschlagen.");
  }

  const total = (g: Group) => (summary ? KINDS.reduce((n, k) => n + (summary.counts[k][g] ?? 0), 0) : 0);

  return (
    <section className="card p-5" aria-labelledby="gedcom-import-title">
      <h3 id="gedcom-import-title" className="section-title">
        GEDCOM importieren
      </h3>
      <p className="mt-1 text-sm muted">
        Für Stammbäume aus MyHeritage, Ancestry, Gramps, Ahnenblatt u. a.: Speichere den Stammbaum dort als GEDCOM-Datei
        (Endung .ged, auch in einem .zip) und wähle sie hier aus. Spielst du denselben Baum später noch einmal ein, erkennt
        die App bekannte Einträge wieder; was du hier geändert hast, bleibt standardmäßig erhalten.
      </p>

      {!summary && !result && (
        <div className="mt-3 space-y-3">
          <div>
            <label htmlFor="gedcom-file" className="field-label">
              GEDCOM-Datei
            </label>
            <input
              id="gedcom-file"
              type="file"
              accept=".ged,.zip,.gedcom"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setError(null);
              }}
              className="file-input"
            />
          </div>
          <button type="button" className="btn-primary" disabled={!file || Boolean(busy)} onClick={() => void upload()}>
            {busy ? "Prüfe …" : "Vorschau der GEDCOM-Datei"}
          </button>
        </div>
      )}

      {busy && (
        <p role="status" className="alert-info mt-3 text-sm">
          {busy}
        </p>
      )}
      {error && (
        <p role="alert" className="alert-error mt-3 text-sm">
          {error}
        </p>
      )}

      {summary && !result && (
        <Preview
          summary={summary}
          families={families}
          total={total}
          disabled={Boolean(busy)}
          chooseTree={chooseTree}
          editedDefault={editedDefault}
          setEditedDefault={setEditedDefault}
          overrides={overrides}
          setOverrides={setOverrides}
          toDelete={toDelete}
          setToDelete={setToDelete}
          suggestions={suggestions}
          setSuggestions={setSuggestions}
          different={different}
          openCases={openCases.length}
          decide={decide}
          decideRestNew={() => setDifferent((o) => ({ ...o, ...Object.fromEntries(openCases.map((ref) => [ref, doubtful[ref]])) }))}
          resetDecisions={() => {
            setSuggestions((o) => Object.fromEntries(Object.entries(o).filter(([ref]) => !doubtful[ref])));
            setDifferent({});
          }}
          linkIssues={linkIssues}
          family={family}
          familyError={familyError}
          setFamily={(f) => {
            setFamily(f);
            setFamilyError(null);
          }}
          privacyUnassigned={privacyUnassigned}
          setPrivacyUnassigned={setPrivacyUnassigned}
          downloadPhotos={downloadPhotos}
          setDownloadPhotos={setDownloadPhotos}
          confirmMismatch={confirmMismatch}
          setConfirmMismatch={setConfirmMismatch}
          onApply={() => void apply()}
          onCancel={() => {
            void apiFetch(`/api/import/gedcom/${summary.batchId}`, { method: "DELETE" }).then(() => window.dispatchEvent(new Event("import-finished")));
            reset();
            setFile(null);
          }}
        />
      )}

      {result && <ResultView result={result} onAgain={() => { reset(); setFile(null); }} />}
    </section>
  );
}

/** Bei wie vielen in der App geänderten Einträgen gilt die Dateiversion (Vorgabe für alle, Ausnahmen je Eintrag)? */
function countOverwrites(edited: number, standard: "keep" | "file", overrides: Record<string, "keep" | "file">) {
  const choices = Object.values(overrides);
  return standard === "file" ? edited - choices.filter((v) => v === "keep").length : choices.filter((v) => v === "file").length;
}

/** Gewählte Verknüpfungen: „dieselbe Person“ bei Zweifelsfällen und alle übrigen. */
function countLinks(choices: Record<string, string>, doubtful: DoubtfulCases) {
  const all = Object.entries(choices);
  const sameCount = all.filter(([ref, id]) => doubtful[ref]?.includes(id)).length;
  return { sameCount, linkCount: all.length - sameCount };
}

// ---------------------------------------------------------------------------
// Vorschau
// ---------------------------------------------------------------------------

function Preview(props: {
  summary: Summary;
  families: { id: string; name: string }[];
  total: (g: Group) => number;
  disabled: boolean;
  chooseTree: (v: string) => void;
  editedDefault: "keep" | "file";
  setEditedDefault: (v: "keep" | "file") => void;
  overrides: Record<string, "keep" | "file">;
  setOverrides: (f: (o: Record<string, "keep" | "file">) => Record<string, "keep" | "file">) => void;
  toDelete: Record<string, string>;
  setToDelete: (f: (o: Record<string, string>) => Record<string, string>) => void;
  suggestions: Record<string, string>;
  setSuggestions: (f: (o: Record<string, string>) => Record<string, string>) => void;
  different: Record<string, string[]>;
  openCases: number;
  decide: Decide;
  decideRestNew: () => void;
  resetDecisions: () => void;
  linkIssues: LinkIssue[] | null;
  family: FamilyChoice;
  familyError: string | null;
  setFamily: (f: FamilyChoice) => void;
  privacyUnassigned: boolean;
  setPrivacyUnassigned: (v: boolean) => void;
  downloadPhotos: boolean;
  setDownloadPhotos: (v: boolean) => void;
  confirmMismatch: boolean;
  setConfirmMismatch: (v: boolean) => void;
  onApply: () => void;
  onCancel: () => void;
}) {
  const s = props.summary;
  const h = s.header;
  const treeValue = s.treeMode === "new" ? "new" : s.isUpdate ? s.sourceTreeId : "auto";
  const newPersons = s.counts.persons.new;
  const deleteCount = Object.keys(props.toDelete).length;
  const editedTotal = props.total("edited");
  const exceptions = Object.values(props.overrides).filter((v) => v !== props.editedDefault).length;
  const doubtful = s.doubtful ?? {};
  const doubtfulCount = Object.keys(doubtful).length;
  const { sameCount, linkCount } = countLinks(props.suggestions, doubtful);
  const [jump, setJump] = useState(0);
  const familyError = props.familyError ? "family-error" : undefined;
  const wrongTree = Boolean(s.treeMismatch?.warn) && !props.confirmMismatch;
  const blocked = wrongTree || props.openCases > 0;

  return (
    <div className="mt-4 space-y-5" data-testid="gedcom-preview">
      <div className="text-sm">
        <p className="font-medium">{s.fileName}</p>
        <p className="muted">
          {[h.producerName ?? h.producer, h.gedcomVersion && `GEDCOM ${h.gedcomVersion}`, h.charset, h.exportDate && `exportiert ${h.exportDate}`]
            .filter(Boolean)
            .join(" · ")}{" "}
          · {plural(s.records.persons, "Person", "Personen")}, {plural(s.records.families, "Familie", "Familien")}, {plural(s.records.sources, "Quelle", "Quellen")}
        </p>
      </div>

      {/* Quell-Baum */}
      <fieldset className="space-y-2">
        <legend className="field-label">Welcher Baum ist das?</legend>
        <p className="text-sm">
          {s.isUpdate ? (
            <>
              <strong className="font-medium">Aktualisierung eines früheren Imports</strong>
              {s.treeMode === "detected" ? " — am Dateikopf erkannt." : s.treeMode === "overlap" ? " — an übereinstimmenden Kennungen erkannt." : "."}
            </>
          ) : (
            <>
              <strong className="font-medium">Neuer, unabhängiger Baum.</strong>
              {s.otherTreeHits > 0 && ` Achtung: ${plural(s.otherTreeHits, "Person trägt", "Personen tragen")} Kennungen, die schon in einem anderen importierten Baum vorkommen — vielleicht ist es eine Aktualisierung?`}
            </>
          )}
        </p>
        <select
          className="field w-full sm:w-auto"
          aria-label="Baum wählen"
          value={treeValue}
          disabled={props.disabled}
          onChange={(e) => props.chooseTree(e.target.value)}
        >
          <option value="auto">Automatisch erkennen</option>
          <option value="new">Neuer, unabhängiger Baum</option>
          {s.treeCandidates.map((c) => (
            <option key={c.sourceTreeId} value={c.sourceTreeId}>
              Aktualisierung von: {c.label} ({fmtDate(c.lastImportAt)}
              {c.uidOverlap ? `, ${c.uidOverlap} gleiche Kennungen` : ""})
            </option>
          ))}
        </select>
      </fieldset>

      {s.treeMismatch?.warn && (
        <TreeMismatchNotice
          mismatch={s.treeMismatch}
          confirmed={props.confirmMismatch}
          setConfirmed={props.setConfirmMismatch}
          disabled={props.disabled}
        />
      )}

      {/* Zweifelsfälle: jede verlangt eine Entscheidung */}
      {doubtfulCount > 0 && (
        <ImportDoubtful
          key={`${s.batchId}-${s.sourceTreeId}-entscheiden`}
          batchId={s.batchId}
          cases={doubtful}
          suggested={s.doubtfulSuggested ?? 0}
          choices={props.suggestions}
          different={props.different}
          decide={props.decide}
          decideRestNew={props.decideRestNew}
          reset={props.resetDecisions}
          issues={(props.linkIssues ?? []).filter((i) => doubtful[i.ref])}
          disabled={props.disabled}
          jump={jump}
        />
      )}

      {/* Zusammenhang mit vorhandenen Daten (Vorschläge zum Verknüpfen) */}
      {s.links && (
        <ImportLinkSuggestions
          key={`${s.batchId}-${s.sourceTreeId}`}
          batchId={s.batchId}
          links={s.links}
          choices={props.suggestions}
          setChoices={props.setSuggestions}
          doubtful={doubtful}
          different={props.different}
          decide={props.decide}
          issues={props.linkIssues?.filter((i) => !doubtful[i.ref]) ?? null}
          disabled={props.disabled}
        />
      )}

      {/* Übersicht */}
      <div>
        <h4 className="field-label">Übersicht</h4>
        <ul className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(["new", "changed", "edited", "missing", "invalid", "unchanged"] as Group[]).map((g) => (
            <li key={g} data-testid={`gedcom-tile-${g}`} className={`rounded-lg border p-2 text-sm dark:border-stone-700 ${g === "invalid" && props.total(g) ? "border-red-300" : "border-stone-200"}`}>
              <span className="block text-xl font-semibold tabular-nums" data-testid="gedcom-tile-count">{props.total(g)}</span>
              <span className="muted">{GROUP_INFO[g].label}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Einträge je Art und Gruppe (waagerecht verschiebbar)">
          <table className="w-full min-w-[34rem] text-sm">
            <caption className="sr-only">Einträge je Art und Gruppe</caption>
            <thead>
              <tr className="text-left muted">
                <th scope="col" className="py-1 pr-2 font-normal">Art</th>
                {GROUP_ORDER.map((g) => (
                  <th key={g} scope="col" className="px-1 py-1 text-right font-normal">
                    {GROUP_INFO[g].label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {KINDS.map((k) => (
                <tr key={k} className="border-t border-stone-100 dark:border-stone-800">
                  <th scope="row" className="py-1 pr-2 text-left font-medium">
                    {KIND_LABEL[k]}
                  </th>
                  {GROUP_ORDER.map((g) => (
                    <td key={g} className="px-1 py-1 text-right tabular-nums">
                      {s.counts[k][g] || <span className="muted">–</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {s.reused && KINDS.some((k) => (s.reused?.[k] ?? 0) > 0) && (
          <p className="mt-2 text-sm" data-testid="gedcom-reused">
            Schon genau gleich an vorhandenen Personen, wird wiederverwendet statt doppelt angelegt:{" "}
            {`${KINDS.filter((k) => (s.reused?.[k] ?? 0) > 0)
              .map((k) => `${s.reused![k]} ${KIND_LABEL[k]}`)
              .join(", ")}.`}
          </p>
        )}
      </div>

      {/* Gruppen */}
      <div className="space-y-2">
        <h4 className="field-label">Einträge</h4>
        {GROUP_ORDER.filter((g) => props.total(g) > 0).map((g) => (
          <GroupList key={`${s.batchId}-${s.sourceTreeId}-${g}`} batchId={s.batchId} group={g} counts={s.counts} {...props} />
        ))}
      </div>

      {/* Familien */}
      <fieldset className="space-y-2">
        <legend className="field-label">Familienzuordnung {newPersons === 1 ? "der neuen Person" : `der ${newPersons} neuen Personen`}</legend>
        <p className="text-sm muted">
          Wer etwas sieht, hängt an Familien. Personen ohne Familie sieht nur der Administrator. Vorhandene Personen behalten
          ihre Zuordnung.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="family-mode" checked={props.family.mode === "none"} onChange={() => props.setFamily({ mode: "none" })} />
          <span>Keiner Familie zuordnen (nur für Administratoren sichtbar)</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="family-mode"
            checked={props.family.mode === "existing"}
            disabled={props.families.length === 0}
            onChange={() => props.setFamily({ mode: "existing", familyIds: props.families[0] ? [props.families[0].id] : [] })}
          />
          <span>Vorhandenen Familien zuordnen</span>
        </label>
        {props.family.mode === "existing" && (
          <div className="ml-6 flex flex-wrap gap-x-4 gap-y-1" role="group" aria-label="Vorhandene Familien">
            {props.families.map((f, i) => {
              const ids = props.family.mode === "existing" ? props.family.familyIds : [];
              return (
                <label key={f.id} className="flex items-center gap-1.5 text-sm">
                  <input
                    id={`family-choice-${i}`}
                    type="checkbox"
                    aria-describedby={familyError}
                    checked={ids.includes(f.id)}
                    onChange={(e) =>
                      props.setFamily({ mode: "existing", familyIds: e.target.checked ? [...ids, f.id] : ids.filter((x) => x !== f.id) })
                    }
                  />
                  {f.name}
                </label>
              );
            })}
            {familyError && (
              <p id="family-error" role="alert" className="field-error w-full">
                {props.familyError}
              </p>
            )}
          </div>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="family-mode" checked={props.family.mode === "new"} onChange={() => props.setFamily({ mode: "new", name: "" })} />
          <span>Neue Familie anlegen</span>
        </label>
        {props.family.mode === "new" && (
          <div className="ml-6">
            <label htmlFor="new-family-name" className="sr-only">
              Name der neuen Familie
            </label>
            <input
              id="new-family-name"
              className={`field w-full sm:w-72 ${familyError ? "field-invalid" : ""}`}
              placeholder="Name der Familie"
              maxLength={120}
              aria-invalid={familyError ? true : undefined}
              aria-describedby={familyError}
              value={props.family.name}
              onChange={(e) => props.setFamily({ mode: "new", name: e.target.value })}
            />
            {familyError && (
              <p id="family-error" role="alert" className="field-error">
                {props.familyError}
              </p>
            )}
          </div>
        )}
        {s.privacy.markedNew > 0 && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={props.privacyUnassigned} onChange={(e) => props.setPrivacyUnassigned(e.target.checked)} />
            <span>
              {s.privacy.markedNew === 1
                ? "1 neue Person ist in der Datei als privat bzw. lebend markiert — sie ohne Familie lassen"
                : `${s.privacy.markedNew} neue Personen sind in der Datei als privat bzw. lebend markiert — sie ohne Familie lassen`}{" "}
              (nur für Administratoren sichtbar).
            </span>
          </label>
        )}
        {s.privacy.marked > s.privacy.markedNew && (
          <p className="text-sm muted">
            {s.privacy.marked - s.privacy.markedNew === 1
              ? "1 bereits vorhandene Person ist in der Datei als privat bzw. lebend markiert"
              : `${s.privacy.marked - s.privacy.markedNew} bereits vorhandene Personen sind in der Datei als privat bzw. lebend markiert`}{" "}
            — ihre Familienzuordnung bleibt, wie sie ist.
          </p>
        )}
        {s.privacy.recentWithoutDeath > 0 && (
          <p className="text-sm muted">
            Zur Information: {plural(s.privacy.recentWithoutDeath, "Person", "Personen")} ohne Sterbeangabe{" "}
            {s.privacy.recentWithoutDeath === 1 ? "ist" : "sind"} vor weniger als 100 Jahren geboren ({s.privacy.recentWithoutDeathNew} davon neu)
            — {s.privacy.recentWithoutDeath === 1 ? "sie lebt" : "sie leben"} vielleicht noch.
          </p>
        )}
      </fieldset>

      {/* Fotos */}
      {s.photos.total + s.photos.localPaths > 0 && (
        <fieldset className="space-y-1">
          <legend className="field-label">Fotos</legend>
          {s.photos.total > 0 && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={props.downloadPhotos} onChange={(e) => props.setDownloadPhotos(e.target.checked)} />
              <span>
                Fotos jetzt herunterladen ({plural(s.photos.total, "Verweis", "Verweise")}{s.photos.alreadyStored ? `, ${s.photos.alreadyStored} schon gespeichert` : ""}).
                Die Datei verweist auf Bilder beim Anbieter; heruntergeladen bleiben sie auch nach Ende eines Abos erhalten.
                Ohne Haken bleiben die Verweise gespeichert und ein späterer Import kann sie holen.
              </span>
            </label>
          )}
          {s.photos.localPaths > 0 && <p className="text-sm muted">{plural(s.photos.localPaths, "Verweis", "Verweise")} auf lokale Bilddateien {s.photos.localPaths === 1 ? "wird" : "werden"} nicht gelesen (nur als Verweis erhalten).</p>}
        </fieldset>
      )}

      <Notices summary={s} />

      {/* Was passiert */}
      <div className="alert-info text-sm" data-testid="gedcom-what">
        <p className="font-medium">Was der Import tut</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>
            {plural(props.total("new"), "Eintrag wird", "Einträge werden")} neu angelegt, {props.total("changed")} mit den Werten der Datei aktualisiert.
          </li>
          {doubtfulCount > 0 && (
            <li data-testid="gedcom-what-doubtful">
              {props.openCases > 0
                ? `Noch zu entscheiden: ${plural(props.openCases, "Person", "Personen")}, unter deren Nummer in der App jemand anderes steht.`
                : `Zweifelsfälle: ${sameCount} als dieselbe Person aktualisiert, ${Object.keys(props.different).length} als andere Person neu angelegt.`}
            </li>
          )}
          {s.suggestions > 0 && (
            <li data-testid="gedcom-what-links">
              {linkCount
                ? `${plural(linkCount, "Person der Datei wird", "Personen der Datei werden")} mit einer vorhandenen Person verknüpft statt neu angelegt — die vorhandene wird nur ergänzt, nicht überschrieben.`
                : `Keine Verknüpfung ausgewählt — alle ${doubtfulCount ? "übrigen " : ""}neuen Personen werden neu angelegt, auch die mit Vorschlag.`}
            </li>
          )}
          {editedTotal > 0 && (
            <li>
              {plural(editedTotal, "in der App geänderter Eintrag", "in der App geänderte Einträge")}{" "}
              {props.editedDefault === "keep"
                ? editedTotal === 1 ? "behält die App-Version" : "behalten die App-Version"
                : editedTotal === 1 ? "übernimmt die Dateiversion" : "übernehmen die Dateiversion"}
              {exceptions ? ` — ${exceptions} davon nach deiner Einzelwahl andersherum` : ""}.
            </li>
          )}
          {props.total("missing") > 0 && (
            <li>
              {plural(props.total("missing"), "in der Datei fehlender Eintrag bleibt", "in der Datei fehlende Einträge bleiben")} erhalten und{" "}
              {props.total("missing") === 1 ? "wird" : "werden"} markiert
              {deleteCount ? `; ${deleteCount} davon ${deleteCount === 1 ? "wird" : "werden"} auf deinen Wunsch gelöscht` : " — gelöscht wird nichts"}.
            </li>
          )}
          {props.total("invalid") > 0 && (
            <li>
              {plural(props.total("invalid"), "Eintrag verstößt", "Einträge verstoßen")} gegen Regeln der App und{" "}
              {props.total("invalid") === 1 ? "wird" : "werden"} ausgelassen; abgelehnte Beziehungen bleiben samt Ereignissen im Original bei einer beteiligten Person erhalten (Rohdaten, auch im GEDCOM-Export).
            </li>
          )}
          <li>Familienzuordnungen vorhandener Personen und von Hand angelegte Einträge bleiben unverändert.</li>
          <li>Die Originaldatei wird aufbewahrt; nicht deutbare Angaben landen unverändert in den Rohdaten.</li>
        </ul>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={props.disabled || blocked} aria-describedby={blocked ? "gedcom-blocked" : undefined} onClick={props.onApply}>
          GEDCOM-Import ausführen
        </button>
        <button type="button" className="btn-secondary" disabled={props.disabled} onClick={props.onCancel}>
          Abbrechen
        </button>
      </div>
      {blocked && (
        <div id="gedcom-blocked" className="space-y-1 text-sm" data-testid="gedcom-blocked">
          {wrongTree && (
            <p>
              Gesperrt: Die Datei passt vermutlich nicht zum gewählten Baum. Wähle oben einen anderen Baum oder bestätige dort, dass du trotzdem importieren willst.
            </p>
          )}
          {props.openCases > 0 && (
            <p>
              Gesperrt: {props.openCases === 1 ? "Bei einer Person ist" : `Bei ${props.openCases} Personen ist`} noch nicht entschieden, ob es dieselbe oder eine andere ist.{" "}
              <button type="button" className="link" disabled={props.disabled} onClick={() => setJump((n) => n + 1)}>
                Zur nächsten offenen Entscheidung
              </button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Bei vielen Personen steht unter ihrer Nummer in der App jemand anderes:
 * Warnung „falscher Baum“ mit Pflicht-Bestätigung. Das Kästchen bestätigt nur
 * den Baum; über die Personen selbst entscheidet `ImportDoubtful`.
 */
function TreeMismatchNotice({
  mismatch: m,
  confirmed,
  setConfirmed,
  disabled,
}: {
  mismatch: NonNullable<Summary["treeMismatch"]>;
  confirmed: boolean;
  setConfirmed: (v: boolean) => void;
  disabled: boolean;
}) {
  return (
    <section
      role="alert"
      className="alert-error space-y-2 text-sm"
      aria-labelledby="gedcom-mismatch-title"
      data-testid="gedcom-mismatch"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 id="gedcom-mismatch-title" className="font-medium">
          Diese Datei passt vermutlich nicht zum gewählten Baum
        </h4>
        <HelpLink to="importFalscherBaum" />
      </div>
      <p>
        {m.mismatched} von {plural(m.checked, "Person", "Personen")}, deren Nummer in diesem Baum schon vergeben ist, gehören nach Name und
        Lebensdaten zu jemand anderem. Entweder ist der falsche Baum gewählt, oder das andere Programm hat die Personen neu nummeriert. Prüfe
        zuerst den Baum. Bleibt es bei diesem, entscheidest du darunter über die Personen — überschrieben wird niemand ohne deine Wahl.
      </p>
      <ul className="list-disc space-y-0.5 pl-5" data-testid="gedcom-mismatch-examples">
        {m.examples.map((e) => (
          <li key={e.xref} className="break-words">
            Nr. {e.xref}: in der Datei „{e.file}“, in der App „{e.existing}“
          </li>
        ))}
        {m.mismatched > m.examples.length && <li>und {m.mismatched - m.examples.length} weitere</li>}
      </ul>
      <label className="flex items-start gap-2 font-medium max-md:min-h-11">
        <input type="checkbox" checked={confirmed} disabled={disabled} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>Ich habe den gewählten Baum geprüft und möchte trotzdem importieren.</span>
      </label>
    </section>
  );
}

function GroupList(props: {
  batchId: string;
  group: Group;
  counts: Record<Kind, Record<Group, number>>;
  editedDefault: "keep" | "file";
  setEditedDefault: (v: "keep" | "file") => void;
  overrides: Record<string, "keep" | "file">;
  setOverrides: (f: (o: Record<string, "keep" | "file">) => Record<string, "keep" | "file">) => void;
  toDelete: Record<string, string>;
  setToDelete: (f: (o: Record<string, string>) => Record<string, string>) => void;
  suggestions: Record<string, string>;
  setSuggestions: (f: (o: Record<string, string>) => Record<string, string>) => void;
}) {
  const { group, counts } = props;
  const kinds = KINDS.filter((k) => counts[k][group] > 0);
  const [open, setOpen] = useState(group === "edited" || group === "missing" || group === "invalid");
  const [kind, setKind] = useState<Kind>(kinds[0]);
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const confirm = useConfirm();
  const count = KINDS.reduce((n, k) => n + counts[k][group], 0);

  const load = useCallback(
    async (offset: number) => {
      setLoading(true);
      const params = new URLSearchParams({ kind, group, offset: String(offset), limit: "50" });
      if (q.trim()) params.set("q", q.trim());
      const res = await apiFetch<{ total: number; items: Item[] }>(`/api/import/gedcom/${props.batchId}/items?${params}`);
      setLoading(false);
      if (!res.ok) return;
      setTotal(res.data.total);
      setItems((prev) => (offset === 0 ? res.data.items : [...prev, ...res.data.items]));
    },
    [kind, group, q, props.batchId],
  );

  useEffect(() => {
    if (open) void load(0);
  }, [open, load]);

  async function markShown() {
    const ok = await confirm({
      title: `${items.length === 1 ? "Den angezeigten Eintrag" : `Alle ${items.length} angezeigten Einträge`} zum Löschen vormerken?`,
      text: "Gelöscht wird erst, wenn du den Import ausführst; bis dahin kannst du die Auswahl ändern.",
      confirmLabel: "Vormerken",
    });
    if (ok) props.setToDelete((o) => ({ ...o, ...Object.fromEntries(items.map((i) => [i.ref, i.label])) }));
  }

  const withSuggestion = useMemo(() => items.filter((i) => i.suggestions?.length).length, [items]);

  return (
    <details data-testid={`gedcom-group-${group}`} className="rounded-lg border border-stone-200 dark:border-stone-700" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="disclosure select-none px-3 py-2 text-sm">
        <DisclosureIcon />
        <span className="min-w-0">
          <span className="font-medium">{GROUP_INFO[group].label}</span> <span className="badge ml-1">{count}</span>
          <span className="block text-xs muted sm:ml-2 sm:inline">{GROUP_INFO[group].help}</span>
        </span>
      </summary>
      {open && (
        <div className="space-y-2 border-t border-stone-200 px-3 py-2 dark:border-stone-700">
          {group === "edited" && (
            <div role="radiogroup" aria-label="Alle in der App geänderten Einträge" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <span className="muted">Für alle:</span>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="edited-default" checked={props.editedDefault === "keep"} onChange={() => { props.setEditedDefault("keep"); props.setOverrides(() => ({})); }} />
                App-Version behalten
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="edited-default" checked={props.editedDefault === "file"} onChange={() => { props.setEditedDefault("file"); props.setOverrides(() => ({})); }} />
                Dateiversion übernehmen
              </label>
            </div>
          )}
          {group === "missing" && (
            <div className="flex flex-wrap gap-2 text-sm">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void markShown()}
              >
                Angezeigte zum Löschen vormerken
              </button>
              {Object.keys(props.toDelete).length > 0 && (
                <button type="button" className="btn-link btn-sm" onClick={() => props.setToDelete(() => ({}))}>
                  Keine löschen
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {kinds.length > 1 && (
              <div role="tablist" aria-label="Art" className="flex flex-wrap gap-1">
                {kinds.map((k) => (
                  <button
                    key={k}
                    role="tab"
                    type="button"
                    aria-selected={k === kind}
                    className="chip"
                    onClick={() => setKind(k)}
                  >
                    {KIND_LABEL[k]} ({counts[k][group]})
                  </button>
                ))}
              </div>
            )}
            {counts[kind][group] > 20 && (
              <input
                className="field w-full sm:w-56"
                type="search"
                placeholder="Suchen …"
                aria-label="Einträge durchsuchen"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            )}
          </div>
          {group === "new" && kind === "persons" && withSuggestion > 0 && (
            <p className="text-sm muted">
              Für einige neue Personen gibt es ähnliche vorhandene Personen — wählen kannst du oben unter „Zusammenhang mit
              vorhandenen Daten“. Ohne Wahl werden sie neu angelegt.
            </p>
          )}
          <ul className="divide-y divide-stone-100 text-sm dark:divide-stone-800">
            {items.map((i) => (
              <li key={i.ref} className="py-1.5" data-testid="gedcom-item">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 break-words">
                    {i.appId && i.kind === "persons" ? (
                      <a className="link-title" href={`/people/${i.appId}`} target="_blank" rel="noreferrer">
                        {i.label}
                      </a>
                    ) : (
                      i.label
                    )}
                    {i.conflict && <span className="badge-alt ml-2">auch in der Datei geändert</span>}
                  </span>
                  {group === "edited" && (
                    <select
                      className="field py-0.5 text-xs"
                      aria-label={`Version für ${i.label}`}
                      value={props.overrides[i.ref] ?? props.editedDefault}
                      onChange={(e) => props.setOverrides((o) => ({ ...o, [i.ref]: e.target.value as "keep" | "file" }))}
                    >
                      <option value="keep">App-Version behalten</option>
                      <option value="file">Dateiversion übernehmen</option>
                    </select>
                  )}
                  {group === "missing" && (
                    <label className="flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={Boolean(props.toDelete[i.ref])}
                        onChange={(e) =>
                          props.setToDelete((o) => {
                            const n = { ...o };
                            if (e.target.checked) n[i.ref] = i.label;
                            else delete n[i.ref];
                            return n;
                          })
                        }
                      />
                      löschen
                    </label>
                  )}
                </div>
                {i.fields && i.fields.length > 0 && <p className="text-xs muted">Abweichend: {fieldLabels(i.fields)}</p>}
                {i.reason && group !== "existing" && <p className="text-xs text-red-700 dark:text-red-300">{i.reason}</p>}
                {i.suggestions && i.suggestions.length > 0 && (
                  <p className="text-xs muted" data-testid="gedcom-item-suggestion">
                    {props.suggestions[i.ref]
                      ? `Wird mit „${i.suggestions.find((sg) => sg.personId === props.suggestions[i.ref])?.label ?? "einer vorhandenen Person"}“ verknüpft.`
                      : `Ähnlich: ${i.suggestions[0].label} — ${i.doubtful ? "oben unter „Bitte entscheiden“ wählen" : "wird neu angelegt, solange du oben nichts anderes wählst"}.`}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {loading && <p className="text-xs muted">Lädt …</p>}
          {!loading && items.length < total && (
            <button type="button" className="btn-secondary btn-sm" onClick={() => void load(items.length)}>
              Weitere laden ({total - items.length} übrig)
            </button>
          )}
        </div>
      )}
    </details>
  );
}

function Notices({ summary: s }: { summary: Summary }) {
  const lists = [
    { title: "Prüfung der Datei", items: s.diagnostics.map((d) => ({ code: d.code, count: d.count, examples: d.examples, severity: d.severity })) },
    { title: "Übernahme", items: s.mappingNotes.map((d) => ({ ...d, severity: "info" })) },
    { title: "Lesen der Datei", items: s.warnings.map((d) => ({ ...d, severity: "warning" })) },
  ].filter((l) => l.items.length);
  return (
    <div className="space-y-2">
      <h4 className="field-label">Hinweise</h4>
      <p className="text-sm">
        Vollständigkeit: {s.lossless.lost === 0 ? "nichts geht verloren" : `${plural(s.lossless.lost, "Zeile", "Zeilen")} nicht erfasst`} —{" "}
        {s.lossless.consumed} von {plural(s.lossless.nodes, "Zeile", "Zeilen")} gedeutet, {s.lossless.preserved} unverändert als Rohdaten erhalten.
      </p>
      {lists.length === 0 && <p className="text-sm muted">Keine Auffälligkeiten.</p>}
      {lists.map((l) => (
        <details key={l.title} className="text-sm">
          <summary className="disclosure">
            <DisclosureIcon />
            <span className="min-w-0">
              {l.title}: {l.items.reduce((n, x) => n + x.count, 0)}
            </span>
          </summary>
          <ul className="mt-1 space-y-1 pl-4">
            {l.items.map((x) => (
              <li key={x.code}>
                <span className={x.severity === "error" ? "text-red-700 dark:text-red-300" : ""}>
                  {DIAG_LABEL[x.code] ?? x.code}: {x.count}
                </span>
                <ul className="list-disc pl-5 text-xs muted">
                  {x.examples.slice(0, 5).map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </details>
      ))}
      {s.unknownTags.length > 0 && (
        <details className="text-sm">
          <summary className="disclosure">
            <DisclosureIcon />
            <span className="min-w-0">Nicht gedeutete Angaben (in den Rohdaten erhalten): {plural(s.unknownTags.length, "Art", "Arten")}</span>
          </summary>
          <ul className="mt-1 flex flex-wrap gap-1 pl-4">
            {s.unknownTags.map((t) => (
              <li key={t.tag} className="badge" title={t.examplePath}>
                {t.tag} × {t.count}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function ResultView({ result: r, onAgain }: { result: Result; onAgain: () => void }) {
  const sum = (o: string) => KINDS.reduce((n, k) => n + (r.counts[k]?.[o] ?? 0), 0);
  return (
    <div role="status" className="alert-success mt-4 space-y-2 text-sm" data-testid="gedcom-result">
      <p className="font-medium">{r.resumed ? "Der unterbrochene Import ist jetzt abgeschlossen." : r.alreadyApplied ? "Dieser Import war bereits ausgeführt." : `Import abgeschlossen (${(r.durationMs / 1000).toFixed(1)} s)`}</p>
      <ul className="space-y-0.5">
        {KINDS.map((k) => {
          const c = r.counts[k] ?? {};
          return (
            <li key={k}>
              {KIND_LABEL[k]}: {c.created ?? 0} neu, {c.updated ?? 0} aktualisiert, {c.unchanged ?? 0} unverändert
              {c.linked ? `, ${c.linked} mit vorhandenen Personen verknüpft` : ""}
              {c.reused ? `, ${c.reused} schon vorhanden (wiederverwendet)` : ""}
              {c.skippedEdited ? `, ${c.skippedEdited} App-Version behalten` : ""}
              {c.invalid ? `, ${c.invalid} ausgelassen` : ""}
            </li>
          );
        })}
      </ul>
      <p>
        Insgesamt {sum("created")} neu, {sum("updated")} aktualisiert. {r.markedMissing ? `${plural(r.markedMissing, "fehlender Eintrag", "fehlende Einträge")} markiert. ` : ""}
        {r.deleted.length ? `Gelöscht: ${r.deleted.map((d) => `${d.count} ${KIND_LABEL[d.kind]}`).join(", ")}. ` : ""}
      </p>
      {r.deleteErrors.length > 0 && <p className="text-red-700">Nicht gelöscht: {r.deleteErrors.join("; ")}</p>}
      {r.photos && (
        <p>
          Fotos: {r.photos.stored} gespeichert, {r.photos.skipped} schon vorhanden, {r.photos.failed.length} fehlgeschlagen.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <a href="#importe" className="btn-secondary btn-sm">
          Zum Importverlauf
        </a>
        <button type="button" className="btn-secondary btn-sm" onClick={onAgain}>
          Weitere Datei importieren
        </button>
      </div>
    </div>
  );
}
