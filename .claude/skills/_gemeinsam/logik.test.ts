import { describe, expect, it } from "vitest";
import {
  baseRef,
  belongsToPackage,
  buildPackageEnv,
  checkPackageName,
  checkPagePath,
  checkPort,
  checkTestPath,
  commandLineReferences,
  databasesToDrop,
  devPort,
  imageName,
  isLoginPath,
  isProtectedDatabase,
  loginPlan,
  packageDatabaseName,
  parseEnv,
  parseProcessLines,
  parseWidths,
  portCandidates,
  refuseRemoval,
  selectProcesses,
  worktreePathFor,
} from "./logik.mjs";
import { testKonfig } from "./testkonfig.mjs";

const k = testKonfig();

describe("checkPackageName", () => {
  it("nimmt kurze, kleine Namen", () => {
    expect(checkPackageName("probe", k)).toEqual({ ok: true, name: "probe" });
    expect(checkPackageName("paket2", k)).toEqual({ ok: true, name: "paket2" });
  });
  it("lehnt Trenner, Großbuchstaben und Unsinn ab", () => {
    for (const n of ["a", "Probe", "pa-ket", "pa_ket", "2paket", "../x", "", "x".repeat(22), undefined]) {
      expect(checkPackageName(n, k).ok).toBe(false);
    }
  });
  it("lehnt reservierte Namen und geschützte Namensteile ab", () => {
    for (const n of ["dev", "test", "e2e", "main", "integration", "fremdprojekt", "xfremdprojekt"]) expect(checkPackageName(n, k).ok).toBe(false);
  });
});

describe("Datenbanken", () => {
  const vorhanden = ["app_dev", "app_test", "app_probe_dev", "app_probe_test", "app_probex_dev", "app_pro_dev", "app_probe", "fremdprojekt", "app_fremdprojekt_dev", "postgres"];
  it("benennt nach Präfix, Paket und Suffix", () => {
    expect(packageDatabaseName("probe", "dev", k)).toBe("app_probe_dev");
    expect(packageDatabaseName("probe", "", k)).toBe("app_probe");
  });
  it("löscht nur die des Pakets", () => {
    expect(databasesToDrop("probe", vorhanden, k)).toEqual(["app_probe_dev", "app_probe_test"]);
    expect(databasesToDrop("pro", vorhanden, k)).toEqual(["app_pro_dev"]);
  });
  it("nimmt <praefix>_<paket> ohne Suffix nur, wenn das leere Suffix konfiguriert ist", () => {
    expect(belongsToPackage("probe", "app_probe", k)).toBe(false);
    const mitLeer = { ...k, datenbank: { ...k.datenbank, suffixe: ["", "test"] } };
    expect(databasesToDrop("probe", vorhanden, mitLeer)).toEqual(["app_probe", "app_probe_dev", "app_probe_test"]);
  });
  it("schützt Haupt-, System- und Datenbanken mit geschütztem Namensteil", () => {
    for (const n of ["app_dev", "app_test", "postgres", "template1", "fremdprojekt", "app_fremdprojekt_dev", "anders_probe_dev"]) {
      expect(isProtectedDatabase(n, k)).toBe(true);
    }
    expect(isProtectedDatabase("app_probe_dev", k)).toBe(false);
  });
  it("liefert nichts für ungültige Paketnamen", () => {
    expect(databasesToDrop("dev", ["app_dev", "app_dev_dev"], k)).toEqual([]);
    expect(databasesToDrop("", vorhanden, k)).toEqual([]);
  });
});

describe("Ports", () => {
  it("wählt Schritte ab dem ersten Port und überspringt belegte", () => {
    expect(portCandidates([], k).slice(0, 2)).toEqual([3010, 3020]);
    expect(portCandidates([3010, 3030], k)[0]).toBe(3020);
    expect(portCandidates([], k)).not.toContain(3000);
  });
  it("beachtet den Versatz (zweiter Port je Worktree)", () => {
    const kv = { ...k, ports: { ...k.ports, erster: 3010, bis: 3200, versatz: [200] } };
    expect(portCandidates([3210], kv)[0]).toBe(3020);
    expect(portCandidates([], kv)).not.toContain(3000);
    expect(portCandidates([], kv).at(-1)).toBe(3190);
  });
  it("prüft Portangaben", () => {
    expect(checkPort("3040")).toBe(3040);
    expect(checkPort("80")).toBeNull();
    expect(checkPort("70000")).toBeNull();
    expect(checkPort("30a0")).toBeNull();
    expect(checkPort("65400", [200])).toBeNull();
  });
  it("findet den Port des Servers", () => {
    expect(devPort({ PORT: "3010" }, k)).toBe(3010);
    expect(devPort({ AUTH_URL: "http://localhost:3020" }, k)).toBe(3020);
    expect(devPort({ AUTH_URL: "http://localhost" }, k)).toBe(3000);
    expect(devPort({}, k)).toBe(3000);
    expect(devPort({ PORT: "x" }, k)).toBeNull();
  });
});

