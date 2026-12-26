// Reine Logik der Agenten-Skills — ohne Seiteneffekte, damit sie ohne Git,
// Datenbank und Prozesse testbar ist (logik.test.ts). Projektwerte kommen
// als `konfig` (projekt.json, siehe konfiguration.mjs) herein.
import path from "node:path";

import { BREITE_MAX, BREITE_MIN, ersetzePlatzhalter } from "./konfiguration.mjs";

/** @typedef {import("./konfiguration.mjs").Konfiguration} Konfiguration */

/** Paketnamen: kurz, klein, ohne Trenner — sie landen in Pfad, Branch und Datenbankname. */
export const PACKAGE_NAME = /^[a-z][a-z0-9]{1,20}$/;

/** Branch eines Pakets. @param {string} paket */
export function packageBranch(paket) {
  return `paket/${paket}`;
}

/**
 * Reserviert sind Namen aus `reservierteNamen` (ergäben Datenbanken oder
 * Branches, die schon anderen Zwecken dienen) und alles mit einem geschützten Namensteil.
 * @param {unknown} name @param {Konfiguration} konfig
 * @returns {{ ok: true, name: string } | { ok: false, error: string }}
 */
export function checkPackageName(name, konfig) {
  if (typeof name !== "string" || !PACKAGE_NAME.test(name)) {
    return { ok: false, error: `Ungültiger Paketname "${String(name)}" — erlaubt: ${PACKAGE_NAME.source}` };
  }
  if (konfig.reservierteNamen.includes(name)) return { ok: false, error: `Paketname "${name}" ist reserviert.` };
  if (konfig.geschuetzt.namensteile.some((t) => name.includes(t))) return { ok: false, error: `Paketname "${name}" ist reserviert.` };
  return { ok: true, name };
}

// Systemdatenbanken von Postgres löscht kein Skill, egal was konfiguriert ist.
const SYSTEM_DATABASES = new Set(["postgres", "template0", "template1"]);

/**
 * Geschützt: Systemdatenbanken, `geschuetzt.datenbanken`, alles mit geschütztem
 * Namensteil und alles, was nicht dem Muster `<praefix>_<paket>[_<suffix>]` folgt.
 * @param {string} name @param {Konfiguration} konfig
 */
export function isProtectedDatabase(name, konfig) {
  if (SYSTEM_DATABASES.has(name) || konfig.geschuetzt.datenbanken.includes(name)) return true;
  if (konfig.geschuetzt.namensteile.some((t) => name.includes(t))) return true;
  return !new RegExp(`^${konfig.praefix}_[a-z][a-z0-9]{1,20}(_[a-z0-9_]+)?$`).test(name);
}

/** Datenbank eines Pakets: `<praefix>_<paket>_<suffix>`, bei leerem Suffix `<praefix>_<paket>`. @param {string} paket @param {string} suffix @param {Konfiguration} konfig */
export function packageDatabaseName(paket, suffix, konfig) {
  return suffix ? `${konfig.praefix}_${paket}_${suffix}` : `${konfig.praefix}_${paket}`;
}

/**
 * Gehört die Datenbank zum Paket? `<praefix>_<paket>_*`; `<praefix>_<paket>` selbst nur,
 * wenn das leere Suffix konfiguriert ist. Paketnamen enthalten keinen Unterstrich,
 * deshalb gehört `x_mcp_dev` nur zum Paket `mcp`, nicht zu `mc`.
 * @param {string} paket @param {string} db @param {Konfiguration} konfig
 */
export function belongsToPackage(paket, db, konfig) {
  const own = packageDatabaseName(paket, "", konfig);
  if (db === own) return konfig.datenbank.suffixe.includes("");
  return db.startsWith(`${own}_`) && /^[a-z0-9_]+$/.test(db.slice(own.length + 1));
}

/** @param {string} paket @param {string[]} existing @param {Konfiguration} konfig */
export function databasesToDrop(paket, existing, konfig) {
  if (!checkPackageName(paket, konfig).ok) return [];
  return existing.filter((n) => belongsToPackage(paket, n, konfig) && !isProtectedDatabase(n, konfig)).sort();
}

