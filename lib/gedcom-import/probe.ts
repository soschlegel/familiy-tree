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
 * Blockade: `monitorEventLoopDelay` misst prozessweit — Importe laufen
 * nacheinander, die Zuordnung zum Schritt stimmt also; was andere Anfragen
 * gleichzeitig rechnen, zählt mit.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";

export type ImportStepStat = {
  name: string;
  ms: number;
  /** Heap bzw. RSS am Ende des Schritts (MB). */
  heapMb: number;
  rssMb: number;
  /** Höchstwerte während des Schritts (Stichproben alle 50 ms und an den Grenzen). */
  heapPeakMb: number;
  rssPeakMb: number;
  /** Längste Verzögerung der Ereignisschleife im Schritt (ms). */
  blockMs: number;
};

type Run = {
  label: string;
  steps: ImportStepStat[];
  cur: { name: string; t0: number; heapPeak: number; rssPeak: number } | null;
  hist: IntervalHistogram;
};

const als = new AsyncLocalStorage<Run>();
const mb = (b: number) => Math.round(b / 1048576);

type Sink = (label: string, steps: ImportStepStat[]) => void;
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

function close(run: Run) {
  const c = run.cur;
  if (!c) return;
  sample(run);
  const m = process.memoryUsage();
  run.steps.push({
    name: c.name,
    ms: Math.round(performance.now() - c.t0),
    heapMb: mb(m.heapUsed),
    rssMb: mb(m.rss),
    heapPeakMb: mb(c.heapPeak),
    rssPeakMb: mb(c.rssPeak),
    blockMs: Math.round(run.hist.max / 1e6),
  });
  run.cur = null;
}

function open(run: Run, name: string) {
  const m = process.memoryUsage();
  run.hist.reset();
  run.cur = { name, t0: performance.now(), heapPeak: m.heapUsed, rssPeak: m.rss };
}

/** Nächster Schritt des laufenden Imports (außerhalb eines Messlaufs: nichts). */
export function importStep(name: string): void {
  const run = als.getStore();
  if (!run) return;
  close(run);
  open(run, name);
}

/** Kurzform eines Messlaufs fürs Log: „Einlesen 812 ms · … | Heap max …“. */
export function formatImportSteps(steps: ImportStepStat[]): string {
  if (!steps.length) return "";
  const worst = steps.reduce((a, b) => (b.blockMs > a.blockMs ? b : a));
  const heap = Math.max(...steps.map((s) => s.heapPeakMb));
  const rss = Math.max(...steps.map((s) => s.rssPeakMb));
  return `${steps.map((s) => `${s.name} ${s.ms} ms`).join(" · ")} | Heap max ${heap} MB, RSS max ${rss} MB, längste Blockade ${worst.blockMs} ms (${worst.name})`;
}

/**
 * `fn` als Messlauf ausführen; am Ende eine Zeile ins Log. Innerhalb eines
 * schon laufenden Messlaufs wird nur `fn` ausgeführt.
 */
export async function withImportSteps<T>(label: string, fn: () => Promise<T>): Promise<T> {
  if (als.getStore()) return fn();
  const hist = monitorEventLoopDelay({ resolution: 10 });
  hist.enable();
  const run: Run = { label, steps: [], cur: null, hist };
  const timer = setInterval(() => sample(run), 50);
  timer.unref?.();
  open(run, "Start");
  try {
    return await als.run(run, fn);
  } finally {
    close(run);
    clearInterval(timer);
    hist.disable();
    const steps = run.steps.filter((s) => s.name !== "Start" || s.ms > 0);
    console.log(`[import] Schritte ${label}: ${formatImportSteps(steps)}`);
    try {
      g.__importProbeSink?.(label, steps);
    } catch {
      // Messung darf den Import nie scheitern lassen.
    }
  }
}
