import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";

import { auditActor, auditData } from "../audit";
import { nameChangeSet } from "../change-sets";
import { fuzzyField, sameFuzzyDate, type FuzzyKey } from "../dates";
import { eventIssues } from "../events";
import { exchangeDateColumns, type ExchangeFile } from "../exchange";
import { inChunks } from "../in-chunks";
import { citationKeyExact, compareEvents, type CitationLike, type EventLike } from "../import-equality";
import { isRecordedDeceased, type DeathFacts } from "../life-status";
import { processAndStoreImage, type StoredImage } from "../media-processing";
import { MERGE_FIELD_LABEL, personNameKey } from "../merge-rules";
import { placeKey } from "../places/normalize";
import { plural } from "../plural";
import { prisma } from "../prisma";
import type { Scope } from "../scope";
import { markImportInTx, withSearchHold } from "../search/hold";
import { safeHttpUrl } from "../source-classify";
import type { Spool } from "../spool";
import { deleteObject } from "../storage";
import { MAX_BIOLOGICAL_PARENTS, PERSON_FACTS, relationshipFacts, subtypeMatchesType } from "../validation";
import { personName } from "../person-name";
import { conflictError, forbiddenError, ServiceError } from "./errors";
import { openExchangeFile, type ExchangeUpload, type SpooledSection } from "./exchange-file";
import { lockFamilyGraph } from "./graph-lock";
import { placeRefsFor } from "./place-identity";
import { queuePlaceAutoAssign } from "./places";
import { resolvePersonRedirects } from "./redirects";
import { checkRelationshipRules, loadRuleEdges, type RuleEdge } from "./relationship-rules";

/**
 * Einspielen des Austauschformats (JSON/ZIP, lib/exchange.ts) — Sicherung und
 * Umzug. Nur Administratoren.
 *
 * Vorschau und Ausführung benutzen dieselbe Auswertung (`evaluate`): Sie liest
 * den Bestand, vergleicht ihn mit der Datei und liefert neben den Zahlen und
 * Hinweisen genau die Schreibschritte. Die Ausführung schreibt sie in EINER
 * Transaktion samt Protokoll — alles oder nichts.
 *
 * Die Datei wird in Teilen gelesen (exchange-file.ts), ebenso der Bestand
 * dazu; fertige Schreibschritte liegen bis zur Transaktion in Zwischendateien
 * (`Table`). Im Speicher bleiben Kennungen und Verweise, nie alle Volltexte
 * oder Bilder.
 *
 * Regeln (docs/fachlich/austauschformat.md):
 * - Ein Import leert nie: Fehlt ein Feld oder ist es ausdrücklich leer, bleibt
 *   der vorhandene Wert (eigene Exporte schreiben leere Felder immer mit).
 *   „Verstorben“ wird nie zurückgenommen. Geschrieben wird nur, was sich
 *   wirklich ändert.
 * - Zusammengeführte Personen (PersonRedirect) werden nicht neu angelegt.
 *   Nennt die Datei eine alte Kennung, ist sie älter als das Zusammenführen:
 *   Dann füllt sie an der bleibenden Person nur Leeres; Abweichendes bleibt
 *   und wird gemeldet. Beziehungen, Ereignisse, Namen und Belege folgen der
 *   Umleitung; was beim Zusammenführen mit einem gleichen Eintrag
 *   zusammengefallen ist, entsteht nicht noch einmal.
 */

type Row = Record<string, unknown>;
type RelType = "PARENT_OF" | "PARTNER_OF";
type Count = { create: number; update: number };

/** Bleibende Person, in der Einträge der Datei inzwischen aufgegangen sind. */
export type ExchangeMerged = {
  into: { id: string; name: string };
  /** Alte Kennungen in der Datei; Name nur, wenn die Datei die Person selbst enthält. */
  from: { id: string; name: string | null }[];
  /** Vorher leer, aus der Datei ergänzt (Bezeichnungen der Felder). */
  filled: string[];
  /** Weicht ab und bleibt, wie es ist. */
  kept: string[];
};

export type ExchangeImportPlan = {
  persons: Count;
  relationships: Count;
  media: { create: number; skip: number; withoutFile: number };
  sources: Count;
  citations: Count;
  events: Count;
  personNames: Count;
  externalIds: Count;
  rawRecords: Count;
  merged: ExchangeMerged[];
  warnings: string[];
};

// ---------------------------------------------------------------------------
// Felder je Art
// ---------------------------------------------------------------------------

/** Spalten einer Art; `defaults` gelten nur für neue Einträge. */
/**
 * `fallback`: Auffangwerte („unbekannt“, „Sonstige“) — an einem vorhandenen
 * Eintrag sagen sie nichts und überschreiben keine genauere Angabe.
 */
type Spec = { fields: string[]; dates: FuzzyKey[]; defaults?: Row; fallback?: Row };

const SPEC = {
  person: {
    fields: ["givenName", "familyName", "birthName", "nickname", "namePrefix", "nameSuffix", "gender", "birthPlace", "deathPlace", "deathCause", "notes"],
    dates: ["birthDate", "deathDate"],
    defaults: { gender: "UNKNOWN" },
    fallback: { gender: "UNKNOWN" },
  },
  relationship: { fields: ["subtype", "startPlace", "endPlace", "notes"], dates: ["startDate", "endDate"], defaults: { subtype: "BIOLOGICAL" }, fallback: { subtype: "PARTNER_UNKNOWN" } },
  source: { fields: ["title", "kind", "kindLabel", "provider", "author", "repository", "callNumber", "notes"], dates: ["date"], defaults: { kind: "OTHER" }, fallback: { kind: "OTHER" } },
  event: {
    fields: ["type", "label", "isAlternative", "place", "address", "value", "cause", "age", "agency", "notes", "sortOrder"],
    dates: ["date"],
    defaults: { isAlternative: false, sortOrder: 0 },
  },
  personName: {
    fields: ["type", "givenName", "familyName", "prefix", "suffix", "nickname", "label", "notes", "sortOrder"],
    dates: [],
    defaults: { type: "OTHER", sortOrder: 0 },
    fallback: { type: "OTHER" },
  },
  citation: { fields: ["fact", "detail", "confidence", "text"], dates: [], defaults: { fact: "OTHER" }, fallback: { fact: "OTHER" } },
} satisfies Record<string, Spec>;

const FIELD_LABEL: Record<string, string> = {
  ...MERGE_FIELD_LABEL,
  subtype: "Art",
  startDate: "Beginn/Heirat",
  startPlace: "Ort des Beginns",
  endDate: "Ende/Scheidung",
  endPlace: "Ort des Endes",
};

const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim());
/** Keine Angabe? Auffangwerte der Art zählen als leer (Geschlecht wie in lib/merge-rules.ts); `false` und `0` nicht. */
const blankField = (spec: Spec, f: string, v: unknown) => blank(v) || (spec.fallback !== undefined && f in spec.fallback && spec.fallback[f] === v);

/**
 * Spaltenwerte aus einem Datensatz der Datei. Neuer Eintrag: alle Spalten,
 * Fehlendes mit Vorgabe bzw. leer. Vorhandener: nur, wozu die Datei etwas
 * sagt — Leeres in der Datei leert nie.
 */
function columns(spec: Spec, r: Row, existing: Row | null): Row {
  const out: Row = {};
  for (const f of spec.fields) {
    if (!existing) out[f] = r[f] !== undefined ? r[f] : (spec.defaults?.[f] ?? null);
    else if (!blankField(spec, f, r[f])) out[f] = r[f];
  }
  for (const d of spec.dates) Object.assign(out, existing ? dateUpdate(d, r, existing) : exchangeDateColumns(d, r));
  return out;
}

/**
 * Datum an einem vorhandenen Eintrag. Ohne Datum in der Datei bleibt das
 * vorhandene ganz (auch der Wortlaut; Exporte schreiben Genauigkeit und Zusatz
 * selbst zu einem leeren Datum mit). Ein anderes Datum löst das alte samt
 * Bereichsende ab — und den alten Wortlaut, wenn die Datei ihn ausdrücklich
 * leer nennt: Er beschrieb das abgelöste Datum.
 */
