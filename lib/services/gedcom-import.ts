import { createHash } from "node:crypto";

import type { Prisma } from "@prisma/client";
import JSZip from "jszip";
import { z } from "zod";

import { prisma } from "../prisma";
import type { Scope } from "../scope";
import { audit, auditActor, auditData } from "../audit";
import { nameChangeSet } from "../change-sets";
import { deleteObject, getObjectBuffer, putObject } from "../storage";
import { PERSON_NAME_TYPE_LABEL, eventTitle, type EventTypeName, type PersonNameTypeName } from "../events";
import { diagnoseGedcomPaced, parseGedcom, parseGedcomPaced, verifyLosslessPaced, type GedcomHeader } from "../gedcom";
import {
  mapGedcomDocumentPaced,
  originalSourceTitle,
  RAW_TYPES,
  recentWithoutDeath,
  type MappedImport,
} from "../gedcom-import/mapping";
import type { ImportEntity } from "../import-fingerprint";
import { inChunks as inChunksOf, sumInChunks } from "../in-chunks";
import { fuzzyColumns } from "../dates";
import { personNameKey } from "../merge-rules";
import { citationKeyExact, compareEvents, compareSources, eventBucketKey } from "../import-equality";
import { placeRefsFor } from "./place-identity";
import { canEditPerson, canViewPerson } from "../scope";
import { conflictError, forbiddenError, notFoundError, parseOrThrow, validationError } from "./errors";
import { lockFamilyGraph } from "./graph-lock";
import { applyGenealogyImport, REJECTED_RAW_SUFFIX, resolveBulkDate, type GenealogyImportResult, type ImportAction } from "./import-apply";
import {
  SUGGESTION_CLASS_RANK,
  suggestImportLinks,
  type ImportLinkSummary,
  type ImportSuggestion,
  type SuggestionClass,
} from "./import-suggestions";
import { assertDoubtfulDecided, describeDoubtful, doubtfulCases, doubtfulPersons, dropDoubtfulPairs, sameShown, type DoubtfulCase, type DoubtfulCases } from "./import-doubtful";
import { existingLabel, findXrefMismatches, treeMismatchOf, type TreeMismatch, type XrefMismatch } from "./import-xref-check";
import { createImportBatch, finishImportBatch, IMPORT_FILES_DIR, readImportBatchFile } from "./imports";
import { loadImportDirectory } from "./origin";
import { followUpRunning, openFollowUp, runFollowUp, type FollowUp, type OpenFollowUp } from "./gedcom-followup";
import type { PhotoDownloadReport } from "./gedcom-photos";
import type { SafeFetchOptions } from "../safe-fetch";
import { withSearchHold } from "../search/hold";
import { pace } from "../pace";
import { importStep, withImportSteps } from "../gedcom-import/probe";

/**
 * GEDCOM-Import mit Vorschau und Abgleich bei erneutem Import. Nur
 * Administratoren.
 *
 * Ablauf:
 * 1. `startGedcomImport`: Datei lesen (auch .zip mit einer .ged), Lauf
 *    anlegen (Originaldatei wird aufbewahrt), Vorschau berechnen. Die Vorschau
 *    schreibt sonst nichts: Sie lässt den echten Massenimport in einer
 *    Transaktion laufen, die am Ende zurückgerollt wird — die Ergebnisse
 *    (neu/geändert/unverändert/in der App geändert/ungültig samt Grund) sind
 *    also genau die, die der Import hätte. Der Plan liegt als JSON neben der
 *    Originaldatei (MEDIA_DIR/imports/<lauf>.plan.json).
 * 2. `getGedcomPlan` / `listGedcomPlanItems`: Zusammenfassung bzw. Einträge
 *    seitenweise (große Dateien bleiben bedienbar).
 * 3. `applyGedcomImport`: mit den Entscheidungen des Administrators in EINER
 *    Transaktion; doppeltes Absenden ändert nichts (Lauf ist dann
 *    abgeschlossen, das gespeicherte Ergebnis kommt zurück). Gewählte
 *    Löschungen und Fotos folgen danach und lassen sich nach einem Neustart
 *    durch erneutes Ausführen nachholen (gedcom-followup.ts).
 *
 * Abgleich (je Datensatzart, nur innerhalb desselben Quell-Baums):
 * ImportLink.externalKey → ExternalId (_UID; nur wenn der Treffer noch keinem
 * anderen Quell-Baum gehört) → bei Beziehungen: dieselbe Beziehung zwischen
 * zwei zugeordneten Personen (in der App angelegte bleiben unangetastet) →
 * Quellen ohne Kennung: Xref + Titel, dann Titel + Autor (umnummeriert), dann
 * nur Xref. Die bloße Xref ist eine laufende Nummer: Passt die Person, auf die
 * sie zeigt, nicht (import-xref-check.ts), wird sie nicht zugeordnet — samt
 * ihren Namen, Ereignissen, Belegen und Beziehungen; jeder solche Zweifelsfall
 * verlangt eine Entscheidung (import-doubtful.ts), und passen viele nicht,
 * zusätzlich eine Bestätigung des Baums. Ähnliche vorhandene Personen (von Hand erfasst oder aus anderen
 * Importen) sind nur Vorschläge (import-suggestions.ts); verknüpft wird nur,
 * was der Administrator einzeln wählt — nach exakter Nachprüfung
 * (verifyImportLinks) und als Anreicherung (Aktion `enrich`).
 */

// ---------------------------------------------------------------------------
// Typen
// ---------------------------------------------------------------------------

export const PLAN_KINDS = ["persons", "names", "relationships", "events", "sources", "citations"] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export const PLAN_GROUPS = ["new", "changed", "unchanged", "edited", "missing", "existing", "invalid"] as const;
export type PlanGroup = (typeof PLAN_GROUPS)[number];

const KIND_ENTITY: Record<PlanKind, ImportEntity> = {
  persons: "PERSON",
  names: "PERSON_NAME",
  relationships: "RELATIONSHIP",
  events: "EVENT",
  sources: "SOURCE",
  citations: "CITATION",
};

export type PlanItem = {
  ref: string;
  kind: PlanKind;
  group: PlanGroup;
  label: string;
  /** Datensatz in der App (zugeordnet bzw. bei „missing“ der fehlende). */
  appId?: string;
  /** ImportLink (bei „missing“). */
  linkId?: string;
  /** Geänderte Felder (changed/edited). */
  fields?: string[];
  /** edited: Datei hat seit dem letzten Import ebenfalls etwas geändert. */
  conflict?: boolean;
  reason?: string;
  /** Nur neue Personen: mögliche vorhandene Personen (lib/services/import-suggestions.ts). */
  suggestions?: ImportSuggestion[];
  /** Zweifelsfall: Unter der Nummer steht in der App jemand anderes — verlangt eine Entscheidung. */
  doubtful?: DoubtfulCase;
};

export type TreeCandidate = {
  sourceTreeId: string;
  label: string;
  lastImportAt: string;
  batches: number;
  /** Personen der Datei, deren _UID schon in diesem Baum vorkommt. */
  uidOverlap: number;
};

/**
 * Version 2: Vorschläge gegen alle vorhandenen Personen (Klassen wie „Importe
 * verbinden“). Version 3: Treffer über die bloße Xref werden geprüft.
 * Version 4: Jeder Zweifelsfall daraus verlangt eine Entscheidung.
 */
export const PLAN_VERSION = 4;

export type GedcomPlan = {
  version: number;
  batchId: string;
  fileName: string;
  createdAt: string;
  durationMs: number;
  sourceTreeId: string;
  treeMode: "detected" | "existing" | "overlap" | "new";
  detectedTreeId: string | null;
  isUpdate: boolean;
  treeCandidates: TreeCandidate[];
  header: { producer: string | null; producerName: string | null; version: string | null; gedcomVersion: string | null; charset: string | null; exportDate: string | null; dialect: string };
  counts: Record<PlanKind, Record<PlanGroup, number>>;
  /**
   * Davon (in der Gruppe „vorhanden“) exakt gleich schon an einer
   * wiedererkannten Person: wird wiederverwendet. Ältere Pläne ohne Angabe.
   */
  reused?: Record<PlanKind, number>;
  items: PlanItem[];
  diagnostics: { code: string; severity: string; count: number; examples: string[] }[];
  warnings: { code: string; count: number; examples: string[] }[];
  mappingNotes: { code: string; count: number; examples: string[] }[];
  unknownTags: { tag: string; count: number; examplePath: string }[];
  lossless: { nodes: number; consumed: number; preserved: number; lost: number; linesBalanced: boolean };
  records: { persons: number; families: number; sources: number; notes: number; media: number; unknown: number };
  privacy: { marked: number; markedNew: number; recentWithoutDeath: number; recentWithoutDeathNew: number };
  photos: { total: number; newPersons: number; alreadyStored: number; localPaths: number };
  /** Neue Personen mit mindestens einem Vorschlag. */
  suggestions: number;
  /** Zusammenhang mit vorhandenen Daten: Personen je Klasse, Laufzeit, ggf. ausgelassen. */
  links: ImportLinkSummary;
  otherTreeHits: number;
  /** Prüfung der Treffer über die bloße Xref (falscher Baum, neu nummeriert). Ältere Pläne ohne Angabe. */
  treeMismatch?: TreeMismatch;
  /** Zweifelsfälle, die vor dem Ausführen zu entscheiden sind. Ältere Pläne ohne Angabe. */
  doubtful?: DoubtfulCases;
  /** Davon ähneln so viele einer weiteren vorhandenen Person (Vorschlag). */
  doubtfulSuggested?: number;
};

export type GedcomPlanSummary = Omit<GedcomPlan, "items">;

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------

function assertAdmin(scope: Scope) {
  if (!scope.isAdmin) throw forbiddenError("Daten zu importieren");
}

const planKey = (batchId: string) => `${IMPORT_FILES_DIR}/${batchId}.plan.json`;

