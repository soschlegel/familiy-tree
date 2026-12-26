// Seiteneffekte der Agenten-Skills: Schritte ausführen und protokollieren,
// Git, Prozesse, Datenbank, Konfiguration laden. Externe Programme nur mit
// Argumentlisten (execFile/spawn ohne Shell). Reine Logik steht in logik.mjs,
// konfiguration.mjs und meldungen.mjs.
import { execFile, spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { KONFIG_DATEI, ersetzePlatzhalter, pruefeKonfiguration } from "./konfiguration.mjs";
import { parseEnv, parseProcessLines } from "./logik.mjs";
import { excerpt, formatDuration } from "./meldungen.mjs";

export { samePath } from "./logik.mjs";

export const WINDOWS = process.platform === "win32";

/** Ordner der Skills (`.claude/skills`), in dem auch projekt.json liegt. */
export const SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** Wurzel des Checkouts, aus dem die Skills laufen (für node_modules). */
export const SKILLS_REPO = path.resolve(SKILLS_DIR, "..", "..");

/**
 * Liest und prüft `.claude/skills/projekt.json`. Fehlt sie oder ist sie
 * ungültig: Meldung und Exit 1 — es wird nichts geraten.
 * @returns {import("./konfiguration.mjs").Konfiguration}
 */
export function ladeKonfiguration() {
  const datei = path.join(SKILLS_DIR, KONFIG_DATEI);
  const abbruch = (/** @type {string} */ text) => {
    console.log(`FEHLER   ${text}`);
    process.exit(1);
  };
  if (!existsSync(datei)) {
    abbruch(`${datei} fehlt — die Skills brauchen die Projektwerte dort (Muster: projekt.beispiel.json der Skills-Vorlage, Felder im README der Vorlage).`);
  }
  /** @type {unknown} */
  let roh;
  try {
    roh = JSON.parse(readFileSync(datei, "utf8").replace(/^﻿/, ""));
  } catch (err) {
    abbruch(`${datei} ist kein gültiges JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  const r = pruefeKonfiguration(roh);
  if (!r.ok) abbruch(`${datei} ist ungültig:\n${r.fehler.map((f) => `    - ${f}`).join("\n")}`);
  return /** @type {{ konfig: import("./konfiguration.mjs").Konfiguration }} */ (r).konfig;
}

/**
 * Befehl aus der Konfiguration: `node` (Skript relativ zur Wurzel) oder `npm`;
 * Platzhalter wie {port} in den Argumenten werden ersetzt.
 * @param {import("./konfiguration.mjs").Programm} prog @param {string} root
 * @param {Parameters<typeof ersetzePlatzhalter>[1]} [werte]
 * @returns {[string, string[]]}
 */
export function programm(prog, root, werte = {}) {
  const sub = (/** @type {string[]} */ a) => a.map((x) => ersetzePlatzhalter(x, werte));
  if (prog.node) {
    const [skript, ...rest] = prog.node;
    return [process.execPath, [path.join(root, ...skript.split(/[\\/]/)), ...sub(rest)]];
  }
  const [node, npm] = npmCommand();
  return [node, [...npm, ...sub(prog.npm ?? [])]];
}

const LABELS = { ok: "ok     ", WARNUNG: "WARNUNG", FEHLER: "FEHLER " };

/**
 * Ein Lauf: je Schritt eine Zeile auf der Konsole, alles Ausführliche ins
 * Log. Bei einem Fehler nur der Ausschnitt plus Pfad zum Log.
 */
export class Run {
  /** @param {string} logDir @param {string} title */
  constructor(logDir, title) {
    this.logPath = path.join(logDir, ".agent-run.log");
    this.failed = false;
    this.warned = false;
    this.write(`\n===== ${new Date().toISOString()} ${title} =====\n`);
  }

  /** @param {string} text */
  write(text) {
    try {
      appendFileSync(this.logPath, text);
    } catch {
      // Ohne Log geht es weiter; der Ausschnitt kommt trotzdem.
    }
  }

  /**
   * @param {"ok" | "WARNUNG" | "FEHLER" | boolean} status @param {string} label @param {number | null} ms ohne Dauer: null
   * @param {string} [detail] @param {string} [output]
   */
  report(status, label, ms, detail, output) {
    const s = status === true ? "ok" : status === false ? "FEHLER" : status;
    const parts = [ms === null ? "" : formatDuration(ms), detail ?? ""].filter(Boolean);
    console.log(`${LABELS[s]}  ${label}${parts.length > 0 ? ` (${parts.join(", ")})` : ""}`);
    if (s === "WARNUNG") this.warned = true;
    if (s === "FEHLER") {
      this.failed = true;
      const lines = excerpt(output ?? "");
      if (lines.length > 0) console.log(lines.map((l) => `    | ${l}`).join("\n"));
      console.log(`    Log: ${this.logPath}`);
    }
  }

  /**
   * Externes Programm als Schritt. `judge` bewertet Exit-Code und Ausgabe
   * (sonst: Exit 0 = ok). Ergebnis: true, wenn nicht FEHLER.
   * @param {string} label @param {string} cmd @param {string[]} args
   * @param {{ cwd: string, env?: NodeJS.ProcessEnv, timeoutMs?: number,
   *   judge?: (code: number | null, output: string) => { status: "ok" | "WARNUNG" | "FEHLER", detail?: string } }} o
   * @returns {Promise<boolean>}
   */
  step(label, cmd, args, { cwd, env = process.env, timeoutMs = 30 * 60_000, judge }) {
    this.write(`\n--- ${label}: ${[cmd, ...args].join(" ")} (in ${cwd})\n`);
    const t0 = Date.now();
    return new Promise((resolve) => {
      let tail = "";
      const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: !WINDOWS });
      const onData = (/** @type {Buffer} */ d) => {
        const s = d.toString("utf8");
        this.write(s);
        // Nur das Ende behalten: Für Ausschnitt und Zusammenfassung reicht es.
        tail = (tail + s).slice(-200_000);
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      const timer = setTimeout(() => {
        tail += `\n[Abbruch nach ${formatDuration(timeoutMs)}]\n`;
        killTree(child.pid);
      }, timeoutMs);
      child.on("error", (err) => {
        tail += `\n${err.message}\n`;
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const verdict = judge
          ? judge(code, tail)
          : code === 0
            ? { status: /** @type {const} */ ("ok"), detail: undefined }
            : { status: /** @type {const} */ ("FEHLER"), detail: `Exit ${code ?? "?"}` };
        this.report(verdict.status, label, Date.now() - t0, verdict.detail, tail);
        resolve(verdict.status !== "FEHLER");
      });
    });
  }

  /**
   * Schritt im eigenen Prozess. Ein Fehler (throw) wird zur FEHLER-Zeile.
   * Gibt fn ein Objekt `{ warnung }` zurück, wird die Zeile zur WARNUNG.
   * @template T @param {string} label @param {() => Promise<T> | T} fn
   * @returns {Promise<{ ok: true, value: T } | { ok: false }>}
   */
  async task(label, fn) {
    const t0 = Date.now();
    try {
      const value = await fn();
      const warnung = value && typeof value === "object" && "warnung" in value ? String(value.warnung) : null;
      this.write(`--- ${label}: ${warnung ? `WARNUNG ${warnung}` : "ok"}\n`);
      this.report(warnung ? "WARNUNG" : "ok", label, Date.now() - t0, warnung ?? undefined);
      return { ok: true, value };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.write(`--- ${label}: ${err instanceof Error && err.stack ? err.stack : msg}\n`);
      this.report("FEHLER", label, Date.now() - t0, undefined, msg);
      return { ok: false };
    }
  }
}

/**
 * Ein Schritt aus der Konfiguration (einrichten, pruefen). Mit `nurWennFehlt`
 * nur, wenn es den Pfad im Worktree nicht gibt (sonst nur ein Log-Eintrag).
 * Ergebnis: true, wenn nicht FEHLER.
 * @param {Run} run @param {import("./konfiguration.mjs").Schritt} schritt
 * @param {{ root: string, env: NodeJS.ProcessEnv, label?: string, extraArgs?: string[], werte?: Parameters<typeof ersetzePlatzhalter>[1],
 *   judge?: (code: number | null, output: string) => { status: "ok" | "WARNUNG" | "FEHLER", detail?: string } }} o
 */
export async function konfigSchritt(run, schritt, { root, env, label = schritt.name, extraArgs = [], werte, judge }) {
  if (schritt.nurWennFehlt && existsSync(path.join(root, ...schritt.nurWennFehlt.split(/[\\/]/)))) {
    run.write(`--- ${label}: übersprungen (${schritt.nurWennFehlt} vorhanden)\n`);
    return true;
  }
  const [cmd, args] = programm(schritt, root, werte);
  return run.step(label, cmd, [...args, ...extraArgs], { cwd: root, env, judge });
}

/** Beendet einen Prozess samt Kindprozessen (synchron, auch im exit-Handler nutzbar). Nur für selbst gestartete Prozesse. @param {number | undefined} pid */
export function killTree(pid) {
  if (!pid) return;
  if (WINDOWS) {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    try {
      // Kindprozesse laufen in eigener Prozessgruppe (detached) — die ganze Gruppe beenden.
      process.kill(-pid, "SIGKILL");
    } catch {
      killOne(pid);
    }
  }
}

/** Beendet genau diesen einen Prozess (ohne Kindprozesse). @param {number} pid */
export function killOne(pid) {
  if (WINDOWS) {
    spawnSync("taskkill", ["/PID", String(pid), "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // schon beendet
    }
  }
}

/** @param {string} cmd @param {string[]} args @param {{ cwd?: string, maxBuffer?: number }} [o] @returns {Promise<string>} */
export function exec(cmd, args, o = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd: o.cwd, maxBuffer: o.maxBuffer ?? 16 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} ${args.join(" ")}: ${String(stderr || err.message).trim()}`));
      else resolve(String(stdout));
    });
  });
}