/** Adresse derselben Datenbank-Verbindung mit anderem Datenbanknamen. @param {string} baseUrl @param {string} name */
export function databaseUrl(baseUrl, name) {
  const u = new URL(baseUrl);
  u.pathname = `/${name}`;
  return u.toString();
}

/**
 * Liest eine .env-Datei (KEY=wert, optional in "…" oder '…').
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnv(text) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    let v = m[2].trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.lastIndexOf(q) > 0) v = v.slice(1, v.lastIndexOf(q));
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

/**
 * Schreibt die .env eines Pakets aus der .env des Hauptrepos: Werte aus
 * `konfig.env` (eigene Datenbanken, Port, …) ersetzen gleichnamige Zeilen oder
 * kommen ans Ende; alle übrigen Zeilen bleiben unverändert. Ein Geheimnis mit
 * Platzhalterwert (`konfig.geheimnis`) wird ersetzt.
 * @param {string} sourceText
 * @param {{ paket: string, port: number, worktreePath: string, secret: string }} opts
 * @param {Konfiguration} konfig
 */
export function buildPackageEnv(sourceText, { paket, port, worktreePath, secret }, konfig) {
  const src = parseEnv(sourceText);
  if (!src.DATABASE_URL) throw new Error("DATABASE_URL fehlt in der .env des Hauptrepos.");
  const base = src.DATABASE_URL;
  const werte = {
    port,
    paket,
    worktree: worktreePath.replace(/\\/g, "/"),
    datenbank: (/** @type {string} */ s) => packageDatabaseName(paket, s, konfig),
    datenbankUrl: (/** @type {string} */ s) => databaseUrl(base, packageDatabaseName(paket, s, konfig)),
  };
  /** @type {Record<string, string>} */
  const values = {};
  for (const [k, v] of Object.entries(konfig.env)) values[k] = ersetzePlatzhalter(v, werte);
  if (konfig.geheimnis.platzhalter.includes(src[konfig.geheimnis.variable] ?? "")) values[konfig.geheimnis.variable] = secret;

  const fmt = (/** @type {string} */ k) => (konfig.envInAnfuehrungszeichen ? `${k}="${values[k]}"` : `${k}=${values[k]}`);
  const done = new Set();
  const lines = sourceText.split(/\r?\n/).map((line) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (!m || !(m[1] in values)) return line;
    done.add(m[1]);
    return fmt(m[1]);
  });
  const missing = Object.keys(values).filter((k) => !done.has(k));
  if (missing.length > 0) {
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    lines.push("", `# Paket ${paket} (Skill paket-einrichten)`, ...missing.map(fmt));
  }
  return `${lines.join("\n").replace(/\n*$/, "")}\n`;
}

/** @param {unknown} value Portangabe als Text @param {number[]} [versatz] auch Port + Versatz muss gültig sein */
export function checkPort(value, versatz = []) {
  const n = typeof value === "string" && /^\d{4,5}$/.test(value) ? Number(value) : NaN;
  const top = Math.max(0, ...versatz);
  return Number.isInteger(n) && n >= 1024 && n + top <= 65535 ? n : null;
}

/**
 * Port des Entwicklungsservers aus einer .env: die erste vorhandene Variable aus
 * `ports.variablen` (Zahl oder Adresse mit Port), sonst der Port des Hauptrepos.
 * @param {Record<string, string>} env @param {Konfiguration} konfig
 */
export function devPort(env, konfig) {
  const name = konfig.ports.variablen.find((v) => env[v]);
  if (name === undefined) return konfig.ports.hauptrepo;
  const v = env[name];
  if (/^\d+$/.test(v)) return checkPort(v);
  try {
    const u = new URL(v);
    return u.port ? checkPort(u.port) : konfig.ports.hauptrepo;
  } catch {
    return null;
  }
}

