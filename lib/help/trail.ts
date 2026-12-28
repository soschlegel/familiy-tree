import type { HelpTarget } from "./section";

/**
 * Weg durch das Hilfe-Fenster (components/HelpWindow.tsx): welche Erklärungen
 * nacheinander geöffnet wurden, die letzte ist zu sehen, leer = geschlossen.
 *
 * Jede Erklärung hat ihren eigenen Verlaufseintrag im Browser; darin steht der
 * Weg bis zu ihr. So zeigen „Zurück“, „Vor“ und Neuladen immer das, was zum
 * Eintrag gehört. Rein, ohne Browserzugriff.
 */

/** Eine Station; `title` (für „Zurück zu …“) ist bekannt, sobald man weiterblättert. */
export type HelpStep = HelpTarget & { title: string | null };
export type HelpTrail = readonly HelpStep[];

const KEY = "helpTrail";

export const trailState = (trail: HelpTrail) => ({ [KEY]: trail });

/** Weg aus `history.state`; leer, wenn der Eintrag nicht vom Hilfe-Fenster stammt. */
export function readTrail(state: unknown): HelpTrail {
  const trail = (state as Record<string, unknown> | null | undefined)?.[KEY];
  return Array.isArray(trail) ? (trail as HelpStep[]) : [];
}

/** Von der letzten Station aus eine weitere Erklärung öffnen. */
export function goOn(trail: HelpTrail, title: string, next: HelpTarget): HelpTrail {
  return [...trail.slice(0, -1), { ...trail[trail.length - 1], title }, { ...next, title: null }];
}

/**
 * Was am Verlauf zu tun ist, damit er vom Eintrag `from` zum Weg `to` passt:
 * erst `back` Schritte zurück, dann je Weg in `push` ein neuer Eintrag.
 */
export function historySteps(from: HelpTrail, to: HelpTrail): { back: number; push: HelpTrail[] } {
  let same = 0;
  while (same < from.length && same < to.length && from[same].slug === to[same].slug && from[same].hash === to[same].hash) same++;
  return { back: from.length - same, push: to.slice(same).map((_, i) => to.slice(0, same + i + 1)) };
}
