import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

import { noSkipReporter } from "./tests/no-skip-reporter";
import { timingReporter } from "./tests/timing-reporter";

/**
 * Unit-Tests laufen ohne Datenbank. Die datenbankgestützten Dienst-Tests
 * (tests/*.db.test.ts) verwenden die Mock-Datenbank (npm run mock:setup) und
 * überspringen sich mit Hinweis, wenn sie nicht erreichbar ist. Mit
 * TEST_FORBID_SKIP=1 (Image-Bau) scheitert der Lauf dann stattdessen; mit
 * TEST_SKIP_TIMING=1 (ebenfalls Image-Bau) entfallen die Zeitgrenzen
 * (tests/timing.ts).
 */
if (existsSync(".env")) {
  try {
    process.loadEnvFile(".env");
  } catch {
    // ohne .env geht es mit den Standardwerten weiter
  }
}

function mockDatabaseUrl(): string {
  if (process.env.MOCK_DATABASE_URL) return process.env.MOCK_DATABASE_URL;
  const url = new URL(
    process.env.DATABASE_URL ??
      "postgresql://familytree:familytree@localhost:5432/familytree",
  );
  const name = url.pathname.replace(/^\//, "") || "familytree";
  url.pathname = `/${name.replace(/_(mock|test)$/, "")}_mock`;
  return url.toString();
}

const extraReporters = [
  ...(process.env.TEST_FORBID_SKIP === "1" ? [noSkipReporter] : []),
  ...(process.env.TEST_SKIP_TIMING === "1" ? [timingReporter] : []),
];

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname) },
  },
  // Wie Next: JSX ohne eigenen React-Import (Tests, die Komponenten rendern).
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    // Dazu die Tests der Paket-Skills (Kopie der Skills-Vorlage; prüfen auch
    // .claude/skills/projekt.json).
    include: ["tests/**/*.test.ts", ".claude/skills/**/*.test.ts"],
    // Die Playwright-Tests (e2e/, npm run test:e2e) laufen getrennt.
    exclude: ["e2e/**", "node_modules/**"],
    // Eine eigene Liste ersetzt Vitests Vorgabe — den Reporter für GitHub
    // (Fehler als Anmerkung am Lauf) deshalb selbst wieder dazunehmen.
    ...(extraReporters.length > 0 && {
      reporters: ["default", ...(process.env.GITHUB_ACTIONS === "true" ? ["github-actions"] : []), ...extraReporters],
    }),
    testTimeout: 30_000,
    // Die Datenbank-Tests teilen sich eine Mock-Datenbank; schreibende Tests
    // legen kurzzeitig eigene Datensätze an. Parallel liefen Zählungen in
    // anderen Dateien dagegen — deshalb Dateien nacheinander.
    fileParallelism: false,
    hookTimeout: 30_000,
    // Nie gegen die normale Datenbank und den normalen Medienordner: alle
    // Tests sehen nur die Mock-DB und einen eigenen Testordner (Tests, die
    // Dateien schreiben, setzen MEDIA_DIR ohnehin auf ein Temp-Verzeichnis).
    env: {
      DATABASE_URL: mockDatabaseUrl(),
      MEDIA_DIR: path.resolve(__dirname, "data", "media-test"),
      NODE_ENV: "test",
      // Automatische Zuordnung neuer Ortstexte im Hintergrund (lib/services/
      // places.ts) aus — sie liefe sonst nach Testende gegen eine schon
      // aufgeräumte Datenbank weiter. Die eigenen Tests schalten sie ein.
      PLACE_AUTO_ASSIGN: "off",
      // Suchindex (lib/search/): kein automatischer Abgleich im Hintergrund
      // und kein echtes Modell — die Such-Tests rufen den Abgleich selbst auf
      // und setzen Ersatz-Embeddings (setEmbedderForTests).
      SEARCH_INDEX_AUTO: "off",
      SEARCH_EMBEDDINGS: "off",
    },
  },
});
