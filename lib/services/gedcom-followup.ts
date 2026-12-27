import { audit, auditActor } from "../audit";
import type { PhotoRef } from "../gedcom-import/mapping";
import { importStep } from "../gedcom-import/probe";
import { prisma } from "../prisma";
import type { SafeFetchOptions } from "../safe-fetch";
import type { Scope } from "../scope";
import { conflictError, notFoundError } from "./errors";
import { deleteEvent } from "./events";
import type { GedcomApplyResult, PlanKind } from "./gedcom-import";
import { downloadImportPhotos } from "./gedcom-photos";
import { finishImportBatch } from "./imports";
import { deletePersonName } from "./names";
import { deletePerson } from "./persons";
import { queuePlaceAutoAssign } from "./places";
import { deleteRelationship } from "./relationships";
import { deleteCitation, deleteSource } from "./sources";

/**
 * Nacharbeiten eines GEDCOM-Imports: die vom Administrator gewählten
 * Löschungen und die Fotos. Sie laufen nach der Transaktion, die die Daten
 * schreibt (Löschen über die normalen Dienste, Netz ist langsam). Damit ein
 * Neustart dazwischen nichts verschluckt, schreibt dieselbe Transaktion sie an
 * den Lauf (`ImportBatch.followUp`); leer wird das Feld erst mit dem fertigen
 * Ergebnis. Ein Lauf mit Status COMPLETED und gesetztem `followUp` heißt also:
 * Daten geschrieben, Nacharbeiten offen.
 *
 * Alles hier lässt sich beliebig oft wiederholen: Gelöschtes ist weg und wird
 * nur gezählt, gespeicherte Fotos werden an ihrer Herkunft erkannt.
 */

export type FollowUp = {
  version: 1;
  toDelete: { kind: PlanKind; appId: string; linkId: string | null; label: string }[];
  /** Fotos samt Person in der App; null = nicht gewünscht. */
  photos: (Omit<PhotoRef, "personRef"> & { personId: string })[] | null;
};

export type OpenFollowUp = { deletions: number; photos: number };

const parse = (v: unknown): FollowUp | null => (v && typeof v === "object" && Array.isArray((v as FollowUp).toDelete) ? (v as FollowUp) : null);

/** Was an einem Lauf noch offen ist (vorgemerkte Zahl), sonst null. */
export function openFollowUp(value: unknown): OpenFollowUp | null {
  const f = parse(value);
  return f ? { deletions: f.toDelete.length, photos: f.photos?.length ?? 0 } : null;
}

// Je Lauf höchstens eine Ausführung im Prozess: Wer gleichzeitig kommt
// (doppeltes Absenden), wartet auf dasselbe Ergebnis.
const holder = globalThis as unknown as { __gedcomFollowUps?: Map<string, Promise<GedcomApplyResult>> };
const active = (holder.__gedcomFollowUps ??= new Map());

export const followUpRunning = (batchId: string): boolean => active.has(batchId);

export function runFollowUp(scope: Scope, batchId: string, photoFetch?: SafeFetchOptions): Promise<GedcomApplyResult> {
  let p = active.get(batchId);
  if (!p) {
    p = execute(scope, batchId, photoFetch).finally(() => active.delete(batchId));
    active.set(batchId, p);
  }
  return p;
}

