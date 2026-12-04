/**
 * Schritte eines Imports messen: Dauer, Arbeitsspeicher (Heap von V8 und
 * RSS des Prozesses) und die längste Blockade der Ereignisschleife je
 * Schritt. Für das Betriebs-Log (eine Zeile je Vorschau bzw. Übernehmen,
 * ohne Namen oder Inhalte) und für `scripts/bench-import-memory.ts`.
 *
 * `withImportSteps(label, fn)` öffnet einen Messlauf; `importStep(name)`
 * beendet den laufenden Schritt und beginnt den nächsten — auch tief in
 * aufgerufenen Funktionen (AsyncLocalStorage), ohne Parameter durchzureichen.
 * Außerhalb eines Messlaufs tut `importStep` nichts. Verschachtelte Läufe
 * (Vorschau → Probelauf) zählen zum äußeren.
 *
 * Blockade: ein eigener Takt (alle 25 ms) misst, wie lange die
 * Ereignisschleife zwischen zwei Takten nicht drankam. `monitorEventLoopDelay`
 * taugt dafür nicht: Es verbucht eine Blockade erst beim nächsten Takt — ein
 * Schrittwechsel mitten in einer langen synchronen Rechnung setzte den Wert
 * vorher zurück, und die Blockade fehlte ganz. Je Schritt zählt der Anteil
 * innerhalb des Schritts; die längste zusammenhängende Blockade des ganzen
 * Laufs (auch über Schrittgrenzen) steht in der Logzeile. Prozessweit —
 * was andere Anfragen gleichzeitig rechnen, zählt mit.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type ImportStepStat = {
  name: string;
  ms: number;
  /** Heap bzw. RSS am Ende des Schritts (MB). */
  heapMb: number;
  rssMb: number;
  /** Höchstwerte während des Schritts (Stichproben je Takt und an den Grenzen). */
  heapPeakMb: number;
  rssPeakMb: number;
  /** Längste Blockade der Ereignisschleife innerhalb des Schritts (ms). */
  blockMs: number;
};

const TICK_MS = 25;

type Run = {
  label: string;
  steps: ImportStepStat[];
  cur: { name: string; t0: number; heapPeak: number; rssPeak: number; block: number } | null;
  /** Letzter Takt (bzw. Schrittgrenze) und letzter echter Takt. */
  lastMark: number;
  lastTick: number;
  /** Längste zusammenhängende Blockade des Laufs. */
  longest: number;
};

const als = new AsyncLocalStorage<Run>();
const mb = (b: number) => Math.round(b / 1048576);

type Sink = (label: string, steps: ImportStepStat[], longestBlockMs: number) => void;
const g = globalThis as unknown as { __importProbeSink?: Sink | null };

/** Nur für Messskripte: jede abgeschlossene Messung zusätzlich hierhin. */
export function setImportProbeSink(sink: Sink | null): void {
  g.__importProbeSink = sink;
}

function sample(run: Run) {
  if (!run.cur) return;
  const m = process.memoryUsage();
  run.cur.heapPeak = Math.max(run.cur.heapPeak, m.heapUsed);
  run.cur.rssPeak = Math.max(run.cur.rssPeak, m.rss);
}

function tick(run: Run) {
  const now = performance.now();
  run.longest = Math.max(run.longest, now - run.lastTick - TICK_MS);
  if (run.cur) run.cur.block = Math.max(run.cur.block, now - run.lastMark - TICK_MS);
  run.lastTick = now;
  run.lastMark = now;
  sample(run);
}

function close(run: Run) {
  const c = run.cur;
  if (!c) return;
  sample(run);
  const now = performance.now();
  // Synchrone Rechnung seit dem letzten Takt gehört noch zu diesem Schritt.
  c.block = Math.max(c.block, now - run.lastMark - TICK_MS);
  run.lastMark = now;
  const m = process.memoryUsage();
  run.steps.push({
    name: c.name,
    ms: Math.round(now - c.t0),
    heapMb: mb(m.heapUsed),
    rssMb: mb(m.rss),
    heapPeakMb: mb(c.heapPeak),
    rssPeakMb: mb(c.rssPeak),
    blockMs: Math.max(0, Math.round(c.block)),
  });
  run.cur = null;
}

function open(run: Run, name: string) {
  const m = process.memoryUsage();
  // Nur für Messungen: Schrittbeginn sofort ausgeben (bricht der Prozess ab, sieht man, wo).
  if (process.env.IMPORT_PROBE_TRACE === "1") console.log(`[import] → ${run.label}: ${name} (Heap ${mb(m.heapUsed)} MB, RSS ${mb(m.rss)} MB)`);
  run.cur = { name, t0: performance.now(), heapPeak: m.heapUsed, rssPeak: m.rss, block: 0 };
}

/** Nächster Schritt des laufenden Imports (außerhalb eines Messlaufs: nichts). */
export function importStep(name: string): void {
  const run = als.getStore();
  if (!run) return;
  close(run);
  open(run, name);
}

/** Kurzform eines Messlaufs fürs Log: „Einlesen 812 ms · … | Heap max …“. */
export function formatImportSteps(steps: ImportStepStat[], longestBlockMs?: number): string {
  if (!steps.length) return "";
  const worst = steps.reduce((a, b) => (b.blockMs > a.blockMs ? b : a));
  const heap = Math.max(...steps.map((s) => s.heapPeakMb));
  const rss = Math.max(...steps.map((s) => s.rssPeakMb));
  const longest = longestBlockMs !== undefined ? `, längste Blockade insgesamt ${Math.round(longestBlockMs)} ms` : "";
  return `${steps.map((s) => `${s.name} ${s.ms} ms`).join(" · ")} | Heap max ${heap} MB, RSS max ${rss} MB, längste Blockade je Schritt ${worst.blockMs} ms (${worst.name})${longest}`;
}

/**
 * `fn` als Messlauf ausführen; am Ende eine Zeile ins Log. Innerhalb eines
 * schon laufenden Messlaufs wird nur `fn` ausgeführt.
 */
export async function withImportSteps<T>(label: string, fn: () => Promise<T>): Promise<T> {
  if (als.getStore()) return fn();
  const now = performance.now();
  const run: Run = { label, steps: [], cur: null, lastMark: now, lastTick: now, longest: 0 };
  const timer = setInterval(() => tick(run), TICK_MS);
  timer.unref?.();
  open(run, "Start");
  try {
    return await als.run(run, fn);
  } finally {
    close(run);
    clearInterval(timer);
    // Eine Blockade bis zum Ende des Laufs fängt kein Takt mehr ab.
    run.longest = Math.max(run.longest, performance.now() - run.lastTick - TICK_MS);
    const steps = run.steps.filter((s) => s.name !== "Start" || s.ms > 0);
    console.log(`[import] Schritte ${label}: ${formatImportSteps(steps, run.longest)}`);
    try {
      g.__importProbeSink?.(label, steps, Math.max(0, Math.round(run.longest)));
    } catch {
      // Messung darf den Import nie scheitern lassen.
    }
  }
}
