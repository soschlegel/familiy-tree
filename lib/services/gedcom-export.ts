import { prisma } from "../prisma";
import type { Scope } from "../scope";
import { textBytes } from "../download";
import {
  applyPartnership,
  encodeUtf8,
  familiesFromRelationshipsPaced,
  formatGedcomDate,
  parseGedcomDate,
  gedcomRecordWriter,
  type GedcomCitation,
  type GedcomDate,
  type GedcomDatePoint,
  type GedcomEvent,
  type GedcomEventType,
  type GedcomExtension,
  type GedcomFamily,
  type GedcomMediaLink,
  type GedcomName,
  type GedcomNode,
  type GedcomNoteRef,
  type GedcomOutline,
  type GedcomPartnerStatus,
  type GedcomPerson,
  type GedcomPrivacy,
  type GedcomRepository,
  type GedcomSource,
  type GedcomChildKind,
} from "../gedcom";
import {
  RAW_FORMAT,
  RAW_TYPES,
  UNKNOWN_GIVEN_NAME,
  indexOriginalFamily,
  indexOriginalPerson,
  resolveNames,
  type OriginalIndex,
} from "../gedcom-import/mapping";
import type { EventTypeName } from "../events";
import { groupBy } from "../group-by";
import { IN_CHUNK, inChunks } from "../in-chunks";
import { pace } from "../pace";
import { atOwners, batches, exportLoaders, mediaFilesOf, planExport } from "./exchange-export";
import { exportArchive } from "./export-archive";
import { gedcomPlaceResolver } from "./place-export";
import { selectionFileSuffix, type AnyExportSelection } from "../export-selection";
import { REJECTED_RAW_SUFFIX } from "./import-apply";

/**
 * GEDCOM-Export (5.5.1, UTF-8) aus dem sichtbaren Bestand — dieselbe Grenze
 * wie der JSON/ZIP-Export (planExport): unsichtbare Personen fehlen, Beziehungen
 * zu ihnen ebenso. Die App-Werte sind maßgeblich; aus dem beim Import
 * aufbewahrten Originaldatensatz (Rohdaten) kommt zurück, was die App nicht
 * abbildet — fremde Tags (z.B. MyHeritage `_UPD`, `_PHOTO_RIN`),
 * Koordinaten, strukturierte Anschriften, Fotoverweise, Privatsphäre-Angaben,
 * genaue QUAY-Werte. Verweise in solchen Rohdaten auf nicht exportierte
 * Datensätze werden entfernt (sonst zeigten sie ins Leere bzw. verrieten sie).
 * Notizen werden als Text geschrieben (HTML des Originals nur, wenn der Text
 * in der App unverändert ist).
 *
 * Teil-Export (`selection`, Familienauswahl oder „Ab einer Person“ im
 * Dialog auf /admin/data):
 * dieselbe Grenze, nur enger — Verweise entstehen nur auf mitexportierte
 * Datensätze (FAMC/FAMS aus Beziehungen zwischen exportierten Personen, SOUR
 * nur auf zitierte und damit exportierte Quellen, Rohdaten-Zeiger wie oben
 * umgeschrieben bzw. entfernt).
 *
 * Große Bestände: Nur das Gerüst (Kennungen, Familien, Verweisziele) liegt
 * im Speicher; die Datensätze werden in Teilen geladen und gleich geschrieben.
 * Was an einem Träger hängt, wird je Teil einmal gruppiert (`groupBy`), nie je
 * Person gesucht; alle Schleifen über den Bestand geben der Ereignisschleife
 * Zeit (`lib/pace.ts`), damit der Server währenddessen andere Anfragen
 * beantwortet.
 */

type Row = Record<string, unknown>;

const PRIVACY_NONE: GedcomPrivacy = { restrictions: [], livingMarked: false, placeholderName: false, markers: [] };

const EVENT_OUT: Partial<Record<EventTypeName, GedcomEventType>> = {
  TITLE: "NOBILITY_TITLE",
  MARRIAGE_BANNS: "MARRIAGE_BANN",
  CUSTOM: "CUSTOM_EVENT",
  MILITARY_SERVICE: "CUSTOM_EVENT",
};

const NAME_TYPE_OUT: Record<string, GedcomName["type"] | undefined> = {
  BIRTH: "BIRTH",
  MARRIED: "MARRIED",
  ALIAS: "AKA",
  RELIGIOUS: "RELIGIOUS",
  IMMIGRANT: "IMMIGRANT",
  VARIANT: undefined,
  OTHER: "OTHER",
};

const KIND_OUT: Record<string, GedcomChildKind> = { BIOLOGICAL: "BIOLOGICAL", ADOPTIVE: "ADOPTIVE", STEP: "STEP", FOSTER: "FOSTER" };
const STATUS_OUT: Record<string, GedcomPartnerStatus> = {
  MARRIED: "MARRIED",
  DIVORCED: "DIVORCED",
  UNMARRIED: "UNMARRIED",
  PARTNER_UNKNOWN: "UNKNOWN",
};

// ---------------------------------------------------------------------------
// Datum
// ---------------------------------------------------------------------------

function point(iso: string, precision: unknown): GedcomDatePoint {
  const d = new Date(iso);
  const p: GedcomDatePoint = { calendar: "GREGORIAN", year: d.getUTCFullYear() };
  if (precision === "MONTH" || precision === "DAY") p.month = d.getUTCMonth() + 1;
  if (precision === "DAY") p.day = d.getUTCDate();
  return p;
}

