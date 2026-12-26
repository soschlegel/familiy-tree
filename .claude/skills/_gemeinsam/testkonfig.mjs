// Gültige Konfiguration mit neutralen Werten für die Tests der Skills —
// unabhängig von der projekt.json des Projekts, damit die Tests überall gleich laufen.

/** @returns {import("./konfiguration.mjs").Konfiguration} */
export function testKonfig() {
  return {
    praefix: "app",
    integrationsbranch: "integration",
    worktreeOrdner: "{repo}-{paket}",
    reservierteNamen: ["dev", "test", "e2e", "main", "integration"],
    geschuetzt: { datenbanken: ["app_dev", "app_test"], namensteile: ["fremdprojekt"] },
    datenbank: { container: "app-pg", hostPort: 5433, suffixe: ["dev", "test"] },
    ports: { hauptrepo: 3000, erster: 3010, schritt: 10, bis: 4000, versatz: [], variablen: ["PORT", "AUTH_URL"] },
    env: {
      DATABASE_URL: "{datenbankUrl:dev}",
      DATABASE_URL_TEST: "{datenbankUrl:test}",
      PORT: "{port}",
      AUTH_URL: "http://localhost:{port}",
      DATA_DIR: "{worktree}/daten",
    },
    envInAnfuehrungszeichen: false,
    geheimnis: { variable: "AUTH_SECRET", platzhalter: [""] },
    prozessEnv: {},
    einrichten: {
      vorDatenbanken: [{ name: "generate", node: ["node_modules/x/cli.js", "generate"] }],
      jeDatenbank: { variable: "DATABASE_URL", schritte: [{ name: "migrate", node: ["node_modules/x/cli.js", "migrate"] }] },
      nachDatenbanken: [],
      playwrightChromium: true,
    },
    pruefen: {
      schritte: [
        { name: "typecheck", npm: ["run", "typecheck"] },
        { name: "vitest", node: ["node_modules/vitest/vitest.mjs", "run"], vitest: true },
      ],
      nurUnter: "",
    },
    ansehen: {
      playwrightPaket: "playwright",
      server: { npm: ["run", "dev", "--", "--port", "{port}"] },
      serverEnv: { NODE_ENV: "development" },
      gesundheit: "/api/health",
      anmeldung: { seite: "/anmelden", knopf: "Anmelden" },
      ausblendenCss: "",
      breiten: [390, 1440],
    },
  };
}
