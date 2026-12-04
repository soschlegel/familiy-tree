/**
 * Rücksichtsvolles Einbetten: Das Modell rechnet synchron im Haupt-Thread
 * des App-Prozesses (onnxruntime-node ruft `run` per setImmediate, aber
 * blockierend auf). Jeder Modellaufruf hält solange alle Anfragen an. Damit
 * die App ansprechbar bleibt, wechseln sich kurze Modellaufrufe und Pausen
 * ab, und laufende Anfragen haben Vorrang:
 *
 *  - `embedPauseMs`: Pause nach einem Aufruf = seine Dauer × Faktor
 *    (mindestens `EMBED_MIN_PAUSE_MS`). Bei Faktor 1 belegt das Einbetten
 *    höchstens etwa die Hälfte der Zeit — auf einem langsamen Rechner
 *    automatisch länger pausiert, auf einem schnellen kürzer. Die Kerne
 *    schont zusätzlich die Begrenzung der Threads (embedder.ts).
 *  - `politePause`: wartet die Pause ab und danach weiter, solange
 *    API-Anfragen laufen (`trackRequest` in lib/api.ts) oder die
 *    Ereignisschleife spürbar ausgelastet war (der Wecker kam verspätet) —
 *    höchstens `EMBED_MAX_YIELD_MS` am Stück, damit ständiges Abfragen (z.B.
 *    die Fortschrittsanzeige) das Einbetten nicht ganz anhält.
 */

export const EMBED_MIN_PAUSE_MS = 20;
export const EMBED_PAUSE_FACTOR = 1;
export const EMBED_MAX_PAUSE_MS = 5000;
/** Höchstens so lange zusätzlich warten, solange andere Arbeit Vorrang hat. */
export const EMBED_MAX_YIELD_MS = 10_000;
/** Verspätung des Weckers, ab der die Ereignisschleife als ausgelastet gilt. */
export const LOOP_BUSY_MS = 40;
const YIELD_STEP_MS = 100;

/** Pause nach einem Modellaufruf, der `callMs` gedauert hat. */
export function embedPauseMs(callMs: number): number {
  const ms = Math.max(EMBED_MIN_PAUSE_MS, Math.round(callMs * EMBED_PAUSE_FACTOR));
  return Math.min(EMBED_MAX_PAUSE_MS, ms);
}

const g = globalThis as unknown as { __searchActiveRequests?: number };

/** Eine Anfrage beginnt; die gelieferte Funktion beendet sie (genau einmal). */
export function trackRequest(): () => void {
  g.__searchActiveRequests = (g.__searchActiveRequests ?? 0) + 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    g.__searchActiveRequests = Math.max(0, (g.__searchActiveRequests ?? 1) - 1);
  };
}

export function activeRequests(): number {
  return g.__searchActiveRequests ?? 0;
}

type Clock = { now: () => number; sleep: (ms: number) => Promise<void> };
const realClock: Clock = { now: () => performance.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

/**
 * Pause einlegen und anderer Arbeit den Vortritt lassen. Liefert die
 * tatsächlich gewartete Zeit (ms).
 */
export async function politePause(ms: number, clock: Clock = realClock, busy: () => boolean = () => activeRequests() > 0): Promise<number> {
  const start = clock.now();
  let t = clock.now();
  await clock.sleep(ms);
  let late = clock.now() - t - ms;
  while ((busy() || late > LOOP_BUSY_MS) && clock.now() - start < ms + EMBED_MAX_YIELD_MS) {
    t = clock.now();
    await clock.sleep(YIELD_STEP_MS);
    late = clock.now() - t - YIELD_STEP_MS;
  }
  return clock.now() - start;
}