/** Datumsspalten der App → GEDCOM-Datum (Wortlaut hat Vorrang, wenn er ein gültiges GEDCOM-Datum ist). */
export function appDateToGedcom(row: Row, key: string): GedcomDate | undefined {
  const iso = row[key] as string | Date | null | undefined;
  const value = iso instanceof Date ? iso.toISOString() : iso;
  const phrase = (row[`${key}Phrase`] as string | null | undefined)?.trim() || null;
  if (phrase) {
    const p = parseGedcomDate(phrase);
    if (p.kind !== "INVALID" && (p.kind !== "PHRASE" || !value)) return p;
  }
  if (!value) {
    if (!phrase) return undefined;
    const d: GedcomDate = { original: "", kind: "PHRASE", phrase: phrase.replace(/[()]/g, "") };
    d.original = formatGedcomDate(d);
    return d;
  }
  const start = point(value, row[`${key}Precision`]);
  const toRaw = row[`${key}To`] as string | Date | null | undefined;
  const to = toRaw ? point(toRaw instanceof Date ? toRaw.toISOString() : toRaw, row[`${key}ToPrecision`]) : undefined;
  const q = String(row[`${key}Qualifier`] ?? "EXACT");
  const kind: GedcomDate["kind"] =
    q === "ABOUT"
      ? "ABOUT"
      : q === "BEFORE"
        ? "BEFORE"
        : q === "AFTER"
          ? "AFTER"
          : q === "ESTIMATED"
            ? "ESTIMATED"
            : q === "CALCULATED"
              ? "CALCULATED"
              : q === "BETWEEN" && to
                ? "BETWEEN"
                : q === "PERIOD"
                  ? to
                    ? "FROM_TO"
                    : "FROM"
                  : q === "UNTIL"
                    ? "TO"
                    : phrase
                      ? "INTERPRETED"
                      : "EXACT";
  const d: GedcomDate = { original: "", kind, start };
  if (to && (kind === "BETWEEN" || kind === "FROM_TO")) d.end = to;
  if (kind === "INTERPRETED" && phrase) d.phrase = phrase.replace(/[()]/g, "");
  d.original = formatGedcomDate(d);
  return d;
}

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------

const ev = (type: GedcomEventType, extra: Partial<GedcomEvent> = {}): GedcomEvent => ({
  type,
  notes: [],
  citations: [],
  media: [],
  externalIds: [],
  extensions: [],
  ...extra,
});

const inlineNote = (text: string | null | undefined): GedcomNoteRef[] =>
  text?.trim() ? [{ content: { text, isHtml: false }, citations: [], extensions: [] }] : [];

type RawContent = { format?: string; record?: Record<string, unknown>; notes?: { id: string; content: { text: string; original?: string; isHtml: boolean } }[]; repositories?: GedcomRepository[] };

/** Notizverweise des Originals in eingebettete Notizen umwandeln (geteilte Notizen aus der Kopie im Rohdatensatz). */
function inlineNotes(refs: GedcomNoteRef[] | undefined, raw: RawContent): GedcomNoteRef[] {
  return (refs ?? []).map((r) => {
    if (!r.noteId) return r;
    const n = raw.notes?.find((x) => x.id === r.noteId);
    return { content: n?.content ?? { text: "", isHtml: false }, citations: r.citations ?? [], extensions: r.extensions ?? [] };
  });
}
const notesText = (refs: GedcomNoteRef[], raw: RawContent) =>
  inlineNotes(refs, raw)
    .map((r) => r.content?.text ?? "")
    .filter(Boolean)
    .join("\n\n");

function overlayEvent(base: GedcomEvent, orig: GedcomEvent | undefined, raw: RawContent, appNotes: string | null | undefined): GedcomEvent {
  if (!orig) return base;
  base.extensions = orig.extensions ?? [];
  base.media = (orig.media ?? []).filter((m) => !m.mediaId);
  if (orig.privacy) base.privacy = orig.privacy;
  if (orig.partnerAges) base.partnerAges = orig.partnerAges;
  if (orig.religion !== undefined) base.religion = orig.religion;
  if (orig.adoption) base.adoption = { by: orig.adoption.by };
  if (orig.changed) base.changed = orig.changed;
  if (orig.updated) base.updated = orig.updated;
  if (orig.preferred !== undefined) base.preferred = orig.preferred;
  if (!base.externalIds.length) base.externalIds = orig.externalIds ?? [];
  // Ursprünglicher PLAC (mit eigenen Zusätzen) nur, solange der Text nicht durch
  // einen zugeordneten Ort ersetzt wurde (dann trägt base.place MAP und NOTE).
  if (orig.place && base.place && !base.place.notes.length && orig.place.name === base.place.name) base.place = { ...orig.place, notes: inlineNotes(orig.place.notes, raw) };
  if (orig.address && base.address) {
    const emails = orig.address.emails ?? [];
    base.address = { ...orig.address, emails, phones: orig.address.phones ?? [], faxes: orig.address.faxes ?? [], urls: orig.address.urls ?? [] };
  }
  if (base.age === undefined && orig.age !== undefined) base.age = orig.age;
  if (base.agency === undefined && orig.agency !== undefined) base.agency = orig.agency;
  if (appNotes === undefined) base.notes = inlineNotes(orig.notes, raw);
  else if (appNotes && notesText(orig.notes ?? [], raw) === appNotes) base.notes = inlineNotes(orig.notes, raw);
  return base;
}

function overlayCitation(base: GedcomCitation, orig: GedcomCitation | undefined, appText: string | null, raw: RawContent): GedcomCitation {
  if (!orig) return base;
  if (orig.quality !== undefined && orig.confidence === base.confidence) base.quality = orig.quality;
  if (orig.eventType !== undefined) base.eventType = orig.eventType;
  if (orig.role !== undefined) base.role = orig.role;
  if (orig.date) base.date = orig.date;
  base.media = (orig.media ?? []).filter((m) => !m.mediaId);
  base.extensions = orig.extensions ?? [];
  base.externalIds = orig.externalIds ?? [];
  const mapped = [...(orig.texts ?? []).map((t) => t.trim()).filter(Boolean), notesText(orig.notes ?? [], raw)].filter(Boolean).join("\n\n");
  if ((appText ?? "") === mapped) {
    base.texts = orig.texts ?? [];
    base.notes = inlineNotes(orig.notes, raw);
  }
  return base;
}

/** Alle Erweiterungsknoten eines Objekts (rekursiv) — für das Umschreiben der Verweise. */
function forEachExtensionList(value: unknown, fn: (list: GedcomExtension[]) => GedcomExtension[], seen = new Set<object>()): void {
  if (!value || typeof value !== "object" || seen.has(value as object)) return;
  seen.add(value as object);
  if (Array.isArray(value)) {
    value.forEach((v) => forEachExtensionList(v, fn, seen));
    return;
  }
  const o = value as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) {
    if (/[eE]xtensions$/.test(k) && Array.isArray(v)) o[k] = fn(v as GedcomExtension[]);
    else forEachExtensionList(v, fn, seen);
  }
}

