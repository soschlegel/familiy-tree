/**
 * Zeit-Erwartungen in Tests: die eine Stelle für alles, was von der Leistung
 * des Rechners abhängt. Im Image-Bau (TEST_SKIP_TIMING=1) entfällt nur diese
 * Erwartung — der Test selbst läuft, seine fachlichen Prüfungen gelten. Was
 * ausgenommen war, nennt tests/timing-reporter.ts am Ende des Laufs.
 *
 * Liste der Zeittests: docs/entwicklung/tests.md, „Zeittests“.
 */
import { expect } from "vitest";
import { getCurrentTest } from "vitest/suite";

export type ExemptTiming = { label: string; value: number; limit: number; unit: string };

/** Erwartet `value` unter `limit` — außer mit TEST_SKIP_TIMING=1. */
export function expectTiming(label: string, value: number, limit: number, unit = "ms"): void {
  if (process.env.TEST_SKIP_TIMING !== "1") {
    expect(value, `${label} (${unit})`).toBeLessThan(limit);
    return;
  }
  const test = getCurrentTest();
  if (!test) throw new Error("expectTiming nur innerhalb eines Tests aufrufen");
  // Über die Metadaten des Tests erfährt der Reporter davon.
  const meta = test.meta as { exemptTimings?: ExemptTiming[] };
  (meta.exemptTimings ??= []).push({ label, value, limit, unit });
}