/** Belegte Ports eines Worktrees: sein Port und Port + Versatz. @param {number | null} port @param {Konfiguration} konfig */
export function portsOf(port, konfig) {
  return port === null ? [] : [port, ...konfig.ports.versatz.map((v) => port + v)];
}

/**
 * Freie Ports: ab `ports.erster` in Schritten bis unter `ports.bis`; der Port und
 * Port + Versatz dürfen nicht belegt sein. Der Port des Hauptrepos ist immer belegt.
 * @param {Iterable<number>} used @param {Konfiguration} konfig
 */
export function portCandidates(used, konfig) {
  const { erster, schritt, bis, versatz } = konfig.ports;
  const taken = new Set([...portsOf(konfig.ports.hauptrepo, konfig), ...used]);
  const out = [];
  for (let p = erster; p < bis; p += schritt) if ([0, ...versatz].every((v) => !taken.has(p + v))) out.push(p);
  return out;
}

/** Basis des Paketbranches: origin/<integrationsbranch>, wenn es ihn gibt, sonst der lokale. @param {boolean} hasRemote @param {Konfiguration} konfig */
export function baseRef(hasRemote, konfig) {
  return hasRemote ? `origin/${konfig.integrationsbranch}` : konfig.integrationsbranch;
}

/** Worktree neben dem Hauptrepo, Name aus `worktreeOrdner`. @param {string} mainRoot @param {string} paket @param {Konfiguration} konfig */
export function worktreePathFor(mainRoot, paket, konfig) {
  const name = konfig.worktreeOrdner.replace(/\{repo\}/g, path.basename(mainRoot)).replace(/\{paket\}/g, paket);
  return path.join(path.dirname(mainRoot), name);
}

