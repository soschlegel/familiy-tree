/**
 * Lange Rechnungen in Abschnitte teilen, damit die Ereignisschleife
 * drankommt (andere Anfragen, Zeitgeber, Datenbank-Antworten) — z.B. beim
 * GEDCOM-Import großer Dateien auf einem kleinen Server.
 *
 * - `pace()` in einer Schleife einer async-Funktion: gibt nach höchstens
 *   `PACE_BUDGET_MS` Rechenzeit einmal per `setImmediate` ab, sonst kostet es
 *   nur einen Zeitvergleich. Der Zeitpunkt der letzten Abgabe gilt
 *   prozessweit — verschachtelte Schleifen brauchen nichts weiterzureichen.
 * - Synchrone Rechnungen, die auch synchron gebraucht werden (Parser,
 *   Abbildung, Dublettenabgleich), sind Generatoren, die nach jedem Stück
 *   `yield` sagen: `runSync` rechnet sie wie bisher in einem Zug,
 *   `runPaced` mit Abgaben. Beide laufen über denselben Code — das Ergebnis
 *   ist dasselbe, nur die Pausen unterscheiden sich.
 */

/** Höchste Rechenzeit am Stück (ms), bevor abgegeben wird. */
export const PACE_BUDGET_MS = 40;

let last = performance.now();

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** In einer Schleife aufrufen: gibt ab, wenn das Zeitbudget verbraucht ist. */
export async function pace(): Promise<void> {
  if (performance.now() - last < PACE_BUDGET_MS) return;
  await tick();
  last = performance.now();
}

/** `list.map(fn)` mit Abgaben (für lange Listen; `fn` bleibt synchron). */
export async function mapPaced<T, R>(list: readonly T[], fn: (item: T) => R): Promise<R[]> {
  const out: R[] = [];
  for (const item of list) {
    out.push(fn(item));
    await pace();
  }
  return out;
}

/** Schritt-Generator: `yield` (ohne Wert) zwischen zwei Stücken Arbeit. */
export type Steps<T> = Generator<void, T, void>;

/** Generator in einem Zug ausrechnen (wie eine gewöhnliche Funktion). */
export function runSync<T>(steps: Steps<T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** Generator mit Abgaben an die Ereignisschleife ausrechnen. */
export async function runPaced<T>(steps: Steps<T>): Promise<T> {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    if (performance.now() - last >= PACE_BUDGET_MS) {
      await tick();
      last = performance.now();
    }
  }
}
