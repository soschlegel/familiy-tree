#!/usr/bin/env node
// Skill paket-einrichten: Worktree neben dem Hauptrepo (Name aus
// projekt.json) mit Branch paket/<paket> von origin/<integrationsbranch>
// (sonst dem lokalen), eigene .env (Werte aus projekt.json), Abhängigkeiten,
// Schritte vor/je/nach den Datenbanken, Datenbanken <praefix>_<paket>_<suffix>,
// Chromium für „ansehen“. Aufruf siehe SKILL.md.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  Run,
  SKILLS_DIR,
  SKILLS_REPO,
  git,
  konfigSchritt,
  ladeKonfiguration,
  listDatabases,
  listWorktrees,
  mainRepoRoot,
  npmCommand,
  portInUse,
  readEnvFile,
  refExists,
  withAdminDb,
  worktreeRoot,
} from "../_gemeinsam/ablauf.mjs";
import {
  baseRef,
  belongsToPackage,
  buildPackageEnv,
  checkPackageName,
  checkPort,
  databaseUrl,
  devPort,
  packageBranch,
  packageDatabaseName,
  parseArgs,
  parseEnv,
  portCandidates,
  portsOf,
  worktreePathFor,
} from "../_gemeinsam/logik.mjs";

function fail(/** @type {string} */ msg) {
  console.log(`FEHLER   ${msg}`);
  process.exit(1);
}

const konfig = ladeKonfiguration();
const ib = konfig.integrationsbranch;
const args = parseArgs(process.argv.slice(2), { options: ["--port"] });
if ("error" in args) fail(args.error ?? "");
if (args.positional.length !== 1) fail("Aufruf: einrichten.mjs <paket> [--port N]");
const name = checkPackageName(args.positional[0], konfig);
if (!name.ok) fail(name.error);
const paket = name.name;
/** @type {number | null} */
let port = null;
if (args.options["--port"] !== undefined) {
  port = checkPort(args.options["--port"], konfig.ports.versatz);
  if (port === null) fail(`Ungültiger Port ${args.options["--port"]} (1024–65535${konfig.ports.versatz.length > 0 ? ", auch mit Versatz" : ""}).`);
}

const cwd = process.cwd();
const main = await mainRepoRoot(cwd);
const here = await worktreeRoot(cwd);
const wt = worktreePathFor(main, paket, konfig);
const branch = packageBranch(paket);
const dbs = konfig.datenbank.suffixe.map((s) => packageDatabaseName(paket, s, konfig));
const run = new Run(here, `paket-einrichten ${paket}`);

const templateFile = path.join(main, ".env");
if (!existsSync(templateFile)) fail(`${templateFile} fehlt — erst die .env des Hauptrepos anlegen (Vorlage .env.example).`);
const templateText = readFileSync(templateFile, "utf8");
const baseUrl = parseEnv(templateText).DATABASE_URL;
if (!baseUrl) fail(`DATABASE_URL fehlt in ${templateFile}.`);
// pg oder @prisma/client kommt aus einem vorhandenen node_modules (Checkout der Skills, Aufrufer, Hauptrepo).
const dbDirs = [SKILLS_REPO, here, main];
const dbHinweis = `läuft der Datenbank-Container ${konfig.datenbank.container} (Standard-Host-Port ${konfig.datenbank.hostPort})?`;

const pre = await run.task("Vorbedingungen", async () => {
  if (existsSync(wt)) throw new Error(`Verzeichnis ${wt} gibt es schon.`);
  if ((await git(["branch", "--list", branch], main)) !== "") throw new Error(`Branch ${branch} gibt es schon.`);
  if (!(await refExists(`refs/heads/${ib}`, main))) throw new Error(`Branch ${ib} fehlt.`);
  // Ports der anderen Worktrees (laufen gerade vielleicht nicht).
  const used = new Set();
  for (const w of await listWorktrees(main)) {
    const env = readEnvFile(path.join(w.path, ".env"));
    if (konfig.ports.variablen.some((v) => env[v])) for (const p of portsOf(devPort(env, konfig), konfig)) used.add(p);
  }
  if (port !== null) {
    for (const p of portsOf(port, konfig)) {
      if (used.has(p)) throw new Error(`Port ${p} nutzt schon ein anderer Worktree.`);
      if (await portInUse(p)) throw new Error(`Port ${p} ist belegt.`);
    }
  } else {
    for (const c of portCandidates(used, konfig)) {
      let frei = true;
      for (const p of portsOf(c, konfig)) if (await portInUse(p)) frei = false;
      if (frei) {
        port = c;
        break;
      }
    }
    if (port === null) throw new Error("Kein freier Port gefunden — mit --port angeben.");
  }
  /** @type {string[]} */
  let existing;
  try {
    existing = await withAdminDb(baseUrl, dbDirs, listDatabases);
  } catch (err) {
    throw new Error(`Datenbank nicht erreichbar (${err instanceof Error ? err.message : String(err)}) — ${dbHinweis}`);
  }
  const clash = existing.filter((n) => belongsToPackage(paket, n, konfig));
  if (clash.length > 0) throw new Error(`Datenbank gibt es schon: ${clash.join(", ")}`);
});
if (!pre.ok) process.exit(1);
const p = /** @type {number} */ (port);