function dateUpdate(d: FuzzyKey, r: Row, existing: Row): Row {
  const phrase = `${d}Phrase`;
  if (blank(r[d])) return existing[d] || blank(r[phrase]) ? {} : { [phrase]: r[phrase] };
  // Leeres Bereichsende wie fehlendes: bleibt beim selben Datum stehen.
  const next: Row = exchangeDateColumns(d, { ...r, [`${d}To`]: r[`${d}To`] ?? undefined }, existing);
  const replaced = existing[d] && !sameFuzzyDate(fuzzyField(next, d), fuzzyField(existing, d));
  if (blank(r[phrase]) && !replaced) delete next[phrase];
  return next;
}

/**
 * Internetadresse: nur http/https. Eine leere oder unbrauchbare Angabe leert
 * keine vorhandene; dieselbe Schreibweise wie gespeichert bleibt unangetastet.
 */
function urlColumn(r: Row, existing: Row | null): Row {
  const url = safeHttpUrl(r.url as string | null | undefined);
  return existing && (!url || r.url === existing.url) ? {} : { url };
}

/** Kanonische Form für den Vergleich (Datum, JSON unabhängig von der Schlüsselreihenfolge). */
function canon(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(canon);
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canon(x)]));
  return v;
}
const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(canon(a)) === JSON.stringify(canon(b));

const push = <T>(map: Map<string, T[]>, key: string, value: T) => void (map.get(key)?.push(value) ?? map.set(key, [value]));

type Created = { n: number; row: Row };
type Patched = { id: string; patch: Row };

/**
 * Einträge einer Art: Bestand, geplante neue Zeilen und geplante Änderungen.
 *
 * Ganze Zeilen bleiben nur, solange sie gebraucht werden: Je Teil der Datei
 * lädt `load` den Bestand dazu, `flush` legt die fertigen Schreibschritte in
 * den Zwischendateien ab und vergisst die Zeilen. Dauerhaft im Speicher
 * bleiben die Kennungen und die Spalten in `slim`. Zeilen, die später noch
 * einmal drankommen (`hold`: Kennung steht mehrfach in der Datei,
 * zusammengeführt), bleiben bis `finish`.
 */
class Table {
  /** Ganze Zeilen: der laufende Teil und die gehaltenen. */
  private readonly rows = new Map<string, Row>();
  /** Alle bekannten Einträge mit den Spalten aus `slim`. */
  private readonly known = new Map<string, Row>();
  private readonly fresh = new Set<string>();
  private readonly created = new Map<string, Created>();
  private readonly patches = new Map<string, Row>();
  private counter = 0;
  /** Nachträglich herausgenommene neue Einträge bzw. Änderungen der Art. */
  private readonly dropped = new Set<string>();
  private readonly keptSubtype = new Set<string>();
  /** Vorhandene Einträge, deren Art (`subtype`) der Import ändert: ID → neue Art. */
  readonly subtypes = new Map<string, string>();
  /** Beim Vergessen einer Zeile, mit ihrem Endstand. */
  onForget: ((id: string, row: Row) => void) | null = null;

  constructor(
    private readonly find: (where: Row) => Promise<object[]>,
    private readonly hold: (id: string, row: Row) => boolean,
    private readonly slim: string[] = [],
    /** Fehlt bei der Vorschau: Die Schritte werden nur gezählt. */
    private readonly out: { created: Spool<Created>; patched: Spool<Patched> } | null = null,
  ) {}

  private slimmed(row: Row): Row {
    return this.slim.length ? Object.fromEntries(this.slim.map((c) => [c, row[c]])) : NOTHING;
  }
  /** Zeilen aus dem Bestand; schon geladene (womöglich geänderte) bleiben. */
  private put(rows: object[]): void {
    for (const r of rows as Row[]) {
      const id = r.id as string;
      if (this.rows.has(id) || this.fresh.has(id)) continue;
      this.rows.set(id, r);
      if (!this.known.has(id)) this.known.set(id, this.slimmed(r));
    }
  }
  /** Bestand zu diesen Kennungen laden. */
  async load(ids: Iterable<string>): Promise<void> {
    this.put(await inChunks([...ids].filter((id) => !this.rows.has(id) && !this.fresh.has(id)), (part) => this.find({ id: { in: part } })));
  }
  /** Bestand an diesen Trägern laden, je Spalte. */
  async loadOwned(owners: Record<string, Set<string>>): Promise<void> {
    for (const [col, set] of Object.entries(owners)) this.put(await inChunks(set, (part) => this.find({ [col]: { in: part } })));
  }
  /** Vorhandene Einträge nur vormerken (`rows`: Kennung und die Spalten aus `slim`). */
  note(rows: object[]): void {
    for (const r of rows as Row[]) if (!this.known.has(r.id as string)) this.known.set(r.id as string, this.slimmed(r));
  }

  /** Ganze Zeile — nur aus dem laufenden Teil oder gehalten. */
  get(id: string): Row | null {
    return this.rows.get(id) ?? null;
  }
  /** Spalten aus `slim`, für jeden bekannten Eintrag. */
  brief(id: string): Row | null {
    return this.known.get(id) ?? null;
  }
  has(id: string): boolean {
    return this.known.has(id);
  }
  /** Schon im Bestand (nicht erst durch diesen Import)? */
  stored(id: string): boolean {
    return this.known.has(id) && !this.fresh.has(id);
  }
  storedIds(): string[] {
    return [...this.known.keys()].filter((id) => !this.fresh.has(id));
  }
  freshIds(): string[] {
    return [...this.fresh];
  }
  loaded(): IterableIterator<[string, Row]> {
    return this.rows.entries();
  }

  create(id: string, row: Row): void {
    const full = { id, ...row };
    this.rows.set(id, full);
    this.known.set(id, this.slimmed(full));
    this.fresh.add(id);
    // Kennung mehrfach in der Datei: Der Platz des ersten bleibt.
    this.created.set(id, { n: this.created.get(id)?.n ?? this.counter++, row: full });
  }
  /** Neuen Eintrag wieder herausnehmen. */
  drop(id: string): void {
    this.rows.delete(id);
    this.known.delete(id);
    this.fresh.delete(id);
    this.dropped.add(id);
  }
  /** Vorgemerkte Änderung der Art zurücknehmen (`old`: Wert im Bestand). */
  keepSubtype(id: string, old: string): void {
    this.keptSubtype.add(id);
    this.subtypes.delete(id);
    this.known.set(id, { ...this.known.get(id), subtype: old });
  }
  /** Nur wirklich Geändertes vormerken. */
  patch(id: string, values: Row): void {
    const row = this.rows.get(id)!;
    const changed = Object.entries(values).filter(([k, v]) => v !== undefined && !sameValue(row[k], v));
    if (!changed.length) return;
    const patch = Object.fromEntries(changed);
    const next = { ...row, ...patch };
    this.rows.set(id, next);
    this.known.set(id, this.slimmed(next));
    if (this.fresh.has(id)) this.created.get(id)!.row = next;
    else {
      this.patches.set(id, { ...this.patches.get(id), ...patch });
      if (patch.subtype) this.subtypes.set(id, patch.subtype as string);
    }
  }

  /** Ein Teil der Datei ist fertig: Schreibschritte ablegen, Zeilen vergessen. */
  async flush(all = false): Promise<void> {
    for (const [id, row] of [...this.rows]) {
      if (!all && this.hold(id, row)) continue;
      const created = this.created.get(id);
      const patch = this.patches.get(id);
      if (created) await this.out?.created.add(created);
      if (patch) await this.out?.patched.add({ id, patch });
      this.onForget?.(id, row);
      this.created.delete(id);
      this.patches.delete(id);
      this.rows.delete(id);
    }
  }
  /** Auch die gehaltenen Zeilen ablegen. */
  finish(): Promise<void> {
    return this.flush(true);
  }

  /**
   * Neue Zeilen in Teilen. Aufsteigende Zeitstempel, die letzte Zeile zuletzt:
   * Undatiertes behält die Reihenfolge der Datei.
   */
  async *newRows(base: number): AsyncGenerator<Row[]> {
    for await (const part of this.out!.created.batches(WRITE_CHUNK)) {
      yield part.filter(({ row }) => !this.dropped.has(row.id as string)).map(({ n, row }) => ({ ...row, createdAt: new Date(base - this.counter + n) }));
    }
  }
  async *changes(): AsyncGenerator<Patched[]> {
    for await (const part of this.out!.patched.batches(WRITE_CHUNK)) {
      const kept = part.map(({ id, patch }) => {
        if (!this.keptSubtype.has(id)) return { id, patch };
        const { subtype: _dropped, ...rest } = patch;
        return { id, patch: rest };
      });
      yield kept.filter(({ patch }) => Object.keys(patch).length > 0);
    }
  }
}