describe("buildPackageEnv", () => {
  const vorlage = "# Kommentar\nDATABASE_URL=postgresql://app:app@localhost:5434/app_dev\nAUTH_SECRET=geheim\nAUTH_URL=http://localhost:3000\nDATA_DIR=./daten\nADMIN_EMAILS=a@b.de\n";
  it("setzt die Werte aus konfig.env", () => {
    const env = parseEnv(buildPackageEnv(vorlage, { paket: "probe", port: 3010, worktreePath: "C:\\x\\app-probe", secret: "neu" }, k));
    expect(env.DATABASE_URL).toBe("postgresql://app:app@localhost:5434/app_probe_dev");
    expect(env.DATABASE_URL_TEST).toBe("postgresql://app:app@localhost:5434/app_probe_test");
    expect(env.PORT).toBe("3010");
    expect(env.AUTH_URL).toBe("http://localhost:3010");
    expect(env.DATA_DIR).toBe("C:/x/app-probe/daten");
    expect(env.AUTH_SECRET).toBe("geheim");
    expect(env.ADMIN_EMAILS).toBe("a@b.de");
  });
  it("ergänzt fehlende Variablen am Ende und ein leeres Geheimnis", () => {
    const text = buildPackageEnv("DATABASE_URL=postgresql://h/app_dev\nAUTH_SECRET=\n", { paket: "probe", port: 3010, worktreePath: "/x", secret: "neu" }, k);
    expect(parseEnv(text).AUTH_SECRET).toBe("neu");
    expect(text).toContain("# Paket probe (Skill paket-einrichten)\nDATABASE_URL_TEST=postgresql://h/app_probe_test\n");
  });
  it("kennt Platzhalterwerte, Anführungszeichen, {port+N} und {datenbank:…}", () => {
    const kb = {
      ...k,
      env: { DATABASE_URL: "{datenbankUrl:}", E2E_DATABASE_NAME: "{datenbank:e2e}", E2E_PORT: "{port+200}" },
      envInAnfuehrungszeichen: true,
      geheimnis: { variable: "AUTH_SECRET", platzhalter: ["", "bitte-ersetzen"] },
    };
    const text = buildPackageEnv('DATABASE_URL="postgresql://h/app"\nAUTH_SECRET="bitte-ersetzen"\n', { paket: "probe", port: 3010, worktreePath: "/x", secret: "neu" }, kb);
    expect(text).toContain('DATABASE_URL="postgresql://h/app_probe"');
    expect(text).toContain('AUTH_SECRET="neu"');
    expect(parseEnv(text)).toMatchObject({ E2E_DATABASE_NAME: "app_probe_e2e", E2E_PORT: "3210" });
  });
  it("verlangt DATABASE_URL in der Vorlage", () => {
    expect(() => buildPackageEnv("AUTH_SECRET=x\n", { paket: "probe", port: 3010, worktreePath: "/x", secret: "neu" }, k)).toThrow(/DATABASE_URL/);
  });
});