/** @param {string[]} args @param {string} cwd */
export async function git(args, cwd) {
  return (await exec("git", args, { cwd })).trim();
}

/** Gibt es die Referenz (z. B. refs/remotes/origin/main)? @param {string} ref @param {string} cwd */
export async function refExists(ref, cwd) {
  return git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd).then(
    () => true,
    () => false,
  );
}

/** Wurzel des Worktrees, in dem das Skript aufgerufen wurde. @param {string} cwd */
export async function worktreeRoot(cwd) {
  return path.resolve(await git(["rev-parse", "--show-toplevel"], cwd));
}

/** Hauptrepo (das mit dem eigentlichen .git-Ordner), auch aus einem Worktree heraus. @param {string} cwd */
export async function mainRepoRoot(cwd) {
  const common = path.resolve(cwd, await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd));
  if (path.basename(common) !== ".git") throw new Error(`Unerwartetes Git-Verzeichnis: ${common}`);
  return path.dirname(common);
}

/** @param {string} mainRoot @returns {Promise<{ path: string, branch: string | null }[]>} */
export async function listWorktrees(mainRoot) {
  const out = await git(["worktree", "list", "--porcelain"], mainRoot);
  /** @type {{ path: string, branch: string | null }[]} */
  const list = [];
  for (const block of out.split(/\r?\n\r?\n/)) {
    const wt = /^worktree (.+)$/m.exec(block);
    if (!wt) continue;
    const br = /^branch refs\/heads\/(.+)$/m.exec(block);
    list.push({ path: path.resolve(wt[1].trim()), branch: br ? br[1].trim() : null });
  }
  return list;
}