const steps = async () => {
  // Ohne Netz geht es mit dem letzten bekannten Stand weiter.
  await run.task("git fetch", () =>
    git(["fetch", "origin", "--prune"], main).then(
      () => undefined,
      (e) => ({ warnung: `nicht erreichbar (${String(e.message).split("\n")[0].slice(0, 80)})` }),
    ),
  );
  const base = baseRef(await refExists(`refs/remotes/origin/${ib}`, main), konfig);
  if (!(await run.step(`Worktree ${branch} von ${base}`, "git", ["worktree", "add", "-b", branch, wt, base], { cwd: main }))) return false;

  const envText = buildPackageEnv(templateText, { paket, port: p, worktreePath: wt, secret: randomBytes(32).toString("base64") }, konfig);
  const wrote = await run.task(".env schreiben", () => writeFileSync(path.join(wt, ".env"), envText, { flag: "wx" }));
  if (!wrote.ok) return false;
  // Kindprozesse bekommen die Werte ausdrücklich: Eine DATABASE_URL aus der
  // aufrufenden Shell gewänne sonst gegen die .env.
  const env = { ...process.env, ...parseEnv(envText), ...konfig.prozessEnv };
  const werte = { port: p, paket, worktree: wt.replace(/\\/g, "/") };

  const [node, npm] = npmCommand();
  if (!(await run.step("npm ci", node, [...npm, "ci", "--prefer-offline", "--no-audit", "--no-fund"], { cwd: wt, env }))) return false;
  for (const s of konfig.einrichten.vorDatenbanken) if (!(await konfigSchritt(run, s, { root: wt, env, werte }))) return false;
  const created = await run.task(`Datenbanken ${dbs.join(", ")} anlegen`, () =>
    // Namen sind geprüft (checkPackageName, Präfix und Suffixe aus projekt.json); CREATE DATABASE kennt keine Parameter.
    // Dieselben Verzeichnisse wie bei den Vorbedingungen: Der neue Worktree bleibt außen vor, damit dieser Prozess
    // dort keine Dateien (Engine von Prisma) festhält, die spätere Schritte ersetzen.
    withAdminDb(baseUrl, dbDirs, async (c) => {
      for (const db of dbs) await c.query(`CREATE DATABASE "${db}"`);
    }),
  );
  if (!created.ok) return false;
  const je = konfig.einrichten.jeDatenbank;
  for (const db of dbs) {
    for (const s of je.schritte) {
      const ok = await konfigSchritt(run, s, { root: wt, env: { ...env, [je.variable]: databaseUrl(baseUrl, db) }, label: `${s.name} ${db}`, werte });
      if (!ok) return false;
    }
  }
  for (const s of konfig.einrichten.nachDatenbanken) if (!(await konfigSchritt(run, s, { root: wt, env, werte }))) return false;
  if (konfig.einrichten.playwrightChromium) {
    // Chromium für „ansehen“ (liegt global im Playwright-Cache, meist schon da).
    const pw = konfig.ansehen.playwrightPaket.split("/");
    const pwCli = [path.join(wt, "node_modules", ...pw, "cli.js"), path.join(main, "node_modules", ...pw, "cli.js")].find((f) => existsSync(f));
    if (pwCli) {
      await run.step("Playwright-Chromium", node, [pwCli, "install", "chromium"], { cwd: wt, env, timeoutMs: 10 * 60_000 });
    } else {
      run.report("WARNUNG", "Playwright-Chromium", 0, "Playwright nicht installiert — ansehen geht hier nicht");
    }
  }
  return true;
};

const ok = await steps();
if (!ok) {
  console.log(`Abgebrochen. Aufräumen: node ${path.join(SKILLS_DIR, "paket-abschliessen", "abschliessen.mjs")} ${paket} --verwerfen`);
  process.exit(1);
}
const zusatz = konfig.ports.versatz.length > 0 ? ` (zusätzlich ${konfig.ports.versatz.map((v) => p + v).join(", ")})` : "";
console.log(`Pfad:        ${wt}`);
console.log(`Branch:      ${branch}`);
console.log(`Datenbanken: ${dbs.join(", ")}`);
console.log(`Port:        ${p}${zusatz}`);
process.exit(run.failed ? 1 : 0);