/** JSON mit sortierten Schlüsseln (jsonb ordnet Schlüssel um). */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : stableStringify(x))).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(",")}}`;
}

/** .ged direkt oder die erste .ged-Datei eines ZIP-Archivs. */
export async function extractGedcom(fileName: string, bytes: Buffer): Promise<{ bytes: Buffer; innerName: string | null }> {
  if (bytes.length > 1 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const zip = await JSZip.loadAsync(bytes);
    const entry = Object.values(zip.files).find((f) => !f.dir && /\.ged$/i.test(f.name));
    if (!entry) throw validationError([{ path: "file", message: "Im Archiv liegt keine .ged-Datei" }]);
    return { bytes: await entry.async("nodebuffer"), innerName: entry.name };
  }
  return { bytes, innerName: null };
}

/** Quell-Baum aus dem Dateikopf (MyHeritage: _PROJECT_GUID, sonst Site-ID). */
export function detectSourceTreeId(header: GedcomHeader): string | null {
  const id = (t: string) => header.externalIds.find((x) => x.type === t)?.value?.trim();
  const producer = (header.sourceId ?? "GEDCOM").toUpperCase();
  const guid = id("PROJECT_GUID");
  if (guid) return `${producer}:PROJECT:${guid.toUpperCase()}`;
  const site = id("SITE_ID");
  if (site) return `${producer}:SITE:${site}`;
  return null;
}

function group<T extends { code: string; message: string }>(list: T[], examples = 10) {
  const m = new Map<string, { code: string; count: number; examples: string[] }>();
  for (const x of list) {
    const g = m.get(x.code) ?? { code: x.code, count: 0, examples: [] };
    g.count++;
    if (g.examples.length < examples) g.examples.push(x.message);
    m.set(x.code, g);
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

const emptyCounts = () =>
  Object.fromEntries(PLAN_KINDS.map((k) => [k, Object.fromEntries(PLAN_GROUPS.map((g) => [g, 0]))])) as GedcomPlan["counts"];

// ---------------------------------------------------------------------------
// Lesen + Abgleich (gemeinsam für Vorschau und Import)
// ---------------------------------------------------------------------------

/**
 * Lesen und Abbilden — mit Pausen für die Ereignisschleife (große Dateien).
 * Übernehmen und Nachprüfen brauchen nur das Abbild; der Lesebaum der Datei
 * wird danach nicht mehr gehalten.
 */
async function parseAndMap(bytes: Buffer, rawContent = true): Promise<{ mapped: MappedImport }> {
  importStep("Einlesen");
  const result = await parseGedcomPaced(bytes);
  importStep("Abbilden");
  return { mapped: await mapGedcomDocumentPaced(result.document, { rawContent }) };
}

/** Was die Vorschau außer dem Abbild aus der gelesenen Datei braucht. */
type FileFacts = Pick<GedcomPlan, "header" | "diagnostics" | "warnings" | "unknownTags" | "lossless" | "records"> & {
  detected: string | null;
};

/**
 * Lesen und Abbilden für die Vorschau. Prüfberichte über die Datei
 * (Verlustfreiheit, Diagnose, Warnungen, Kopf) entstehen gleich hier, damit
 * Lesebaum und Rohbaum (keepRaw) nicht bis zum Ende der Vorschau im Speicher
 * bleiben. Die Inhalte der Rohdaten braucht die Vorschau nicht (sie schreibt
 * keine) — sie werden erst beim Übernehmen erzeugt.
 */
async function readForPlan(bytes: Buffer): Promise<{ mapped: MappedImport; facts: FileFacts }> {
  importStep("Einlesen");
  const result = await parseGedcomPaced(bytes, { keepRaw: true });
  importStep("Abbilden");
  const mapped = await mapGedcomDocumentPaced(result.document, { rawContent: false });
  importStep("Prüfberichte Datei");
  const doc = result.document;
  const lossless = await verifyLosslessPaced(result);
  importStep("Diagnose");
  const diagGroups = new Map<string, GedcomPlan["diagnostics"][number]>();
  for (const dg of await diagnoseGedcomPaced(doc)) {
    const g = diagGroups.get(dg.code) ?? { code: dg.code, severity: dg.severity, count: 0, examples: [] };
    g.count++;
    if (g.examples.length < 10) g.examples.push(dg.message);
    diagGroups.set(dg.code, g);
  }
  const h = doc.header;
  return {
    mapped,
    facts: {
      detected: detectSourceTreeId(h),
      header: {
        producer: h.sourceId ?? null,
        producerName: h.sourceName ?? null,
        version: h.sourceVersion ?? null,
        gedcomVersion: h.gedcomVersion ?? null,
        charset: result.encoding.encoding,
        exportDate: h.exportDate ?? null,
        dialect: h.dialect,
      },
      diagnostics: [...diagGroups.values()],
      warnings: group(result.warnings),
      unknownTags: result.unknownTags.map((t) => ({ tag: t.tag, count: t.count, examplePath: t.examplePath })),
      lossless: { nodes: lossless.nodes, consumed: lossless.consumed, preserved: lossless.preserved, lost: lossless.lost.length, linesBalanced: lossless.linesBalanced },
      records: {
        persons: doc.persons.length,
        families: doc.families.length,
        sources: doc.sources.length,
        notes: doc.notes.length,
        media: doc.media.length,
        unknown: doc.unknownRecords.length,
      },
    },
  };
}

type Match = {
  /** ref → vorhandene ID je Art. */
  ids: Record<PlanKind, Map<string, string>>;
  /** Beziehungen, die es (von Hand oder aus einem anderen Baum) schon gibt: nicht anfassen. */
  existingRels: Set<string>;
  /** Fehlende: Links des Baums ohne Gegenstück in der Datei. */
  missing: { kind: PlanKind; linkId: string; appId: string }[];
  /**
   * `kind|ref` von Einträgen, die über einen beim Zusammenführen übernommenen
   * Link (mergedFromId) auf einen Datensatz zeigen, den schon ein anderer
   * Eintrag der Datei trägt — eine Dublette innerhalb dieses Baums, die in
   * der App zusammengeführt wurde. Sie überschreiben nichts („link“).
   */
  secondary: Set<string>;
  /**
   * `kind|ref` von Einträgen, die es an einer vorhandenen Person bzw.
   * Beziehung schon exakt gleich gibt (reuseEqualSubRecords): wiederverwenden
   * statt doppelt anlegen (Aktion `reuse`).
   */
  reused: Set<string>;
  otherTreeHits: number;
  /** Über die bloße Xref geprüfte Personen und die davon abgelehnten (ref → Eintrag, der unter der Nummer steht). */
  xrefChecked: number;
  xrefMismatches: Map<string, XrefMismatch>;
};

async function matchExisting(mapped: MappedImport, sourceTreeId: string, extraPersons: Record<string, string> = {}): Promise<Match> {
  const ids = Object.fromEntries(PLAN_KINDS.map((k) => [k, new Map<string, string>()])) as Match["ids"];
  const links = await prisma.importLink.findMany({
    where: { sourceTreeId },
    select: {
      id: true,
      entityType: true,
      externalKey: true,
      personId: true,
      relationshipId: true,
      eventId: true,
      personNameId: true,
      citationId: true,
      sourceId: true,
      mergedFromId: true,
    },
  });
  const entityId = (l: (typeof links)[number]) =>
    l.personId ?? l.relationshipId ?? l.eventId ?? l.personNameId ?? l.citationId ?? l.sourceId ?? null;
  // Mehrere Einträge unter demselben Schlüssel gibt es, wenn eine Xref schon
  // einmal abgelehnt wurde (siehe unten): dann entscheidet, wer passt.
  const byKey = new Map<string, (typeof links)[number][]>();
  for (const l of links) {
    if (!l.externalKey) continue;
    const key = `${l.entityType}|${l.externalKey}`;
    const list = byKey.get(key);
    if (list) list.push(l);
    else byKey.set(key, [l]);
  }
  const claimed = new Set<string>();
  const usedLinks = new Set<string>();
  const secondary = new Set<string>();
  const take = (kind: PlanKind, ref: string, id: string, linkId?: string, merged = false) => {
    // Zusammengeführte Dublette desselben Baums: zweiter Eintrag der Datei
    // mit eigenem Link auf denselben Datensatz — zuordnen, aber nicht
    // schreiben lassen.
    if (claimed.has(id) && linkId && merged) {
      ids[kind].set(ref, id);
      usedLinks.add(linkId);
      secondary.add(`${kind}|${ref}`);
      return true;
    }
    if (claimed.has(id)) return false;
    claimed.add(id);
    ids[kind].set(ref, id);
    if (linkId) usedLinks.add(linkId);
    return true;
  };

  for (const [ref, id] of Object.entries(extraPersons)) take("persons", ref, id);
  // Ursprüngliche Links zuerst, übernommene (mergedFromId) danach — so
  // schreibt bei einer zusammengeführten Dublette der Eintrag, dessen
  // Datensatz geblieben ist.
  type Link = (typeof links)[number];
  const takeHits = async (kind: PlanKind, hits: { ref: string; l: Link }[]) => {
    for (const { ref, l } of hits.sort((a, b) => Number(Boolean(a.l.mergedFromId)) - Number(Boolean(b.l.mergedFromId)))) {
      await pace();
      const id = entityId(l);
      if (id) take(kind, ref, id, l.id, Boolean(l.mergedFromId));
    }
  };

  // Personen: Eine bloße Xref gilt nur, wenn die Person dahinter passt.
  const personHits: { ref: string; l: Link }[] = [];
  const byXref: { ref: string; personIds: string[] }[] = [];
  for (const p of mapped.persons) {
    await pace();
    const found = byKey.get(`PERSON|${p.ref}`)?.filter((l) => l.personId);
    if (!found?.length) continue;
    if (p.ref.startsWith("XREF:")) byXref.push({ ref: p.ref, personIds: [...new Set(found.map((l) => l.personId!))] });
    else personHits.push({ ref: p.ref, l: found[found.length - 1] });
  }
  const checked = await findXrefMismatches(mapped, sourceTreeId, byXref);
  const xrefMismatches = checked.mismatches;
  // Personen, deren Nummer nicht (allein) sagt, wer sie sind: Ihre
  // Untereinträge und Beziehungen zählen nur, wenn der vorhandene Eintrag
  // wirklich an der zugeordneten Person hängt.
  const contested = new Set<string>();
  for (const { ref, personIds } of byXref) {
    const accepted = checked.accepted.get(ref);
    if (accepted) personHits.push({ ref, l: byKey.get(`PERSON|${ref}`)!.find((l) => l.personId === accepted)! });
    if (!accepted || personIds.length > 1 || (ids.persons.has(ref) && ids.persons.get(ref) !== accepted)) contested.add(ref);
  }
  await takeHits("persons", personHits.filter((h) => !ids.persons.has(h.ref)));

  // Personen über _UID (Fremdkennung), nur ohne fremden Baum
  let otherTreeHits = 0;
  const pending = mapped.personMeta.filter((m) => !ids.persons.has(m.ref) && m.uid);
  if (pending.length) {
    const hits = await inChunks(pending.map((m) => m.uid!), (c) =>
      prisma.externalId.findMany({
        where: { system: "UID", value: { in: c }, personId: { not: null } },
        select: { value: true, personId: true, person: { select: { importLinks: { select: { sourceTreeId: true, id: true } } } } },
      }),
    );
    const byUid = new Map<string, (typeof hits)[number]>();
    for (const h of hits) byUid.set(h.value.toUpperCase(), h);
    for (const m of pending) {
      await pace();
      const h = byUid.get(m.uid!.toUpperCase());
      if (!h?.personId) continue;
      // Mehrere Links je Person (nach dem Zusammenführen): ein Link dieses
      // Baums zählt; hat sie nur Links anderer Bäume, ist es ein Treffer im
      // fremden Baum (Vorschlag, keine Zuordnung).
      const links = h.person?.importLinks ?? [];
      const own = links.find((l) => l.sourceTreeId === sourceTreeId);
      if (!own && links.some((l) => l.sourceTreeId && l.sourceTreeId !== sourceTreeId)) {
        otherTreeHits++;
        continue;
      }
      take("persons", m.ref, h.personId, own?.id);
    }
  }

  // Beziehungen und Untereinträge über ihren Schlüssel
  const relByRef = new Map(mapped.relationships.map((r) => [r.ref, r]));
  const relContested = (ref: string) => {
    const r = relByRef.get(ref);
    return Boolean(r && (contested.has(r.fromRef) || contested.has(r.toRef)));
  };
  for (const kind of ["relationships", "names", "events", "citations"] as PlanKind[]) {
    const hits: { ref: string; l: Link }[] = [];
    const unsure: { ref: string; cands: Link[] }[] = [];
    for (const { ref } of mapped[kind] as { ref: string }[]) {
      await pace();
      const cands = byKey.get(`${KIND_ENTITY[kind]}|${ref}`)?.filter((l) => entityId(l));
      if (!cands?.length) continue;
      const owner = kind === "relationships" ? ref : mapped.owners[ref];
      if (cands.length === 1 && !contested.has(owner) && !relContested(owner)) hits.push({ ref, l: cands[0] });
      else unsure.push({ ref, cands });
    }
    if (unsure.length) {
      const carriers = await carriersOf(kind, unsure.flatMap((u) => u.cands.map((l) => entityId(l)!)));
      for (const { ref, cands } of unsure) {
        let want: string | undefined;
        if (kind === "relationships") {
          const r = relByRef.get(ref)!;
          const a = ids.persons.get(r.fromRef);
          const b = ids.persons.get(r.toRef);
          want = a && b ? pairOf(a, b) : undefined;
        } else {
          const owner = mapped.owners[ref];
          want = ids.persons.get(owner) ?? ids.relationships.get(owner);
        }
        const l = want ? cands.find((x) => carriers.get(entityId(x)!) === want) : undefined;
        if (l) hits.push({ ref, l });
      }
    }
    await takeHits(kind, hits);
  }

  // Beziehungen zwischen zugeordneten Personen
  const existingRels = new Set<string>();
  const appPersonIds = [...ids.persons.values()];
  if (appPersonIds.length) {
    const among = new Set(appPersonIds);
    const rels = (
      await inChunks(appPersonIds, (c) =>
        prisma.relationship.findMany({
          where: { fromPersonId: { in: c } },
          select: { id: true, type: true, fromPersonId: true, toPersonId: true, importLinks: { select: { id: true, sourceTreeId: true } } },
        }),
      )
    ).filter((r) => among.has(r.toPersonId));
    const relKey = (type: string, a: string, b: string) => (type === "PARTNER_OF" ? `${type}|${[a, b].sort().join("|")}` : `${type}|${a}|${b}`);
    const byPair = new Map(rels.map((r) => [relKey(r.type, r.fromPersonId, r.toPersonId), r]));
    for (const r of mapped.relationships) {
      await pace();
      if (ids.relationships.has(r.ref)) continue;
      const a = ids.persons.get(r.fromRef);
      const b = ids.persons.get(r.toRef);
      if (!a || !b) continue;
      const hit = byPair.get(relKey(r.type, a, b));
      if (!hit || claimed.has(hit.id)) continue;
      const own = hit.importLinks.find((l) => l.sourceTreeId === sourceTreeId);
      if (own) take("relationships", r.ref, hit.id, own.id);
      else {
        take("relationships", r.ref, hit.id);
        existingRels.add(r.ref);
      }
    }
  }

  // Quellen: Xref + Titel → Titel + Autor → Xref
  const sourceLinks = links.filter((l) => l.entityType === "SOURCE" && l.sourceId);
  if (sourceLinks.length) {
    const rows = await prisma.source.findMany({
      where: { id: { in: sourceLinks.map((l) => l.sourceId!) } },
      select: { id: true, title: true, author: true },
    });
    const info = new Map(rows.map((r) => [r.id, r]));
    const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    const free = () => sourceLinks.filter((l) => !usedLinks.has(l.id) && !claimed.has(l.sourceId!));
    const metaBy = new Map(mapped.sourceMeta.map((m) => [m.ref, m]));
    const items = mapped.sources;
    const withKey = (ref: string) => byKey.get(`SOURCE|${ref}`)?.filter((l) => l.sourceId) ?? [];
    // a) Schlüssel und Titel
    for (const s of items) {
      const l = withKey(s.ref).find((x) => norm(info.get(x.sourceId!)?.title) === norm(s.title));
      if (l) take("sources", s.ref, l.sourceId!, l.id);
    }
    // b) Titel + Autor eindeutig (umnummerierte Quelle)
    for (const s of items) {
      if (ids.sources.has(s.ref)) continue;
      const meta = metaBy.get(s.ref);
      const cands = free().filter(
        (l) => norm(info.get(l.sourceId!)?.title) === norm(s.title) && norm(info.get(l.sourceId!)?.author) === norm(meta?.author),
      );
      if (cands.length === 1) take("sources", s.ref, cands[0].sourceId!, cands[0].id);
    }
    // c) nur Schlüssel (Titel in der Quelle geändert). Auch hier ist die Xref
    // nur eine laufende Nummer: Sie gilt, wenn eine wiedererkannte Person die
    // Quelle in Datei und App zitiert (dieselbe Bedingung wie beim
    // Wiederverwenden) oder die Datei den Titel des letzten Imports trägt (in
    // der App geändert). Der Schlüssel eingebetteter Quellen ist ihr Text.
    const open = items
      .filter((s) => !ids.sources.has(s.ref))
      .flatMap((s) => withKey(s.ref).filter((l) => !usedLinks.has(l.id)).map((l) => ({ s, l })));
    const doubtful = open.filter((x) => x.s.ref.startsWith("XREF:"));
    const confirmed = await confirmedSources(mapped, sourceTreeId, ids, doubtful.map((x) => ({ ref: x.s.ref, title: x.s.title, sourceId: x.l.sourceId! })));
    for (const { s, l } of open) {
      if (ids.sources.has(s.ref) || usedLinks.has(l.id)) continue;
      if (s.ref.startsWith("XREF:") && !confirmed.has(`${s.ref}|${l.sourceId}`)) continue;
      take("sources", s.ref, l.sourceId!, l.id);
    }
  }

  // Fehlende
  const missing: Match["missing"] = [];
  const kindOf = Object.fromEntries(PLAN_KINDS.map((k) => [KIND_ENTITY[k], k])) as Record<string, PlanKind>;
  for (const l of links) {
    await pace();
    const kind = kindOf[l.entityType];
    const id = entityId(l);
    if (!kind || !id || usedLinks.has(l.id) || claimed.has(id)) continue;
    missing.push({ kind, linkId: l.id, appId: id });
  }
  return { ids, existingRels, missing, otherTreeHits, secondary, reused: new Set<string>(), xrefChecked: byXref.length, xrefMismatches };
}

const pairOf = (a: string, b: string) => [a, b].sort().join("|");

/**
 * Träger vorhandener Untereinträge: Person bzw. Beziehung, an der Name,
 * Ereignis oder Beleg hängt; bei Beziehungen das Personenpaar.
 */
async function carriersOf(kind: PlanKind, entityIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const owner = (o: { personId?: string | null; relationshipId?: string | null } | null | undefined) => o?.personId ?? o?.relationshipId ?? null;
  const add = (id: string, carrier: string | null) => {
    if (carrier) out.set(id, carrier);
  };
  const ids = [...new Set(entityIds)];
  if (kind === "relationships") {
    for (const r of await inChunks(ids, (c) => prisma.relationship.findMany({ where: { id: { in: c } }, select: { id: true, fromPersonId: true, toPersonId: true } }))) {
      add(r.id, pairOf(r.fromPersonId, r.toPersonId));
    }
  } else if (kind === "names") {
    for (const r of await inChunks(ids, (c) => prisma.personName.findMany({ where: { id: { in: c } }, select: { id: true, personId: true } }))) add(r.id, r.personId);
  } else if (kind === "events") {
    for (const r of await inChunks(ids, (c) => prisma.event.findMany({ where: { id: { in: c } }, select: { id: true, personId: true, relationshipId: true } }))) add(r.id, owner(r));
  } else if (kind === "citations") {
    const select = { id: true, personId: true, relationshipId: true, event: { select: { personId: true, relationshipId: true } } } as const;
    for (const r of await inChunks(ids, (c) => prisma.citation.findMany({ where: { id: { in: c } }, select }))) add(r.id, owner(r) ?? owner(r.event));
  }
  return out;
}

/** Quellen, bei denen die bloße Xref genügt (`ref|sourceId`), siehe Schritt c in matchExisting. */
async function confirmedSources(
  mapped: MappedImport,
  sourceTreeId: string,
  ids: Match["ids"],
  cands: { ref: string; title: string; sourceId: string }[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!cands.length) return out;
  const wanted = new Set(cands.map((c) => c.ref));
  const citedBy = new Map<string, Set<string>>();
  for (const c of mapped.citations) {
    if (!wanted.has(c.sourceRef)) continue;
    const owner = mapped.owners[c.ref];
    const id = ids.persons.get(owner) ?? ids.relationships.get(owner);
    if (id) citedBy.set(c.sourceRef, (citedBy.get(c.sourceRef) ?? new Set()).add(id));
  }
  const sourceIds = [...new Set(cands.map((c) => c.sourceId))];
  const carriers = new Map<string, Set<string>>();
  const select = { sourceId: true, personId: true, relationshipId: true, event: { select: { personId: true, relationshipId: true } } } as const;
  for (const c of await inChunks(sourceIds, (part) => prisma.citation.findMany({ where: { sourceId: { in: part } }, select }))) {
    const id = c.personId ?? c.relationshipId ?? c.event?.personId ?? c.event?.relationshipId;
    if (id) carriers.set(c.sourceId, (carriers.get(c.sourceId) ?? new Set()).add(id));
  }
  const titles = new Map<string, Set<string>>();
  const raws = await inChunks(sourceIds, (part) =>
    prisma.importRawRecord.findMany({
      where: { sourceId: { in: part }, recordType: RAW_TYPES.source, supersededAt: null, batch: { sourceTreeId } },
      select: { sourceId: true, content: true },
    }),
  );
  for (const r of raws) {
    const t = originalSourceTitle(r.content);
    if (t) titles.set(r.sourceId!, (titles.get(r.sourceId!) ?? new Set()).add(t));
  }
  for (const c of cands) {
    const shared = [...(citedBy.get(c.ref) ?? [])].some((id) => carriers.get(c.sourceId)?.has(id));
    if (shared || titles.get(c.sourceId)?.has(c.title)) out.add(`${c.ref}|${c.sourceId}`);
  }
  return out;
}

/** Familien, Entscheidungen usw. für den eigentlichen Lauf. */
export const applyDecisionsSchema = z.object({
  edited: z
    .object({
      default: z.enum(["keep", "file"]).default("keep"),
      overrides: z.record(z.enum(["keep", "file"])).default({}),
    })
    .default({}),
  missing: z.object({ delete: z.array(z.string().min(1)).max(100000).default([]) }).default({}),
  /**
   * Ausdrücklich gewählte Verknüpfungen: ref der neuen Person der Datei →
   * vorhandene Person. Ohne Eintrag gilt „neu anlegen“ (Standard, auch bei
   * „sicher“). Verknüpfen reichert an, überschreibt nie (`enrich` in
   * import-apply.ts); jede Wahl prüft der Server beim Ausführen nach.
   */
  suggestions: z
    .record(z.object({ personId: z.string().min(1).max(100), mode: z.literal("link").optional() }))
    .default({}),
  /**
   * Zweifelsfälle, als „andere Person — neu anlegen“ entschieden: ref der
   * Person der Datei → die vorhandenen Personen, die dabei gezeigt wurden.
   * „Dieselbe Person“ steht als Verknüpfung in `suggestions`.
   */
  different: z.record(z.array(z.string().min(1).max(100)).min(1).max(1000)).default({}),
  family: z
    .discriminatedUnion("mode", [
      z.object({ mode: z.literal("none") }),
      z.object({ mode: z.literal("existing"), familyIds: z.array(z.string().min(1)).min(1).max(50) }),
      z.object({ mode: z.literal("new"), name: z.string().trim().min(1).max(120) }),
    ])
    .default({ mode: "none" }),
  privacyUnassigned: z.boolean().default(false),
  downloadPhotos: z.boolean().default(false),
  /** „Trotzdem importieren“, obwohl die Datei vermutlich nicht zum gewählten Baum passt. */
  confirmTreeMismatch: z.boolean().default(false),
});
export type ApplyDecisions = z.input<typeof applyDecisionsSchema>;

type BuildOptions = {
  plan?: GedcomPlan;
  decisions?: z.infer<typeof applyDecisionsSchema>;
  familyIds?: string[];
  forPreview: boolean;
};

/** Eingabe für applyGenealogyImport: Aktionen je Eintrag aus Abgleich (+ Entscheidungen). */
function buildInput(mapped: MappedImport, match: Match, batchId: string, sourceTreeId: string, opts: BuildOptions) {
  const editedRefs = new Set(opts.plan?.items.filter((i) => i.group === "edited").map((i) => `${i.kind}|${i.ref}`) ?? []);
  const d = opts.decisions;
  const suggestion = d?.suggestions ?? {};
  const privacyRefs = new Set(mapped.personMeta.filter((m) => m.privacyMarked).map((m) => m.ref));
  const act = (kind: PlanKind, ref: string): { action: ImportAction; id?: string } => {
    const id = match.ids[kind].get(ref);
    if (kind === "persons" && suggestion[ref]) return { action: "enrich", id: suggestion[ref].personId };
    if (!id) return { action: "create" };
    if (kind === "relationships" && match.existingRels.has(ref)) return { action: "skip", id };
    if (match.reused.has(`${kind}|${ref}`)) return { action: "reuse", id };
    if (match.secondary.has(`${kind}|${ref}`)) return { action: "link", id };
    if (!opts.forPreview && editedRefs.has(`${kind}|${ref}`)) {
      const choice = d?.edited.overrides[ref] ?? d?.edited.default ?? "keep";
      return { action: choice === "file" ? "update" : "link", id };
    }
    return { action: "updateIfUnchanged", id };
  };
  const withAction = <T extends { ref: string }>(kind: PlanKind, list: T[]) =>
    list.map((x) => {
      const a = act(kind, x.ref);
      return { ...x, action: a.action, ...(a.id ? { id: a.id } : {}) };
    });
  return {
    batchId,
    sourceTreeId,
    familyIds: opts.familyIds ?? [],
    persons: withAction("persons", mapped.persons).map((p) =>
      opts.decisions?.privacyUnassigned && privacyRefs.has(p.ref) ? { ...p, familyIds: [] } : p,
    ),
    names: withAction("names", mapped.names),
    relationships: withAction("relationships", mapped.relationships),
    events: withAction("events", mapped.events),
    sources: withAction("sources", mapped.sources),
    citations: withAction("citations", mapped.citations),
    externalIds: [] as MappedImport["externalIds"],
    rawRecords: [] as MappedImport["rawRecords"],
  };
}

// ---------------------------------------------------------------------------
// Vorschau
// ---------------------------------------------------------------------------

const ROLLBACK = Symbol("rollback");

async function dryRun(scope: Scope, input: unknown): Promise<GenealogyImportResult> {
  let result: GenealogyImportResult | null = null;
  try {
    await prisma.$transaction(
      async (tx) => {
        result = await applyGenealogyImport(scope, input, { tx, onInvalid: "skip", dryRun: true, releaseInput: true });
        throw ROLLBACK;
      },
      { timeout: 10 * 60_000, maxWait: 10_000 },
    );
  } catch (err) {
    if (err !== ROLLBACK) throw err;
  }
  return result!;
}

async function treeCandidates(mapped: MappedImport): Promise<TreeCandidate[]> {
  const batches = await prisma.importBatch.findMany({
    where: { status: "COMPLETED", sourceTreeId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { sourceTreeId: true, fileName: true, createdAt: true, sourceSystemName: true },
  });
  const by = new Map<string, TreeCandidate>();
  const importDir = await loadImportDirectory();
  for (const b of batches) {
    const c = by.get(b.sourceTreeId!);
    if (c) c.batches++;
    else
      by.set(b.sourceTreeId!, {
        sourceTreeId: b.sourceTreeId!,
        // Buchstabe und (falls vergeben) Anzeigename des Imports voran — wie überall sonst.
        label: `${importDir.get(b.sourceTreeId)?.letter ?? "?"} · ${importDir.get(b.sourceTreeId)?.displayName ? `${importDir.get(b.sourceTreeId)!.displayName} — ` : ""}${b.fileName}${b.sourceSystemName ? ` (${b.sourceSystemName})` : ""}`,
        lastImportAt: b.createdAt.toISOString(),
        batches: 1,
        uidOverlap: 0,
      });
  }
  const uids = mapped.personMeta.map((m) => m.uid).filter((x): x is string => Boolean(x));
  if (uids.length && by.size) {
    for (let i = 0; i < uids.length; i += 5000) {
      const hits = await prisma.externalId.findMany({
        where: { system: "UID", value: { in: uids.slice(i, i + 5000) }, personId: { not: null } },
        select: { person: { select: { importLinks: { select: { sourceTreeId: true } } } } },
      });
      for (const h of hits) {
        const trees = new Set((h.person?.importLinks ?? []).map((l) => l.sourceTreeId).filter((t): t is string => Boolean(t)));
        for (const t of trees) {
          const c = by.get(t);
          if (c) c.uidOverlap++;
        }
      }
    }
  }
  return [...by.values()];
}

export type TreeChoice = { mode: "auto" } | { mode: "existing"; sourceTreeId: string } | { mode: "new" };
const treeChoiceSchema = z
  .discriminatedUnion("mode", [
    z.object({ mode: z.literal("auto") }),
    z.object({ mode: z.literal("existing"), sourceTreeId: z.string().min(1).max(300) }),
    z.object({ mode: z.literal("new") }),
  ])
  .default({ mode: "auto" });

/**
 * Vorschau berechnen und speichern. Der Suchindex wartet währenddessen (lib/search/hold.ts):
 * Einlesen, Abgleich mit dem Bestand und Probelauf brauchen Kerne und
 * Arbeitsspeicher selbst.
 */
function computePlan(scope: Scope, batch: { id: string; fileName: string }, bytes: Buffer, choiceInput: unknown): Promise<GedcomPlan> {
  return withSearchHold(() => withImportSteps("Vorschau", async () => {
    const t = performance.now();
    const plan = await computePlanHeld(scope, batch, bytes, choiceInput);
    importStep("Plan speichern");
    await savePlan(plan);
    // Zeitmessung ohne Namen oder Inhalte (Betrieb: wie lange dauert es auf der NAS?)
    console.log(`[import] Vorschau berechnet: ${plan.items.length} Einträge, ${Math.round(performance.now() - t)} ms, RSS ${rssMb()} MB`);
    return plan;
  }));
}

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

async function computePlanHeld(scope: Scope, batch: { id: string; fileName: string }, bytes: Buffer, choiceInput: unknown): Promise<GedcomPlan> {
  const started = performance.now();
  const choice = parseOrThrow(treeChoiceSchema.safeParse(choiceInput ?? undefined));
  const { mapped, facts } = await readForPlan(bytes);
  const detected = facts.detected;
  importStep("Bäume");
  const candidates = await treeCandidates(mapped);

  let sourceTreeId: string;
  let treeMode: GedcomPlan["treeMode"];
  if (choice.mode === "existing") {
    if (!candidates.some((c) => c.sourceTreeId === choice.sourceTreeId)) throw validationError([{ path: "sourceTreeId", message: "Unbekannter Baum" }]);
    sourceTreeId = choice.sourceTreeId;
    treeMode = "existing";
  } else if (choice.mode === "new") {
    sourceTreeId = `NEU:${batch.id}`;
    treeMode = "new";
  } else if (detected) {
    sourceTreeId = detected;
    treeMode = "detected";
  } else {
    const withUid = mapped.personMeta.filter((m) => m.uid).length;
    const best = [...candidates].sort((a, b) => b.uidOverlap - a.uidOverlap)[0];
    if (best && withUid > 0 && best.uidOverlap >= withUid * 0.5) {
      sourceTreeId = best.sourceTreeId;
      treeMode = "overlap";
    } else {
      sourceTreeId = `NEU:${batch.id}`;
      treeMode = "new";
    }
  }
  await prisma.importBatch.update({ where: { id: batch.id }, data: { sourceTreeId } });

  importStep("Abgleich");
  const match = await matchExisting(mapped, sourceTreeId);
  // Exakt Gleiches an wiedererkannten Personen (Verknüpfungen wählt der
  // Administrator erst danach — beim Übernehmen kommt dort weiteres dazu).
  importStep("Gleiches wiederverwenden");
  await reuseEqualSubRecords(mapped, match, {});
  dropReusedFromMissing(match);
  importStep("Probelauf");
  const dry = await dryRun(scope, buildInput(mapped, match, batch.id, sourceTreeId, { forPreview: true }));
  importStep("Einträge");

  // --- Einträge ------------------------------------------------------------------
  const personLabel = new Map(mapped.personMeta.map((m) => [m.ref, m.label]));
  const relLabel = new Map(
    mapped.relationships.map((r) => [
      r.ref,
      `${personLabel.get(r.fromRef) ?? "?"} ${r.type === "PARTNER_OF" ? "⚭" : "→"} ${personLabel.get(r.toRef) ?? "?"}`,
    ]),
  );
  const relByRef = new Map(mapped.relationships.map((r) => [r.ref, r]));
  const ownerLabel = (ref: string) => personLabel.get(ref) ?? relLabel.get(ref) ?? "";
  const sourceTitle = new Map(mapped.sources.map((s) => [s.ref, s.title]));
  const labelOf = (kind: PlanKind, x: Record<string, unknown>): string => {
    switch (kind) {
      case "persons":
        return personLabel.get(x.ref as string) ?? String(x.givenName);
      case "relationships":
        return relLabel.get(x.ref as string) ?? "";
      case "names":
        return `${PERSON_NAME_TYPE_LABEL[x.type as PersonNameTypeName]}: ${[x.givenName, x.familyName].filter(Boolean).join(" ")} — ${ownerLabel(mapped.owners[x.ref as string])}`;
      case "events":
        return `${eventTitle({ type: x.type as EventTypeName, label: x.label as string | null })}${x.isAlternative ? " (abweichende Angabe)" : ""} — ${ownerLabel(mapped.owners[x.ref as string])}`;
      case "sources":
        return String(x.title);
      case "citations":
        return `Beleg „${sourceTitle.get(x.sourceRef as string) ?? "?"}“ — ${ownerLabel(mapped.owners[x.ref as string])}`;
    }
  };
  const OUTCOME_GROUP: Record<string, PlanGroup> = {
    created: "new",
    updated: "changed",
    unchanged: "unchanged",
    skippedEdited: "edited",
    skipped: "existing",
    // Verknüpfen gibt es nur beim Ausführen, nie in der Vorschau.
    linked: "existing",
    // Exakt gleich schon vorhanden (reuseEqualSubRecords): nicht doppelt anlegen.
    reused: "existing",
    invalid: "invalid",
  };
  const invalidReason = new Map<string, string>();
  for (const i of dry.invalid) if (!invalidReason.has(`${i.section}|${i.ref}`)) invalidReason.set(`${i.section}|${i.ref}`, i.message);

  const items: PlanItem[] = [];
  const counts = emptyCounts();
  const reused = Object.fromEntries(PLAN_KINDS.map((k) => [k, 0])) as Record<PlanKind, number>;
  const newPersons = new Set<string>();
  // Zusammengeführte Einträge (docs/fachlich/dubletten.md): Hat die
  // Datei seit dem letzten Import nichts Neues dazu, ist „in der App
  // geändert“ nur die Folge des Zusammenführens — keine Frage an den
  // Administrator. Sie zählen als unverändert, der App-Stand bleibt. Bringt
  // die Datei Neues (Konflikt), bleiben sie unter „in der App geändert“.
  const mergedIds = new Set<string>();
  {
    const editedIds = (kind: PlanKind) =>
      (mapped[kind] as { ref: string }[])
        .filter((x) => dry.outcomes[kind][x.ref] === "skippedEdited" && !dry.changes[kind][x.ref]?.fileChangedSinceImport)
        .map((x) => match.ids[kind].get(x.ref))
        .filter((x): x is string => Boolean(x));
    const or = (["persons", "relationships", "events", "names", "citations"] as const)
      .map((k) => ({ col: ({ persons: "personId", relationships: "relationshipId", events: "eventId", names: "personNameId", citations: "citationId" } as const)[k], ids: editedIds(k) }))
      .filter((x) => x.ids.length);
    for (const x of or) {
      for (const l of await inChunks(x.ids, (c) =>
        prisma.importLink.findMany({
          where: { mergedAt: { not: null }, [x.col]: { in: c } },
          select: { personId: true, relationshipId: true, eventId: true, personNameId: true, citationId: true },
        }),
      )) {
        const id = l.personId ?? l.relationshipId ?? l.eventId ?? l.personNameId ?? l.citationId;
        if (id) mergedIds.add(id);
      }
    }
  }
  for (const kind of PLAN_KINDS) {
    for (const x of mapped[kind] as Record<string, unknown>[]) {
      await pace();
      const ref = x.ref as string;
      const outcome = dry.outcomes[kind][ref] ?? "invalid";
      const quietMerged = outcome === "skippedEdited" && mergedIds.has(match.ids[kind].get(ref) ?? "");
      const g = quietMerged ? "unchanged" : OUTCOME_GROUP[outcome];
      if (kind === "persons" && g === "new") newPersons.add(ref);
      const item: PlanItem = { ref, kind, group: g, label: labelOf(kind, x) };
      const mismatch = kind === "persons" && g === "new" ? match.xrefMismatches.get(ref) : undefined;
      if (mismatch) item.reason = `Unter derselben Nummer steht in der App „${existingLabel(mismatch)}“ — passt nicht zusammen, bitte oben entscheiden`;
      const appId = match.ids[kind].get(ref);
      if (appId) item.appId = appId;
      const ch = dry.changes[kind][ref];
      if (ch && (g === "changed" || g === "edited")) {
        item.fields = ch.fields;
        if (g === "edited") item.conflict = ch.fileChangedSinceImport;
      }
      if (g === "invalid") {
        item.reason = invalidReason.get(`${kind}|${ref}`) ?? "ungültig";
        // Abgelehnte Beziehung (samt ihren Ereignissen und Belegen): das
        // Original der Familie bleibt bei einer beteiligten Person (applyGenealogyImport).
        const relRef = kind === "relationships" ? ref : mapped.owners[ref];
        const rel = relRef ? relByRef.get(relRef) : undefined;
        if (rel && dry.outcomes.relationships[rel.ref] === "invalid") {
          const keeper = personLabel.get(rel.fromRef) ?? personLabel.get(rel.toRef) ?? "einer beteiligten Person";
          item.reason += ` — nicht übernehmbar, Original bleibt bei ${keeper} erhalten`;
        }
      }
      if (g === "existing") {
        item.reason =
          outcome === "reused"
            ? "Gibt es an dieser Person schon genau gleich — wird wiederverwendet, nicht doppelt angelegt"
            : "Gibt es in der App schon (nicht aus diesem Baum) — bleibt unverändert";
        if (outcome === "reused") reused[kind]++;
      }
      counts[kind][g]++;
      items.push(item);
    }
  }

  // Fehlende: Bezeichnung aus der App, Untereinträge fehlender Personen nicht einzeln
  importStep("Fehlende");
  const missingIds = (k: PlanKind) => match.missing.filter((m) => m.kind === k).map((m) => m.appId);
  const missingPersons = new Set(missingIds("persons"));
  const labels = await appLabels(match.missing);
  for (const m of match.missing) {
    const info = labels.get(m.appId);
    if (!info) continue;
    if (m.kind !== "persons" && info.ownerPersonIds.some((p) => missingPersons.has(p))) continue;
    items.push({ ref: `MISSING:${m.linkId}`, kind: m.kind, group: "missing", label: info.label, appId: m.appId, linkId: m.linkId });
    counts[m.kind].missing++;
  }

  // Vorschläge für neue Personen: gegen alle vorhandenen Personen (von Hand
  // erfasste und aus anderen Importen), derselbe Abgleich wie „Importe
  // verbinden“. Wiedererkannte Personen dieser Datei sind keine Kandidaten.
  let suggestionCount = 0;
  importStep("Vorschläge");
  const linked = await suggestImportLinks(scope, { mapped, newRefs: newPersons, matched: match.ids.persons, sourceTreeId });
  const treeMismatch = treeMismatchOf(mapped, match.xrefChecked, match.xrefMismatches);
  importStep("Zweifelsfälle");
  const doubtful = doubtfulCases(match.xrefMismatches, match.ids.persons);
  dropDoubtfulPairs(linked, doubtful);
  const doubtfulInfo = await describeDoubtful(mapped, doubtful, match.xrefMismatches, match.ids.persons);
  let doubtfulSuggested = 0;
  for (const item of items) {
    if (item.kind !== "persons" || item.group === "missing") continue;
    const info = doubtfulInfo.get(item.ref);
    if (info) {
      item.doubtful = info;
      if (linked.byRef.get(item.ref)?.length) doubtfulSuggested++;
    }
    if (item.group !== "new") continue;
    const s = linked.byRef.get(item.ref);
    if (!s?.length) continue;
    item.suggestions = s;
    suggestionCount++;
  }

  // Privatsphäre und Fotos
  importStep("Prüfberichte");
  const privacyMarked = mapped.personMeta.filter((m) => m.privacyMarked);
  const recentNew = recentWithoutDeath(mapped.personMeta.filter((m) => newPersons.has(m.ref)));
  const storedPhotos = await sumInChunks(mapped.photos.map((p) => p.key), (c) =>
    prisma.importLink.count({ where: { sourceTreeId, entityType: "MEDIA", externalKey: { in: c } } }),
  );

  return {
    version: PLAN_VERSION,
    batchId: batch.id,
    fileName: batch.fileName,
    createdAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - started),
    sourceTreeId,
    treeMode,
    detectedTreeId: detected,
    isUpdate: candidates.some((c) => c.sourceTreeId === sourceTreeId),
    treeCandidates: candidates,
    header: facts.header,
    counts,
    reused,
    items,
    diagnostics: facts.diagnostics,
    warnings: facts.warnings,
    mappingNotes: group(mapped.notes),
    unknownTags: facts.unknownTags,
    lossless: facts.lossless,
    records: facts.records,
    privacy: {
      marked: privacyMarked.length,
      markedNew: privacyMarked.filter((m) => newPersons.has(m.ref)).length,
      recentWithoutDeath: recentWithoutDeath(mapped.personMeta),
      recentWithoutDeathNew: recentNew,
    },
    photos: {
      total: mapped.photos.length,
      newPersons: mapped.photos.filter((p) => newPersons.has(p.personRef)).length,
      alreadyStored: storedPhotos,
      localPaths: mapped.counts.localMediaPaths,
    },
    suggestions: suggestionCount,
    links: linked.summary,
    otherTreeHits: match.otherTreeHits,
    treeMismatch,
    doubtful,
    doubtfulSuggested,
  };
}

/** Bezeichnungen fehlender Datensätze aus der App (+ Träger-Personen). */
async function appLabels(missing: Match["missing"]): Promise<Map<string, { label: string; ownerPersonIds: string[] }>> {
  const out = new Map<string, { label: string; ownerPersonIds: string[] }>();
  const idsOf = (k: PlanKind) => missing.filter((m) => m.kind === k).map((m) => m.appId);
  const pName = (p: { givenName: string; familyName: string | null } | null) => (p ? `${p.givenName} ${p.familyName ?? ""}`.trim() : "?");
  for (const p of await prisma.person.findMany({ where: { id: { in: idsOf("persons") } }, select: { id: true, givenName: true, familyName: true } })) {
    out.set(p.id, { label: pName(p), ownerPersonIds: [] });
  }
  const sel = { givenName: true, familyName: true } as const;
  for (const r of await prisma.relationship.findMany({
    where: { id: { in: idsOf("relationships") } },
    select: { id: true, type: true, fromPersonId: true, toPersonId: true, fromPerson: { select: sel }, toPerson: { select: sel } },
  })) {
    out.set(r.id, { label: `${pName(r.fromPerson)} ${r.type === "PARTNER_OF" ? "⚭" : "→"} ${pName(r.toPerson)}`, ownerPersonIds: [r.fromPersonId, r.toPersonId] });
  }
  for (const e of await prisma.event.findMany({
    where: { id: { in: idsOf("events") } },
    select: { id: true, type: true, label: true, personId: true, person: { select: sel }, relationship: { select: { fromPersonId: true, toPersonId: true } } },
  })) {
    out.set(e.id, {
      label: `${eventTitle({ type: e.type as EventTypeName, label: e.label })} — ${pName(e.person)}`,
      ownerPersonIds: e.personId ? [e.personId] : e.relationship ? [e.relationship.fromPersonId, e.relationship.toPersonId] : [],
    });
  }
  for (const n of await prisma.personName.findMany({ where: { id: { in: idsOf("names") } }, select: { id: true, type: true, givenName: true, familyName: true, personId: true, person: { select: sel } } })) {
    out.set(n.id, { label: `${PERSON_NAME_TYPE_LABEL[n.type as PersonNameTypeName]}: ${[n.givenName, n.familyName].filter(Boolean).join(" ")} — ${pName(n.person)}`, ownerPersonIds: [n.personId] });
  }
  for (const c of await prisma.citation.findMany({
    where: { id: { in: idsOf("citations") } },
    select: { id: true, personId: true, relationship: { select: { fromPersonId: true, toPersonId: true } }, source: { select: { title: true } }, person: { select: sel } },
  })) {
    out.set(c.id, {
      label: `Beleg „${c.source.title}“ — ${pName(c.person)}`,
      ownerPersonIds: c.personId ? [c.personId] : c.relationship ? [c.relationship.fromPersonId, c.relationship.toPersonId] : [],
    });
  }
  for (const s of await prisma.source.findMany({ where: { id: { in: idsOf("sources") } }, select: { id: true, title: true } })) {
    out.set(s.id, { label: s.title, ownerPersonIds: [] });
  }
  return out;
}

async function savePlan(plan: GedcomPlan) {
  dropPlanCache(plan.batchId);
  await putObject(planKey(plan.batchId), Buffer.from(JSON.stringify(plan), "utf8"));
}

/**
 * Zuletzt gelesener Plan, kurz im Speicher: Die Vorschau fragt ihre Einträge
 * seitenweise ab (mehrere Gruppen zugleich, Suche bei jeder Eingabe) — ohne
 * Zwischenspeicher läse und zerlegte jede Abfrage die ganze Plan-Datei, bei
 * großen Dateien Dutzende MB je Klick. Ein Eintrag, verfällt nach
 * PLAN_CACHE_IDLE_MS ohne Abfrage; neu berechnen oder verwerfen leert ihn.
 * Leser verändern den Plan nicht. Über globalThis, damit alle Routen
 * denselben sehen.
 */
const PLAN_CACHE_IDLE_MS = 2 * 60_000;
type PlanCacheEntry = { batchId: string; plan: Promise<GedcomPlan>; timer: ReturnType<typeof setTimeout> | null };
const planCacheHolder = globalThis as unknown as { __gedcomPlanCache?: PlanCacheEntry | null };

function dropPlanCache(batchId?: string) {
  const c = planCacheHolder.__gedcomPlanCache;
  if (!c || (batchId && c.batchId !== batchId)) return;
  if (c.timer) clearTimeout(c.timer);
  planCacheHolder.__gedcomPlanCache = null;
}

async function readPlan(batchId: string): Promise<GedcomPlan> {
  const buf = await getObjectBuffer(planKey(batchId));
  if (!buf) throw notFoundError("Importvorschau");
  return JSON.parse(buf.toString("utf8")) as GedcomPlan;
}

function loadPlan(batchId: string): Promise<GedcomPlan> {
  let c = planCacheHolder.__gedcomPlanCache;
  if (!c || c.batchId !== batchId) {
    dropPlanCache();
    const entry: PlanCacheEntry = { batchId, plan: readPlan(batchId), timer: null };
    entry.plan.catch(() => {
      if (planCacheHolder.__gedcomPlanCache === entry) dropPlanCache();
    });
    planCacheHolder.__gedcomPlanCache = c = entry;
  }
  if (c.timer) clearTimeout(c.timer);
  c.timer = setTimeout(() => dropPlanCache(batchId), PLAN_CACHE_IDLE_MS);
  c.timer.unref?.();
  return c.plan;
}

const summaryOf = (plan: GedcomPlan): GedcomPlanSummary => {
  const { items: _items, ...rest } = plan;
  return rest;
};

/**
 * Datei hochladen, Lauf anlegen (Original wird aufbewahrt), Vorschau
 * berechnen. Schreibt außer Lauf, Originaldatei und Plan nichts.
 */
export async function startGedcomImport(
  scope: Scope,
  file: { fileName: string; bytes: Buffer },
  choice?: TreeChoice,
): Promise<GedcomPlanSummary> {
  assertAdmin(scope);
  const { bytes } = await extractGedcom(file.fileName, file.bytes);
  const head = parseGedcom(bytes.subarray(0, Math.min(bytes.length, 64 * 1024))).document.header;
  if (!head.sourceId && !head.gedcomVersion && !/\.ged$/i.test(file.fileName) && !/\.zip$/i.test(file.fileName)) {
    throw validationError([{ path: "file", message: "Das ist keine GEDCOM-Datei" }]);
  }
  const batch = await createImportBatch(
    scope,
    {
      format: "GEDCOM",
      fileName: file.fileName,
      sourceTreeId: detectSourceTreeId(head),
      sourceSystem: head.sourceId,
      sourceSystemName: head.sourceName,
      sourceVersion: head.sourceVersion,
      gedcomVersion: head.gedcomVersion,
      charset: head.charset,
      header: { ...head, extensions: undefined },
    },
    file.bytes,
  );
  // Ältere, nie ausgeführte Vorschau derselben Datei und alte Vorschauen verwerfen
  await discardStalePreviews(scope, { fileSha256: batch.fileSha256, exceptId: batch.id });
  try {
    const plan = await computePlan(scope, batch, bytes, choice);
      return summaryOf(plan);
  } catch (err) {
    await finishImportBatch(scope, batch.id, { status: "FAILED", notes: "Vorschau fehlgeschlagen" }).catch(() => {});
    throw err;
  }
}

async function pendingBatch(batchId: string) {
  const b = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!b || b.format !== "GEDCOM") throw notFoundError("Importlauf");
  return b;
}

async function batchBytes(scope: Scope, batchId: string, fileName: string): Promise<Buffer> {
  const buf = await readImportBatchFile(scope, batchId);
  if (!buf) throw notFoundError("Originaldatei des Laufs");
  return (await extractGedcom(fileName, buf)).bytes;
}

/**
 * Eine schon ausgeführte Datei erneut einlesen — aus dem aufbewahrten
 * Original, ohne sie neu hochzuladen (z.B. damit verbesserte Zuordnungen wie
 * die Einordnung der Quellen greifen). Ergibt einen neuen Lauf mit der
 * üblichen Vorschau; geschrieben wird erst nach Bestätigung. Der alte Lauf
 * und seine Datei bleiben unangetastet. Nur Administratoren.
 */
export async function rereadGedcomBatch(scope: Scope, batchId: string): Promise<GedcomPlanSummary> {
  assertAdmin(scope);
  const b = await pendingBatch(batchId);
  if (b.status !== "COMPLETED") throw conflictError("Nur ausgeführte Importe lassen sich erneut einlesen");
  const original = await readImportBatchFile(scope, batchId);
  if (!original) throw notFoundError("Originaldatei des Laufs");
  return startGedcomImport(scope, { fileName: b.fileName, bytes: original });
}

/** Vorschau mit anderer Wahl des Quell-Baums neu berechnen. */
export async function recomputeGedcomPreview(scope: Scope, batchId: string, choice: TreeChoice): Promise<GedcomPlanSummary> {
  assertAdmin(scope);
  const b = await pendingBatch(batchId);
  if (b.status !== "PENDING") throw conflictError("Dieser Import ist bereits abgeschlossen");
  const plan = await computePlan(scope, b, await batchBytes(scope, batchId, b.fileName), choice);
  return summaryOf(plan);
}

export async function getGedcomPlan(scope: Scope, batchId: string): Promise<GedcomPlanSummary & { status: string; result: unknown }> {
  assertAdmin(scope);
  const b = await pendingBatch(batchId);
  return { ...summaryOf(await loadPlan(batchId)), status: b.status, result: b.status === "COMPLETED" ? b.counts : null };
}

/** Einträge einer Gruppe seitenweise. */
export async function listGedcomPlanItems(
  scope: Scope,
  batchId: string,
  query: { kind?: PlanKind; group?: PlanGroup; offset?: number; limit?: number; q?: string; suggest?: SuggestionClass; doubtful?: boolean },
): Promise<{ total: number; items: PlanItem[] }> {
  assertAdmin(scope);
  await pendingBatch(batchId);
  const plan = await loadPlan(batchId);
  const q = query.q?.trim().toLowerCase();
  const list = plan.items.filter(
    (i) =>
      (!query.kind || i.kind === query.kind) &&
      (!query.group || i.group === query.group) &&
      // Vorschläge: neue Personen, deren bester Vorschlag in dieser Klasse liegt.
      (!query.suggest || i.suggestions?.[0]?.cls === query.suggest) &&
      (!query.doubtful || i.doubtful) &&
      (!q || i.label.toLowerCase().includes(q)),
  );
  const offset = Math.max(0, query.offset ?? 0);
  const limit = Math.max(1, Math.min(500, query.limit ?? 50));
  return { total: list.length, items: list.slice(offset, offset + limit) };
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export type GedcomApplyResult = {
  batchId: string;
  alreadyApplied: boolean;
  /** Dieser Aufruf hat die Nacharbeiten eines unterbrochenen Laufs nachgeholt. */
  resumed?: boolean;
  durationMs: number;
  counts: Record<PlanKind, Record<string, number>>;
  invalid: number;
  externalIds: number;
  rawRecords: number;
  supersededRawRecords: number;
  markedMissing: number;
  deleted: { kind: PlanKind; count: number }[];
  deleteErrors: string[];
  familyId: string | null;
  photos: PhotoDownloadReport | null;
};

/**
 * Import ausführen. Der Suchindex wartet bis zum Ende (Transaktion, Löschen
 * auf Wunsch, Fotos) und holt danach von selbst nach (lib/search/hold.ts).
 */
export function applyGedcomImport(
  scope: Scope,
  batchId: string,
  decisionsInput: unknown,
  /** Nur für Tests: Namensauflösung/Verbindung der Foto-Abrufe ersetzen. */
  internal: { photoFetch?: SafeFetchOptions } = {},
): Promise<GedcomApplyResult> {
  return withSearchHold(() => withImportSteps("Übernehmen", async () => {
    const t = performance.now();
    const r = await applyGedcomImportHeld(scope, batchId, decisionsInput, internal);
    if (!r.alreadyApplied) {
      const n = Object.values(r.counts).reduce((sum, c) => sum + Object.values(c).reduce((a, b) => a + b, 0), 0);
      console.log(`[import] Übernommen: ${n} Einträge verarbeitet, ${Math.round(performance.now() - t)} ms, RSS ${rssMb()} MB`);
    }
    return r;
  }));
}

async function applyGedcomImportHeld(
  scope: Scope,
  batchId: string,
  decisionsInput: unknown,
  internal: { photoFetch?: SafeFetchOptions },
): Promise<GedcomApplyResult> {
  assertAdmin(scope);
  const started = performance.now();
  const decisions = parseOrThrow(applyDecisionsSchema.safeParse(decisionsInput ?? {}));
  const b = await pendingBatch(batchId);
  if (b.status === "COMPLETED") {
    // Daten schon geschrieben. Stehen Nacharbeiten offen (Neustart dazwischen),
    // holt dieser Aufruf sie nach — mit den damals gewählten Entscheidungen.
    const resumed = openFollowUp(b.followUp) !== null && !followUpRunning(batchId);
    if (resumed) nameChangeSet(scope, `Nacharbeiten zum GEDCOM-Import „${b.fileName}“`, "IMPORT");
    const r = await runFollowUp(scope, batchId, internal.photoFetch);
    return resumed ? { ...r, alreadyApplied: false, resumed } : { ...r, alreadyApplied: true };
  }
  if (b.status !== "PENDING") throw conflictError("Dieser Import ist fehlgeschlagen — bitte die Datei erneut hochladen");
  nameChangeSet(scope, `GEDCOM-Import „${b.fileName}“`, "IMPORT");
  importStep("Plan laden");
  const plan = await loadPlan(batchId);
  const sourceTreeId = plan.sourceTreeId;

  if (decisions.family.mode === "existing") {
    const n = await prisma.family.count({ where: { id: { in: decisions.family.familyIds } } });
    if (n !== decisions.family.familyIds.length) throw validationError([{ path: "family", message: "Unbekannte Familie" }]);
  }
  if (decisions.family.mode === "new" && (await prisma.family.count({ where: { name: decisions.family.name } }))) {
    throw validationError([{ path: "family", message: "Eine Familie mit diesem Namen gibt es schon" }]);
  }

  const { mapped } = await parseAndMap(await batchBytes(scope, batchId, b.fileName));
  importStep("Abgleich");
  const plain = await matchExisting(mapped, sourceTreeId);
  assertTreeFits(plan, mapped, plain, decisions.confirmTreeMismatch);
  // Zweifelsfälle am heutigen Stand, nicht nach der Liste der Vorschau.
  assertDoubtfulDecided(doubtfulCases(plain.xrefMismatches, plain.ids.persons), decisions, fileLabels(plan));
  // Jede gewählte Verknüpfung exakt nachprüfen — bei einer Abweichung wird
  // nichts importiert (auch nicht still neu angelegt), sondern gemeldet.
  await verifyImportLinks(scope, plan, mapped, plain, decisions.suggestions, sourceTreeId);
  // Ohne gewählte Verknüpfungen ergäbe ein zweiter Abgleich genau `plain`
  // (gleiche Eingabe, dazwischen wird nichts geschrieben) — nicht doppelt rechnen.
  const chosenPersons = Object.fromEntries(Object.entries(decisions.suggestions).map(([ref, s]) => [ref, s.personId]));
  let match = plain;
  if (Object.keys(chosenPersons).length) {
    importStep("Abgleich mit Verknüpfungen");
    match = await matchExisting(mapped, sourceTreeId, chosenPersons);
  }
  importStep("Gleiches wiederverwenden");
  await reuseEqualSubRecords(mapped, match, decisions.suggestions);
  dropReusedFromMissing(match);
  // Was die Datei jetzt doch trägt (wiederverwendet oder verknüpft), fehlt nicht mehr.
  const presentAppIds = new Set(PLAN_KINDS.flatMap((k) => [...match.ids[k].values()]));

  // Fremdkennungen nur, wo sie fehlen
  importStep("Fremdkennungen");
  const input = buildInput(mapped, match, batchId, sourceTreeId, { plan, decisions, forPreview: false });
  const targetId = (x: { personRef?: string; relationshipRef?: string; eventRef?: string; sourceRef?: string }) =>
    x.personRef
      ? (match.ids.persons.get(x.personRef) ?? decisions.suggestions[x.personRef]?.personId)
      : x.relationshipRef
        ? match.ids.relationships.get(x.relationshipRef)
        : x.eventRef
          ? match.ids.events.get(x.eventRef)
          : x.sourceRef
            ? match.ids.sources.get(x.sourceRef)
            : undefined;
  const existingTargets = mapped.externalIds.map(targetId).filter((x): x is string => Boolean(x));
  const have = new Set<string>();
  for (let i = 0; i < existingTargets.length; i += 2000) {
    const chunk = existingTargets.slice(i, i + 2000);
    const rows = await prisma.externalId.findMany({
      where: { OR: [{ personId: { in: chunk } }, { relationshipId: { in: chunk } }, { eventId: { in: chunk } }, { sourceId: { in: chunk } }] },
      select: { system: true, value: true, personId: true, relationshipId: true, eventId: true, sourceId: true },
    });
    for (const r of rows) have.add(`${r.system}|${r.value}|${r.personId ?? r.relationshipId ?? r.eventId ?? r.sourceId}`);
  }
  input.externalIds = mapped.externalIds.filter((x) => {
    const t = targetId(x);
    return !t || !have.has(`${x.system}|${x.value}|${t}`);
  });

  // Rohdaten nur, wo sie sich geändert haben (je Träger alle oder keine)
  importStep("Rohdaten vergleichen");
  input.rawRecords = await changedRawRecords(mapped, match, decisions, sourceTreeId);
  // Ab hier braucht das Übernehmen vom Abbild nur noch die Fotos: Die Einträge
  // stecken in `input`, die Rohdaten (Kopie der ganzen Datei) nur noch, soweit
  // sie geschrieben werden. Den Rest freigeben.
  releaseMapped(mapped);

  const deleteRefs = new Set(decisions.missing.delete);
  const missingItems = plan.items.filter((i) => i.group === "missing");
  // Was gerade wiederverwendet oder verknüpft wird, ist nicht fehlend — nie löschen.
  const toDelete = missingItems.filter((i) => deleteRefs.has(i.ref) && !presentAppIds.has(i.appId!));
  const toMark = missingItems.filter((i) => !deleteRefs.has(i.ref) && i.linkId && !presentAppIds.has(i.appId!));

  const matchedPersons = [...new Set(match.ids.persons.values())];
  let familyId: string | null = null;
  const state: { applied: GenealogyImportResult | null; already: boolean } = { applied: null, already: false };
  await prisma.$transaction(
    async (tx) => {
      // Zuerst die gemeinsame Sperre: Beziehungen und Zusammenführungen aus der
      // App oder über den KI-Zugang warten bis zum Ende des Imports.
      await lockFamilyGraph(tx);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${batchId}))`;
      const fresh = await tx.importBatch.findUnique({ where: { id: batchId }, select: { status: true } });
      if (fresh?.status !== "PENDING") {
        state.already = true;
        return;
      }
      // Ziele der Verknüpfungen gibt es noch (zwischen Prüfung und Transaktion
      // gelöscht oder zusammengeführt → alles zurück, neu entscheiden).
      const targets = Object.values(decisions.suggestions).map((s) => s.personId);
      if (targets.length && (await sumInChunks(targets, (c) => tx.person.count({ where: { id: { in: c } } }))) !== targets.length) {
        throw conflictError("Eine gewählte vorhandene Person gibt es inzwischen nicht mehr. Bitte die Vorschau neu berechnen und neu entscheiden.");
      }
      // Dasselbe für die wiedererkannten Personen: Fehlt eine, ließe der Import
      // sie samt allem, was an ihr hängt, aus. Erneut ausgeführt findet der
      // Abgleich die bleibende Person.
      for (let i = 0; i < matchedPersons.length; i += ID_CHUNK) {
        const part = matchedPersons.slice(i, i + ID_CHUNK);
        if ((await tx.person.count({ where: { id: { in: part } } })) !== part.length) {
          throw conflictError("Eine Person, die auch in der Datei steht, wurde gerade zusammengeführt oder gelöscht. Es wurde nichts geändert — bitte führe den Import erneut aus.");
        }
      }
      let familyIds: string[] = [];
      if (decisions.family.mode === "existing") familyIds = decisions.family.familyIds;
      if (decisions.family.mode === "new") {
        const f = await tx.family.create({ data: { name: decisions.family.name, description: `Angelegt beim GEDCOM-Import ${b.fileName}` } });
        familyId = f.id;
        familyIds = [f.id];
      }
      input.familyIds = familyIds;
      state.applied = await applyGenealogyImport(scope, input, { tx, onInvalid: "skip", releaseInput: true });
      importStep("Abschließen");
      // Auch die zu löschenden vermerken: Daran erkennen die Nacharbeiten, dass
      // seither kein anderer Import sie wieder gesehen hat.
      const missingLinks = [...toMark, ...toDelete].flatMap((i) => i.linkId ?? []);
      for (let i = 0; i < missingLinks.length; i += ID_CHUNK) {
        await tx.importLink.updateMany({ where: { id: { in: missingLinks.slice(i, i + ID_CHUNK) } }, data: { missingSinceBatchId: batchId } });
      }
      if (familyId) {
        await tx.auditLog.create({
          data: await auditData(
            { ...auditActor(scope), action: "CREATE", entityType: "Family", entityId: familyId, diff: { name: decisions.family.mode === "new" ? decisions.family.name : null, import: batchId } },
            tx,
          ),
        });
      }
      const r = state.applied;
      const photos = decisions.downloadPhotos
        ? mapped.photos.flatMap(({ personRef, ...p }) => (r.ids.persons[personRef] ? [{ ...p, personId: r.ids.persons[personRef] }] : []))
        : [];
      const followUp: FollowUp = {
        version: 1,
        toDelete: toDelete.map((i) => ({ kind: i.kind, appId: i.appId!, linkId: i.linkId ?? null, label: i.label })),
        photos: decisions.downloadPhotos && mapped.photos.length ? photos : null,
      };
      // Zahlen, Warnungen und offene Nacharbeiten zusammen mit den Daten: Was
      // danach abbricht, lässt sich nachholen (gedcom-followup.ts).
      const written: GedcomApplyResult = {
        batchId,
        alreadyApplied: false,
        durationMs: Math.round(performance.now() - started),
        counts: Object.fromEntries(PLAN_KINDS.map((k) => [k, r.counts[k]])) as GedcomApplyResult["counts"],
        invalid: r.invalid.length,
        externalIds: r.counts.externalIds,
        rawRecords: r.counts.rawRecords,
        supersededRawRecords: r.counts.supersededRawRecords,
        markedMissing: toMark.length,
        deleted: [],
        deleteErrors: [],
        familyId,
        photos: null,
      };
      await tx.importBatch.update({
        where: { id: batchId },
        data: {
          status: "COMPLETED",
          finishedAt: new Date(),
          counts: written as unknown as Prisma.InputJsonValue,
          warnings: { invalid: r.invalid.slice(0, 500), photoErrors: [] } as unknown as Prisma.InputJsonValue,
          followUp: followUp as unknown as Prisma.InputJsonValue,
        },
      });
    },
    { timeout: 10 * 60_000, maxWait: 30_000 },
  );
  // Zugleich abgesendet: auf dieselben Nacharbeiten warten, dasselbe Ergebnis.
  if (state.already) return { ...(await runFollowUp(scope, batchId, internal.photoFetch)), alreadyApplied: true };
  return { ...(await runFollowUp(scope, batchId, internal.photoFetch)), alreadyApplied: false };
}