/** Zeiger auf Datensätze umschreiben; unbekannte Ziele samt Knoten entfernen. */
function remapNode(n: GedcomNode, map: Map<string, string>): GedcomNode | null {
  if (n.pointer !== undefined) {
    const t = map.get(n.pointer);
    if (!t) return null;
    n = { ...n, pointer: t };
  }
  return { ...n, children: n.children.map((c) => remapNode(c, map)).filter((c): c is GedcomNode => c !== null) };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** Datensatz in der Form des Austauschformats (`exportLoaders`). */
type Loaded<K extends keyof ReturnType<typeof exportLoaders>> = Row & Awaited<ReturnType<ReturnType<typeof exportLoaders>[K]>>[number];

export type GedcomStream = {
  fileName: string;
  /** Dateiname der Variante mit Bildern. */
  zipName: string;
  /** Bilddateien für die ZIP-Variante: Name im Archiv → Speicherschlüssel. */
  mediaFiles: Map<string, string>;
  /** Inhalt der Datei in Stücken; einmal lesbar. */
  text: () => AsyncGenerator<string>;
  /** Zahlen zum Geschriebenen — vollständig, sobald `text` zu Ende gelesen ist. */
  stats: { persons: number; families: number; sources: number; events: number; media: number; extensionsFromRaw: number; droppedPointers: number; rejectedFamilies: number };
  warnings: () => number;
};

/** Träger, an denen Herkunft, Belege usw. hängen. */
type OriginColumn = "personId" | "relationshipId" | "eventId" | "citationId";

/**
 * Herkunft (Importlinks) der genannten Datensätze: Schlüssel in der Quelle und
 * maßgeblicher Baum. Zusammengeführte Datensätze haben mehrere Links
 * (docs/fachlich/dubletten.md). Maßgeblich für Schlüssel, Originaldatensatz und _UID ist
 * der ursprüngliche Link des Datensatzes (ohne mergedFromId), sonst der
 * älteste. Die Kennungen der anderen Bäume bleiben in der App (Herkunft,
 * Fremdkennungen, Rohdaten) und im JSON-Export erhalten.
 * `treeOf` nennt nur Datensätze aus mehreren Bäumen.
 */
async function loadOrigins(carriers: Partial<Record<OriginColumn, Iterable<string>>>) {
  const keyOf = new Map<string, string>();
  const primaryTree = new Map<string, string | null>();
  const treesOf = new Map<string, Set<string | null>>();
  const primaryRank = new Map<string, number>();
  for (const col of Object.keys(carriers) as OriginColumn[]) {
    // In Teilen: Ein Link hat genau einen Träger, und es zählt nur die
    // Reihenfolge der Links desselben Trägers.
    const links = await inChunks(carriers[col]!, (part) =>
      prisma.importLink.findMany({
        where: { [col]: { in: part } },
        select: { personId: true, relationshipId: true, eventId: true, citationId: true, externalKey: true, sourceTreeId: true, mergedFromId: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    );
    for (const l of links) {
      const id = l.personId ?? l.relationshipId ?? l.eventId ?? l.citationId;
      if (!id) continue;
      const trees = treesOf.get(id);
      if (trees) trees.add(l.sourceTreeId);
      else treesOf.set(id, new Set([l.sourceTreeId]));
      const rank = l.mergedFromId ? 1 : 0;
      if (primaryRank.has(id) && primaryRank.get(id)! <= rank) continue;
      primaryRank.set(id, rank);
      primaryTree.set(id, l.sourceTreeId);
      if (l.externalKey) keyOf.set(id, l.externalKey);
      else keyOf.delete(id);
    }
  }
  const treeOf = new Map([...treesOf].filter(([, t]) => t.size > 1).map(([id]) => [id, primaryTree.get(id) ?? null]));
  return { keyOf, treeOf };
}

/** Lauf → Baum je Zeile (`load`: Rohdaten bzw. Fremdkennungen mit ihrem Lauf). */
const treesOfRows = async (ids: string[], load: (part: string[]) => Promise<{ id: string; batch: { sourceTreeId: string | null } | null }[]>) =>
  new Map((await inChunks(ids, load)).map((r) => [r.id, r.batch?.sourceTreeId ?? null]));

const withTree = { id: true, batch: { select: { sourceTreeId: true } } } as const;

/** Gültige Rohdatensätze ohne Inhalt, dazu ob der Inhalt ein Originaldatensatz ist. */
async function rawIndex(ids: Iterable<string>) {
  const meta = new Map<string, { id: string; personId: string | null; relationshipId: string | null; sourceId: string | null; recordType: string; xref: string | null }>();
  const original = new Set<string>();
  for (const part of batches(ids, IN_CHUNK)) {
    const where = { id: { in: part }, supersededAt: null };
    const found = new Map(
      (await prisma.importRawRecord.findMany({ where, select: { id: true, personId: true, relationshipId: true, sourceId: true, recordType: true, xref: true } })).map((r) => [r.id, r]),
    );
    for (const id of part) if (found.has(id)) meta.set(id, found.get(id)!);
    for (const r of await prisma.importRawRecord.findMany({ where: { ...where, content: { path: ["format"], equals: RAW_FORMAT } }, select: { id: true } })) original.add(r.id);
  }
  return { meta, original };
}

/** Inhalte von Rohdatensätzen (Kennung → Original). */
const rawContents = async (ids: string[]) =>
  new Map((await prisma.importRawRecord.findMany({ where: { id: { in: ids } }, select: { id: true, content: true } })).map((r) => [r.id, r.content as unknown as RawContent]));

/** Der Bestand hat sich nach dem Festlegen geändert: lieber kein Export als einer mit Verweisen ins Leere. */
const changedMeanwhile = (what: string) => new Error(`GEDCOM-Export: ${what} wurde während des Exports gelöscht — bitte erneut herunterladen`);

/**
 * Bereitet den Export vor: legt fest, was hineinkommt (`planExport`), und
 * baut das Gerüst der Datei — Kennungen, Familien mit Partnern und Kindern,
 * Archive, Ziele der Verweise. Nur das bleibt im Speicher; `text()` lädt
 * Personen, Familien und Quellen in Teilen und schreibt sie Datensatz für
 * Datensatz.
 */
export async function prepareGedcomExport(scope: Scope, options: { mediaPrefix?: string; selection?: AnyExportSelection | null } = {}): Promise<GedcomStream> {
  const plan = await planExport(scope, options.selection ?? null);
  const load = exportLoaders(plan);
  const prefix = options.mediaPrefix ?? "media/";
  // Zugeordnete Orte: heutige Form „Ort, Region, Land“ mit MAP und dem
  // Originaltext als NOTE (lib/services/place-export.ts).
  const gedPlace = await gedcomPlaceResolver([...plan.placeTexts]);
  const personIds = plan.persons;
  const exportedSources = plan.sources;

  // --- Originaldatensätze (gültiger Stand) je Träger ----------------------------
  const { meta: rawRecords, original } = await rawIndex(plan.rawRecords);
  /** Nur bei Datensätzen aus mehreren Bäumen: maßgeblicher Baum. */
  const treeOf = new Map<string, string | null>();
  for (const col of ["personId", "relationshipId"] as const) {
    for (const part of batches((col === "personId" ? plan.persons : plan.relationships).keys(), IN_CHUNK)) {
      for (const [id, tree] of (await loadOrigins({ [col]: part })).treeOf) treeOf.set(id, tree);
      await pace();
    }
  }
  const rawTree = await treesOfRows(
    [...rawRecords.values()].filter((r) => treeOf.has(r.personId ?? r.relationshipId ?? "")).map((r) => r.id),
    (part) => prisma.importRawRecord.findMany({ where: { id: { in: part } }, select: withTree }),
  );
  /** „Satzart|Träger“ → Rohdatensatz mit dem Original. */
  const rawIdOf = new Map<string, string>();
  const xrefMap = new Map<string, string>();
  const xrefAmbiguous = new Set<string>();
  const personXref = new Map<string, string>();
  for (const r of rawRecords.values()) {
    if (r.recordType === RAW_TYPES.person && r.personId && r.xref) personXref.set(r.personId, r.xref);
    if (!original.has(r.id)) continue;
    const carrier = r.personId ?? r.relationshipId ?? r.sourceId;
    if (!carrier) continue;
    const primaryKind =
      (r.recordType === RAW_TYPES.person && r.personId) ||
      (r.recordType === RAW_TYPES.family && r.relationshipId) ||
      (r.recordType === RAW_TYPES.source && r.sourceId);
    if (!primaryKind) continue;
    // Gehört der Rohdatensatz zu einem anderen als dem maßgeblichen Baum?
    if (treeOf.has(carrier) && rawTree.has(r.id) && rawTree.get(r.id) !== treeOf.get(carrier)) continue;
    rawIdOf.set(`${r.recordType}|${carrier}`, r.id);
    if (r.xref) {
      if (xrefMap.has(r.xref) && xrefMap.get(r.xref) !== carrier) xrefAmbiguous.add(r.xref);
      xrefMap.set(r.xref, carrier);
    }
  }
  for (const x of xrefAmbiguous) xrefMap.delete(x);

  // --- Gerüst: Familien -----------------------------------------------------------
  const outlinePersons = [...plan.persons].map(([id, p]) => ({ id, sex: (p.gender as GedcomPerson["sex"]) ?? ("UNKNOWN" as const) }));
  const edges = [...plan.relationships].map(([id, r]) => ({ id, ...r }));
  /** Abstammung je Kind — für die Belege, die dort stehen. */
  const parentLinksOf = groupBy(
    edges.filter((r) => r.type === "PARENT_OF"),
    (r) => r.toPersonId,
    (r) => r.id,
  );
  // Ohne Ereignisse und Status: die kommen beim Schreiben dazu (applyPartnership).
  const families: GedcomFamily[] = await familiesFromRelationshipsPaced({
    persons: outlinePersons,
    partnerships: edges.filter((r) => r.type === "PARTNER_OF").map((r) => ({ id: r.id, personIds: [r.fromPersonId, r.toPersonId] as [string, string] })),
    parentChild: edges
      .filter((r) => r.type === "PARENT_OF")
      .map((r) => ({ parentId: r.fromPersonId, childId: r.toPersonId, kind: KIND_OUT[r.subtype] ?? "BIOLOGICAL" })),
  });
  const familyIds = new Set(families.map((f) => f.id));

  // Abgelehnte Familien (Beziehung verstieß beim Import gegen eine Regel der
  // App, z.B. Paar zugleich Eltern und Kind): ihr Original liegt in den
  // Rohdaten einer beteiligten Person. Wieder als FAM ausgeben, damit ein
  // Hin- und Rückweg die Familie behält — Partner und Ereignisse, Notizen und
  // Belege; Kinder nicht (ihre Abstammung steht bei den übrigen Familien,
  // ein zweites FAMC wäre doppelt). Nur wenn beide Partner exportiert werden.
  /** Belege des Originals auf exportierte Quellen umbiegen; nicht auffindbare entfallen (sie stehen im Original). */
  const remapCitations = (list: GedcomCitation[] | undefined, sourceIds: Record<string, string>) =>
    (list ?? []).flatMap((c) => {
      if (!c.sourceId) return [c];
      const id = sourceIds[c.sourceId] ?? xrefMap.get(c.sourceId);
      return id && exportedSources.has(id) ? [{ ...c, sourceId: id }] : [];
    });
  const rejectedFamily = (id: string, content: RawContent | undefined): GedcomFamily | null => {
    const c = content as (RawContent & { rejected?: { type: string; reason: string; personIds?: string[]; sourceIds?: Record<string, string> } }) | undefined;
    const orig = c?.record as unknown as GedcomFamily | undefined;
    if (!c?.rejected || c.rejected.type !== "PARTNER_OF" || !orig) return null;
    // Partner über die Xref ihres eigenen Originaldatensatzes zuordnen (eindeutig
    // je Person, auch wenn mehrere Bäume dieselben Xrefs benutzen).
    const involved = c.rejected.personIds ?? [];
    const sourceIds = c.rejected.sourceIds ?? {};
    const partners = orig.partners.map((x) => involved.find((p) => personXref.get(p) === x) ?? xrefMap.get(x));
    if (partners.length !== 2 || partners.some((p) => !p || !personIds.has(p))) return null;
    return {
      ...orig,
      id,
      partners: partners as string[],
      children: [],
      events: orig.events.map((e) => ({ ...e, citations: remapCitations(e.citations, sourceIds), media: (e.media ?? []).filter((m) => !m.mediaId), notes: inlineNotes(e.notes, c) })),
      notes: inlineNotes(orig.notes, c),
      citations: remapCitations(orig.citations, sourceIds),
      media: (orig.media ?? []).filter((m) => !m.mediaId),
    };
  };
  /** Kennung der Familie → Rohdatensatz. */
  const rejected = new Map<string, string>();
  const candidates = [...rawRecords.values()].filter((r) => original.has(r.id) && r.personId && r.recordType === `${RAW_TYPES.family}${REJECTED_RAW_SUFFIX}`);
  for (const part of batches(candidates)) {
    const contents = await rawContents(part.map((r) => r.id));
    for (const r of part) {
      const id = `REJ-${r.personId}-${r.xref ?? families.length}`;
      const fam = familyIds.has(id) ? null : rejectedFamily(id, contents.get(r.id));
      if (!fam) continue;
      // Im Gerüst nur Kennung und Partner; der Inhalt kommt beim Schreiben.
      families.push({ ...fam, events: [], notes: [], citations: [], media: [], extensions: [] });
      familyIds.add(id);
      rejected.set(id, r.id);
    }
  }

  // --- Gerüst: Archive, Ziele der Verweise ------------------------------------------
  const repositories: GedcomRepository[] = [];
  const repoByName = new Map<string, GedcomRepository>();
  for (const { repository: name } of plan.sources.values()) {
    if (!name || repoByName.has(name)) continue;
    const repo: GedcomRepository = { id: `R${repositories.length + 1}`, name, notes: [], externalIds: [], extensions: [] };
    repositories.push(repo);
    repoByName.set(name, repo);
  }
  // Verweise in Rohdaten: Original-Xref → exportierte Kennung, sonst entfernen
  const targets = new Map([...xrefMap].filter(([, id]) => personIds.has(id) || familyIds.has(id) || exportedSources.has(id)));

  const stats: GedcomStream["stats"] = {
    persons: plan.persons.size,
    families: families.length,
    sources: plan.sources.size,
    events: 0,
    media: plan.media.size,
    extensionsFromRaw: 0,
    rejectedFamilies: rejected.size,
    droppedPointers: 0,
  };
  const remapped = <T>(record: T): T => {
    forEachExtensionList(record, (list) =>
      list.flatMap((e) => {
        const n = remapNode(e.node, targets);
        if (!n) stats.droppedPointers++;
        return n ? [{ path: e.path, node: n }] : [];
      }),
    );
    return record;
  };

  const outline: GedcomOutline = {
    header: { dialect: "UNKNOWN", majorVersion: 5, externalIds: [], extensions: [] },
    persons: outlinePersons,
    families,
    sources: [...plan.sources.keys()].map((id) => ({ id })),
    repositories,
    notes: [],
    media: [],
    submitters: [],
    unknownRecords: [],
  };
  const writer = gedcomRecordWriter(outline, { sourceId: "STAMMBAUM", sourceName: "Stammbaum", submitterName: "Stammbaum-Export", now: plan.exportedAt });

  /**
   * Verweis auf eine mitexportierte Bilddatei (im ZIP unter media/). Personen,
   * Partnerschaften und Quellen nutzen dieselbe Form — sonst läge ein Bild im
   * Archiv, auf das die .ged-Datei nirgends verweist.
   */
  const appMediaLink = (mediaId: string, primary: boolean): GedcomMediaLink | null => {
    const asset = plan.media.get(mediaId);
    if (!asset) return null;
    return {
      primary,
      extensions: [],
      inline: {
        files: [{ location: `${prefix}${asset.fileName}`, isUrl: false, format: asset.mimeType.split("/")[1] ?? "webp" }],
        ...(asset.caption ? { title: asset.caption } : {}),
        notes: [],
        citations: [],
        externalIds: [],
        extensions: [],
      },
    };
  };

  /**
   * Bilder der App an Ereignissen und Belegen (GEDCOM 5.5.1: OBJE unter
   * EVENT_DETAIL bzw. SOURCE_CITATION) vor die Verweise des Originals setzen.
   */
  const withAppMedia = <T extends { media: GedcomMediaLink[] }>(target: T, links: { mediaId: string }[] | undefined): T => {
    const app = (links ?? []).map((m) => appMediaLink(m.mediaId, false)).filter((m): m is GedcomMediaLink => m !== null);
    if (app.length) target.media = [...app, ...(target.media ?? [])];
    return target;
  };

  /**
   * Alles, was an einem Teil der Personen, Beziehungen bzw. Quellen hängt —
   * nach Träger gruppiert, in der Reihenfolge des Exports.
   */
  const attached = async (rawType: string, owners: { personId?: string[]; relationshipId?: string[]; sourceId?: string[] }, withParentLinks: string[] = []) => {
    const { personId = [], relationshipId = [], sourceId = [] } = owners;
    const slim = { id: true, createdAt: true } as const;
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    const events = await load.events(ids(await atOwners({ personId, relationshipId }, (where) => prisma.event.findMany({ where, select: slim }))));
    const eventId = events.map((e) => e.id);
    const rawIds = [...personId, ...relationshipId, ...sourceId].flatMap((id) => rawIdOf.get(`${rawType}|${id}`) ?? []);
    const [citations, externalIds, personNames, contents] = await Promise.all([
      atOwners({ personId, relationshipId: [...relationshipId, ...withParentLinks], eventId }, (where) => prisma.citation.findMany({ where, select: slim })).then((rows) => load.citations(ids(rows))),
      atOwners({ personId, relationshipId, eventId, sourceId }, (where) => prisma.externalId.findMany({ where, select: slim })).then((rows) => load.externalIds(ids(rows))),
      personId.length
        ? prisma.personName
            .findMany({ where: { personId: { in: personId } }, orderBy: [{ personId: "asc" }, { sortOrder: "asc" }, { id: "asc" }], select: { id: true } })
            .then((rows) => load.personNames(ids(rows)))
        : [],
      rawContents(rawIds),
    ]);
    const { keyOf, treeOf: trees } = await loadOrigins({ personId, relationshipId, eventId, citationId: citations.map((c) => c.id) });
    const carrierOf = (x: (typeof externalIds)[number]) => x.personId ?? x.relationshipId ?? x.eventId ?? x.sourceId;
    const idTree = await treesOfRows(
      externalIds.filter((x) => trees.has(carrierOf(x) ?? "")).map((x) => x.id),
      (part) => prisma.externalId.findMany({ where: { id: { in: part } }, select: withTree }),
    );
    const extIdsOf = groupBy(
      externalIds.filter((x) => {
        const t = carrierOf(x);
        return t && !x.mediaId && !(trees.has(t) && idTree.has(x.id) && idTree.get(x.id) !== trees.get(t));
      }),
      carrierOf,
      (x) => ({ type: x.system, value: x.value }),
    );
    const raw = new Map<string, RawContent>();
    for (const id of [...personId, ...relationshipId, ...sourceId]) {
      const content = contents.get(rawIdOf.get(`${rawType}|${id}`) ?? "");
      if (content) raw.set(id, content);
    }
    const citationIndex = {
      personId: groupBy(citations, (c) => c.personId),
      relationshipId: groupBy(citations, (c) => c.relationshipId),
      eventId: groupBy(citations, (c) => c.eventId),
    };
    const citationsBy = (field: keyof typeof citationIndex, id: string) => citationIndex[field].get(id) ?? [];
    const citationOf = (c: Loaded<"citations">, idx: OriginalIndex | null, raw: RawContent): GedcomCitation => {
      const base: GedcomCitation = { sourceId: c.sourceId, texts: c.text ? [String(c.text)] : [], notes: [], media: [], externalIds: [], extensions: [] };
      // Fundstelle und Adresse des Eintrags stehen in GEDCOM gemeinsam in PAGE.
      const page = [c.detail, c.url].filter(Boolean).join(", ");
      if (page) base.page = String(page);
      if (c.confidence) {
        base.confidence = c.confidence as GedcomCitation["confidence"];
        base.quality = c.confidence === "HIGH" ? 3 : c.confidence === "MEDIUM" ? 2 : 1;
      }
      const k = keyOf.get(c.id);
      return withAppMedia(overlayCitation(base, k && idx ? idx.citations.get(k) : undefined, (c.text as string | null) ?? null, raw), c.media);
    };
    const appEvent = (e: Loaded<"events">, idx: OriginalIndex | null, raw: RawContent): GedcomEvent => {
      const type: GedcomEventType = EVENT_OUT[e.type as EventTypeName] ?? (e.type as GedcomEventType);
      const g = ev(type);
      if (e.type === "MILITARY_SERVICE") g.label = (e.label as string) || "Militärdienst";
      else if (e.label) g.label = String(e.label);
      if (e.value) g.value = String(e.value);
      const date = appDateToGedcom(e, "date");
      if (date) g.date = date;
      if (e.place) g.place = gedPlace(String(e.place));
      if (e.address) g.address = { text: String(e.address), phones: [], emails: [], faxes: [], urls: [] };
      if (e.cause) g.cause = String(e.cause);
      if (e.age) g.age = String(e.age);
      if (e.agency) g.agency = String(e.agency);
      g.notes = inlineNote(e.notes as string | null);
      g.externalIds = extIdsOf.get(e.id) ?? [];
      g.citations = citationsBy("eventId", e.id).map((c) => citationOf(c, idx, raw));
      const k = keyOf.get(e.id);
      return withAppMedia(overlayEvent(g, k && idx ? idx.events.get(k) : undefined, raw, (e.notes as string | null) ?? null), e.media);
    };
    return {
      raw,
      keyOf,
      extIdsOf,
      citationsBy,
      citationOf,
      appEvent,
      namesOf: groupBy(personNames, (n) => n.personId),
      eventsOfPerson: groupBy(events, (e) => e.personId),
      eventsOfRel: groupBy(events, (e) => e.relationshipId),
    };
  };
  type Attached = Awaited<ReturnType<typeof attached>>;

  /** Internetadressen, unter denen ein Bild im Original stand (schon heruntergeladen). */
  const mediaUrls = async (mediaIds: string[]) => {
    const rows = await prisma.externalId.findMany({ where: { mediaId: { in: mediaIds }, system: "MEDIA_URL" }, select: { id: true, mediaId: true, value: true } });
    return groupBy(
      rows.filter((x) => plan.externalIds.has(x.id)),
      (x) => x.mediaId,
      (x) => x.value,
    );
  };

  // --- Personen ---------------------------------------------------------------
  const toPerson = (p: Loaded<"persons">, at: Attached & { mediaUrlsOf: Map<string, string[]> }): GedcomPerson => {
    const raw = at.raw.get(p.id) ?? {};
    const orig = raw.record as unknown as GedcomPerson | undefined;
    const pk = at.keyOf.get(p.id);
    const idx = orig && pk ? indexOriginalPerson(orig, pk) : null;
    const origPrimary = orig?.names?.find((n) => n.preferred) ?? orig?.names?.[0];

    const given = p.givenName === UNKNOWN_GIVEN_NAME && origPrimary && !origPrimary.given ? undefined : String(p.givenName);
    const birthName = (p.birthName as string | null) ?? null;
    const familyName = (p.familyName as string | null) ?? null;
    const surname = birthName ?? familyName ?? undefined;
    const primary: GedcomName = {
      full: [given, surname].filter(Boolean).join(" "),
      original: `${given ?? ""} /${surname ?? ""}/`.trim(),
      marriedSurnames: birthName && familyName ? [familyName] : [],
      aliases: [],
      variants: [],
      notes: [],
      citations: [],
      extensions: origPrimary?.extensions ?? [],
    };
    if (given) primary.given = given;
    if (surname) primary.surname = surname;
    if (p.namePrefix) primary.prefix = String(p.namePrefix);
    if (p.nameSuffix) primary.suffix = String(p.nameSuffix);
    if (p.nickname) primary.nickname = String(p.nickname);
    // Hauptname in der App unverändert seit dem Import → Original (mit _MARNM, SPFX …) schreiben
    if (origPrimary && orig) {
      const derived = resolveNames(orig.names);
      if (derived.givenName === p.givenName && derived.familyName === familyName && derived.birthName === birthName) {
        const keep = { ...origPrimary, notes: inlineNotes(origPrimary.notes, raw), citations: [] as GedcomCitation[] };
        for (const k of ["prefix", "suffix", "nickname"] as const) delete keep[k];
        if (p.namePrefix) keep.prefix = String(p.namePrefix);
        if (p.nameSuffix) keep.suffix = String(p.nameSuffix);
        if (p.nickname && p.nickname !== origPrimary.callName) keep.nickname = String(p.nickname);
        for (const k of ["given", "surname", "prefix", "suffix", "nickname"] as const) delete primary[k];
        Object.assign(primary, keep);
      }
    }
    const names: GedcomName[] = [primary];
    for (const n of at.namesOf.get(p.id) ?? []) {
      const g = n.givenName ? String(n.givenName) : undefined;
      const s = n.familyName ? String(n.familyName) : undefined;
      const name: GedcomName = {
        full: [g, s].filter(Boolean).join(" "),
        original: `${g ?? ""} /${s ?? ""}/`.trim(),
        marriedSurnames: [],
        aliases: [],
        variants: [],
        notes: inlineNote(n.notes as string | null),
        citations: [],
        extensions: [],
      };
      if (g) name.given = g;
      if (s) name.surname = s;
      if (n.prefix) name.prefix = String(n.prefix);
      if (n.suffix) name.suffix = String(n.suffix);
      if (n.nickname) name.nickname = String(n.nickname);
      const t = NAME_TYPE_OUT[n.type];
      if (t) name.type = t;
      if (n.label) {
        name.typeLabel = String(n.label);
        name.type ??= "OTHER";
      }
      names.push(name);
    }

    const events: GedcomEvent[] = [];
    const personCitations: GedcomCitation[] = [];
    for (const c of at.citationsBy("personId", p.id).filter((c) => !c.eventId)) {
      if (c.fact === "NAME") primary.citations.push(at.citationOf(c, idx, raw));
      else if (c.fact !== "BIRTH" && c.fact !== "DEATH") personCitations.push(at.citationOf(c, idx, raw));
    }
    for (const [type, key, place, fact] of [
      ["BIRTH", "birthDate", "birthPlace", "BIRTH"],
      ["DEATH", "deathDate", "deathPlace", "DEATH"],
    ] as const) {
      const date = appDateToGedcom(p, key);
      const cites = at.citationsBy("personId", p.id).filter((c) => !c.eventId && c.fact === fact);
      const main = idx?.main[type];
      // Verstorben ohne Sterbeangaben (Häkchen): „1 DEAT Y“.
      const deceasedOnly = type === "DEATH" && p.deceased === true;
      if (!date && !p[place] && !(type === "DEATH" && p.deathCause) && !deceasedOnly && !cites.length && !main) continue;
      const g = ev(type);
      if (date) g.date = date;
      if (p[place]) g.place = gedPlace(String(p[place]));
      if (type === "DEATH" && p.deathCause) g.cause = String(p.deathCause);
      if (!date && !g.place && !g.cause) g.value = "Y";
      g.citations = cites.map((c) => at.citationOf(c, idx, raw));
      if (main) {
        g.externalIds = main.externalIds ?? [];
        overlayEvent(g, main, raw, undefined);
        if (main.address && !g.address) g.address = main.address;
      }
      events.push(g);
    }
    for (const e of (at.eventsOfPerson.get(p.id) ?? []).sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))) {
      events.push(at.appEvent(e, idx, raw));
    }

    const media: GedcomMediaLink[] = [];
    const downloadedUrls = new Set<string>();
    for (const m of p.media) {
      const link = appMediaLink(m.mediaId, m.isPrimary);
      if (!link) continue;
      for (const u of at.mediaUrlsOf.get(m.mediaId) ?? []) downloadedUrls.add(u);
      media.push(link);
    }
    for (const l of orig?.media ?? []) {
      if (l.mediaId || !l.inline) continue;
      if (l.inline.files?.some((f) => downloadedUrls.has(f.location))) continue;
      media.push(l);
    }

    const person: GedcomPerson = {
      id: p.id,
      names,
      sex: (p.gender as GedcomPerson["sex"]) ?? "UNKNOWN",
      events,
      notes: inlineNote(p.notes as string | null),
      citations: personCitations,
      media,
      externalIds: at.extIdsOf.get(p.id) ?? [],
      privacy: orig?.privacy ?? PRIVACY_NONE,
      parentFamilies: [],
      spouseFamilies: [],
      extensions: orig?.extensions ?? [],
    };
    if (orig?.updated) person.updated = orig.updated;
    if (orig?.changed) person.changed = orig.changed;
    if (person.notes.length && orig && notesText(orig.notes ?? [], raw) === p.notes) person.notes = inlineNotes(orig.notes, raw);
    if (orig) stats.extensionsFromRaw++;
    // Belege zur Abstammung: am Kind (GEDCOM kennt keinen Ort dafür an der Familie)
    for (const link of parentLinksOf.get(p.id) ?? []) for (const c of at.citationsBy("relationshipId", link)) person.citations.push(at.citationOf(c, null, {}));
    return person;
  };

  // --- Familien ---------------------------------------------------------------
  const toFamily = (outlined: GedcomFamily, r: Loaded<"relationships">, at: Attached): GedcomFamily => {
    const raw = at.raw.get(r.id) ?? {};
    const orig = raw.record as unknown as GedcomFamily | undefined;
    const rk = at.keyOf.get(r.id);
    const idx = orig && rk ? indexOriginalFamily(orig, rk) : null;
    const events: GedcomEvent[] = [];
    const cites = at.citationsBy("relationshipId", r.id).filter((c) => !c.eventId);
    const start = appDateToGedcom(r, "startDate");
    const end = appDateToGedcom(r, "endDate");
    const married = r.subtype === "MARRIED" || r.subtype === "DIVORCED";
    if (start || r.startPlace || (married && idx?.main.MARRIAGE)) {
      const g = ev(married ? "MARRIAGE" : "CUSTOM_EVENT", married ? {} : { label: "Beginn der Partnerschaft" });
      if (start) g.date = start;
      if (r.startPlace) g.place = gedPlace(String(r.startPlace));
      if (!start && !g.place) g.value = "Y";
      if (married) {
        g.citations = cites.filter((c) => c.fact === "PARTNERSHIP").map((c) => at.citationOf(c, idx, raw));
        if (idx?.main.MARRIAGE) overlayEvent(g, idx.main.MARRIAGE, raw, undefined);
      }
      events.push(g);
    }
    if (end || r.endPlace) {
      const div = r.subtype === "DIVORCED";
      const g = ev(div ? "DIVORCE" : "CUSTOM_EVENT", div ? {} : { label: "Ende der Partnerschaft" });
      if (end) g.date = end;
      if (r.endPlace) g.place = gedPlace(String(r.endPlace));
      if (div && idx?.main.DIVORCE) overlayEvent(g, idx.main.DIVORCE, raw, undefined);
      events.push(g);
    }
    for (const e of (at.eventsOfRel.get(r.id) ?? []).sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))) events.push(at.appEvent(e, idx, raw));
    const fam: GedcomFamily = { ...outlined };
    applyPartnership(fam, STATUS_OUT[r.subtype] ?? "UNKNOWN", events);
    fam.notes = inlineNote(r.notes as string | null);
    fam.citations = cites.filter((c) => !(married && c.fact === "PARTNERSHIP" && events.some((e) => e.type === "MARRIAGE"))).map((c) => at.citationOf(c, idx, raw));
    fam.externalIds = at.extIdsOf.get(r.id) ?? [];
    const famMedia = r.media.map((m) => appMediaLink(m.mediaId, m.isPrimary)).filter((m): m is GedcomMediaLink => m !== null);
    fam.media = famMedia;
    if (orig) {
      fam.extensions = orig.extensions ?? [];
      fam.media = [...famMedia, ...(orig.media ?? []).filter((m) => !m.mediaId)];
      if (orig.privacy) fam.privacy = orig.privacy;
      if (orig.updated) fam.updated = orig.updated;
      if (orig.changed) fam.changed = orig.changed;
      if (fam.notes.length && notesText(orig.notes ?? [], raw) === r.notes) fam.notes = inlineNotes(orig.notes, raw);
      stats.extensionsFromRaw++;
    }
    return fam;
  };

  // --- Quellen und Archive -------------------------------------------------------
  /** Archive, deren Anschrift schon feststeht: die erste Quelle des Archivs liefert sie. */
  const addressed = new Set<string>();
  const toSource = (s: Loaded<"sources">, at: Attached): GedcomSource => {
    const raw = at.raw.get(s.id) ?? {};
    const orig = raw.record as unknown as GedcomSource | undefined;
    const src: GedcomSource = {
      id: s.id,
      title: s.title,
      urls: s.url ? [String(s.url)] : [],
      dataEvents: [],
      repositories: [],
      notes: [],
      media: [],
      externalIds: at.extIdsOf.get(s.id) ?? [],
      extensions: [],
    };
    const srcMedia = s.mediaId ? appMediaLink(s.mediaId, false) : null;
    if (s.author) src.author = String(s.author);
    if (s.kindLabel) src.sourceType = String(s.kindLabel);
    const appNotes = (s.notes as string | null) ?? "";
    if (orig) {
      for (const k of ["abbreviation", "publication", "dataAgency", "medium", "changed", "updated"] as const) {
        if (orig[k] !== undefined) (src as unknown as Record<string, unknown>)[k] = orig[k];
      }
      if (orig.sourceType !== undefined) src.sourceType = orig.sourceType;
      src.dataEvents = orig.dataEvents ?? [];
      src.extensions = orig.extensions ?? [];
      src.media = (orig.media ?? []).filter((m) => !m.mediaId);
      if (!src.urls.length) src.urls = orig.urls ?? [];
      const mapped = [orig.text?.trim(), notesText(orig.notes ?? [], raw)].filter(Boolean).join("\n\n");
      if (mapped === appNotes) {
        if (orig.text !== undefined) src.text = orig.text;
        src.notes = inlineNotes(orig.notes, raw);
      } else src.notes = inlineNote(appNotes);
      stats.extensionsFromRaw++;
    } else src.notes = inlineNote(appNotes);
    // Hauptscan zuerst, dann die weiteren Bilder der Quelle (OBJE unter SOUR).
    const more = (s.media ?? [])
      .filter((m) => m.mediaId !== s.mediaId)
      .map((m) => appMediaLink(m.mediaId, false))
      .filter((m): m is GedcomMediaLink => m !== null);
    src.media.unshift(...(srcMedia ? [srcMedia] : []), ...more);
    if (s.repository) {
      const name = s.repository;
      const repo = repoByName.get(name);
      if (repo && !addressed.has(name)) {
        addressed.add(name);
        const address = raw.repositories?.find((r) => r.name === name)?.address;
        if (address) repo.address = address;
      }
      src.repositories.push({ ...(repo ? { repositoryId: repo.id } : { name }), callNumbers: s.callNumber ? [String(s.callNumber)] : [], notes: [], extensions: [] });
    }
    return src;
  };

  async function* text(): AsyncGenerator<string> {
    yield writer.head();
    for (const part of batches(plan.persons.keys())) {
      const rows = await load.persons(part);
      if (rows.length < part.length) throw changedMeanwhile("eine Person");
      const at = {
        ...(await attached(
          RAW_TYPES.person,
          { personId: part },
          part.flatMap((id) => parentLinksOf.get(id) ?? []),
        )),
        mediaUrlsOf: await mediaUrls(rows.flatMap((p) => p.media.map((m) => m.mediaId))),
      };
      for (const p of rows) {
        const person = remapped(toPerson(p, at));
        stats.events += person.events.length;
        yield writer.person(person);
        await pace();
      }
    }
    for (const part of batches(families)) {
      const rows = new Map((await load.relationships(part.map((f) => f.id))).map((r) => [r.id, r]));
      const at = await attached(RAW_TYPES.family, { relationshipId: [...rows.keys()] });
      const contents = await rawContents(part.flatMap((f) => rejected.get(f.id) ?? []));
      for (const f of part) {
        const r = rows.get(f.id);
        const fam = remapped(r ? toFamily(f, r, at) : (rejectedFamily(f.id, contents.get(rejected.get(f.id) ?? "")) ?? f));
        stats.events += fam.events.length;
        yield writer.family(fam);
        await pace();
      }
    }
    for (const part of batches(plan.sources.keys())) {
      const rows = await load.sources(part);
      if (rows.length < part.length) throw changedMeanwhile("eine Quelle");
      const at = await attached(RAW_TYPES.source, { sourceId: part });
      for (const s of rows) {
        yield writer.source(remapped(toSource(s, at)));
        await pace();
      }
    }
    repositories.forEach(remapped);
    yield writer.tail();
  }

  const base = `stammbaum_${plan.exportedAt.toISOString().slice(0, 10)}${selectionFileSuffix(options.selection ?? null)}`;
  return { fileName: `${base}.ged`, zipName: `${base}.zip`, mediaFiles: mediaFilesOf(plan), text, stats, warnings: () => writer.warnings.length };
}

/** ZIP in Stücken: stammbaum.ged + media/<Datei> (wie der ZIP-Export). */
export const gedcomArchive = (g: GedcomStream): AsyncGenerator<Uint8Array> => exportArchive("stammbaum.ged", textBytes(g.text()), g.mediaFiles);

export type GedcomExportResult = Omit<GedcomStream, "text" | "zipName" | "warnings"> & { text: string; bytes: Uint8Array; warnings: number };

/** Derselbe Export am Stück — für Tests und kleine Bestände, nicht für den Download. */
export async function buildGedcomExport(scope: Scope, options: { mediaPrefix?: string; selection?: AnyExportSelection | null } = {}): Promise<GedcomExportResult> {
  const g = await prepareGedcomExport(scope, options);
  let text = "";
  for await (const part of g.text()) text += part;
  return { fileName: g.fileName, mediaFiles: g.mediaFiles, stats: g.stats, warnings: g.warnings(), text, bytes: encodeUtf8(text) };
}