const NOTHING: Row = Object.freeze({});

// ---------------------------------------------------------------------------
// Nur Leeres füllen (zusammengeführte Einträge)
// ---------------------------------------------------------------------------

/**
 * Angaben aus einer Datei von vor dem Zusammenführen: Leeres füllen, wenn die
 * Datei dafür genau eine Angabe hat; alles Abweichende bleibt und steht unter
 * `kept`. Nie überschreiben, nie leeren.
 */
function fillEmpty(spec: Spec, existing: Row, records: Row[]): { patch: Row; filled: string[]; kept: string[] } {
  const patch: Row = {};
  const filled: string[] = [];
  const kept: string[] = [];
  const isDate = (f: string) => (spec.dates as string[]).includes(f);
  const empty = (r: Row, f: string) => (isDate(f) ? !r[f] && blank(r[`${f}Phrase`]) : blankField(spec, f, r[f]));
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : v);
  const equal = (a: Row, b: Row, f: string) =>
    isDate(f)
      ? sameFuzzyDate(fuzzyField(a, f as FuzzyKey), fuzzyField(b, f as FuzzyKey)) && (text(a[`${f}Phrase`]) || null) === (text(b[`${f}Phrase`]) || null)
      : text(a[f]) === text(b[f]);

  for (const f of [...spec.fields, ...spec.dates]) {
    const values = records.map((r) => (isDate(f) ? exchangeDateColumns(f, r, existing[f] ? existing : null) : { [f]: r[f] })).filter((v) => !empty(v, f));
    if (!values.length) continue;
    if (empty(existing, f)) {
      if (values.every((v) => equal(v, values[0], f))) {
        Object.assign(patch, values[0]);
        filled.push(FIELD_LABEL[f]);
      } else kept.push(FIELD_LABEL[f]);
    } else if (values.some((v) => !equal(v, existing, f) && !(f === "notes" && String(existing.notes).includes(String(v.notes).trim())))) {
      kept.push(FIELD_LABEL[f]);
    }
  }
  return { patch, filled, kept };
}

// ---------------------------------------------------------------------------
// Fachregeln der API, die auch für die Datei gelten
// ---------------------------------------------------------------------------

/** Beziehungen, die das Datenmodell nicht zulässt, werden nicht importiert. */
function invalidRelationship(type: RelType, subtype: string, from: string, to: string): string | null {
  if (from === to) return "Beziehung einer Person zu sich selbst.";
  return subtypeMatchesType(type, subtype) ? null : `Art ${subtype} passt nicht zu ${type}.`;
}

const ruleEdge = (r: Row): RuleEdge => ({ id: r.id as string, type: r.type as string, subtype: r.subtype as string, from: r.fromPersonId as string, to: r.toPersonId as string });
/** Geplante neue Beziehungen, in der Reihenfolge der Datei. */
const newEdges = (t: Table) => t.freshIds().map((id) => ruleEdge(t.brief(id)!));

type FactName = (typeof PERSON_FACTS)[number];

/**
 * Ein Beleg braucht genau einen Bezug, und die Angabe muss dazu passen
 * (Geburt an einer Person, Heirat an einer Partnerschaft …) — wie in der API.
 */
function invalidCitation(c: ExchangeFile["citations"][number], fact: string, type: RelType | undefined): string | null {
  if (Boolean(c.personId) === Boolean(c.relationshipId)) return "braucht genau eine Person oder eine Beziehung.";
  if (c.eventId) return fact === "EVENT" ? null : `Angabe ${fact} passt nicht zu einem Ereignis.`;
  if (fact === "EVENT") return "Angabe EVENT ohne Ereignis.";
  if (c.personId && !PERSON_FACTS.includes(fact as FactName)) return `Angabe ${fact} passt nicht zu einer Person.`;
  if (c.relationshipId && type && !relationshipFacts(type).includes(fact as FactName)) return `Angabe ${fact} passt nicht zur Beziehung.`;
  return null;
}

/** Ereignis: genau ein Träger, Art passend (lib/events.ts). */
function invalidEvent(e: ExchangeFile["events"][number], row: Row, type: RelType | undefined): string | null {
  if (Boolean(e.personId) === Boolean(e.relationshipId)) return "braucht genau eine Person oder eine Beziehung.";
  if (e.relationshipId && !type) return null; // unbekannte Beziehung: eigene Warnung
  const issues = eventIssues({
    type: row.type as typeof e.type,
    isAlternative: Boolean(row.isAlternative),
    label: row.label as string | null,
    owner: e.personId ? { kind: "person" } : { kind: "relationship", type: type! },
  });
  return issues.length ? issues.map((i) => i.message).join("; ") : null;
}

// ---------------------------------------------------------------------------
// Auswertung
// ---------------------------------------------------------------------------

type Tables = Record<SpooledSection, Table>;
type PrimaryLink = { ownerId: string; mediaId: string; isPrimary: boolean };
type SortedLink = { ownerId: string; mediaId: string; sortOrder: number };
type PrimaryMedia = { mediaId: string; isPrimary?: boolean };
type SortedMedia = { mediaId: string; sortOrder: number };
type Owner = { ownerId: string; media: PrimaryMedia[]; fixed: boolean };

type Evaluation = {
  plan: ExchangeImportPlan;
  tables: Tables;
  links: {
    persons: { create: PrimaryLink[]; update: PrimaryLink[] };
    relationships: { create: PrimaryLink[]; update: PrimaryLink[] };
    sources: SortedLink[];
    events: SortedLink[];
    citations: SortedLink[];
  };
  places: Row[];
  /** Personen der Datei nach allen Umleitungen (für den Verlauf). */
  personIds: string[];
};

const CHUNK = 5000;

export { inChunks };

/** Bilder eines Datensatzes; nur Einträge mit Bildern werden gemerkt. */
type WithMedia<M> = { id: string; media: M[] };

/** Kurzer Prüfwert eines Belegs für den Vergleich — statt seines ganzen Textes. */
const citationHash = (r: Row) => createHash("sha256").update(citationKeyExact(r as CitationLike)).digest("base64");

const AGAIN = "Es wurde nichts geändert — bitte prüfe die Datei noch einmal und führe den Import dann erneut aus.";

/** Eine Zeile, die es bei der ersten Abfrage noch gab, ist inzwischen weg. */
function assertStillThere(table: Table, id: string, row: Row | null): void {
  if (!row && table.stored(id)) throw conflictError(`Ein Eintrag, der auch in der Datei steht, wurde gerade zusammengeführt oder gelöscht. ${AGAIN}`);
}

/**
 * Was der Import täte — schreibt nichts. `stored`: Bilder, deren Datei schon
 * verarbeitet ist (Ausführung); ohne zählt jede mitgelieferte Bilddatei.
 */
