#!/usr/bin/env node
// Skill paket-abschliessen: Prozesse des Paket-Worktrees beenden, Worktree,
// Branch paket/<paket> und Datenbanken <praefix>_<paket>_* entfernen.
// Sicherungen in logik.mjs (refuseRemoval, databasesToDrop, selectProcesses)
// und hier (nicht übernommene Commits, offene Änderungen). Aufruf siehe SKILL.md.
import { existsSync, rmSync } from "node:fs";
import path from "node:path";

import {
  Run,
  SKILLS_REPO,
  git,
  killOne,
  ladeKonfiguration,
  listDatabases,
  listProcesses,
  listWorktrees,
  mainRepoRoot,
  readEnvFile,
  refExists,
  samePath,
  withAdminDb,
  worktreeRoot,
} from "../_gemeinsam/ablauf.mjs";
import {
  belongsToPackage,
  checkPackageName,
  databasesToDrop,
  isProtectedDatabase,
  packageBranch,
  parseArgs,
  refuseRemoval,
  selectProcesses,
  worktreePathFor,
} from "../_gemeinsam/logik.mjs";
import { mainRepoDirtyWarning } from "../_gemeinsam/meldungen.mjs";

function fail(/** @type {string} */ msg) {
  console.log(`FEHLER   ${msg}`);
  process.exit(1);
}

const konfig = ladeKonfiguration();
const ib = konfig.integrationsbranch;
const args = parseArgs(process.argv.slice(2), { flags: ["--verwerfen", "--trocken"] });
if ("error" in args) fail(args.error ?? "");
if (args.positional.length !== 1) fail("Aufruf: abschliessen.mjs <paket> [--trocken] [--verwerfen]");
const name = checkPackageName(args.positional[0], konfig);
if (!name.ok) fail(name.error);
const paket = name.name;
const discard = args.flags.has("--verwerfen");
const dry = args.flags.has("--trocken");

const cwd = process.cwd();
const main = await mainRepoRoot(cwd);
const here = await worktreeRoot(cwd);
const branch = packageBranch(paket);
const expected = worktreePathFor(main, paket, konfig);
const worktrees = await listWorktrees(main);
// Eingetragen über den Branch oder (bei abgetrenntem HEAD) über den erwarteten Pfad.
const registered = worktrees.find((w) => w.branch === branch) ?? worktrees.find((w) => samePath(w.path, expected) && w.branch === null);
const wt = registered ? registered.path : expected;

const refusal = refuseRemoval({ mainRoot: main, worktreePath: wt, branch, konfig }) ?? refuseRemoval({ mainRoot: main, worktreePath: expected, branch, konfig });
if (refusal) fail(refusal);
if (samePath(here, wt)) fail(`Aufruf aus dem Worktree ${wt} selbst — aus dem Hauptrepo oder einem anderen Worktree aufrufen.`);
// Ein Verzeichnis nur entfernen, wenn kein anderer Branch dort eingetragen ist.
const foreign = worktrees.find((w) => samePath(w.path, wt) && w.branch !== null && w.branch !== branch);
if (foreign) fail(`${wt} ist als Worktree von ${foreign.branch} eingetragen — nicht angefasst.`);

const run = new Run(here, `paket-abschliessen ${paket}${dry ? " --trocken" : ""}${discard ? " --verwerfen" : ""}`);
const branchExists = await refExists(`refs/heads/${branch}`, main);
const wtExists = existsSync(wt);

// --- Prüfen: Arbeit, die verloren ginge ---
const checked = await run.task("Prüfen", async () => {
  await git(["fetch", "origin", "--prune"], main).catch(() => run.write("git fetch fehlgeschlagen — Vergleich mit dem letzten bekannten Stand.\n"));
  // Nur Referenzen, die es gibt (origin/<integrationsbranch> fehlt etwa ohne Remote).
  const targets = [];
  for (const ref of [`refs/heads/${ib}`, `refs/remotes/origin/${ib}`]) if (await refExists(ref, main)) targets.push(ref);
  if (targets.length === 0) throw new Error(`Weder ${ib} noch origin/${ib} gefunden.`);
  const problems = [];
  const refs = [];
  if (branchExists) refs.push(`refs/heads/${branch}`);
  if (registered && wtExists) refs.push(await git(["rev-parse", "HEAD"], wt));
  for (const ref of refs) {
    const extra = await git(["rev-list", "--oneline", ref, "--not", ...targets], main);
    if (extra) problems.push(`Commits nicht in ${ib}:\n${extra}`);
  }
  if (registered && wtExists) {
    // Bilder des Skills „ansehen“ sind keine Arbeit.
    const dirty = (await git(["status", "--porcelain"], wt))
      .split("\n")
      .filter((l) => l.trim() !== "" && l.trim() !== "?? .agent-bilder/")
      .join("\n");
    if (dirty) problems.push(`Nicht eingecheckte Änderungen:\n${dirty}`);
  }
  if (problems.length > 0 && !discard) throw new Error(`${[...new Set(problems)].join("\n")}\nNur mit --verwerfen fortsetzen.`);
  if (problems.length > 0) {
    run.write(`Verworfen (--verwerfen):\n${problems.join("\n")}\n`);
    return { warnung: "nicht übernommene Arbeit wird verworfen" };
  }
  return undefined;
});
if (!checked.ok) process.exit(1);

