// Port der Mock-Umgebung: eine gemeinsame Stelle für scripts/mock.mjs,
// scripts/e2e.mjs, scripts/hydration-rate.mjs, playwright.config.ts und e2e/.
// Ohne `import.meta`: Playwright übersetzt diese Datei nach CommonJS — deshalb
// nennt der Aufrufer die Wurzel des Projekts.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

/**
 * MOCK_PORT aus der Shell, sonst aus der .env in `root`, sonst 3100. Die .env
 * wird nur gelesen, nicht in process.env übernommen.
 * @param {string} root Wurzel des Projekts bzw. Worktrees
 * @param {Record<string, string | undefined>} [env] nur für Tests
 * @returns {string}
 */
export function mockPort(root, env = process.env) {
  const file = join(root, ".env");
  const value =
    env.MOCK_PORT ||
    (existsSync(file) ? parseEnv(readFileSync(file, "utf8")).MOCK_PORT : undefined) ||
    "3100";
  if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error(`MOCK_PORT ist kein gültiger Port: "${value}"`);
  }
  return value;
}