/** @param {string} p @param {boolean} windows */
function normPath(p, windows) {
  const s = windows ? p.replace(/\//g, "\\").toLowerCase() : p;
  return s.replace(/[\\/]+$/, "");
}

/** @param {string} a @param {string} b @param {boolean} [windows] */
export function samePath(a, b, windows = process.platform === "win32") {
  return normPath(path.resolve(a), windows) === normPath(path.resolve(b), windows);
}

/**
 * Darf dieser Worktree entfernt werden? Nie das Hauptrepo (oder ein
 * Verzeichnis darüber), nie Pfade mit geschütztem Namensteil, nie andere Branches als paket/<name>.
 * @param {{ mainRoot: string, worktreePath: string, branch: string | null, konfig: Konfiguration, windows?: boolean }} o
 * @returns {string | null} Grund für die Ablehnung oder null
 */
export function refuseRemoval({ mainRoot, worktreePath, branch, konfig, windows = process.platform === "win32" }) {
  const main = normPath(path.resolve(mainRoot), windows);
  const wt = normPath(path.resolve(worktreePath), windows);
  const sep = windows ? "\\" : "/";
  if (wt === main || main.startsWith(`${wt}${sep}`)) return "Das ist das Hauptrepo (oder liegt darüber).";
  const teil = konfig.geschuetzt.namensteile.find((t) => wt.toLowerCase().includes(t));
  if (teil) return `Pfad enthält den geschützten Namensteil "${teil}".`;
  if (branch !== null && !/^paket\/[a-z][a-z0-9]{1,20}$/.test(branch)) return `Branch ${branch} ist kein Paket-Branch.`;
  return null;
}

/**
 * Kommt das Verzeichnis als ganzer Pfad in der Kommandozeile vor?
 * `…\projekt` darf nicht auf `…\projekt-probe` passen.
 * @param {string} commandLine @param {string} dir @param {boolean} windows
 */
export function commandLineReferences(commandLine, dir, windows) {
  const hay = windows ? commandLine.replace(/\//g, "\\").toLowerCase() : commandLine;
  const needle = normPath(dir, windows);
  if (needle.length < 4) return false;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
    const before = i === 0 ? "" : hay[i - 1];
    const after = hay[i + needle.length] ?? "";
    if (/[A-Za-z0-9_.-]/.test(before)) continue;
    if (after === "" || /[\\/"' ]/.test(after)) return true;
  }
  return false;
}

/**
 * @typedef {{ pid: number, ppid: number, name: string, commandLine: string }} ProcessInfo
 */

/**
 * Prozessliste aus Zeilen `pid<TAB>ppid<TAB>name<TAB>kommandozeile`.
 * Zeilen in anderem Format (Warnungen, Fortschrittsanzeigen) werden
 * übergangen statt den Lauf abzubrechen.
 * @param {string} text @returns {ProcessInfo[]}
 */
export function parseProcessLines(text) {
  /** @type {ProcessInfo[]} */
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\d+)\t(\d+)\t([^\t]*)\t(.*)$/.exec(line);
    if (m) out.push({ pid: Number(m[1]), ppid: Number(m[2]), name: m[3], commandLine: m[4] });
  }
  return out;
}

/** PID und alle Vorfahren (z. B. die Shell, aus der das Skript läuft). @param {ProcessInfo[]} list @param {number} pid */
export function ancestorPids(list, pid) {
  const byPid = new Map(list.map((p) => [p.pid, p]));
  const out = new Set([pid]);
  for (let cur = byPid.get(pid); cur && !out.has(cur.ppid) && cur.ppid > 0; cur = byPid.get(cur.ppid)) out.add(cur.ppid);
  return out;
}

/**
 * Prozesse, die eindeutig zum Worktree gehören: Ihre Kommandozeile nennt
 * den Worktree-Pfad. Das Skript selbst und seine Vorfahren nie.
 * @param {ProcessInfo[]} list @param {string} dir
 * @param {{ selfPid: number, windows?: boolean }} o
 */
export function selectProcesses(list, dir, { selfPid, windows = process.platform === "win32" }) {
  const keep = ancestorPids(list, selfPid);
  return list.filter((p) => !keep.has(p.pid) && typeof p.commandLine === "string" && commandLineReferences(p.commandLine, dir, windows));
}

/**
 * Einfache Argumente: Schalter (`--trocken`), Optionen mit Wert (`--port 3040`
 * oder `--port=3040`), Rest positionell. Unbekanntes ist ein Fehler.
 * @param {string[]} argv @param {{ flags?: string[], options?: string[] }} spec
 * @returns {{ positional: string[], flags: Set<string>, options: Record<string, string> } | { error: string }}
 */
export function parseArgs(argv, { flags = [], options = [] }) {
  /** @type {string[]} */
  const positional = [];
  const set = new Set();
  /** @type {Record<string, string>} */
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const key = eq === -1 ? a : a.slice(0, eq);
    if (flags.includes(key) && eq === -1) set.add(key);
    else if (options.includes(key)) {
      const v = eq === -1 ? argv[++i] : a.slice(eq + 1);
      if (v === undefined || v === "") return { error: `${key} braucht einen Wert.` };
      opts[key] = v;
    } else return { error: `Unbekannte Option ${a}` };
  }
  return { positional, flags: set, options: opts };
}

/**
 * Testpfad für `--nur`: relativ zum Worktree, ohne `..`, nicht absolut; mit
 * `nurUnter` nur darunter.
 * @param {string} p @param {string} [nurUnter] @returns {string | null} Pfad mit / oder null
 */
export function checkTestPath(p, nurUnter = "") {
  const s = p.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!/^[A-Za-z0-9_.()[\]-]+(\/[A-Za-z0-9_.()[\]-]+)*\/?$/.test(s)) return null;
  if (s.split("/").some((seg) => seg === ".." || seg === ".")) return null;
  if (nurUnter && s.replace(/\/$/, "") !== nurUnter && !s.startsWith(`${nurUnter}/`)) return null;
  return s;
}

/**
 * Seitenpfad für `ansehen`: beginnt mit genau einem /, keine fremde Adresse.
 * @param {string} p
 */