async function evaluate(scope: Scope, data: ExchangeUpload, stored?: Map<string, StoredImage>): Promise<Evaluation> {
  /** Zwischendateien der Schreibschritte; die Vorschau braucht keine. */
  const out = (name: SpooledSection) => (stored ? { created: data.spool<Created>(`${name}-neu`), patched: data.spool<Patched>(`${name}-geaendert`) } : null);
  const repeated = (name: SpooledSection) => (id: string) => data.repeated[name].has(id);
  const warnings: string[] = [];
  const zero = (): Count => ({ create: 0, update: 0 });
  const plan: ExchangeImportPlan = {
    persons: zero(),
    relationships: zero(),
    media: { create: 0, skip: 0, withoutFile: 0 },
    sources: zero(),
    citations: zero(),
    events: zero(),
    personNames: zero(),
    externalIds: zero(),
    rawRecords: zero(),
    merged: [],
    warnings,
  };

  // --- Personen und Umleitungen ---
  const wanted = new Set<string>(data.refs.personId.persons);
  for (const r of data.relationships) wanted.add(r.fromPersonId).add(r.toPersonId);
  for (const name of ["events", "personNames", "citations", "externalIds", "rawRecords"] as const) for (const id of data.refs.personId[name]) wanted.add(id);
  /** Bleibende Personen: Für sie ist die Datei älter als das Zusammenführen. */
  const survivors = new Set<string>();
  const persons = new Table((where) => prisma.person.findMany({ where }), (id) => survivors.has(id) || data.repeated.persons.has(id), [], out("persons"));
  persons.note(await inChunks(wanted, (ids) => prisma.person.findMany({ where: { id: { in: ids } }, select: { id: true } })));
  const unknown = [...wanted].filter((id) => !persons.has(id));
  const redirects = new Map<string, string>();
  for (let i = 0; i < unknown.length; i += CHUNK) {
    for (const [from, to] of await resolvePersonRedirects(scope, unknown.slice(i, i + CHUNK))) redirects.set(from, to);
  }
  const current = (id: string) => redirects.get(id) ?? id;
  for (const id of redirects.values()) survivors.add(id);
  await persons.load(survivors);

  const personRecords = new Map<string, Row[]>();
  const nameInFile = new Map<string, string>();
  const personMedia: Owner[] = [];
  for await (const batch of data.batches("persons")) {
    await persons.load(batch.map((p) => p.id));
    for (const p of batch) {
      const id = current(p.id);
      if (p.media.length) personMedia.push({ ownerId: id, media: p.media, fixed: survivors.has(id) });
      if (redirects.has(p.id)) nameInFile.set(p.id, personName(p));
      else plan.persons[persons.stored(id) ? "update" : "create"]++;
      if (survivors.has(id)) {
        push(personRecords, id, p);
        continue;
      }
      const existing = persons.get(id);
      assertStillThere(persons, id, existing);
      // „Verstorben“ nimmt ein Import nie zurück.
      if (existing) persons.patch(id, { ...columns(SPEC.person, p, existing), ...(p.deceased ? { deceased: true } : {}) });
      else persons.create(id, { ...columns(SPEC.person, p, null), deceased: p.deceased ?? false });
    }
    await persons.flush();
  }
  for (const id of survivors) {
    const records = personRecords.get(id) ?? [];
    const row = persons.get(id);
    assertStillThere(persons, id, row);
    const existing = row!;
    const { patch, filled, kept } = fillEmpty(SPEC.person, existing, records);
    const dead = (r: Row) => isRecordedDeceased(r as DeathFacts);
    if (records.some(dead) && !dead({ ...existing, ...patch })) {
      patch.deceased = true;
      filled.push(FIELD_LABEL.deceased);
    }
    persons.patch(id, patch);
    plan.merged.push({
      into: { id, name: personName(existing) },
      from: [...redirects].filter(([, to]) => to === id).map(([from]) => ({ id: from, name: nameInFile.get(from) ?? null })),
      filled,
      kept,
    });
  }
  await persons.finish();

  // --- Beziehungen ---
  // Der ganze Bestand (für die Regeln), aber nur Verweise; ganze Zeilen je Teil der Datei.
  const edgeColumns = { id: true, type: true, subtype: true, fromPersonId: true, toPersonId: true } as const;
  const relationships: Table = new Table(
    (where) => prisma.relationship.findMany({ where }),
    (id, row) => data.repeated.relationships.has(id) || usedByOther(id, row),
    Object.keys(edgeColumns),
    out("relationships"),
  );
  const storedRelationships = await prisma.relationship.findMany({ select: edgeColumns });
  relationships.note(storedRelationships);
  const storedEdges = storedRelationships.map(ruleEdge);
  // Partnerschaften kanonisch (fromId < toId) wie die API — sonst umginge eine
  // umgekehrt gespeicherte Ehe die Eindeutigkeitsprüfung.
  const ends = (type: RelType, from: string, to: string): [string, string] => (type === "PARTNER_OF" && from > to ? [to, from] : [from, to]);
  const keyOf = (type: unknown, from: unknown, to: unknown) => `${type}|${from}|${to}`;
  const relByKey = new Map<string, string>();
  const bioParents = new Map<string, number>();
  const countBio = (r: Row) => {
    if (r.type === "PARENT_OF" && r.subtype === "BIOLOGICAL") bioParents.set(r.toPersonId as string, (bioParents.get(r.toPersonId as string) ?? 0) + 1);
  };
  for (const r of storedRelationships) {
    relByKey.set(keyOf(r.type, r.fromPersonId, r.toPersonId), r.id);
    countBio(r);
  }
  const relInfo = data.relationships.map((r) => {
    const [from, to] = ends(r.type, current(r.fromPersonId), current(r.toPersonId));
    return { id: r.id, from, to, moved: redirects.has(r.fromPersonId) || redirects.has(r.toPersonId), key: keyOf(r.type, from, to) };
  });
  // Mehrere Beziehungen der Datei sind durch das Zusammenführen eine geworden.
  const idByKey = new Map<string, string>();
  const sharedKeys = new Set<string>();
  for (const { id, key } of relInfo) {
    const first = idByKey.get(key);
    if (first === undefined) idByKey.set(key, id);
    else if (first !== id) sharedKeys.add(key);
  }
  const collapsed = new Set(relInfo.filter((x) => x.moved && sharedKeys.has(x.key)).map((x) => x.key));
  /** Nennt die Datei diese Beziehung (auch) unter einer anderen Kennung? Dann kommt die Zeile womöglich noch einmal dran. */
  const usedByOther = (id: string, row: Row) => {
    const key = keyOf(row.type, row.fromPersonId, row.toPersonId);
    return sharedKeys.has(key) || (idByKey.get(key) ?? id) !== id;
  };

  /** Kennung in der Datei → heutige Beziehung. */
  const relAlias = new Map<string, string>();
  const relRecords = new Map<string, Row[]>();
  const relationshipMedia: WithMedia<PrimaryMedia>[] = [];
  let position = 0;
  for await (const batch of data.batches("relationships")) {
    await relationships.load(batch.map((r) => r.id));
    for (const r of batch) {
      const { from, to, moved, key } = relInfo[position++];
      if (r.media.length) relationshipMedia.push({ id: r.id, media: r.media });
      if (!persons.has(from) || !persons.has(to)) {
        warnings.push(`Beziehung ${r.id} verweist auf unbekannte Personen und wird übersprungen.`);
        continue;
      }
      if (moved && from === to) {
        warnings.push(`Beziehung ${r.id} wird übersprungen: Beide Personen sind inzwischen zusammengeführt.`);
        continue;
      }
      const existing = relationships.get(r.id);
      assertStillThere(relationships, r.id, existing);
      const invalid = invalidRelationship(r.type, r.subtype ?? ((existing?.subtype as string | undefined) || "BIOLOGICAL"), from, to);
      if (invalid) {
        warnings.push(`Beziehung ${r.id} wird übersprungen: ${invalid}`);
        continue;
      }
      if (!existing) {
        const same = relByKey.get(key);
        if (same && !(moved || collapsed.has(key) || survivors.has(from) || survivors.has(to))) {
          warnings.push(`Beziehung ${r.id} übersprungen: bereits vorhanden.`);
          continue;
        }
        if (same) {
          plan.relationships.update++;
          relAlias.set(r.id, same);
          push(relRecords, same, r);
          continue;
        }
        const row = { ...columns(SPEC.relationship, r, null), type: r.type, fromPersonId: from, toPersonId: to };
        if (moved && r.type === "PARENT_OF" && (row as Row).subtype === "BIOLOGICAL" && (bioParents.get(to) ?? 0) >= MAX_BIOLOGICAL_PARENTS) {
          warnings.push(`Beziehung ${r.id} wird übersprungen: Nach dem Zusammenführen hätte das Kind mehr als ${MAX_BIOLOGICAL_PARENTS} leibliche Elternteile.`);
          continue;
        }
        plan.relationships.create++;
        relationships.create(r.id, row);
        relByKey.set(key, r.id);
        countBio(row);
        continue;
      }
      // Die verknüpften Personen und der Typ bleiben beim Aktualisieren fest.
      plan.relationships[relationships.stored(r.id) ? "update" : "create"]++;
      if (collapsed.has(key)) push(relRecords, r.id, r);
      else relationships.patch(r.id, columns(SPEC.relationship, r, existing));
    }
    await relationships.flush();
  }
  await relationships.load(relRecords.keys());
  for (const [id, records] of relRecords) {
    const row = relationships.get(id);
    assertStillThere(relationships, id, row);
    const { patch, kept } = fillEmpty(SPEC.relationship, row!, records);
    relationships.patch(id, patch);
    if (kept.length) warnings.push(`Beziehung ${id} ist inzwischen zusammengeführt — abweichende Angaben bleiben, wie sie sind: ${kept.join(", ")}.`);
  }
  await relationships.finish();
  // Dieselben Regeln wie in der App, am Ergebnis aller Einträge der Datei
  // (die Ausführung prüft unter der Sperre noch einmal: assertStillValid).
  await checkRelationshipRules(storedEdges, newEdges(relationships), new Map(relationships.subtypes), (id, message) => {
    if (relationships.stored(id)) {
      relationships.keepSubtype(id, storedEdges.find((e) => e.id === id)!.subtype);
      warnings.push(`Beziehung ${id}: Die Art bleibt, wie sie ist — sonst: ${message}.`);
      return;
    }
    relationships.drop(id);
    relRecords.delete(id);
    plan.relationships.create--;
    warnings.push(`Beziehung ${id} wird übersprungen: ${message}.`);
  });
  const mergedRels = new Set(relRecords.keys());
  const relOf = (id: string) => {
    const now = relAlias.get(id) ?? id;
    return relationships.has(now) ? now : null;
  };
  const relTypeOf = (id: string | null | undefined) => {
    const now = id ? relOf(id) : null;
    return now ? (relationships.brief(now)!.type as RelType) : undefined;
  };
  /** Heutiger Träger; `known` = vorhanden, `merged` = an einem zusammengeführten Eintrag. */
  const ownerOf = (x: { personId?: string | null; relationshipId?: string | null }) => {
    const personId = x.personId ? current(x.personId) : null;
    const relationshipId = x.relationshipId ? relOf(x.relationshipId) : null;
    return {
      personId,
      relationshipId,
      known: (!x.personId || persons.has(personId!)) && (!x.relationshipId || relationshipId !== null),
      merged: Boolean((personId && survivors.has(personId)) || (relationshipId && mergedRels.has(relationshipId))),
    };
  };
  const mergedOwners = { personId: survivors, relationshipId: mergedRels };
  const ownerKey = (r: Row) => `${r.personId ?? ""}|${r.relationshipId ?? ""}`;

  // --- Bilder ---
  const mediaIds = new Set((await prisma.mediaAsset.findMany({ select: { id: true } })).map((m) => m.id));
  /** Bilder, die die Datei beschreibt und die es (danach) gibt. */
  const listed = new Set<string>();
  for (const m of data.media) {
    if (mediaIds.has(m.id)) {
      plan.media.skip++;
      listed.add(m.id);
    } else if (!data.hasFile(m.fileName)) plan.media.withoutFile++;
    else {
      plan.media.create++;
      if (!stored || stored.has(m.id)) listed.add(m.id);
    }
  }
  for (const id of listed) mediaIds.add(id);

  // --- Quellen ---
  const sources = new Table((where) => prisma.source.findMany({ where }), repeated("sources"), [], out("sources"));
  const sourceMedia: WithMedia<SortedMedia>[] = [];
  for await (const batch of data.batches("sources")) {
    await sources.load(batch.map((s) => s.id));
    for (const s of batch) {
      if (s.media.length) sourceMedia.push({ id: s.id, media: s.media });
      const existing = sources.get(s.id);
      plan.sources[sources.stored(s.id) ? "update" : "create"]++;
      const row: Row = { ...columns(SPEC.source, s, existing), ...urlColumn(s, existing) };
      // Kein Verweis oder einer auf ein Bild, das es hier nicht gibt, leert den vorhandenen nicht.
      if (s.mediaId && mediaIds.has(s.mediaId)) row.mediaId = s.mediaId;
      if (existing) sources.patch(s.id, row);
      else sources.create(s.id, { mediaId: null, ...row, createdById: scope.userId });
    }
    await sources.flush();
  }
  await sources.finish();
  // Auch Quellen (und unten Ereignisse), auf die die Datei nur verweist.
  const referring = ["citations", "externalIds", "rawRecords"] as const;
  const onlyReferred = (col: "sourceId" | "eventId", names: readonly SpooledSection[], table: Table) => new Set(names.flatMap((n) => [...data.refs[col][n]]).filter((id) => !table.has(id)));
  sources.note(await inChunks(onlyReferred("sourceId", referring, sources), (ids) => prisma.source.findMany({ where: { id: { in: ids } }, select: { id: true } })));

  // --- Ereignisse ---
  const atMerged = (r: Row) => survivors.has(r.personId as string) || mergedRels.has(r.relationshipId as string);
  const eventColumns = { id: true, personId: true, relationshipId: true } as const;
  const events = new Table((where) => prisma.event.findMany({ where }), (id, row) => data.repeated.events.has(id) || atMerged(row), Object.keys(eventColumns), out("events"));
  await events.loadOwned(mergedOwners);
  const eventAlias = new Map<string, string>();
  const eventMedia: WithMedia<SortedMedia>[] = [];
  const missingEvents: { id: string; row: Row }[] = [];
  for await (const batch of data.batches("events")) {
    await events.load(batch.map((e) => e.id));
    for (const e of batch) {
      if (e.media.length) eventMedia.push({ id: e.id, media: e.media });
      const existing = events.get(e.id);
      const row = columns(SPEC.event, e, existing);
      const invalid = invalidEvent(e, { ...existing, ...row }, relTypeOf(e.relationshipId));
      if (invalid) {
        warnings.push(`Ereignis ${e.id} wird übersprungen: ${invalid}`);
        continue;
      }
      const owner = ownerOf(e);
      if (!owner.known) {
        warnings.push(`Ereignis ${e.id} verweist auf eine unbekannte Person oder Beziehung und wird übersprungen.`);
        continue;
      }
      if (existing) {
        // Der Träger bleibt beim Aktualisieren fest.
        plan.events[events.stored(e.id) ? "update" : "create"]++;
        events.patch(e.id, row);
        eventAlias.set(e.id, e.id);
      } else if (owner.merged) missingEvents.push({ id: e.id, row: { ...row, personId: owner.personId, relationshipId: owner.relationshipId } });
      else {
        plan.events.create++;
        events.create(e.id, { ...row, personId: owner.personId, relationshipId: owner.relationshipId });
        eventAlias.set(e.id, e.id);
      }
    }
    await events.flush();
  }
  if (missingEvents.length) {
    // Beim Zusammenführen mit einem gleichen Ereignis zusammengefallen? Dann dieses verwenden.
    const byOwner = new Map<string, Row[]>();
    for (const [, r] of events.loaded()) if (atMerged(r)) push(byOwner, ownerKey(r), r);
    const placeRef = await placeRefsFor([...byOwner.values()].flat().concat(missingEvents.map((m) => m.row)).map((r) => r.place as string | null), { exportForms: true });
    for (const { id, row } of missingEvents) {
      const same = byOwner.get(ownerKey(row))?.find((x) => compareEvents(x as EventLike, row as EventLike, placeRef) === "same");
      if (same) {
        plan.events.update++;
        eventAlias.set(id, same.id as string);
        continue;
      }
      if (events.has(id)) continue; // dieselbe Kennung zweimal in der Datei
      plan.events.create++;
      events.create(id, row);
      eventAlias.set(id, id);
      push(byOwner, ownerKey(row), events.get(id)!);
    }
  }
  await events.finish();
  events.note(await inChunks(onlyReferred("eventId", referring, events), (ids) => prisma.event.findMany({ where: { id: { in: ids } }, select: eventColumns })));
  const eventOf = (id: string) => eventAlias.get(id) ?? (events.has(id) ? id : null);

  // --- Weitere Namen ---
  const personNames = new Table((where) => prisma.personName.findMany({ where }), repeated("personNames"), [], out("personNames"));
  const nameKeyOf = (r: Row) => `${r.personId}|${personNameKey(r)}`;
  const namesByKey = new Map<string, string>();
  const nameIdsByKey = new Map<string, Set<string>>();
  if (survivors.size) {
    await personNames.loadOwned({ personId: survivors });
    for (const [id, r] of personNames.loaded()) namesByKey.set(nameKeyOf(r), id);
    for await (const batch of data.batches("personNames")) {
      for (const n of batch) {
        const personId = current(n.personId);
        if (!survivors.has(personId)) continue;
        const key = nameKeyOf({ ...columns(SPEC.personName, n, null), personId });
        nameIdsByKey.set(key, (nameIdsByKey.get(key) ?? new Set()).add(n.id));
      }
    }
  }
  for await (const batch of data.batches("personNames")) {
    await personNames.load(batch.map((n) => n.id));
    for (const n of batch) {
      const personId = current(n.personId);
      if (!persons.has(personId)) {
        warnings.push(`Name ${n.id} verweist auf eine unbekannte Person und wird übersprungen.`);
        continue;
      }
      const existing = personNames.get(n.id);
      const row: Row = { ...columns(SPEC.personName, n, null), personId };
      const key = survivors.has(personId) ? nameKeyOf(row) : null;
      if (existing) {
        plan.personNames[personNames.stored(n.id) ? "update" : "create"]++;
        // Mit einer gleichen Variante zusammengefallen: Notizen beider stehen schon dort.
        if (!key || nameIdsByKey.get(key)!.size === 1) personNames.patch(n.id, columns(SPEC.personName, n, existing));
      } else if (key && namesByKey.has(key)) plan.personNames.update++;
      else {
        plan.personNames.create++;
        personNames.create(n.id, row);
        if (key) namesByKey.set(key, n.id);
      }
    }
    await personNames.flush();
  }
  await personNames.finish();

  // --- Belege ---
  const citations = new Table((where) => prisma.citation.findMany({ where }), (id, row) => data.repeated.citations.has(id) || atMerged(row), [], out("citations"));
  const citationAlias = new Map<string, string>();
  const citationMedia: WithMedia<SortedMedia>[] = [];
  const missingCitations: { id: string; row: Row }[] = [];
  /** Alle geladenen und neuen Belege in ihrem Endstand — nur nach Zusammenführungen gebraucht. */
  const citationsByKey = new Map<string, string>();
  if (survivors.size) citations.onForget = (id, row) => void citationsByKey.set(citationHash(row), id);
  await citations.loadOwned(mergedOwners);
  for await (const batch of data.batches("citations")) {
    await citations.load(batch.map((c) => c.id));
    for (const c of batch) {
      if (c.media.length) citationMedia.push({ id: c.id, media: c.media });
      const existing = citations.get(c.id);
      const row: Row = { ...columns(SPEC.citation, c, existing), ...urlColumn(c, existing) };
      const invalid = invalidCitation(c, (row.fact ?? existing?.fact) as string, relTypeOf(c.relationshipId));
      if (invalid) {
        warnings.push(`Beleg ${c.id} wird übersprungen: ${invalid}`);
        continue;
      }
      const owner = ownerOf(c);
      const eventId = c.eventId ? eventOf(c.eventId) : null;
      if (!sources.has(c.sourceId) || !owner.known || (c.eventId && !eventId)) {
        warnings.push(`Beleg ${c.id} verweist auf eine unbekannte Quelle, Person oder Beziehung und wird übersprungen.`);
        continue;
      }
      if (existing) {
        plan.citations[citations.stored(c.id) ? "update" : "create"]++;
        citations.patch(c.id, row);
        citationAlias.set(c.id, c.id);
        continue;
      }
      // Ein Ereignisbeleg trägt den Träger des Ereignisses — so wie die API ihn anlegt.
      const event = eventId ? events.brief(eventId)! : null;
      const full: Row = {
        ...row,
        sourceId: c.sourceId,
        personId: event ? event.personId : owner.personId,
        relationshipId: event ? event.relationshipId : owner.relationshipId,
        eventId,
      };
      if (owner.merged) missingCitations.push({ id: c.id, row: full });
      else {
        plan.citations.create++;
        citations.create(c.id, full);
        citationAlias.set(c.id, c.id);
      }
    }
    await citations.flush();
  }
  // Die gehaltenen Zeilen (zusammengeführt, mehrfach in der Datei) zählen auch.
  if (missingCitations.length) for (const [id, row] of citations.loaded()) citationsByKey.set(citationHash(row), id);
  for (const { id, row } of missingCitations) {
    const key = citationHash(row);
    const same = citationsByKey.get(key);
    if (same) plan.citations.update++;
    else {
      plan.citations.create++;
      citations.create(id, row);
      citationsByKey.set(key, id);
    }
    citationAlias.set(id, same ?? id);
  }
  await citations.finish();

  // --- Fremdkennungen und Rohdaten: nur mit genau einem vorhandenen Träger ---
  const refsOf = (x: { personId?: string | null; relationshipId?: string | null; eventId?: string | null; sourceId?: string | null; mediaId?: string | null }) => {
    const owner = ownerOf(x);
    const eventId = x.eventId ? eventOf(x.eventId) : null;
    const given = [x.personId, x.relationshipId, x.eventId, x.sourceId, x.mediaId].filter(Boolean).length;
    const ok = owner.known && (!x.eventId || eventId) && (!x.sourceId || sources.has(x.sourceId)) && (!x.mediaId || mediaIds.has(x.mediaId));
    return given === 1 && ok
      ? { personId: owner.personId, relationshipId: owner.relationshipId, eventId, sourceId: x.sourceId ?? null, mediaId: x.mediaId ?? null }
      : null;
  };
  const mergedEvents = new Set([...eventAlias.values()].filter((id) => atMerged(events.brief(id)!)));
  const externalIds = new Table((where) => prisma.externalId.findMany({ where }), repeated("externalIds"), [], out("externalIds"));
  await externalIds.loadOwned({ ...mergedOwners, eventId: mergedEvents });
  const externalKey = (r: Row) => JSON.stringify([r.system, r.value, r.personId, r.relationshipId, r.eventId]);
  /** Kennungen an zusammengeführten Einträgen. */
  const externalKeys = new Set([...externalIds.loaded()].map(([, r]) => externalKey(r)));
  for await (const batch of data.batches("externalIds")) {
    await externalIds.load(batch.map((x) => x.id));
    for (const x of batch) {
      const refs = refsOf(x);
      if (!refs) {
        warnings.push(`Fremdkennung ${x.id} übersprungen: Bezug fehlt.`);
        continue;
      }
      const existing = externalIds.get(x.id);
      const row = { system: x.system, value: blank(x.value) ? ((existing?.value as string | undefined) ?? x.value) : x.value, ...refs };
      const merged = survivors.has(refs.personId ?? "") || mergedRels.has(refs.relationshipId ?? "") || mergedEvents.has(refs.eventId ?? "");
      if (existing) {
        plan.externalIds[externalIds.stored(x.id) ? "update" : "create"]++;
        externalIds.patch(x.id, row);
      } else if (merged && externalKeys.has(externalKey(row))) plan.externalIds.update++;
      else {
        plan.externalIds.create++;
        externalIds.create(x.id, row);
        if (merged) externalKeys.add(externalKey(row));
      }
    }
    await externalIds.flush();
  }
  await externalIds.finish();

  const rawRecords = new Table((where) => prisma.importRawRecord.findMany({ where }), repeated("rawRecords"), [], out("rawRecords"));
  const now = new Date();
  for await (const batch of data.batches("rawRecords")) {
    await rawRecords.load(batch.map((r) => r.id));
    for (const r of batch) {
      const refs = refsOf({ personId: r.personId, relationshipId: r.relationshipId, sourceId: r.sourceId });
      if (!refs) {
        warnings.push(`Rohdaten ${r.id} übersprungen: Bezug fehlt.`);
        continue;
      }
      const existing = rawRecords.get(r.id);
      const row: Row = { recordType: r.recordType, personId: refs.personId, relationshipId: refs.relationshipId, sourceId: refs.sourceId };
      for (const f of ["xref", "reason"] as const) if (!existing || !blank(r[f])) row[f] = r[f] ?? null;
      // „Überholt“ setzt ein Import, nimmt es aber nie zurück (wie „verstorben“).
      if (!existing) row.supersededAt = r.superseded ? now : null;
      else if (r.superseded && !existing.supersededAt) row.supersededAt = now;
      if (!existing || !(blank(r.content) || sameValue(existing.content, r.content))) {
        row.content = r.content ?? null;
        row.sizeBytes = Buffer.byteLength(JSON.stringify(row.content), "utf8");
      }
      plan.rawRecords[rawRecords.stored(r.id) ? "update" : "create"]++;
      if (existing) rawRecords.patch(r.id, row);
      else rawRecords.create(r.id, row);
    }
    await rawRecords.flush();
  }
  await rawRecords.finish();

  // --- Bildzuordnungen (ergänzend; vorhandene bleiben) ---
  const personLinks = await primaryLinks(
    personMedia,
    listed,
    async (ids) => (await prisma.personMedia.findMany({ where: { personId: { in: ids } } })).map((l) => ({ ownerId: l.personId, mediaId: l.mediaId, isPrimary: l.isPrimary })),
  );
  const relationshipLinks = await primaryLinks(
    relationshipMedia.flatMap((r) => {
      const id = relOf(r.id);
      return id ? [{ ownerId: id, media: r.media, fixed: mergedRels.has(id) }] : [];
    }),
    listed,
    async (ids) =>
      (await prisma.relationshipMedia.findMany({ where: { relationshipId: { in: ids } } })).map((l) => ({ ownerId: l.relationshipId, mediaId: l.mediaId, isPrimary: l.isPrimary })),
  );
  const sorted = (rows: WithMedia<SortedMedia>[], target: (id: string) => string | null | undefined): SortedLink[] =>
    rows.flatMap((r) => {
      const ownerId = target(r.id);
      return ownerId ? r.media.filter((m) => mediaIds.has(m.mediaId)).map((m) => ({ ownerId, mediaId: m.mediaId, sortOrder: m.sortOrder })) : [];
    });

  // --- Ortszuordnungen (ab Version 5): nur für Texte ohne vorhandene Zuordnung —
  // was hier schon zugeordnet ist (automatisch, KI, von Hand), bleibt.
  const placeKeys = new Set((await inChunks(data.places.map((p) => placeKey(p.text)).filter(Boolean), (keys) => prisma.place.findMany({ where: { key: { in: keys } }, select: { key: true } }))).map((p) => p.key));
  const places: Row[] = [];
  for (const p of data.places) {
    const key = placeKey(p.text);
    if (!key || placeKeys.has(key)) continue;
    placeKeys.add(key);
    places.push({
      key,
      text: p.text.trim(),
      source: p.source,
      unresolvable: p.unresolvable,
      precision: p.precision ?? null,
      latitude: p.latitude ?? null,
      longitude: p.longitude ?? null,
      label: p.label ?? null,
      countryCode: p.countryCode ?? null,
      gazetteerId: p.gazetteerId ?? null,
      note: p.note ?? null,
      uncertain: p.uncertain ?? false,
    });
  }

  const tables: Tables = { persons, relationships, sources, events, personNames, citations, externalIds, rawRecords };
  if (plan.media.withoutFile > 0) {
    const n = plan.media.withoutFile;
    warnings.push(
      `${plural(n, "Bild ist", "Bilder sind")} nur als Verweis enthalten — ohne Bilddatei im Archiv ${n === 1 ? "kann es" : "können sie"} nicht angelegt werden.`,
    );
  }

  return {
    plan,
    tables,
    links: {
      persons: personLinks,
      relationships: relationshipLinks,
      sources: sorted(sourceMedia, (id) => id),
      events: sorted(eventMedia, (id) => eventAlias.get(id)),
      citations: sorted(citationMedia, (id) => citationAlias.get(id)),
    },
    places,
    personIds: [...new Set([...[...data.refs.personId.persons].map(current), ...survivors])],
  };
}

