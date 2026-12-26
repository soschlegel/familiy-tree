#!/usr/bin/env node
// Skill ansehen: Entwicklungsserver (Befehl aus projekt.json) des aktuellen
// Worktrees oder Hauptrepos starten, über die Entwicklungs-Anmeldung (oder mit
// --als <name> über eine weitere Anmeldung) anmelden, Seiten in mehreren
// Breiten fotografieren, je Seite seitlichen Überlauf, CSP-Verstöße und Konsolenfehler melden und den Server
// samt Kindprozessen beenden — auch bei Fehlern. Aufruf siehe SKILL.md.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

import { Run, SKILLS_REPO, killTree, ladeKonfiguration, portInUse, programm, readEnvFile, requireFrom, worktreeRoot } from "../_gemeinsam/ablauf.mjs";
import { BREITE_MAX, BREITE_MIN, STANDARD_BREITEN, serverUmgebung } from "../_gemeinsam/konfiguration.mjs";
import { checkPagePath, devPort, imageName, isLoginPath, loginPlan, parseArgs, parseWidths } from "../_gemeinsam/logik.mjs";
import { bewerteBrowserMeldungen, ordneBrowserMeldungen, ueberlaufWarnung, umleitungWarnung } from "../_gemeinsam/meldungen.mjs";

const OUT_DIR = ".agent-bilder";

function fail(/** @type {string} */ msg) {
  console.log(`FEHLER   ${msg}`);
  process.exit(1);
}

const konfig = ladeKonfiguration();
const cfg = konfig.ansehen;
const args = parseArgs(process.argv.slice(2), { flags: ["--dunkel", "--streng"], options: ["--als", "--breiten"] });
if ("error" in args) fail(args.error ?? "");
const pages = args.positional;
const dark = args.flags.has("--dunkel");
const strict = args.flags.has("--streng");
const als = args.options["--als"] ?? null;
if (pages.length === 0) fail("Aufruf: ansehen.mjs <pfad…> [--dunkel] [--streng] [--als <name>] [--breiten 390,1440]");
for (const p of pages) if (!checkPagePath(p)) fail(`Ungültiger Seitenpfad ${p} (muss mit / beginnen).`);

const breiten = args.options["--breiten"] === undefined ? (cfg.breiten ?? STANDARD_BREITEN) : parseWidths(args.options["--breiten"]);
if (!breiten) fail(`--breiten erwartet ganze Zahlen von ${BREITE_MIN} bis ${BREITE_MAX}, mit Komma getrennt: ${args.options["--breiten"]}`);
const widths = /** @type {number[]} */ (breiten);

const root = await worktreeRoot(process.cwd());
if (!existsSync(path.join(root, "node_modules"))) fail("node_modules fehlt — erst einrichten (npm ci).");
const dotenv = readEnvFile(path.join(root, ".env"));
const port = devPort(dotenv, konfig);
if (port === null) fail(`Kein gültiger Port (${konfig.ports.variablen.join(" oder ")}) in ${path.join(root, ".env")}.`);
if (await portInUse(/** @type {number} */ (port))) fail(`Port ${port} ist schon belegt — läuft noch ein Server dieses Worktrees?`);
const plan = loginPlan(cfg, als, dotenv);
if (!plan.ok) fail(plan.error);
const anmeldung = /** @type {Extract<ReturnType<typeof loginPlan>, { ok: true }>} */ (plan);

// Playwright aus dem Worktree, sonst aus dem Checkout der Skills (Hauptrepo).
/** @type {typeof import("playwright")} */
let playwright;
try {
  playwright = requireFrom(cfg.playwrightPaket, [root, SKILLS_REPO]);
} catch {
  fail(`${cfg.playwrightPaket} fehlt — im Hauptrepo \`npm ci\` ausführen.`);
}
const { chromium } = /** @type {typeof import("playwright")} */ (playwright);
if (!existsSync(chromium.executablePath())) fail("Chromium für Playwright fehlt — einmal `npx playwright install chromium` ausführen.");

const base = `http://localhost:${port}`;
const run = new Run(root, `ansehen ${pages.join(" ")}${dark ? " --dunkel" : ""}${strict ? " --streng" : ""}${als ? ` --als ${als}` : ""} (${widths.join(", ")} px)`);
const outDir = path.join(root, OUT_DIR);
mkdirSync(outDir, { recursive: true });

/** @type {import("node:child_process").ChildProcess | null} */
let server = null;
let stopped = false;
function stopServer() {
  if (stopped || !server) return;
  stopped = true;
  killTree(server.pid);
}
// Der Server darf den Lauf nie überleben: auch bei Abbruch und Ausnahmen.
process.on("exit", stopServer);
for (const sig of /** @type {const} */ (["SIGINT", "SIGTERM", "SIGHUP"])) {
  process.on(sig, () => {
    stopServer();
    process.exit(130);
  });
}