// ---------------------------------------------------------------------------
// Verknüpfen mit vorhandenen Personen (Vorschläge der Vorschau)
// ---------------------------------------------------------------------------

/** Eine gewählte Verknüpfung, die beim Ausführen nicht mehr stimmt. */
export type LinkIssue = { ref: string; personId: string; file: string; existing: string; reason: string };

const CLASS_LABEL: Record<SuggestionClass, string> = {
  high: "sicher",
  veryLikely: "sehr wahrscheinlich",
  medium: "wahrscheinlich",
  low: "unklar",
};

/**
 * Jede gewählte Verknüpfung exakt nachprüfen (Leitlinie: falsche
 * Zusammenführungen sind der schlimmste Fehler): Sie muss in der Vorschau
 * angeboten worden sein; die Person der Datei ist weiter neu (nicht
 * inzwischen wiedererkannt); keine vorhandene Person ist zweimal Ziel; der
 * Importierende darf das Ziel sehen und bearbeiten; ein neuer Abgleich mit
 * dem heutigen Stand findet das Paar noch, und zwar nicht schlechter
 * eingestuft als in der Vorschau. Bei „dieselbe Person“ eines Zweifelsfalls
 * steht die vorhandene Person weiter unter derselben Nummer und sieht noch
 * aus wie gezeigt. Weicht etwas ab, wird NICHTS importiert —
 * auch nicht still neu angelegt —, sondern ein Konflikt mit allen
 * Abweichungen gemeldet (`details.linkIssues`), damit neu entschieden wird.
 * Exportiert nur für Tests (Rechteprüfung mit einem Nicht-Administrator).
 */