/**
 * Bilder an Personen bzw. Beziehungen. `fixed` (zusammengeführt): nur
 * Fehlendes ergänzen, das vorhandene Porträt bleibt.
 */
async function primaryLinks(
  owners: Owner[],
  available: Set<string>,
  load: (ids: string[]) => Promise<PrimaryLink[]>,
): Promise<{ create: PrimaryLink[]; update: PrimaryLink[] }> {
  const key = (ownerId: string, mediaId: string) => `${ownerId}|${mediaId}`;
  const existing = await inChunks(owners.map((o) => o.ownerId), load);
  const have = new Map(existing.map((l) => [key(l.ownerId, l.mediaId), l]));
  const withPrimary = new Set(existing.filter((l) => l.isPrimary).map((l) => l.ownerId));
  const create = new Map<string, PrimaryLink>();
  const update = new Map<string, PrimaryLink>();
  for (const { ownerId, media, fixed } of owners) {
    for (const m of media) {
      if (!available.has(m.mediaId)) continue;
      const k = key(ownerId, m.mediaId);
      const old = have.get(k);
      if (!old) {
        const isPrimary = Boolean(m.isPrimary) && !(fixed && withPrimary.has(ownerId));
        const link = { ownerId, mediaId: m.mediaId, isPrimary };
        if (isPrimary) withPrimary.add(ownerId);
        create.set(k, link);
        have.set(k, link);
      } else if (!fixed && !create.has(k) && m.isPrimary !== undefined && m.isPrimary !== old.isPrimary) update.set(k, { ...old, isPrimary: m.isPrimary });
    }
  }
  return { create: [...create.values()], update: [...update.values()] };
}