/**
 * Sammelt CSP-Verstöße (Ereignis im Browser) und Konsolenfehler einer Seite.
 * @param {import("playwright").BrowserContext} ctx @param {import("playwright").Page} page
 * @param {{ cspEreignisse: string[], konsole: string[] }} sammlung
 */
async function beobachte(ctx, page, sammlung) {
  await ctx.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.__agentCsp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      w.__agentCsp.push(`${e.effectiveDirective} blockiert ${e.blockedURI || "(inline)"} (${e.sourceFile || "?"}:${e.lineNumber})`);
    });
  });
  page.on("console", (m) => {
    if (m.type() === "error") sammlung.konsole.push(m.text().slice(0, 500));
  });
  page.on("pageerror", (e) => sammlung.konsole.push(`Seitenfehler: ${e.message.slice(0, 500)}`));
}

/** @type {string[]} */
const images = [];
/** @type {import("playwright").Browser | null} */
let browser = null;
// Werte der .env ausdrücklich setzen: Variablen der aufrufenden Shell
// (etwa DATABASE_URL) sollen nicht gewinnen. Gilt für Server und Vorbereitung.
const env = { ...process.env, ...dotenv, ...konfig.prozessEnv, ...serverUmgebung(cfg.serverEnv, /** @type {number} */ (port)), PORT: String(port) };
try {
  if (anmeldung.vorbereitung) {
    // Etwa ein Konto für die Entwicklung anlegen, mit dem sich die weitere Anmeldung meldet (projekt.json).
    const [cmd, cmdArgs] = programm(anmeldung.vorbereitung, root, { port: /** @type {number} */ (port) });
    const ok = await run.step(`Vorbereitung ${als}`, cmd, cmdArgs, { cwd: root, env, timeoutMs: 5 * 60_000 });
    if (!ok) throw new Error("abbruch");
  }
  const started = await run.task(`Server auf Port ${port}`, async () => {
    const [cmd, cmdArgs] = programm(cfg.server, root, { port: /** @type {number} */ (port) });
    run.write(`\n--- Server: ${[cmd, ...cmdArgs].join(" ")} (in ${root})\n`);
    const child = spawn(cmd, cmdArgs, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    server = child;
    let output = "";
    const onData = (/** @type {Buffer} */ d) => {
      run.write(d.toString("utf8"));
      output = (output + d.toString("utf8")).slice(-20_000);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const deadline = Date.now() + 240_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`Server beendet (Exit ${child.exitCode}).\n${output}`);
      const ok = await fetch(`${base}${cfg.gesundheit}`, { signal: AbortSignal.timeout(10_000) }).then(
        (r) => r.ok,
        () => false,
      );
      if (ok) return;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`${cfg.gesundheit} nach 240 s nicht erreichbar (Datenbank läuft?).\n${output}`);
  });
  if (!started.ok) throw new Error("abbruch");

  const { seite, knopf, felder, hinweis } = anmeldung;
  const login = await run.task(als ? `Anmeldung als ${als}` : "Entwicklungs-Anmeldung", async () => {
    // Deutsche Browser-Oberfläche: Datumsfelder zeigen dann TT.MM.JJJJ statt mm/dd/yyyy.
    browser = await chromium.launch({ args: ["--lang=de-DE"] });
    const ctx = await browser.newContext({ locale: "de-DE", timezoneId: "Europe/Berlin" });
    try {
      const page = await ctx.newPage();
      // Erster Aufruf im Entwicklungsmodus übersetzt die Seite erst — großzügige Fristen.
      page.setDefaultTimeout(180_000);
      await page.goto(`${base}${seite}`);
      if (isLoginPath(new URL(page.url()).pathname, seite)) {
        // Genaue Beschriftung zuerst: „Anmelden“ soll nicht „Mit GitHub anmelden“ treffen.
        const genau = async (/** @type {import("playwright").Locator} */ exakt, /** @type {import("playwright").Locator} */ ungefaehr) =>
          (await exakt.count()) > 0 ? exakt.first() : ungefaehr.first();
        for (const f of felder) {
          const eingabe = await genau(page.getByLabel(f.beschriftung, { exact: true }), page.getByLabel(f.beschriftung));
          if ((await eingabe.count()) === 0) throw new Error(`Kein Feld „${f.beschriftung}“ auf ${seite}${hinweis ? ` — ${hinweis}` : ""}`);
          await eingabe.fill(f.wert);
        }
        const button = await genau(page.getByRole("button", { name: knopf, exact: true }), page.getByRole("button", { name: knopf }));
        if ((await button.count()) === 0) throw new Error(`Kein Knopf „${knopf}“ auf ${seite}${hinweis ? ` — ${hinweis}` : ""}`);
        await button.click();
        // Abgelehnt: entweder Umleitung mit ?fehler / ?error oder eine Fehlermeldung im Formular (role="alert").
        const formularFehler = page.locator("form").getByRole("alert").first();
        const umgeleitet = page.waitForURL((u) => !isLoginPath(u.pathname, seite) || u.searchParams.has("fehler") || u.searchParams.has("error"));
        const gemeldet = formularFehler.waitFor();
        // Das jeweils andere Warten endet spätestens beim Schließen der Seite mit einem Fehler; der zählt nicht.
        umgeleitet.catch(() => {});
        gemeldet.catch(() => {});
        await Promise.race([umgeleitet, gemeldet]);
        if (isLoginPath(new URL(page.url()).pathname, seite) && (await formularFehler.count()) > 0) {
          throw new Error(`Anmeldung abgelehnt: ${(await formularFehler.innerText()).trim()}${hinweis ? ` — ${hinweis}` : ""}`);
        }
      }
      if (isLoginPath(new URL(page.url()).pathname, seite)) throw new Error(`Anmeldung abgelehnt (${new URL(page.url()).search}).`);
      return await ctx.storageState();
    } finally {
      await ctx.close();
    }
  });
  if (!login.ok) throw new Error("abbruch");

  for (const p of pages) {
    /** @type {{ cspEreignisse: string[], konsole: string[] }} */
    const sammlung = { cspEreignisse: [], konsole: [] };
    await run.task(`Seite ${p}`, async () => {
      /** @type {{ breite: number, inhalt: number }[]} */
      const messungen = [];
      /** @type {string[]} */
      const gelandet = [];
      for (const width of widths) {
        const ctx = await /** @type {import("playwright").Browser} */ (browser).newContext({
          storageState: login.value,
          viewport: { width, height: 900 },
          colorScheme: dark ? "dark" : "light",
          locale: "de-DE",
          timezoneId: "Europe/Berlin",
        });
        try {
          const page = await ctx.newPage();
          await beobachte(ctx, page, sammlung);
          page.setDefaultTimeout(180_000);
          const target = new URL(p, base);
          if (target.origin !== base) throw new Error(`Fremde Adresse ${p}`);
          const res = await page.goto(target.toString());
          await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
          // Etwa Overlays der Entwicklerwerkzeuge, die sonst Inhalt verdecken (projekt.json, ausblendenCss).
          if (cfg.ausblendenCss) await page.addStyleTag({ content: cfg.ausblendenCss }).catch(() => {});
          // Vor dem Foto messen: fullPage ändert die Fenstergröße.
          const inhalt = await page.evaluate(() => document.documentElement.scrollWidth);
          messungen.push({ breite: width, inhalt });
          const file = path.join(outDir, imageName(p, width, dark, als));
          await page.screenshot({ path: file, fullPage: true });
          images.push(file);
          const csp = await page.evaluate(() => /** @type {string[]} */ (/** @type {any} */ (window).__agentCsp ?? [])).catch(() => []);
          sammlung.cspEreignisse.push(...csp);
          gelandet.push(new URL(page.url()).pathname);
          const status = res?.status() ?? 0;
          if (isLoginPath(new URL(page.url()).pathname, seite)) throw new Error(`${width}px: nicht angemeldet (auf ${seite} umgeleitet), Bild: ${file}`);
          if (status >= 400) throw new Error(`${width}px: HTTP ${status}, Bild: ${file}`);
        } finally {
          await ctx.close();
        }
      }
      const warnungen = [umleitungWarnung(p, gelandet), ueberlaufWarnung(messungen)].filter((w) => w !== null);
      return warnungen.length > 0 ? { warnung: warnungen.join("; ") } : undefined;
    });
    // Eine Zeile je Seite, Einzelheiten nur ins Log.
    const m = ordneBrowserMeldungen(sammlung);
    const urteil = bewerteBrowserMeldungen(m, strict);
    const details = [...m.csp.map((c) => `CSP: ${c}`), ...m.konsole.map((k) => `Konsole: ${k}`)];
    run.write(`--- Browser ${p}: ${urteil.detail}\n${details.map((d) => `    ${d}\n`).join("")}`);
    run.report(urteil.status, `Browser ${p}`, null, urteil.detail, details.join("\n"));
  }
} catch (err) {
  if (!(err instanceof Error && err.message === "abbruch")) {
    run.failed = true;
    console.log(`FEHLER   ${err instanceof Error ? err.message : String(err)}`);
  }
} finally {
  if (browser) await /** @type {import("playwright").Browser} */ (browser).close().catch(() => {});
  await run.task("Server beenden", async () => {
    stopServer();
    for (let i = 0; i < 20 && (await portInUse(/** @type {number} */ (port))); i++) await new Promise((r) => setTimeout(r, 500));
    if (await portInUse(/** @type {number} */ (port))) throw new Error(`Port ${port} ist noch belegt.`);
  });
}

if (images.length > 0) console.log(`Bilder:\n${images.map((f) => `  ${f}`).join("\n")}`);
process.exit(run.failed ? 1 : 0);
