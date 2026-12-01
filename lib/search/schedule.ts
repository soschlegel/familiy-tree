/**
 * Wann der Suchindex abgeglichen wird — im App-Prozess, ohne Worker.
 *
 * - `requestSearchSync()`: nach einer Änderung (lib/api.ts nach jeder
 *   schreibenden Anfrage, mcp/tools.ts nach jedem Schreibwerkzeug,
 *   lib/audit.ts bei jedem Protokolleintrag). Entprellt (SYNC_DELAY_MS nach
 *   der letzten Anfrage), läuft im Hintergrund und blockiert nichts; Fehler
 *   landen nur im Log — Speichern scheitert nie an der Suche.
 * - `startSearchIndexer()`: beim Serverstart (instrumentation.ts) — erster
 *   Abgleich des Bestands im Hintergrund, danach alle WATCH_MS ein billiger
 *   Wächter (`watchSignature`: neuester Protokolleintrag, Zeilenzahlen und
 *   letzte Änderungszeit der Tabellen mit Freitext) — Sicherheitsnetz für
 *   Änderungen, die keinen der Haken oben auslösen (ein langer Import, der
 *   nach dem letzten Haken noch schreibt; Skripte; das Neuaufsetzen der
 *   Mock-Daten) —, und spätestens alle FULL_MS ein ganzer Abgleich.
 * - Höchstens ein Lauf zugleich; eine Anfrage während eines Laufs hängt
 *   genau einen Folgelauf an.
 *
 * SEARCH_INDEX_AUTO=off schaltet alles Automatische ab (Tests; der Abgleich
 * lässt sich dann nur ausdrücklich starten).
 */
import { prisma } from "../prisma";
import type { SyncProgress, SyncResult } from "./sync";

/** Umgebungsvariablen (process.env oder ein Ersatz in Tests). */
type Env = Record<string, string | undefined>;

const SYNC_DELAY_MS = 1500;
const WATCH_MS = 30_000;
const FULL_MS = 60 * 60_000;
const START_DELAY_MS = 5000;

export type IndexerStatus = {
  running: boolean;
  progress: SyncProgress | null;
  lastRunAt: string | null;
  lastResult: SyncResult | null;
  lastError: string | null;
};

const state = globalThis as unknown as {
  __searchSched?: {
    timer: NodeJS.Timeout | null;
    running: Promise<void> | null;
    again: boolean;
    status: IndexerStatus;
    started: boolean;
    lastSignature: string | null;
    lastFullAt: number;
  };
};

function s() {
  state.__searchSched ??= {
    timer: null,
    running: null,
    again: false,
    status: { running: false, progress: null, lastRunAt: null, lastResult: null, lastError: null },
    started: false,
    lastSignature: null,
    lastFullAt: 0,
  };
  return state.__searchSched;
}

export function autoIndexEnabled(env: Env = process.env): boolean {
  const v = (env.SEARCH_INDEX_AUTO ?? "").trim().toLowerCase();
  return !(v === "off" || v === "false" || v === "0" || v === "aus");
}

export function indexerStatus(): IndexerStatus {
  return { ...s().status };
}

/** Einen Lauf starten bzw. einen Folgelauf anhängen; liefert, wenn er fertig ist. */
export function runSearchSyncNow(): Promise<void> {
  const st = s();
  if (st.running) {
    st.again = true;
    return st.running;
  }
  st.running = (async () => {
    do {
      st.again = false;
      st.status.running = true;
      st.status.lastError = null;
      try {
        const { syncSearchIndex } = await import("./sync");
        const result = await syncSearchIndex({
          onProgress: (p) => {
            st.status.progress = p;
          },
        });
        st.status.lastResult = result;
        st.lastFullAt = Date.now();
        if (result.changed || result.removed || result.embedded) {
          console.log(
            `[suche] Index abgeglichen: ${result.changed} geändert, ${result.removed} entfernt, ` +
              `${result.chunksWritten} Abschnitte, ${result.embedded} eingebettet (${result.ms} ms)` +
              (result.embeddingsSkipped ? " — ohne Modell, nur Volltext" : ""),
          );
        }
      } catch (err) {
        st.status.lastError = (err as Error).message;
        console.error("[suche] Abgleich des Suchindex fehlgeschlagen:", err);
      } finally {
        st.status.running = false;
        st.status.progress = null;
        st.status.lastRunAt = new Date().toISOString();
      }
    } while (st.again);
    st.running = null;
  })();
  return st.running;
}

/** Nach einer Änderung: entprellter Abgleich im Hintergrund (wirft nie). */
export function requestSearchSync(): void {
  try {
    if (!autoIndexEnabled()) return;
    const st = s();
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(() => {
      st.timer = null;
      void runSearchSyncNow();
    }, SYNC_DELAY_MS);
    st.timer.unref?.();
  } catch (err) {
    console.error("[suche] Abgleich nicht angestoßen:", err);
  }
}

/** Billiger Fingerabdruck „hat sich etwas getan?“ (wenige Aggregate über Indizes). */
async function watchSignature(): Promise<string> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT (SELECT max("createdAt") FROM "AuditLog") AS a,
           (SELECT count(*) FROM "Person") AS p, (SELECT max("updatedAt") FROM "Person") AS pu,
           (SELECT count(*) FROM "Event") AS e, (SELECT max("updatedAt") FROM "Event") AS eu,
           (SELECT count(*) FROM "Source") AS s, (SELECT max("updatedAt") FROM "Source") AS su,
           (SELECT count(*) FROM "Citation") AS c, (SELECT count(*) FROM "PersonName") AS n,
           (SELECT count(*) FROM "Relationship") AS r`;
  return JSON.stringify(rows[0], (_k, v) => (typeof v === "bigint" ? String(v) : v));
}

async function watch(): Promise<void> {
  const st = s();
  try {
    const sig = await watchSignature();
    const changed = st.lastSignature !== null && sig !== st.lastSignature;
    st.lastSignature = sig;
    if (changed || Date.now() - st.lastFullAt > FULL_MS) requestSearchSync();
  } catch (err) {
    console.error("[suche] Prüfung auf Änderungen fehlgeschlagen:", (err as Error).message);
  }
}

/** Beim Serverstart: Bestand im Hintergrund abgleichen, dann regelmäßig nachsehen. */
export function startSearchIndexer(): void {
  if (!autoIndexEnabled()) return;
  const st = s();
  if (st.started) return;
  st.started = true;
  const first = setTimeout(() => {
    void watch().then(() => runSearchSyncNow());
  }, START_DELAY_MS);
  first.unref?.();
  const tick = setInterval(() => void watch(), WATCH_MS);
  tick.unref?.();
}