// ---------------------------------------------------------------------------
// Vorschau und Ausführung
// ---------------------------------------------------------------------------

function assertAdmin(scope: Scope): void {
  if (!scope.isAdmin) throw forbiddenError("Daten einspielen");
}

/** Was der Import täte — schreibt nichts. `file`: Pfad der hochgeladenen Datei. */
export async function previewExchangeImport(scope: Scope, file: string): Promise<ExchangeImportPlan> {
  assertAdmin(scope);
  const upload = await openExchangeFile(file);
  try {
    return (await evaluate(scope, upload)).plan;
  } finally {
    await upload.close();
  }
}

/**
 * Zeitgrenze der einen Transaktion, wie beim GEDCOM-Import. Gemessen: 96 000
 * Personen mit allem Zubehör in gut vier Minuten, samt Lesen und Auswerten
 * (docs/komponenten/dienste.md).
 */
const TX_OPTIONS = { timeout: 10 * 60_000, maxWait: 30_000 };
const WRITE_CHUNK = 500;

/**
 * Führt den Import aus: alles in einer Transaktion samt Protokoll, sonst
 * nichts. Der Suchindex wartet so lange (lib/search/hold.ts).
 */
export async function applyExchangeImport(scope: Scope, file: string, fileName: string): Promise<ExchangeImportPlan> {
  assertAdmin(scope);
  return withSearchHold(async () => {
    const upload = await openExchangeFile(file);
    try {
      return await run(scope, upload, fileName);
    } finally {
      await upload.close();
    }
  });
}