// Hinweis (kein Abbruch): Änderungen im Hauptrepo sind bei Paketarbeit meist versehentlich dort gelandet.
await run.task("Hauptrepo prüfen", async () => {
  const warnung = mainRepoDirtyWarning(await git(["status", "--porcelain"], main));
  return warnung ? { warnung } : undefined;
});

// --- Plan ---
const procs = await run.task("Prozesse suchen", async () => selectProcesses(await listProcesses(), wt, { selfPid: process.pid }));
if (!procs.ok) process.exit(1);
// Verbindungsdaten: .env des Worktrees, sonst Hauptrepo.
const dbUrl = readEnvFile(path.join(wt, ".env")).DATABASE_URL || readEnvFile(path.join(main, ".env")).DATABASE_URL;
if (!dbUrl) fail("Keine DATABASE_URL (weder im Worktree noch im Hauptrepo).");
const dbDirs = [SKILLS_REPO, here, main];
const dbs = await run.task("Datenbanken suchen", () => withAdminDb(dbUrl, dbDirs, listDatabases));
if (!dbs.ok) process.exit(1);
const drop = databasesToDrop(paket, dbs.value, konfig);

const short = (/** @type {string} */ s) => (s.length > 110 ? `${s.slice(0, 107)}…` : s);
console.log(`${dry ? "Würde" : "Wird"} entfernen:`);
console.log(`  Prozesse:    ${procs.value.length === 0 ? "keine" : ""}`);
for (const p of procs.value) console.log(`    PID ${p.pid} ${p.name}: ${short(p.commandLine)}`);
console.log(`  Worktree:    ${wtExists || registered ? wt : "keiner"}`);
console.log(`  Branch:      ${branchExists ? branch : "keiner"}`);
console.log(`  Datenbanken: ${drop.length > 0 ? drop.join(", ") : "keine"}`);
if (dry) process.exit(run.failed ? 1 : 0);

// --- Ausführen ---
if (procs.value.length > 0) {
  await run.task(`${procs.value.length} Prozess(e) beenden`, async () => {
    // Nur Prozesse, deren Kommandozeile den Worktree nennt — keine ganzen Bäume.
    for (const p of procs.value) killOne(p.pid);
    /** @type {import("../_gemeinsam/logik.mjs").ProcessInfo[]} */
    let left = [];
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const ids = new Set(procs.value.map((p) => p.pid));
      left = selectProcesses(await listProcesses(), wt, { selfPid: process.pid }).filter((p) => ids.has(p.pid));
      if (left.length === 0) break;
    }
    if (left.length > 0) throw new Error(`Noch aktiv: ${left.map((p) => p.pid).join(", ")}`);
  });
}
if (drop.length > 0) {
  await run.task(`Datenbanken löschen (${drop.length})`, () =>
    withAdminDb(dbUrl, dbDirs, async (c) => {
      for (const db of drop) {
        // Zweite Sicherung direkt vor dem Löschen.
        if (isProtectedDatabase(db, konfig) || !belongsToPackage(paket, db, konfig)) throw new Error(`${db} ist geschützt.`);
        await c.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
      }
    }),
  );
}
if (registered || wtExists) {
  await run.task("Worktree entfernen", async () => {
    if (registered) await git(["worktree", "remove", "--force", wt], main).catch((e) => run.write(`${e.message}\n`));
    // Reste (z. B. gesperrte Dateien unter node_modules) und ein nicht mehr eingetragenes Verzeichnis.
    if (existsSync(wt)) rmSync(wt, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    await git(["worktree", "prune"], main);
    if (existsSync(wt)) throw new Error(`${wt} ließ sich nicht ganz löschen.`);
  });
}
if (branchExists) await run.task(`Branch ${branch} löschen`, () => git(["branch", "-D", branch], main));
process.exit(run.failed ? 1 : 0);