describe("Branch und Worktree", () => {
  it("nimmt origin/<integrationsbranch> nur, wenn es ihn gibt", () => {
    expect(baseRef(true, k)).toBe("origin/integration");
    expect(baseRef(false, k)).toBe("integration");
  });
  it("legt den Worktree nach worktreeOrdner neben das Hauptrepo", () => {
    expect(worktreePathFor("/dev/app", "probe", k)).toBe(worktreePathFor("/dev/app", "probe", k));
    expect(worktreePathFor("/dev/app", "probe", k).replace(/\\/g, "/")).toMatch(/\/dev\/app-probe$/);
    expect(worktreePathFor("/dev/app", "probe", { ...k, worktreeOrdner: "wt-{paket}" }).replace(/\\/g, "/")).toMatch(/\/dev\/wt-probe$/);
  });
  it("verweigert Hauptrepo, geschützte Pfade und fremde Branches", () => {
    const mainRoot = "C:\\Dev\\app";
    expect(refuseRemoval({ mainRoot, worktreePath: mainRoot, branch: "paket/x1", konfig: k, windows: true })).not.toBeNull();
    expect(refuseRemoval({ mainRoot, worktreePath: "C:\\Dev", branch: "paket/x1", konfig: k, windows: true })).not.toBeNull();
    expect(refuseRemoval({ mainRoot, worktreePath: "C:\\Dev\\app-x1", branch: "integration", konfig: k, windows: true })).not.toBeNull();
    expect(refuseRemoval({ mainRoot, worktreePath: "C:\\Dev\\Fremdprojekt-x1", branch: "paket/x1", konfig: k, windows: true })).not.toBeNull();
    expect(refuseRemoval({ mainRoot, worktreePath: "C:\\Dev\\app-x1", branch: "paket/x1", konfig: k, windows: true })).toBeNull();
  });
});

describe("Prozesse", () => {
  it("liest Tab-Zeilen und übergeht Störungen", () => {
    const text = "#< CLIXML\r\n12\t4\tnode.exe\tnode C:\\Dev\\a\tb\r\nkaputt\r\n13\t12\tcmd.exe\t\r\n";
    expect(parseProcessLines(text)).toEqual([
      { pid: 12, ppid: 4, name: "node.exe", commandLine: "node C:\\Dev\\a\tb" },
      { pid: 13, ppid: 12, name: "cmd.exe", commandLine: "" },
    ]);
  });
  it("erkennt nur den ganzen Worktree-Pfad", () => {
    const dir = "C:\\Dev\\app-probe";
    expect(commandLineReferences('node "C:\\Dev\\app-probe\\node_modules\\next\\dist\\bin\\next" dev', dir, true)).toBe(true);
    expect(commandLineReferences("node c:/dev/app-probe/x.js", dir, true)).toBe(true);
    expect(commandLineReferences("node C:\\Dev\\app-probe2\\x.js", dir, true)).toBe(false);
    expect(commandLineReferences("node C:\\Dev\\app\\x.js", dir, true)).toBe(false);
  });
  it("lässt sich selbst und die Vorfahren aus", () => {
    const dir = "C:\\Dev\\app-probe";
    const list = [
      { pid: 1, ppid: 0, name: "pwsh", commandLine: `pwsh -c cd ${dir}` },
      { pid: 2, ppid: 1, name: "node", commandLine: "node abschliessen.mjs probe" },
      { pid: 3, ppid: 9, name: "node", commandLine: `node ${dir}\\node_modules\\next\\dist\\bin\\next dev` },
      { pid: 4, ppid: 3, name: "node", commandLine: "node worker.js" },
    ];
    expect(selectProcesses(list, dir, { selfPid: 2, windows: true }).map((p) => p.pid)).toEqual([3]);
  });
});

