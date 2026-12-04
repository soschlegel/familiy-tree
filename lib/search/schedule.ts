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
 * - Zurückhalten (hold.ts): Solange ein Import läuft (Vorschau oder
 *   Übernehmen, in diesem oder einem anderen Prozess), startet kein Lauf und
 *   ein laufender hört nach dem aktuellen Stapel auf (`waiting` im Status).
 *   Nach dem Import geht es von selbst weiter: sofort, wenn der Import in
 *   diesem Prozess lief (Beobachter), sonst spätestens nach HOLD_POLL_MS.
 * - Zeitmessung im Log je Lauf: Abgleich (Volltext) und Einbetten getrennt,
 *   ohne Namen oder Inhalte.
 *
 * SEARCH_INDEX_AUTO=off schaltet alles Automatische ab (Tests; der Abgleich
 * lässt sich dann nur ausdrücklich starten).
 */
import { prisma } from "../prisma";
import { localHold, onSearchHoldReleased, searchHeld } from "./hold";
import type { SyncProgress, SyncResult } from "./sync";

/** Umgebungsvariablen (process.env oder ein Ersatz in Tests). */
type Env = Record<string, string | undefined>;

const SYNC_DELAY_MS = 1500;
const WATCH_MS = 30_000;
const FULL_MS = 60 * 60_000;
const START_DELAY_MS = 5000;
/** Während eines Imports: so oft nachsehen, ob er fertig ist. */
const HOLD_POLL_MS = 5000;

export type IndexerStatus = {
  running: boolean;
  progress: SyncProgress | null;
  lastRunAt: string | null;
  lastResult: SyncResult | null;
  lastError: string | null;
  /** Zurückgehalten, solange ein Import läuft (seit wann, ISO). */
  waiting: boolean;
  waitingSince: string | null;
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
    holdTimer: NodeJS.Timeout | null;
    unlisten: (() => void) | null;
  };
};

function s() {
  state.__searchSched ??= {
    timer: null,
    running: null,
    again: false,
    status: { running: false, progress: null, lastRunAt: null, lastResult: null, lastError: null, waiting: false, waitingSince: null },
    started: false,
    lastSignature: null,
    lastFullAt: 0,
    holdTimer: null,
    unlisten: null,
  };
  // Endet ein Import in diesem Prozess, sofort nachholen (falls gewartet wurde).
  state.__searchSched.unlisten ??= onSearchHoldReleased(() => {
    if (state.__searchSched?.status.waiting) requestSearchSync();
  });
  return state.__searchSched;
}

export function autoIndexEnabled(env: Env = process.env): boolean {
  const v = (env.SEARCH_INDEX_AUTO ?? "").trim().toLowerCase();
  return !(v === "off" || v === "false" || v === "0" || v === "aus");
}

export function indexerStatus(): IndexerStatus {
  const st = s().status;
  // Ein Import in diesem Prozess hält schon zurück, bevor der nächste Lauf es merkt.
  const local = localHold();
  if (!st.waiting && local.held && !st.running) {
    return { ...st, waiting: true, waitingSince: new Date(local.since ?? Date.now()).toISOString() };
  }
  return { ...st };
}

function setWaiting(waiting: boolean) {
  const st = s();
  if (waiting && !st.status.waiting) {
    st.status.waiting = true;
    st.status.waitingSince = new Date().toISOString();
    console.log("[suche] Abgleich zurückgehalten — ein Import läuft; danach geht es von selbst weiter.");
  } else if (!waiting && st.status.waiting) {
    const since = st.status.waitingSince ? Date.parse(st.status.waitingSince) : Date.now();
    st.status.waiting = false;
    st.status.waitingSince = null;
    console.log(`[suche] Import beendet — Abgleich geht weiter (gewartet ${Math.round((Date.now() - since) / 1000)} s).`);
  }
  if (!waiting && st.holdTimer) {
    clearInterval(st.holdTimer);
    st.holdTimer = null;
  }
  if (waiting && !st.holdTimer) {
    // Sicherheitsnetz für Importe anderer Prozesse (kein Beobachter dort).
    st.holdTimer = setInterval(() => {
      void searchHeld().then((held) => {
        if (held) return;
        if (st.holdTimer) clearInterval(st.holdTimer);
        st.holdTimer = null;
        void runSearchSyncNow();
      });
    }, HOLD_POLL_MS);
    st.holdTimer.unref?.();
  }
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
      // Läuft ein Import? Dann gar nicht erst anfangen (setWaiting holt nach).
      if (await searchHeld()) {
        setWaiting(true);
        break;
      }
      setWaiting(false);
      st.status.running = true;
      st.status.lastError = null;
      try {
        const { syncSearchIndex } = await import("./sync");
        const result = await syncSearchIndex({
          onProgress: (p) => {
            st.status.progress = p;
          },
          shouldYield: searchHeld,
        });
        st.status.lastResult = result;
        if (!result.deferred) st.lastFullAt = Date.now();
        if (result.changed || result.removed || result.embedded || result.deferred) {
          console.log(
            `[suche] Index ${result.deferred ? "teilweise " : ""}abgeglichen: ${result.changed} geändert, ${result.removed} entfernt, ` +
              `${result.chunksWritten} Abschnitte, ${result.embedded} eingebettet — ` +
              `Abgleich ${result.reconcileMs} ms, Einbetten ${result.embedMs} ms, gesamt ${result.ms} ms` +
              (result.embeddingsSkipped ? " (ohne Modell, nur Volltext)" : ""),
          );
        }
        if (result.deferred) {
          setWaiting(true);
          st.again = false;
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
    // Während eines Imports wartet der Zeitplan ohnehin (setWaiting).
    if (st.status.waiting) return;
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