export async function verifyImportLinks(
  scope: Scope,
  plan: GedcomPlan,
  mapped: MappedImport,
  plain: Match,
  chosen: z.infer<typeof applyDecisionsSchema>["suggestions"],
  sourceTreeId: string,
): Promise<void> {
  const entries = Object.entries(chosen);
  if (!entries.length) return;
  if (plan.version !== PLAN_VERSION) {
    throw conflictError("Diese Vorschau stammt aus einer älteren Version. Bitte die Datei erneut in die Vorschau laden und neu entscheiden.");
  }
  const newItems = new Map(plan.items.filter((i) => i.kind === "persons" && i.group === "new").map((i) => [i.ref, i]));
  const persons = await prisma.person.findMany({
    where: { id: { in: entries.map(([, s]) => s.personId) } },
    select: { id: true, givenName: true, familyName: true, families: { select: { familyId: true } } },
  });
  const personBy = new Map(persons.map((p) => [p.id, p]));
  const targetCount = new Map<string, number>();
  for (const [, s] of entries) targetCount.set(s.personId, (targetCount.get(s.personId) ?? 0) + 1);

  // Neuer Abgleich mit dem heutigen Stand (dieselbe Funktion wie in der Vorschau).
  const holders = new Map(plan.items.flatMap((i) => (i.doubtful ? [[i.ref, i.doubtful.holders] as const] : [])));
  const holderOf = (ref: string, personId: string) => holders.get(ref)?.find((h) => h.personId === personId);
  const newRefs = [...newItems.keys()].filter((r) => !plain.ids.persons.has(r));
  // Nur für Vorschläge nötig — „dieselbe Person“ prüft sich an der Nummer.
  const fresh = entries.some(([ref, s]) => !holderOf(ref, s.personId))
    ? await suggestImportLinks(scope, { mapped, newRefs, matched: plain.ids.persons, sourceTreeId, limit: Number.POSITIVE_INFINITY })
    : null;
  const stillDoubtful = doubtfulCases(plain.xrefMismatches, plain.ids.persons);
  const shownNow = await doubtfulPersons(entries.filter(([ref, s]) => holderOf(ref, s.personId)).map(([, s]) => s.personId));
  const matchedIds = new Set(plain.ids.persons.values());

  const issues: LinkIssue[] = [];
  for (const [ref, s] of entries) {
    const item = newItems.get(ref);
    const holder = holderOf(ref, s.personId);
    const offered = item?.suggestions?.find((x) => x.personId === s.personId);
    const target = personBy.get(s.personId);
    const visible = target ? canViewPerson(scope, target.families.map((f) => f.familyId)) : false;
    const issue = (reason: string) =>
      issues.push({
        ref,
        personId: s.personId,
        file: item?.label ?? ref,
        existing: offered?.label ?? holder?.name ?? (visible && target ? [target.givenName, target.familyName].filter(Boolean).join(" ") : "eine vorhandene Person"),
        reason,
      });
    if (!holder && (!item || !offered)) {
      issue("wurde in der Vorschau nicht vorgeschlagen");
      continue;
    }
    if (plain.ids.persons.has(ref)) {
      issue("wird inzwischen als Person dieses Imports wiedererkannt");
      continue;
    }
    if ((targetCount.get(s.personId) ?? 0) > 1) {
      issue("dieselbe vorhandene Person ist für mehrere Personen der Datei gewählt");
      continue;
    }
    if (!target || !visible) {
      issue("die vorhandene Person gibt es nicht mehr (gelöscht, zusammengeführt oder nicht sichtbar)");
      continue;
    }
    if (!canEditPerson(scope, target.families.map((f) => f.familyId))) {
      issue("keine Berechtigung, die vorhandene Person zu bearbeiten");
      continue;
    }
    if (holder) {
      const now = shownNow.get(s.personId);
      if (matchedIds.has(s.personId)) issue("die vorhandene Person gehört schon zu einer anderen Person der Datei");
      else if (!stillDoubtful[ref]?.includes(s.personId)) issue("steht in der App nicht mehr unter dieser Nummer");
      else if (!now || !sameShown(holder, now)) issue("die vorhandene Person wurde seit der Vorschau geändert — bitte die Datei erneut in die Vorschau laden");
      continue;
    }
    const now = fresh?.byRef.get(ref)?.find((x) => x.personId === s.personId);
    if (!now || !offered) {
      issue("passt nach den heutigen Daten nicht mehr (geändert, zusammengeführt oder ein anderer Kandidat ist hinzugekommen)");
      continue;
    }
    if (SUGGESTION_CLASS_RANK[now.cls] > SUGGESTION_CLASS_RANK[offered.cls]) {
      issue(`Einstufung jetzt „${CLASS_LABEL[now.cls]}“ statt „${CLASS_LABEL[offered.cls]}“`);
    }
  }
  if (issues.length) {
    throw conflictError(
      issues.length === 1
        ? "Eine gewählte Verknüpfung stimmt nicht mehr — es wurde nichts importiert. Bitte neu entscheiden."
        : `${issues.length} gewählte Verknüpfungen stimmen nicht mehr — es wurde nichts importiert. Bitte neu entscheiden.`,
      { linkIssues: issues },
    );
  }
}

