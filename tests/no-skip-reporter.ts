/**
 * Vitest-Reporter für den Image-Bau: Mit TEST_FORBID_SKIP=1 scheitert der
 * Lauf, sobald auch nur ein Test übersprungen wurde (eingehängt in
 * vitest.config.ts). Die Datenbanktests überspringen sich ohne Mock-Datenbank
 * sonst still, und der Lauf bliebe grün.
 *
 * Bewusst am Ergebnis und nicht in tests/db-ready.ts: So zählt jeder
 * übersprungene Test, auch in Dateien mit eigener Datenbankprüfung.
 */
import path from "node:path";

import type { Reporter } from "vitest/reporters";

type ModuleLike = {
  moduleId: string;
  children: { allTests(state: "skipped"): Iterable<unknown> };
};

/** Übersprungene Tests je Datei; Dateien ohne übersprungene fehlen. */
export function skippedByFile(modules: ReadonlyArray<ModuleLike>): { file: string; count: number }[] {
  return modules
    .map((m) => ({ file: path.relative(process.cwd(), m.moduleId).replaceAll("\\", "/"), count: [...m.children.allTests("skipped")].length }))
    .filter((f) => f.count > 0);
}

export const noSkipReporter: Reporter = {
  onTestRunEnd(modules) {
    const files = skippedByFile(modules);
    if (files.length === 0) return;
    const total = files.reduce((sum, f) => sum + f.count, 0);
    console.error(
      `\n[tests] FEHLER: ${total} Tests in ${files.length} Dateien übersprungen — mit TEST_FORBID_SKIP=1 gilt der Lauf als gescheitert.\n` +
        files.map((f) => `  ${f.file}: ${f.count}`).join("\n") +
        "\n  Grund je Datei: Hinweise „übersprungen: …“ weiter oben. Meist fehlt die Mock-Datenbank (npm run mock:setup).\n",
    );
    process.exitCode = 1;
  },
};