async function execute(scope: Scope, batchId: string, photoFetch?: SafeFetchOptions): Promise<GedcomApplyResult> {
  const b = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!b) throw notFoundError("Importlauf");
  const base = b.counts as unknown as GedcomApplyResult | null;
  if (!base) {
    // Nur Läufe aus der Zeit vor `followUp`, die genau hier unterbrochen wurden.
    throw conflictError(
      "Die Daten dieses Imports sind übernommen, er wurde danach aber unterbrochen: Gewählte Löschungen und Fotos fehlen vielleicht. Bitte die Datei im Importverlauf neu einlesen.",
    );
  }
  const open = parse(b.followUp);
  if (!open) return base;
  const started = performance.now();

  importStep("Nacharbeiten");
  const { deleted, deleteErrors } = await deleteChosen(scope, batchId, open.toDelete, b.finishedAt ?? b.createdAt);

  importStep("Nacharbeiten: Fotos");
  const photos = open.photos
    ? await downloadImportPhotos(scope, {
        batchId,
        sourceTreeId: b.sourceTreeId!,
        photos: open.photos.map(({ personId, ...p }) => ({ ...p, personRef: personId })),
        personIds: new Map(open.photos.map((p) => [p.personId, p.personId])),
        fetchOptions: photoFetch,
      })
    : null;

  importStep("Nacharbeiten: Abschluss");
  // Neue Ortstexte des Imports im Hintergrund zuordnen (alle offenen).
  void queuePlaceAutoAssign(scope);
  const result: GedcomApplyResult = { ...base, durationMs: base.durationMs + Math.round(performance.now() - started), deleted, deleteErrors, photos };
  await finishImportBatch(scope, batchId, {
    status: "COMPLETED",
    counts: result,
    warnings: { ...(b.warnings as object | null), photoErrors: photos?.failed.slice(0, 500) ?? [] },
    followUpDone: true,
  });
  await audit({ ...auditActor(scope), action: "CREATE", entityType: "ImportBatch", entityId: batchId, diff: { gedcom: true, invalid: base.invalid, deleted: open.toDelete.length } });
  return result;
}

const ORDER: PlanKind[] = ["citations", "names", "events", "relationships", "sources", "persons"];
const AUDIT_ENTITY = { persons: "Person", relationships: "Relationship", events: "Event", names: "PersonName", citations: "Citation", sources: "Source" } as const;

/**
 * Löschen nur auf ausdrücklichen Wunsch — über die normalen Dienste. Zwischen
 * Wunsch und Ausführung kann Zeit liegen: Gelöscht wird nur, was seit dem
 * Import weder in einer neueren Datei wieder vorkam noch zusammengeführt wurde.
 */
async function deleteChosen(scope: Scope, batchId: string, items: FollowUp["toDelete"], writtenAt: Date) {
  const counts = new Map<PlanKind, number>();
  const deleteErrors: string[] = [];
  const count = (kind: PlanKind) => counts.set(kind, (counts.get(kind) ?? 0) + 1);
  for (const kind of ORDER) {
    for (const item of items.filter((i) => i.kind === kind)) {
      try {
        if (item.linkId && (await changedSince(item.linkId, item.appId, batchId, writtenAt))) {
          deleteErrors.push(`${item.label}: seit dem Import erneut eingespielt oder zusammengeführt — bleibt erhalten`);
          continue;
        }
        const id = item.appId;
        if (kind === "persons") await deletePerson(scope, id, { force: true });
        else if (kind === "relationships") await deleteRelationship(scope, id);
        else if (kind === "events") await deleteEvent(scope, id);
        else if (kind === "names") await deletePersonName(scope, id);
        else if (kind === "citations") await deleteCitation(scope, id);
        else await deleteSource(scope, id);
        count(kind);
      } catch (err) {
        if ((err as { code?: string }).code !== "NOT_FOUND") {
          deleteErrors.push(`${item.label}: ${(err as Error).message}`);
          continue;
        }
        // Schon weg: vor einer Unterbrechung gelöscht (dann steht es im
        // Protokoll und zählt mit) oder mit dem Träger entfernt (Cascade).
        const done = await prisma.auditLog.count({ where: { action: "DELETE", entityType: AUDIT_ENTITY[kind], entityId: item.appId, createdAt: { gte: writtenAt } } });
        if (done) count(kind);
      }
    }
  }
  return { deleted: [...counts.entries()].map(([kind, n]) => ({ kind, count: n })), deleteErrors };
}

/** Steht der Eintrag nicht mehr so da, wie dieser Lauf ihn als fehlend vermerkt hat? Verschwundene gelten nicht als geändert. */
async function changedSince(linkId: string, appId: string, batchId: string, writtenAt: Date): Promise<boolean> {
  const l = await prisma.importLink.findUnique({ where: { id: linkId } });
  if (!l) return false;
  const id = l.personId ?? l.relationshipId ?? l.eventId ?? l.personNameId ?? l.citationId ?? l.sourceId;
  if (id !== appId) return true;
  return l.missingSinceBatchId !== batchId || Boolean(l.mergedAt && l.mergedAt > writtenAt);
}