/** Bezeichnung einer Person der Datei laut Vorschau (für Meldungen). */
function fileLabels(plan: GedcomPlan): (ref: string) => string {
  const labels = new Map(plan.items.filter((i) => i.kind === "persons" && i.group !== "missing").map((i) => [i.ref, i.label]));
  return (ref) => labels.get(ref) ?? "Person der Datei";
}

const OLD_PLAN_MESSAGE =
  "Diese Vorschau stammt aus einer älteren Version, und einige Personen der Datei passen nicht zu den vorhandenen. Bitte die Datei erneut in die Vorschau laden.";
const TREE_MISMATCH_MESSAGE =
  "Diese Datei passt vermutlich nicht zum gewählten Baum — es wurde nichts importiert. Bitte einen anderen Baum wählen oder in der Vorschau ausdrücklich bestätigen.";

/**
 * Passt die Datei vermutlich nicht zum gewählten Baum, geht es nur mit
 * ausdrücklicher Bestätigung weiter — geprüft am heutigen Stand, nicht nur an
 * dem der Vorschau.
 */
function assertTreeFits(plan: GedcomPlan, mapped: MappedImport, match: Match, confirmed: boolean) {
  if (!match.xrefMismatches.size) return;
  if (plan.version !== PLAN_VERSION) throw conflictError(OLD_PLAN_MESSAGE);
  if (!confirmed && treeMismatchOf(mapped, match.xrefChecked, match.xrefMismatches).warn) throw conflictError(TREE_MISMATCH_MESSAGE);
}