export function checkPagePath(p) {
  if (p.length > 300 || !/^\/(?![/\\])[A-Za-z0-9\-._~/%?=&+#]*$/.test(p)) return false;
  return !p.split(/[?#]/)[0].split("/").some((seg) => seg === ".." || seg === ".");
}

/**
 * Wert von `ansehen --breiten`: ganze Zahlen mit Komma getrennt, Doppelte einmal, Reihenfolge bleibt.
 * @param {string} text @returns {number[] | null} null bei ungültiger Angabe
 */
export function parseWidths(text) {
  const teile = text.split(",").map((t) => t.trim());
  if (!teile.every((t) => /^\d{3,4}$/.test(t) && Number(t) >= BREITE_MIN && Number(t) <= BREITE_MAX)) return null;
  return [...new Set(teile.map(Number))];
}

/**
 * Dateiname des Bildes: `einstellungen_390.png`, Startseite `start_390.png`, dunkel `start_390_dunkel.png`, mit
 * weiterer Anmeldung (`--als mieter`) `start_390_mieter.png` bzw. `start_390_mieter_dunkel.png`.
 * @param {string} p @param {number} width @param {boolean} [dark] @param {string | null} [als]
 */
export function imageName(p, width, dark = false, als = null) {
  const slug = p.replace(/^\//, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return `${slug || "start"}_${width}${als ? `_${als}` : ""}${dark ? "_dunkel" : ""}.png`;
}

/**
 * Was die Anmeldung von `ansehen` tut: ohne `als` die Entwicklungs-Anmeldung (`ansehen.anmeldung`, Feld optional), mit `als` die gleichnamige aus `ansehen.anmeldungen`. Liefert Seite, Knopf, zu füllende Felder (mit
 * Wert), Vorbereitung und Hinweis — oder einen Fehler (unbekannter Name, fehlende Variable).
 * @param {Konfiguration["ansehen"]} cfg @param {string | null} als @param {Record<string, string>} env Werte der .env
 * @returns {{ ok: true, seite: string, knopf: string, felder: { beschriftung: string, wert: string }[],
 *   vorbereitung: import("./konfiguration.mjs").Programm | null, hinweis: string | null } | { ok: false, error: string }}
 */
export function loginPlan(cfg, als, env) {
  /** @type {import("./konfiguration.mjs").AnmeldeFeld[]} */
  let felder;
  /** @type {{ seite: string, knopf: string, hinweis?: string, vorbereitung?: import("./konfiguration.mjs").Programm }} */
  let a;
  if (als === null) {
    a = cfg.anmeldung;
    felder = cfg.anmeldung.feld ? [cfg.anmeldung.feld] : [];
  } else {
    const weitere = cfg.anmeldungen ?? {};
    if (!Object.hasOwn(weitere, als)) {
      const namen = Object.keys(weitere);
      return { ok: false, error: `Keine Anmeldung „${als}“ in projekt.json (ansehen.anmeldungen${namen.length ? `: ${namen.join(", ")}` : " fehlt"}).` };
    }
    a = weitere[als];
    felder = weitere[als].felder ?? [];
  }
  /** @type {{ beschriftung: string, wert: string }[]} */
  const gefuellt = [];
  for (const f of felder) {
    const wert = f.wertAusEnv === undefined ? f.wert : env[f.wertAusEnv];
    if (!wert && f.wertAusEnv !== undefined) return { ok: false, error: `${f.wertAusEnv} fehlt in der .env (Wert für das Feld „${f.beschriftung}“).` };
    if (!wert) return { ok: false, error: `Das Feld „${f.beschriftung}“ hat keinen Wert (projekt.json).` };
    gefuellt.push({ beschriftung: f.beschriftung, wert });
  }
  return { ok: true, seite: a.seite, knopf: a.knopf, felder: gefuellt, vorbereitung: a.vorbereitung ?? null, hinweis: a.hinweis ?? null };
}

/** Ist die Adresse die Anmeldeseite (oder eine Unterseite davon)? @param {string} pathname @param {string} seite */
export function isLoginPath(pathname, seite) {
  return pathname === seite || pathname.startsWith(`${seite.replace(/\/$/, "")}/`);
}
