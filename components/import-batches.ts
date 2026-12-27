import { apiFetch } from "./api-client";
import type { OpenFollowUp } from "./import-job";

/** Lauf im Importverlauf, wie ihn GET /api/import/batches liefert (nur Admins). */
export type ImportBatchEntry = {
  id: string;
  createdAt: string;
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
  /** Daten übernommen, gewählte Löschungen bzw. Fotos noch offen. */
  followUp: (OpenFollowUp & { running: boolean }) | null;
};

export const fetchImportBatches = () => apiFetch<ImportBatchEntry[]>("/api/import/batches?limit=50");

/** Läufe, die im Verlauf stehen — ohne nie ausgeführte bzw. gescheiterte GEDCOM-Vorschauen. */
export const isExecutedBatch = (e: ImportBatchEntry) => e.status !== "PENDING" && !(e.format === "GEDCOM" && e.status === "FAILED");

export const batchTime = (iso: string) => new Date(iso).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });

/** Fensterereignis: überholte Rohdaten wurden entfernt (ImportRawData → ImportHistory). */
export const RAW_PRUNED_EVENT = "import-raw-pruned";
/** Fensterereignis: ein Import wurde umbenannt (ImportSources → ImportRawData). */
export const IMPORT_RENAMED_EVENT = "import-renamed";
/** Sprungziel der Karte „Rohdaten der Importe“. */
export const RAW_DATA_ANCHOR = "rohdaten";