/**
 * Vorab prüfen, ob die Entscheidungen ausführbar sind (für den Start im
 * Hintergrund: Abweichungen bei Verknüpfungen, die fehlende Bestätigung
 * eines unpassenden Baums und offene Zweifelsfälle kommen so sofort als
 * Antwort zurück; die Zweifelsfälle hier nach der Vorschau). `applyGedcomImport`
 * prüft beim Ausführen trotzdem selbst noch einmal, am heutigen Stand.
 */
export async function checkGedcomDecisions(scope: Scope, batchId: string, decisionsInput: unknown): Promise<void> {
  assertAdmin(scope);
  const decisions = parseOrThrow(applyDecisionsSchema.safeParse(decisionsInput ?? {}));
  const b = await pendingBatch(batchId);
  if (b.status !== "PENDING") return;
  const plan = await loadPlan(batchId);
  if (plan.version !== PLAN_VERSION && plan.treeMismatch?.mismatched) throw conflictError(OLD_PLAN_MESSAGE);
  if (plan.treeMismatch?.warn && !decisions.confirmTreeMismatch) throw conflictError(TREE_MISMATCH_MESSAGE);
  assertDoubtfulDecided(plan.doubtful ?? {}, decisions, fileLabels(plan));
  if (!Object.keys(decisions.suggestions).length) return;
  const { mapped } = await parseAndMap(await batchBytes(scope, batchId, b.fileName), false); // nur Nachprüfung: Rohdaten-Inhalte unnötig
  const plain = await matchExisting(mapped, plan.sourceTreeId);
  await verifyImportLinks(scope, plan, mapped, plain, decisions.suggestions, plan.sourceTreeId);
}