/** @param {string} file @returns {Record<string, string>} */
export function readEnvFile(file) {
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
}

/**
 * npm ohne Shell starten: npm-cli.js mit dem laufenden Node (npm.cmd ließe
 * sich unter Windows nur über eine Shell aufrufen).
 * @returns {[string, string[]]}
 */
export function npmCommand() {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  const cli = candidates.find((c) => c && /npm-cli\.js$/.test(c) && existsSync(c));
  if (!cli) throw new Error("npm-cli.js nicht gefunden.");
  return [process.execPath, [cli]];
}

/**
 * Ein Paket aus node_modules eines der Verzeichnisse laden (das erste, das es hat).
 * @param {string} name @param {string[]} dirs
 */
export function requireFrom(name, dirs) {
  for (const dir of dirs) {
    try {
      return createRequire(path.join(dir, "package.json"))(name);
    } catch {
      // nächstes Verzeichnis
    }
  }
  throw new Error(`${name} nicht gefunden (node_modules fehlt?) in: ${dirs.join(", ")}`);
}

/**
 * Verbindung zur Datenbank-Verwaltung: der Teil von `pg.Client`, den die Skills nutzen.
 * @typedef {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} AdminDb
 */
/**
 * Teil von PrismaClient, den der Ersatz für `pg` nutzt.
 * @typedef {{ $queryRawUnsafe: (sql: string, ...p: unknown[]) => Promise<unknown>, $executeRawUnsafe: (sql: string, ...p: unknown[]) => Promise<number>,
 *   $connect: () => Promise<void>, $disconnect: () => Promise<void> }} PrismaTeil
 */

/**
 * PrismaClient mit der Schnittstelle von `pg` (`query` → `{ rows }`): Abfragen liefern Zeilen, alles andere
 * (CREATE/DROP DATABASE) wird nur ausgeführt.
 * @param {PrismaTeil} prisma @returns {AdminDb}
 */
export function prismaAlsPg(prisma) {
  return {
    async query(sql, params = []) {
      if (/^\s*(select|with|show|values|table)\b/i.test(sql)) return { rows: /** @type {any[]} */ (await prisma.$queryRawUnsafe(sql, ...params)) };
      await prisma.$executeRawUnsafe(sql, ...params);
      return { rows: [] };
    },
  };
}

/**
 * Öffnet die Verbindung: mit `pg`, wenn eines der Verzeichnisse es hat, sonst mit `@prisma/client` (braucht dort
 * ein erzeugtes `prisma generate`; das erste Verzeichnis, in dem sich der Client anlegen lässt).
 * @param {string} url @param {string[]} dirs @param {(name: string, dirs: string[]) => any} lade
 * @returns {Promise<{ db: AdminDb, ende: () => Promise<void> }>}
 */
