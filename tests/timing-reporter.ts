/**
 * Vitest-Reporter für den Image-Bau: Mit TEST_SKIP_TIMING=1 (eingehängt in
 * vitest.config.ts) nennt er am Ende jeden Test, dessen Zeit-Erwartung
 * ausgenommen war (tests/timing.ts), mit Messwert und Grenze. Er ändert das
 * Ergebnis des Laufs nicht.
 */
import path from "node:path";

import type { Reporter } from "vitest/reporters";

import type { ExemptTiming } from "./timing";

type ModuleLike = {
  moduleId: string;
  children: { allTests(): Iterable<{ fullName: string; meta(): object }> };
};

/** Eine Zeile je Test mit ausgenommener Zeit-Erwartung, darunter die Werte. */
export function exemptLines(modules: ReadonlyArray<ModuleLike>): { tests: number; lines: string[] } {
  const lines: string[] = [];
  let tests = 0;
  for (const m of modules) {
    const file = path.relative(process.cwd(), m.moduleId).replaceAll("\\", "/");
    for (const t of m.children.allTests()) {
      const exempt = (t.meta() as { exemptTimings?: ExemptTiming[] }).exemptTimings;
      if (!exempt?.length) continue;
      tests++;
      lines.push(`  ${file} > ${t.fullName}`);
      for (const e of exempt) {
        lines.push(`      ${e.label}: ${e.value.toFixed(1)} ${e.unit}, Grenze ${e.limit}${e.value < e.limit ? "" : " — ÜBERSCHRITTEN"}`);
      }
    }
  }
  return { tests, lines };
}

export const timingReporter: Reporter = {
  onTestRunEnd(modules) {
    const { tests, lines } = exemptLines(modules);
    console.log(
      `\n[tests] ${tests} Zeittests ausgenommen (TEST_SKIP_TIMING=1): Zeitgrenze nicht geprüft, alles andere schon.\n${lines.join("\n")}\n`,
    );
  },
};