const ID_CHUNK = 2000;

/** IDs in Stücken abfragen (große Importe: keine riesigen IN-Listen). */
async function inChunks<T>(ids: string[], load: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  return inChunksOf(ids, load, ID_CHUNK);
}

/** Was reuseEqualSubRecords wiederverwendet hat (Zähler für Vorschau und Ergebnis). */
export type ReusedCounts = { events: number; sources: number; citations: number };

/**
 * Exakt gleiche Untereinträge an schon vorhandenen Personen und Beziehungen
 * wiederverwenden statt doppelt anlegen (Entscheidung des Eigentümers vom
 * 07.12.2026; Regeln in lib/import-equality.ts). Greift für jede Person der
 * Datei, die einer vorhandenen zugeordnet ist — wiedererkannt (gleicher
 * Quell-Baum) oder in der Vorschau ausdrücklich verknüpft — und für jede
 * zugeordnete Beziehung. Typischer Fall: Rundreise App → fremdes Programm →
 * App, oder zwei Exporte, die sich überschneiden.
 *
 * Reihenfolge: Ereignisse (Ort per Ortskennung, auch die Exportform des
 * eigenen GEDCOM-Exports, lib/services/place-identity.ts), dann Quellen (nur
 * eine Quelle, die an derselben vorhandenen Person bzw. Beziehung schon
 * zitiert wird, oder mit gleicher `_UID` — gleicher Titel in einer anderen
 * Familie verschmilzt nie), dann Belege (gleiche Quelle, gleicher Bezug,
 * gleicher Fakt, gleiche Fundstelle und Text). Jeder vorhandene Eintrag wird
 * höchstens einmal wiederverwendet. Namen wie bisher: nur bei verknüpften
 * Personen, gleich nach `personNameKey`, als „link“.
 *
 * Abfragen gesammelt in Stücken, Schleifen mit Pausen (lib/pace.ts).
 */