export async function oeffneAdminDb(url, dirs, lade = requireFrom) {
  let pg = null;
  try {
    pg = lade("pg", dirs);
  } catch {
    // kein pg im Projekt — Prisma versuchen
  }
  if (pg) {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    return { db: client, ende: () => client.end() };
  }
  /** @type {string | null} */
  let grund = null;
  for (const dir of dirs) {
    /** @type {any} */
    let paket;
    try {
      paket = lade("@prisma/client", [dir]);
    } catch {
      continue;
    }
    /** @type {PrismaTeil} */
    let prisma;
    try {
      prisma = new paket.PrismaClient({ datasourceUrl: url });
    } catch (err) {
      // Etwa „did not initialize yet“ ohne `prisma generate`: nächstes Verzeichnis.
      grund ??= `@prisma/client in ${dir} nicht nutzbar (${(err instanceof Error ? err.message : String(err)).trim().split("\n")[0]}) — dort \`prisma generate\` ausführen`;
      continue;
    }
    try {
      await prisma.$connect();
    } catch (err) {
      await prisma.$disconnect().catch(() => {});
      throw err;
    }
    return { db: prismaAlsPg(prisma), ende: () => prisma.$disconnect() };
  }
  throw new Error(grund ?? `Weder pg noch @prisma/client gefunden (node_modules fehlt?) in: ${dirs.join(", ")}`);
}

/**
 * Datenbank-Verwaltung über die Datenbank `postgres` desselben Servers.
 * @template T @param {string} databaseUrl @param {string[]} dirs @param {(c: AdminDb) => Promise<T>} fn @returns {Promise<T>}
 */
export async function withAdminDb(databaseUrl, dirs, fn) {
  const u = new URL(databaseUrl);
  u.pathname = "/postgres";
  // Prisma liest beim Laden die .env neben seinem Schema in process.env ein. Diese Werte (eines anderen
  // Worktrees) dürfen nicht an später gestartete Befehle gelangen — deshalb danach zurücksetzen.
  const vorher = { ...process.env };
  try {
    const { db, ende } = await oeffneAdminDb(u.toString(), dirs);
    try {
      return await fn(db);
    } finally {
      await ende();
    }
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in vorher)) delete process.env[k];
    Object.assign(process.env, vorher);
  }
}

/** @param {AdminDb} client @returns {Promise<string[]>} */
export async function listDatabases(client) {
  const r = await client.query("SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname");
  return r.rows.map((/** @type {{ datname: string }} */ row) => row.datname);
}

/** @param {number} port @returns {Promise<boolean>} */
export function portInUse(port) {
  const probe = (/** @type {string} */ host) =>
    new Promise((resolve) => {
      const s = connect({ host, port });
      const done = (/** @type {boolean} */ v) => {
        s.destroy();
        resolve(v);
      };
      s.setTimeout(1000, () => done(false));
      s.once("connect", () => done(true));
      s.once("error", () => done(false));
    });
  return Promise.all([probe("127.0.0.1"), probe("::1")]).then((r) => r.some(Boolean));
}

// Eine Zeile je Prozess, Felder per Tab getrennt, UTF-8, ohne Fortschrittsanzeige.
// Kein JSON: Eine einzige kaputte Stelle (Steuerzeichen, Fortschritts-CLIXML
// beim ersten Start) ließ in einem früheren Stand den ganzen Lauf scheitern.
const PS_LIST = [
  "$ProgressPreference='SilentlyContinue'",
  "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8",
  "Get-CimInstance Win32_Process | ForEach-Object { \"{0}`t{1}`t{2}`t{3}\" -f $_.ProcessId,$_.ParentProcessId,($_.Name -replace '[\\t\\r\\n]',' '),($_.CommandLine -replace '[\\t\\r\\n]',' ') }",
].join("; ");

/** @returns {Promise<import("./logik.mjs").ProcessInfo[]>} */
export async function listProcesses() {
  if (WINDOWS) {
    /** @type {unknown} */
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // -EncodedCommand: keine Anführungszeichen-Regeln der Kommandozeile im Weg.
        const encoded = Buffer.from(PS_LIST, "utf16le").toString("base64");
        const out = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { maxBuffer: 128 * 1024 * 1024 });
        const list = parseProcessLines(out);
        if (list.length > 0) return list;
        lastError = new Error("Prozessliste leer.");
      } catch (err) {
        lastError = err;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
  const out = await exec("ps", ["-eo", "pid=,ppid=,args="]);
  return out
    .split("\n")
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m) => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), name: m[3].split(" ")[0], commandLine: m[3] }));
}
