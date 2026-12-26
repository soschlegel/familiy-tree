#!/usr/bin/env node
// Skill paket-pruefen: die Prüfschritte aus projekt.json (z. B. Schema,
// Typprüfung, Lint, Vitest) im aktuellen Worktree, streng nacheinander.
// Aufruf siehe SKILL.md.
import { existsSync } from "node:fs";
import path from "node:path";

import { Run, konfigSchritt, ladeKonfiguration, worktreeRoot } from "../_gemeinsam/ablauf.mjs";
import { checkTestPath, parseArgs } from "../_gemeinsam/logik.mjs";
import { judgeVitest } from "../_gemeinsam/meldungen.mjs";

function fail(/** @type {string} */ msg) {
  console.log(`FEHLER   ${msg}`);
  process.exit(1);
}

const konfig = ladeKonfiguration();
const { schritte, nurUnter } = konfig.pruefen;
const pfadArt = nurUnter ? `<pfad unter ${nurUnter}/>` : "<pfad>";
const args = parseArgs(process.argv.slice(2), { options: ["--nur"] });
if ("error" in args) fail(args.error ?? "");
if (args.positional.length > 0) fail(`Aufruf: pruefen.mjs [--nur ${pfadArt}]`);

const root = await worktreeRoot(process.cwd());
/** @type {string | null} */
let only = null;
if (args.options["--nur"] !== undefined) {
  if (!schritte.some((s) => s.vitest)) fail('--nur geht nur mit einem Prüfschritt "vitest": true (projekt.json).');
  only = checkTestPath(args.options["--nur"], nurUnter);
  if (only === null) fail(`--nur erwartet einen Pfad relativ zum Worktree${nurUnter ? ` unter ${nurUnter}/` : ""} ohne "..": ${args.options["--nur"]}`);
  if (!existsSync(path.join(root, ...only.split("/")))) fail(`${only} gibt es nicht.`);
}
if (!existsSync(path.join(root, "node_modules"))) fail("node_modules fehlt — erst einrichten (npm ci).");

const run = new Run(root, `paket-pruefen${only ? ` --nur ${only}` : ""}`);
const env = { ...process.env, ...konfig.prozessEnv };

for (const s of schritte) {
  const ok = await konfigSchritt(run, s, {
    root,
    env,
    label: s.vitest && only ? `${s.name} ${only}` : s.name,
    extraArgs: s.vitest && only ? [only] : [],
    judge: s.vitest ? judgeVitest : undefined,
  });
  // Schritte mit "abbrechen" (etwa das Schema) beenden den Lauf: Alles Weitere wären nur Folgefehler.
  if (!ok && s.abbrechen) process.exit(1);
}
process.exit(run.failed ? 1 : 0);