async function reuseEqualSubRecords(
  mapped: MappedImport,
  match: Match,
  chosen: z.infer<typeof applyDecisionsSchema>["suggestions"],
): Promise<ReusedCounts> {
  const counts: ReusedCounts = { events: 0, sources: 0, citations: 0 };
  const personIdOf = (ref: string | null | undefined) => (ref ? (match.ids.persons.get(ref) ?? chosen[ref]?.personId) : undefined);
  const relIdOf = (ref: string | null | undefined) => (ref ? match.ids.relationships.get(ref) : undefined);
  /** Träger (vorhandene Person bzw. Beziehung) zu einer Träger-ref der Datei. */
  const ownerIdOf = (ref: string | null | undefined) => personIdOf(ref) ?? relIdOf(ref);
  const used = new Set<string>([
    ...match.ids.events.values(),
    ...match.ids.names.values(),
    ...match.ids.sources.values(),
    ...match.ids.citations.values(),
  ]);
  const reuse = (kind: "events" | "sources" | "citations", ref: string, id: string) => {
    used.add(id);
    match.ids[kind].set(ref, id);
    match.reused.add(`${kind}|${ref}`);
    counts[kind]++;
  };

  // --- Ereignisse -------------------------------------------------------------
  const pendingEvents = mapped.events
    .filter((e) => !match.ids.events.has(e.ref))
    .map((e) => ({ e, owner: e.personRef ? personIdOf(e.personRef) : relIdOf(e.relationshipRef) }))
    .filter((x): x is { e: (typeof mapped.events)[number]; owner: string } => Boolean(x.owner));
  if (pendingEvents.length) {
    const owners = [...new Set(pendingEvents.map((x) => x.owner))];
    const existing = await inChunks(owners, (chunk) =>
      prisma.event.findMany({ where: { OR: [{ personId: { in: chunk } }, { relationshipId: { in: chunk } }] }, orderBy: { createdAt: "asc" } }),
    );
    const byOwner = new Map<string, typeof existing>();
    for (const e of existing) {
      const o = (e.personId ?? e.relationshipId)!;
      byOwner.set(o, [...(byOwner.get(o) ?? []), e]);
    }
    const fileRows = pendingEvents.map(({ e, owner }) => {
      const date = resolveBulkDate(e.date ?? undefined);
      return { ref: e.ref, owner, row: { ...e, ...fuzzyColumns("date", date.value), datePhrase: date.phrase } };
    });
    const placeRef = await placeRefsFor([...existing.map((e) => e.place), ...fileRows.map((f) => f.row.place)], { exportForms: true });
    for (const f of fileRows) {
      await pace();
      const bucket = eventBucketKey(f.row);
      const hit = (byOwner.get(f.owner) ?? []).find(
        (e) => !used.has(e.id) && eventBucketKey(e) === bucket && compareEvents(e, f.row, placeRef) === "same",
      );
      if (hit) reuse("events", f.ref, hit.id);
    }
  }

  // --- Quellen ----------------------------------------------------------------
  const pendingSources = mapped.sources.filter((s) => !match.ids.sources.has(s.ref));
  if (pendingSources.length) {
    const pendingRefs = new Set(pendingSources.map((s) => s.ref));
    // Bezug: vorhandene Träger, an denen die Datei die Quelle zitiert.
    const anchors = new Map<string, Set<string>>();
    for (const c of mapped.citations) {
      if (!pendingRefs.has(c.sourceRef)) continue;
      const owner = c.personRef
        ? personIdOf(c.personRef)
        : c.relationshipRef
          ? relIdOf(c.relationshipRef)
          : c.eventRef
            ? ownerIdOf(mapped.owners[c.eventRef])
            : undefined;
      if (!owner) continue;
      anchors.set(c.sourceRef, new Set([...(anchors.get(c.sourceRef) ?? []), owner]));
    }
    const anchorIds = [...new Set([...anchors.values()].flatMap((s) => [...s]))];
    const citedAt = anchorIds.length
      ? await inChunks(anchorIds, (chunk) =>
          prisma.citation.findMany({
            where: { OR: [{ personId: { in: chunk } }, { relationshipId: { in: chunk } }] },
            select: { sourceId: true, personId: true, relationshipId: true },
          }),
        )
      : [];
    const sourcesAt = new Map<string, Set<string>>();
    for (const c of citedAt) {
      const o = (c.personId ?? c.relationshipId)!;
      sourcesAt.set(o, new Set([...(sourcesAt.get(o) ?? []), c.sourceId]));
    }
    // Gleiche _UID (vom Programm vergebene, weltweit eindeutige Kennung).
    const uidOf = new Map<string, string>();
    for (const x of mapped.externalIds) if (x.sourceRef && pendingRefs.has(x.sourceRef) && x.system === "UID") uidOf.set(x.sourceRef, x.value.toUpperCase());
    const uidHits = uidOf.size
      ? await inChunks([...uidOf.values()], (c) => prisma.externalId.findMany({ where: { system: "UID", value: { in: c }, sourceId: { not: null } }, select: { value: true, sourceId: true } }))
      : [];
    const byUid = new Map<string, string[]>();
    for (const h of uidHits) byUid.set(h.value.toUpperCase(), [...(byUid.get(h.value.toUpperCase()) ?? []), h.sourceId!]);
    const candidateIds = [...new Set([...[...sourcesAt.values()].flatMap((s) => [...s]), ...uidHits.map((h) => h.sourceId!)])];
    const rows = candidateIds.length
      ? await inChunks(candidateIds, (chunk) => prisma.source.findMany({ where: { id: { in: chunk } }, orderBy: { createdAt: "asc" } }))
      : [];
    for (const s of pendingSources) {
      await pace();
      const ids = new Set<string>();
      for (const o of anchors.get(s.ref) ?? []) for (const id of sourcesAt.get(o) ?? []) ids.add(id);
      for (const id of byUid.get(uidOf.get(s.ref) ?? "") ?? []) ids.add(id);
      if (!ids.size) continue;
      const date = resolveBulkDate(s.date ?? undefined);
      const fileRow = { ...s, ...fuzzyColumns("date", date.value), datePhrase: date.phrase };
      const hit = rows.find((r) => ids.has(r.id) && !used.has(r.id) && compareSources(r, fileRow) === "same");
      if (hit) reuse("sources", s.ref, hit.id);
    }
  }

  // --- Belege -----------------------------------------------------------------
  const pendingCitations = mapped.citations
    .filter((c) => !match.ids.citations.has(c.ref))
    .map((c) => {
      const sourceId = match.ids.sources.get(c.sourceRef);
      const eventId = c.eventRef ? match.ids.events.get(c.eventRef) : undefined;
      const personId = c.personRef ? personIdOf(c.personRef) : undefined;
      const relationshipId = c.relationshipRef ? relIdOf(c.relationshipRef) : undefined;
      const resolved = sourceId && (c.eventRef ? eventId : personId || relationshipId);
      return resolved ? { c, like: { sourceId: sourceId!, eventId: eventId ?? null, personId: personId ?? null, relationshipId: relationshipId ?? null, fact: c.fact, detail: c.detail, url: c.url, confidence: c.confidence, text: c.text } } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  if (pendingCitations.length) {
    const sourceIds = [...new Set(pendingCitations.map((x) => x.like.sourceId))];
    const existing = await inChunks(sourceIds, (chunk) =>
      prisma.citation.findMany({
        where: { sourceId: { in: chunk } },
        orderBy: { createdAt: "asc" },
        select: { id: true, sourceId: true, personId: true, relationshipId: true, eventId: true, fact: true, detail: true, url: true, confidence: true, text: true },
      }),
    );
    const byKey = new Map<string, string[]>();
    for (const c of existing) {
      const k = citationKeyExact(c);
      byKey.set(k, [...(byKey.get(k) ?? []), c.id]);
    }
    for (const { c, like } of pendingCitations) {
      await pace();
      const id = (byKey.get(citationKeyExact(like)) ?? []).find((x) => !used.has(x));
      if (id) reuse("citations", c.ref, id);
    }
  }

  // --- Namen (unverändert: nur verknüpfte Personen) ---------------------------
  const linkedRefs = new Set(Object.keys(chosen));
  if (!linkedRefs.size) return counts;
  const names = await prisma.personName.findMany({ where: { personId: { in: [...linkedRefs].map((r) => chosen[r].personId) } } });
  const nameBy = new Map<string, string>();
  for (const n of names) {
    const key = `${n.personId}|${personNameKey(n)}`;
    if (!nameBy.has(key)) nameBy.set(key, n.id);
  }
  for (const n of mapped.names) {
    if (match.ids.names.has(n.ref) || !linkedRefs.has(n.personRef)) continue;
    const id = nameBy.get(`${chosen[n.personRef].personId}|${personNameKey(n)}`);
    if (!id || used.has(id)) continue;
    used.add(id);
    match.ids.names.set(n.ref, id);
    match.secondary.add(`names|${n.ref}`);
  }
  return counts;
}

/**
 * Was die Wiederverwendung zugeordnet hat, ist nicht „fehlend“: Ein Eintrag
 * dieses Baums mit neuer Kennung (umnummeriert) trifft seinen alten Datensatz.
 */
function dropReusedFromMissing(match: Match) {
  const reusedIds = new Set([...match.reused].map((k) => {
    const [kind, ...rest] = k.split("|");
    return match.ids[kind as PlanKind].get(rest.join("|"));
  }));
  match.missing = match.missing.filter((m) => !reusedIds.has(m.appId));
}

/** Listen des Abbilds leeren, die das Übernehmen nach dem Aufbau der Eingabe nicht mehr braucht (Fotos bleiben). */
function releaseMapped(mapped: MappedImport) {
  mapped.persons = [];
  mapped.names = [];
  mapped.relationships = [];
  mapped.events = [];
  mapped.sources = [];
  mapped.citations = [];
  mapped.externalIds = [];
  mapped.rawRecords = [];
  mapped.personMeta = [];
  mapped.sourceMeta = [];
  mapped.notes = [];
  mapped.owners = {};
}

/** Rohdaten nur schicken, wo sich der Inhalt gegenüber dem gültigen Stand ändert. */
async function changedRawRecords(
  mapped: MappedImport,
  match: Match,
  decisions: z.infer<typeof applyDecisionsSchema>,
  sourceTreeId: string,
): Promise<MappedImport["rawRecords"]> {
  const carrierId = (r: MappedImport["rawRecords"][number]) =>
    r.personRef
      ? (match.ids.persons.get(r.personRef) ?? decisions.suggestions[r.personRef]?.personId)
      : r.relationshipRef
        ? match.ids.relationships.get(r.relationshipRef)
        : r.sourceRef
          ? match.ids.sources.get(r.sourceRef)
          : undefined;
  const byCarrier = new Map<string, MappedImport["rawRecords"]>();
  const loose: MappedImport["rawRecords"] = [];
  const fresh: MappedImport["rawRecords"] = [];
  for (const r of mapped.rawRecords) {
    if (!r.personRef && !r.relationshipRef && !r.sourceRef) {
      loose.push(r);
      continue;
    }
    const id = carrierId(r);
    if (!id) {
      fresh.push(r);
      continue;
    }
    const list = byCarrier.get(id) ?? [];
    list.push(r);
    byCarrier.set(id, list);
  }
  const ids = [...byCarrier.keys()];
  const existing = new Map<string, Set<string>>();
  // Rohdaten sind groß: kleine Stücke, damit die Antwort der Datenbank nicht
  // auf einmal im Speicher liegt.
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    const rows = await prisma.importRawRecord.findMany({
      where: {
        supersededAt: null,
        AND: [
          { OR: [{ personId: { in: chunk } }, { relationshipId: { in: chunk } }, { sourceId: { in: chunk } }] },
          // Nur Rohdaten dieses Baums: Eine verknüpfte oder zusammengeführte
          // Person trägt auch die eines anderen Imports — die zählen hier nicht.
          { OR: [{ batchId: null }, { batch: { sourceTreeId } }] },
        ],
        // Abgelehnte Familien bei einer Person zählen nicht zu deren eigenen Rohdaten.
        NOT: { recordType: { endsWith: REJECTED_RAW_SUFFIX } },
      },
      select: { personId: true, relationshipId: true, sourceId: true, recordType: true, content: true },
    });
    for (const row of rows) {
      await pace();
      const id = (row.personId ?? row.relationshipId ?? row.sourceId)!;
      const set = existing.get(id) ?? new Set<string>();
      set.add(hashRaw(row.recordType, row.content));
      existing.set(id, set);
    }
  }
  const out = [...fresh];
  for (const [id, list] of byCarrier) {
    await pace();
    const have = existing.get(id);
    const same = have && have.size === list.length && list.every((r) => have.has(hashRaw(r.recordType, r.content)));
    if (!same) out.push(...list);
  }
  // Datensätze ohne Träger: nur, wenn nicht schon aus einem Lauf dieses Baums vorhanden
  if (loose.length) {
    const rows = await prisma.importRawRecord.findMany({
      where: { personId: null, relationshipId: null, sourceId: null, batch: { sourceTreeId }, recordType: { in: Object.values(RAW_TYPES) } },
      select: { recordType: true, content: true },
    });
    const have = new Set<string>();
    for (const r of rows) {
      await pace();
      have.add(hashRaw(r.recordType, r.content));
    }
    for (const r of loose) {
      await pace();
      if (!have.has(hashRaw(r.recordType, r.content))) out.push(r);
    }
  }
  return out;
}

const hashRaw = (type: string, content: unknown) =>
  createHash("sha256").update(type).update("\u0000").update(stableStringify(JSON.parse(JSON.stringify(content ?? null)))).digest("hex");

// ---------------------------------------------------------------------------
// Verlauf
// ---------------------------------------------------------------------------

export type ImportHistoryEntry = {
  id: string;
  createdAt: string;
  finishedAt: string | null;
  status: string;
  format: string;
  fileName: string;
  fileSizeBytes: number;
  hasFile: boolean;
  userName: string | null;
  sourceTreeId: string | null;
  sourceSystemName: string | null;
  summary: { created: number; updated: number; unchanged: number; skippedEdited: number; invalid: number } | null;
  rawRecords: number;
  supersededRawRecords: number;
  /** Daten übernommen, aber gewählte Löschungen bzw. Fotos nicht abgeschlossen (vorgemerkte Zahl). */
  followUp: (OpenFollowUp & { running: boolean }) | null;
};

export async function listImportHistory(scope: Scope, limit = 50): Promise<ImportHistoryEntry[]> {
  assertAdmin(scope);
  await discardStalePreviews(scope, {});
  const rows = await prisma.importBatch.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: Math.max(1, Math.min(200, limit)),
    include: { user: { select: { name: true, email: true } }, _count: { select: { rawRecords: true } } },
  });
  const superseded = await prisma.importRawRecord.groupBy({
    by: ["batchId"],
    where: { batchId: { in: rows.map((r) => r.id) }, supersededAt: { not: null } },
    _count: true,
  });
  const supBy = new Map(superseded.map((s) => [s.batchId, s._count]));
  return rows.map((b) => {
    const c = b.counts as { counts?: Record<string, Record<string, number>>; invalid?: number } | null;
    let summary: ImportHistoryEntry["summary"] = null;
    if (c?.counts) {
      summary = { created: 0, updated: 0, unchanged: 0, skippedEdited: 0, invalid: c.invalid ?? 0 };
      for (const k of Object.values(c.counts)) {
        summary.created += k.created ?? 0;
        summary.updated += k.updated ?? 0;
        summary.unchanged += k.unchanged ?? 0;
        summary.skippedEdited += k.skippedEdited ?? 0;
      }
    }
    const open = openFollowUp(b.followUp);
    return {
      id: b.id,
      createdAt: b.createdAt.toISOString(),
      finishedAt: b.finishedAt?.toISOString() ?? null,
      status: b.status,
      format: b.format,
      fileName: b.fileName,
      fileSizeBytes: b.fileSizeBytes,
      hasFile: Boolean(b.storageKey),
      userName: b.user?.name ?? b.user?.email ?? null,
      sourceTreeId: b.sourceTreeId,
      sourceSystemName: b.sourceSystemName,
      summary,
      rawRecords: b._count.rawRecords,
      supersededRawRecords: supBy.get(b.id) ?? 0,
      followUp: open && { ...open, running: followUpRunning(b.id) },
    };
  });
}


// ---------------------------------------------------------------------------
// Nicht ausgeführte Vorschauen
// ---------------------------------------------------------------------------

/** Unausgeführte GEDCOM-Vorschauen werden nach so vielen Tagen verworfen. */
export const PREVIEW_MAX_AGE_DAYS = 7;

const jobRunning = (batchId: string) =>
  (globalThis as unknown as { __gedcomJobs?: Map<string, { state: string }> }).__gedcomJobs?.get(batchId)?.state === "running";

/**
 * Eine nie ausgeführte Vorschau verwerfen: Lauf, Plan und die aufbewahrte
 * Kopie der Datei (sie enthält personenbezogene Daten). Ausgeführte Läufe
 * (und ihre Originaldatei) werden nie angefasst.
 */
export async function discardGedcomPreview(scope: Scope, batchId: string): Promise<{ ok: true }> {
  assertAdmin(scope);
  const b = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!b || b.format !== "GEDCOM") throw notFoundError("Importlauf");
  if (b.status === "COMPLETED") throw conflictError("Ein ausgeführter Import lässt sich nicht verwerfen");
  if (jobRunning(batchId)) throw conflictError("Der Import läuft gerade");
  await removePreview(b.id, b.storageKey);
  await audit({ ...auditActor(scope), action: "DELETE", entityType: "ImportBatch", entityId: batchId, diff: { discardedPreview: true } });
  return { ok: true };
}

async function removePreview(id: string, storageKey: string | null) {
  // Nur Läufe ohne jede Spur in den Daten (eine Vorschau schreibt keine)
  const used =
    (await prisma.importLink.count({ where: { OR: [{ firstBatchId: id }, { lastBatchId: id }] } })) +
    (await prisma.importRawRecord.count({ where: { batchId: id } })) +
    (await prisma.externalId.count({ where: { batchId: id } }));
  if (used > 0) return;
  const r = await prisma.importBatch.deleteMany({ where: { id, status: { not: "COMPLETED" } } });
  if (r.count === 0) return;
  dropPlanCache(id);
  await deleteObject(planKey(id)).catch(() => {});
  if (storageKey) await deleteObject(storageKey).catch(() => {});
}

/** Vorschauen derselben Datei (außer der neuen) und alle älter als PREVIEW_MAX_AGE_DAYS verwerfen. */
export async function discardStalePreviews(scope: Scope, opts: { fileSha256?: string; exceptId?: string; now?: Date }): Promise<number> {
  assertAdmin(scope);
  const cutoff = new Date((opts.now ?? new Date()).getTime() - PREVIEW_MAX_AGE_DAYS * 86_400_000);
  const rows = await prisma.importBatch.findMany({
    where: {
      format: "GEDCOM",
      status: { not: "COMPLETED" },
      ...(opts.exceptId ? { id: { not: opts.exceptId } } : {}),
      OR: [{ createdAt: { lt: cutoff } }, ...(opts.fileSha256 ? [{ fileSha256: opts.fileSha256 }] : [])],
    },
    select: { id: true, storageKey: true },
  });
  let n = 0;
  for (const b of rows) {
    if (jobRunning(b.id)) continue;
    await removePreview(b.id, b.storageKey);
    n++;
  }
  return n;
}