async function run(scope: Scope, upload: ExchangeUpload, fileName: string): Promise<ExchangeImportPlan> {
  nameChangeSet(scope, `Daten eingespielt („${fileName || "Datei"}“)`, "IMPORT");

  // Bilder zuerst und außerhalb der Transaktion: Das Umrechnen dauert und
  // braucht keine Datenbank. Bricht der Import ab, werden die Dateien entfernt.
  const stored = new Map<string, StoredImage>();
  const unreadable: string[] = [];
  try {
    const { media } = upload;
    const known = new Set((await inChunks(media.map((m) => m.id), (ids) => prisma.mediaAsset.findMany({ where: { id: { in: ids } }, select: { id: true } }))).map((m) => m.id));
    for (const m of media) {
      if (!upload.hasFile(m.fileName) || known.has(m.id) || stored.has(m.id)) continue;
      // Ein Bild nach dem anderen: Nie liegt mehr als eins im Speicher.
      const content = await upload.readFile(m.fileName);
      try {
        if (!content) throw new Error("fehlt, beschädigt oder zu groß");
        stored.set(m.id, await processAndStoreImage(content, { checkFormat: false }));
      } catch {
        unreadable.push(`Bild ${m.fileName} übersprungen: nicht lesbar.`);
      }
    }

    const evaluation = await evaluate(scope, upload, stored);
    evaluation.plan.warnings.push(...unreadable);
    await prisma.$transaction((tx) => write(tx, scope, upload.media, evaluation, stored), TX_OPTIONS);
    // Neue Ortstexte im Hintergrund zuordnen (alle offenen).
    void queuePlaceAutoAssign(scope);
    return evaluation.plan;
  } catch (err) {
    for (const s of stored.values()) for (const key of [s.storageKey, s.thumbnailKey]) await deleteObject(key).catch(() => {});
    // Zwischen Auswertung und Sperre geändert: Die Meldung nennt den Grund selbst.
    if (err instanceof ServiceError) throw err;
    console.error("[json-import] abgebrochen, nichts geändert:", err);
    throw conflictError("Der Import ist abgebrochen — es wurde nichts geändert. Details stehen im Server-Log.");
  }
}