describe("Argumente für pruefen und ansehen", () => {
  it("prüft Testpfade", () => {
    expect(checkTestPath("src\\server\\x.test.ts")).toBe("src/server/x.test.ts");
    expect(checkTestPath(".claude/skills/_gemeinsam/logik.test.ts")).toBe(".claude/skills/_gemeinsam/logik.test.ts");
    expect(checkTestPath("../x")).toBeNull();
    expect(checkTestPath("/etc/x")).toBeNull();
    expect(checkTestPath("C:/x")).toBeNull();
  });
  it("beschränkt Testpfade auf nurUnter", () => {
    expect(checkTestPath("tests/a.test.ts", "tests")).toBe("tests/a.test.ts");
    expect(checkTestPath("tests", "tests")).toBe("tests");
    expect(checkTestPath("src/a.test.ts", "tests")).toBeNull();
    expect(checkTestPath("testsx/a.test.ts", "tests")).toBeNull();
  });
  it("prüft Seitenpfade und benennt Bilder", () => {
    expect(checkPagePath("/einstellungen")).toBe(true);
    expect(checkPagePath("//evil.example")).toBe(false);
    expect(checkPagePath("http://x")).toBe(false);
    expect(checkPagePath("/a/../b")).toBe(false);
    expect(imageName("/", 390)).toBe("start_390.png");
    expect(imageName("/hilfe", 1440, true)).toBe("hilfe_1440_dunkel.png");
    expect(imageName("/mein", 390, false, "mieter")).toBe("mein_390_mieter.png");
    expect(imageName("/mein", 390, true, "mieter")).toBe("mein_390_mieter_dunkel.png");
  });
  it("liest --breiten", () => {
    expect(parseWidths("1920,2560")).toEqual([1920, 2560]);
    expect(parseWidths("390, 390,1440")).toEqual([390, 1440]);
    for (const t of ["", "390,", "abc", "50", "199", "9999", "390.5", "-390", "390;900"]) expect(parseWidths(t)).toBeNull();
  });
  it("erkennt die Anmeldeseite", () => {
    expect(isLoginPath("/anmelden", "/anmelden")).toBe(true);
    expect(isLoginPath("/login/callback", "/login")).toBe(true);
    expect(isLoginPath("/anmeldenx", "/anmelden")).toBe(false);
    expect(isLoginPath("/", "/anmelden")).toBe(false);
  });
});

describe("loginPlan", () => {
  const cfg = structuredClone(k.ansehen);
  cfg.anmeldung = { seite: "/anmelden", knopf: "Als Test-Admin anmelden", feld: { beschriftung: "E-Mail", wertAusEnv: "ADMIN_EMAIL" } };
  cfg.anmeldungen = {
    mieter: {
      seite: "/login",
      knopf: "Anmelden",
      felder: [
        { beschriftung: "E-Mail", wert: "m@example.com" },
        { beschriftung: "Passwort", wertAusEnv: "MIETER_PASSWORT" },
      ],
      vorbereitung: { npm: ["run", "konto"] },
      hinweis: "nur Entwicklung",
    },
  };

  it("ohne --als: die Entwicklungs-Anmeldung, Feld aus der .env", () => {
    expect(loginPlan(cfg, null, { ADMIN_EMAIL: "a@example.com" })).toEqual({
      ok: true,
      seite: "/anmelden",
      knopf: "Als Test-Admin anmelden",
      felder: [{ beschriftung: "E-Mail", wert: "a@example.com" }],
      vorbereitung: null,
      hinweis: null,
    });
    expect(loginPlan(k.ansehen, null, {})).toMatchObject({ ok: true, felder: [] });
    const fest = { ...cfg, anmeldung: { ...cfg.anmeldung, feld: { beschriftung: "E-Mail", wert: "fest@example.com" } } };
    expect(loginPlan(fest, null, {})).toMatchObject({ ok: true, felder: [{ beschriftung: "E-Mail", wert: "fest@example.com" }] });
  });
  it("mit --als: Felder mit festem Wert oder aus der .env, Vorbereitung und Hinweis", () => {
    expect(loginPlan(cfg, "mieter", { MIETER_PASSWORT: "geheim" })).toEqual({
      ok: true,
      seite: "/login",
      knopf: "Anmelden",
      felder: [
        { beschriftung: "E-Mail", wert: "m@example.com" },
        { beschriftung: "Passwort", wert: "geheim" },
      ],
      vorbereitung: { npm: ["run", "konto"] },
      hinweis: "nur Entwicklung",
    });
  });
  it("meldet unbekannte Namen und fehlende Werte", () => {
    expect(loginPlan(cfg, "vermieter", {})).toEqual({ ok: false, error: expect.stringContaining("ansehen.anmeldungen: mieter") });
    expect(loginPlan(k.ansehen, "mieter", {})).toEqual({ ok: false, error: expect.stringContaining("ansehen.anmeldungen fehlt") });
    expect(loginPlan(cfg, "toString", {})).toMatchObject({ ok: false });
    expect(loginPlan(cfg, "mieter", {})).toEqual({ ok: false, error: expect.stringContaining("MIETER_PASSWORT fehlt") });
    expect(loginPlan(cfg, null, {})).toEqual({ ok: false, error: expect.stringContaining("ADMIN_EMAIL fehlt") });
  });
});