/**
 * Die Auswertung lief vor der Sperre. Unter ihr am heutigen Stand prüfen, dass
 * sie noch gilt: Die Personen der Datei gibt es noch, und die geplanten
 * Beziehungen verletzen keine Regel (was schon vorher nicht ging, hat
 * `evaluate` ausgelassen). Sonst abbrechen — eine neue Auswertung schriebe
 * etwas anderes, als die Vorschau gezeigt hat.
 */
async function assertStillValid(tx: Prisma.TransactionClient, { persons, relationships }: Tables): Promise<void> {
  const known = persons.storedIds();
  for (let i = 0; i < known.length; i += CHUNK) {
    const part = known.slice(i, i + CHUNK);
    if ((await tx.person.count({ where: { id: { in: part } } })) !== part.length) {
      throw conflictError(`Eine Person, die auch in der Datei steht, wurde gerade zusammengeführt oder gelöscht. ${AGAIN}`);
    }
  }
  const created = newEdges(relationships);
  const changed = relationships.subtypes;
  if (!created.length && !changed.size) return;
  const problems: string[] = [];
  await checkRelationshipRules(await loadRuleEdges(tx), created, changed, (_id, message) => problems.push(message));
  if (problems.length) throw conflictError(`Während der Import vorbereitet wurde, hat jemand Beziehungen geändert, die nicht dazu passen (${problems[0]}). ${AGAIN}`);
}

type Delegate = { createMany(args: { data: never[]; skipDuplicates?: boolean }): Promise<unknown> };

/** Modelle, deren `updatedAt` Prisma sonst selbst setzt. */
const WITH_UPDATED_AT: Prisma.ModelName[] = ["Person", "Source", "Event"];

/**
 * Änderungen gebündelt schreiben: je Satz gleicher Spalten eine Anweisung für
 * viele Zeilen. Einzeln bräuchte eine große Datei ein Vielfaches der Zeit und
 * käme der Zeitgrenze der Transaktion nahe. Tabellen- und Spaltennamen stammen
 * aus dem Code (SPEC), nie aus der Datei; die Werte gehen als Parameter. Fehlt
 * eine Zeile inzwischen, bricht der Import ab.
 */
async function updateRows(tx: Prisma.TransactionClient, model: Prisma.ModelName, table: Table): Promise<void> {
  const now = new Date();
  const name = (v: string) => Prisma.raw(`"${v}"`);
  const groups = new Map<string, Row[]>();
  let waiting = 0;
  const run = async (cols: string, rows: Row[]) => {
    const set = cols.split(",").map((c) => Prisma.sql`${name(c)} = v.${name(c)}`);
    const count = await tx.$executeRaw`
        UPDATE ${name(model)} t SET ${Prisma.join(set)}
        FROM jsonb_populate_recordset(NULL::${name(model)}, ${JSON.stringify(rows)}::jsonb) v
        WHERE t."id" = v."id"`;
    if (count !== rows.length) throw new Error(`${model}: ${rows.length - count} Einträge gibt es nicht mehr.`);
    waiting -= rows.length;
    groups.delete(cols);
  };
  for await (const part of table.changes()) {
    for (const { id, patch } of part) {
      const row = WITH_UPDATED_AT.includes(model) ? { ...patch, updatedAt: now } : patch;
      const cols = Object.keys(row).sort().join(",");
      push(groups, cols, { id, ...row });
      waiting++;
      if (groups.get(cols)!.length >= WRITE_CHUNK) await run(cols, groups.get(cols)!);
    }
    // Viele verschiedene Spaltensätze: nicht alles bis zum Schluss sammeln.
    if (waiting >= 10 * WRITE_CHUNK) for (const [cols, rows] of [...groups]) await run(cols, rows);
  }
  for (const [cols, rows] of [...groups]) await run(cols, rows);
}

async function write(tx: Prisma.TransactionClient, scope: Scope, files: ExchangeFile["media"], ev: Evaluation, stored: Map<string, StoredImage>): Promise<void> {
  const insert = async (delegate: unknown, rows: Row[], skipDuplicates = false) => {
    for (let i = 0; i < rows.length; i += WRITE_CHUNK) await (delegate as Delegate).createMany({ data: rows.slice(i, i + WRITE_CHUNK) as never[], skipDuplicates });
  };
  // Aufsteigende Zeitstempel: Undatiertes behält die Reihenfolge der Datei.
  const base = Date.now();
  const stamped = (rows: Row[]) => rows.map((r, i) => ({ ...r, createdAt: new Date(base - rows.length + i) }));
  const save = async (delegate: unknown, model: Prisma.ModelName, table: Table, map: (r: Row) => Row = (r) => r) => {
    for await (const rows of table.newRows(base)) await insert(delegate, rows.map(map));
    await updateRows(tx, model, table);
  };
  const { tables, links } = ev;
  // Zuerst die Sperre des Beziehungsgraphen (graph-lock.ts), dann alles andere.
  await lockFamilyGraph(tx);
  await assertStillValid(tx, tables);
  await markImportInTx(tx);

  // Reihenfolge nach Abhängigkeit: Personen, Beziehungen, Bilder, dann alles, was darauf zeigt.
  await save(tx.person, "Person", tables.persons);
  await save(tx.relationship, "Relationship", tables.relationships);
  const media = new Map(files.filter((m) => stored.has(m.id)).map((m) => [m.id, m]));
  await insert(
    tx.mediaAsset,
    stamped([...media.values()].map((m) => ({ id: m.id, ...stored.get(m.id)!, fileName: m.fileName, caption: m.caption ?? null, uploadedById: scope.userId }))),
  );

  await insert(tx.personMedia, links.persons.create.map(({ ownerId, ...l }) => ({ personId: ownerId, ...l })));
  for (const l of links.persons.update) {
    await tx.personMedia.update({ where: { personId_mediaId: { personId: l.ownerId, mediaId: l.mediaId } }, data: { isPrimary: l.isPrimary } });
  }
  await insert(tx.relationshipMedia, links.relationships.create.map(({ ownerId, ...l }) => ({ relationshipId: ownerId, ...l })));
  for (const l of links.relationships.update) {
    await tx.relationshipMedia.update({ where: { relationshipId_mediaId: { relationshipId: l.ownerId, mediaId: l.mediaId } }, data: { isPrimary: l.isPrimary } });
  }

  await save(tx.source, "Source", tables.sources);
  await insert(tx.sourceMedia, links.sources.map(({ ownerId, ...l }) => ({ sourceId: ownerId, ...l })), true);
  await save(tx.event, "Event", tables.events);
  await insert(tx.eventMedia, links.events.map(({ ownerId, ...l }) => ({ eventId: ownerId, ...l })), true);
  await save(tx.personName, "PersonName", tables.personNames);
  await save(tx.citation, "Citation", tables.citations);
  await insert(tx.citationMedia, links.citations.map(({ ownerId, ...l }) => ({ citationId: ownerId, ...l })), true);
  await save(tx.externalId, "ExternalId", tables.externalIds);
  await save(tx.importRawRecord, "ImportRawRecord", tables.rawRecords, (r) => (r.content === null ? { ...r, content: Prisma.JsonNull } : r));

  // --- Ortszuordnungen und Protokoll — zuletzt, damit ein Abbruch kein Paket hinterlässt ---
  const places = [];
  for (const p of ev.places) places.push(await tx.place.create({ data: p as Prisma.PlaceUncheckedCreateInput }));
  const audits: Prisma.AuditLogUncheckedCreateInput[] = [];
  for (const created of places) {
    audits.push(
      await auditData(
        {
          ...auditActor(scope),
          action: "CREATE",
          entityType: "Place",
          entityId: created.id,
          diff: { subject: created.text, source: created.source, label: created.label, latitude: created.latitude, longitude: created.longitude },
        },
        tx,
      ),
    );
  }
  audits.push(
    await auditData(
      {
        ...auditActor(scope),
        action: "CREATE",
        // Bis zum Changelog „Person“/„import“; der Lauf ist keine Person.
        entityType: "ImportBatch",
        entityId: "exchange",
        // Im Protokoll ohne Namen: nur Kennungen der Zusammengeführten.
        diff: { exchange: true, ...ev.plan, merged: ev.plan.merged.map((m) => ({ ...m, into: m.into.id, from: m.from.map((f) => f.id) })) },
        // Für den Verlauf der Personen: alle Personen der Datei (eingespielt
        // oder aktualisiert), samt ihren Familien.
        personIds: ev.personIds,
      },
      tx,
    ),
  );
  await insert(tx.auditLog, audits as unknown as Row[]);
}
