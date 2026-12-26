// Projekt-Konfiguration der Skills: .claude/skills/projekt.json. Alles, was
// von Projekt zu Projekt verschieden ist (Präfix, Branch, Ports, Befehle …),
// steht dort; die Skripte selbst enthalten keine Projektnamen.
// Hier nur die reine Prüfung (ohne Dateizugriff); Laden in ablauf.mjs.
// Felder erklärt im README.md der Skills-Vorlage.

export const KONFIG_DATEI = "projekt.json";

/**
 * Ein Befehl: genau eines von `node` (Skript relativ zur Wurzel des Worktrees, dann Argumente) oder `npm` (Argumente).
 * @typedef {{ node?: string[], npm?: string[] }} Programm
 */
/**
 * Ein Schritt in einrichten oder pruefen.
 * @typedef {Programm & { name: string, abbrechen?: boolean, vitest?: boolean, nurWennFehlt?: string }} Schritt
 */
/**
 * @typedef {{
 *   praefix: string,
 *   integrationsbranch: string,
 *   worktreeOrdner: string,
 *   reservierteNamen: string[],
 *   geschuetzt: { datenbanken: string[], namensteile: string[] },
 *   datenbank: { container: string, hostPort: number, suffixe: string[] },
 *   ports: { hauptrepo: number, erster: number, schritt: number, bis: number, versatz: number[], variablen: string[] },
 *   env: Record<string, string>,
 *   envInAnfuehrungszeichen: boolean,
 *   geheimnis: { variable: string, platzhalter: string[] },
 *   prozessEnv: Record<string, string>,
 *   einrichten: { vorDatenbanken: Schritt[], jeDatenbank: { variable: string, schritte: Schritt[] }, nachDatenbanken: Schritt[], playwrightChromium: boolean },
 *   pruefen: { schritte: Schritt[], nurUnter: string },
 *   ansehen: {
 *     playwrightPaket: string,
 *     server: Programm,
 *     serverEnv: Record<string, string>,
 *     gesundheit: string,
 *     anmeldung: { seite: string, knopf: string, feld?: AnmeldeFeld, hinweis?: string },
 *     anmeldungen?: Record<string, WeitereAnmeldung>,
 *     ausblendenCss: string,
 *     breiten?: number[],
 *   },
 * }} Konfiguration
 */
/**
 * Feld einer Anmeldung: genau eines von `wert` (fester Wert, nur für Zugangsdaten der Entwicklung) oder
 * `wertAusEnv` (Variable der .env).
 * @typedef {{ beschriftung: string, wert?: string, wertAusEnv?: string }} AnmeldeFeld
 */
/**
 * Weitere Anmeldung für `ansehen --als <name>` (z. B. eine zweite Rolle): Felder füllen, Knopf klicken; vorher
 * optional ein Vorbereitungsschritt (legt etwa das Konto für die Entwicklung an).
 * @typedef {{
 *   seite: string,
 *   knopf: string,
 *   felder?: AnmeldeFeld[],
 *   vorbereitung?: Programm,
 *   hinweis?: string,
 * }} WeitereAnmeldung
 */

/** Namen für `ansehen --als`: klein, kurz, landen im Bildnamen. */
export const ANMELDUNG_NAME = /^[a-z][a-z0-9-]{0,19}$/;

/** Breiten der Bilder von `ansehen` in px: Standard und zulässiger Bereich. */
export const STANDARD_BREITEN = [390, 900, 1440];
export const BREITE_MIN = 200;
export const BREITE_MAX = 7680;

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SUFFIX = /^[a-z0-9_]*$/;
// Platzhalter in env-Werten und Befehlsargumenten.
const PLATZHALTER = /\{([^{}]*)\}/g;
const ERLAUBTE_PLATZHALTER = /^(port|port\+\d{1,5}|paket|worktree|datenbank:[a-z0-9_]*|datenbankUrl:[a-z0-9_]*)$/;

/** Prüfer mit Fehlerliste; jede Methode liefert den Wert, wenn er passt. */
class Pruefer {
  constructor() {
    /** @type {string[]} */
    this.fehler = [];
    /** Pfade fehlender Pflichtfelder. */
    this.fehlend = new Set();
  }

  /** @param {string} pfad @param {string} text */
  falsch(pfad, text) {
    // Ein fehlendes Pflichtfeld hat objekt() schon gemeldet; keine zweite Meldung dazu.
    if (this.fehlend.has(pfad)) return;
    this.fehler.push(`${pfad}: ${text}`);
  }

  /** @param {unknown} v @param {string} pfad @param {string[]} pflicht @param {string[]} [frei] */
  objekt(v, pfad, pflicht, frei = []) {
    if (typeof v !== "object" || v === null || Array.isArray(v)) {
      this.falsch(pfad, "muss ein Objekt sein");
      return null;
    }
    const o = /** @type {Record<string, unknown>} */ (v);
    for (const k of pflicht) {
      if (k in o) continue;
      this.falsch(pfad, `Feld "${k}" fehlt`);
      this.fehlend.add(pfad === "projekt.json" ? k : `${pfad}.${k}`);
    }
    for (const k of Object.keys(o)) if (!pflicht.includes(k) && !frei.includes(k)) this.falsch(pfad, `unbekanntes Feld "${k}"`);
    return o;
  }

  /** @param {unknown} v @param {string} pfad @param {RegExp} [muster] @param {string} [erklaerung] */
  text(v, pfad, muster, erklaerung) {
    if (typeof v !== "string") return this.falsch(pfad, "muss Text sein");
    if (muster && !muster.test(v)) return this.falsch(pfad, `"${v}" passt nicht (${erklaerung ?? muster.source})`);
  }

  /** @param {unknown} v @param {string} pfad @param {number} min @param {number} max */
  zahl(v, pfad, min, max) {
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) this.falsch(pfad, `muss eine ganze Zahl von ${min} bis ${max} sein`);
  }

  /** @param {unknown} v @param {string} pfad */
  wahrheit(v, pfad) {
    if (typeof v !== "boolean") this.falsch(pfad, "muss true oder false sein");
  }

  /** @param {unknown} v @param {string} pfad @param {(x: unknown, p: string) => void} je @param {number} [min] */
  liste(v, pfad, je, min = 0) {
    if (!Array.isArray(v)) return this.falsch(pfad, "muss eine Liste sein");
    if (v.length < min) this.falsch(pfad, `braucht mindestens ${min} Eintrag/Einträge`);
    v.forEach((x, i) => je(x, `${pfad}[${i}]`));
  }

  /** @param {unknown} v @param {string} pfad @param {(x: unknown, p: string) => void} je */
  zuordnung(v, pfad, je) {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return this.falsch(pfad, "muss ein Objekt sein");
    for (const [k, x] of Object.entries(v)) {
      if (!ENV_NAME.test(k)) this.falsch(pfad, `ungültiger Variablenname "${k}"`);
      je(x, `${pfad}.${k}`);
    }
  }

  /** Text mit Platzhaltern. @param {unknown} v @param {string} pfad */
  vorlage(v, pfad) {
    this.text(v, pfad);
    if (typeof v !== "string") return;
    for (const m of v.matchAll(PLATZHALTER)) {
      if (!ERLAUBTE_PLATZHALTER.test(m[1])) this.falsch(pfad, `unbekannter Platzhalter {${m[1]}}`);
    }
  }

  /** @param {unknown} v @param {string} pfad */
  programm(v, pfad) {
    const o = /** @type {Record<string, unknown>} */ (v);
    const hat = ["node", "npm"].filter((k) => k in o);
    if (hat.length !== 1) return this.falsch(pfad, 'braucht genau eines von "node" oder "npm"');
    const args = o[hat[0]];
    this.liste(args, `${pfad}.${hat[0]}`, (x, p) => this.vorlage(x, p), hat[0] === "node" ? 1 : 0);
    if (hat[0] === "node" && Array.isArray(args) && typeof args[0] === "string") this.relativerPfad(args[0], `${pfad}.node[0]`);
  }

  /** @param {unknown} v @param {string} pfad */
  relativerPfad(v, pfad) {
    this.text(v, pfad);
    if (typeof v !== "string") return;
    const s = v.replace(/\\/g, "/");
    if (s === "" || s.startsWith("/") || /^[A-Za-z]:/.test(s) || s.split("/").includes("..")) this.falsch(pfad, `"${v}" muss ein Pfad relativ zum Worktree ohne ".." sein`);
  }

  /** @param {unknown} v @param {string} pfad */
  schritt(v, pfad) {
    const o = this.objekt(v, pfad, ["name"], ["node", "npm", "abbrechen", "vitest", "nurWennFehlt"]);
    if (!o) return;
    this.text(o.name, `${pfad}.name`, /^\S.{0,59}$/, "1–60 Zeichen");
    this.programm(o, pfad);
    if ("abbrechen" in o) this.wahrheit(o.abbrechen, `${pfad}.abbrechen`);
    if ("vitest" in o) this.wahrheit(o.vitest, `${pfad}.vitest`);
    if ("nurWennFehlt" in o) this.relativerPfad(o.nurWennFehlt, `${pfad}.nurWennFehlt`);
  }

  /** Feld einer Anmeldung. @param {unknown} v @param {string} pfad */
  anmeldeFeld(v, pfad) {
    const f = this.objekt(v, pfad, ["beschriftung"], ["wert", "wertAusEnv"]);
    if (!f) return;
    this.text(f.beschriftung, `${pfad}.beschriftung`, /\S/, "nicht leer");
    if (("wert" in f) === ("wertAusEnv" in f)) return this.falsch(pfad, 'braucht genau eines von "wert" oder "wertAusEnv"');
    if ("wert" in f) this.text(f.wert, `${pfad}.wert`);
    else this.text(f.wertAusEnv, `${pfad}.wertAusEnv`, ENV_NAME, "Variablenname");
  }

  /** @param {unknown} v @param {string} pfad */
  seitenpfad(v, pfad) {
    this.text(v, pfad, /^\/[A-Za-z0-9\-._~/]*$/, "beginnt mit /");
  }
}

/**
 * Prüft den Inhalt von projekt.json. Unbekannte Felder sind Fehler (Tippfehler fallen so auf).
 * @param {unknown} roh geparstes JSON
 * @returns {{ ok: true, konfig: Konfiguration } | { ok: false, fehler: string[] }}
 */
export function pruefeKonfiguration(roh) {
  const p = new Pruefer();
  const o = p.objekt(roh, "projekt.json", [
    "praefix",
    "integrationsbranch",
    "worktreeOrdner",
    "reservierteNamen",
    "geschuetzt",
    "datenbank",
    "ports",
    "env",
    "envInAnfuehrungszeichen",
    "geheimnis",
    "prozessEnv",
    "einrichten",
    "pruefen",
    "ansehen",
  ], ["$schema", "beschreibung"]);
  if (!o) return { ok: false, fehler: p.fehler };

  p.text(o.praefix, "praefix", /^[a-z][a-z0-9]{0,19}$/, "klein, ohne Trenner, höchstens 20 Zeichen");
  p.text(o.integrationsbranch, "integrationsbranch", /^(?!paket\/)[A-Za-z0-9][A-Za-z0-9._/-]{0,59}$/, "Branchname, nicht paket/…");
  p.text(o.worktreeOrdner, "worktreeOrdner", /^(?=.*\{paket\})[A-Za-z0-9._{}-]+$/, "Ordnername mit {paket}, optional {repo}, ohne / und \\");
  if (typeof o.worktreeOrdner === "string") {
    for (const m of o.worktreeOrdner.matchAll(PLATZHALTER)) if (m[1] !== "repo" && m[1] !== "paket") p.falsch("worktreeOrdner", `nur {repo} und {paket} erlaubt, nicht {${m[1]}}`);
  }
  p.liste(o.reservierteNamen, "reservierteNamen", (x, q) => p.text(x, q));

  const g = p.objekt(o.geschuetzt, "geschuetzt", ["datenbanken", "namensteile"]);
  if (g) {
    p.liste(g.datenbanken, "geschuetzt.datenbanken", (x, q) => p.text(x, q, /^\S+$/, "ohne Leerzeichen"));
    p.liste(g.namensteile, "geschuetzt.namensteile", (x, q) => p.text(x, q, /^[a-z0-9_-]{3,}$/, "klein, mindestens 3 Zeichen"));
  }

  const d = p.objekt(o.datenbank, "datenbank", ["container", "hostPort", "suffixe"]);
  if (d) {
    p.text(d.container, "datenbank.container", /^\S+$/, "ohne Leerzeichen");
    p.zahl(d.hostPort, "datenbank.hostPort", 1, 65535);
    p.liste(d.suffixe, "datenbank.suffixe", (x, q) => p.text(x, q, SUFFIX, "klein, Ziffern, _ oder leer"), 1);
    if (Array.isArray(d.suffixe) && new Set(d.suffixe).size !== d.suffixe.length) p.falsch("datenbank.suffixe", "doppelte Einträge");
  }

  const po = p.objekt(o.ports, "ports", ["hauptrepo", "erster", "schritt", "bis", "versatz", "variablen"]);
  if (po) {
    p.zahl(po.hauptrepo, "ports.hauptrepo", 1024, 65535);
    p.zahl(po.erster, "ports.erster", 1024, 65535);
    p.zahl(po.schritt, "ports.schritt", 1, 1000);
    p.zahl(po.bis, "ports.bis", 1025, 65535);
    p.liste(po.versatz, "ports.versatz", (x, q) => p.zahl(x, q, 1, 10000));
    p.liste(po.variablen, "ports.variablen", (x, q) => p.text(x, q, ENV_NAME, "Variablenname"), 1);
    if (typeof po.erster === "number" && typeof po.bis === "number" && po.erster >= po.bis) p.falsch("ports", "erster muss kleiner als bis sein");
  }

  p.zuordnung(o.env, "env", (x, q) => p.vorlage(x, q));
  p.wahrheit(o.envInAnfuehrungszeichen, "envInAnfuehrungszeichen");
  const ge = p.objekt(o.geheimnis, "geheimnis", ["variable", "platzhalter"]);
  if (ge) {
    p.text(ge.variable, "geheimnis.variable", ENV_NAME, "Variablenname");
    p.liste(ge.platzhalter, "geheimnis.platzhalter", (x, q) => p.text(x, q));
  }
  p.zuordnung(o.prozessEnv, "prozessEnv", (x, q) => p.text(x, q));

  const e = p.objekt(o.einrichten, "einrichten", ["vorDatenbanken", "jeDatenbank", "nachDatenbanken", "playwrightChromium"]);
  if (e) {
    p.liste(e.vorDatenbanken, "einrichten.vorDatenbanken", (x, q) => p.schritt(x, q));
    const je = p.objekt(e.jeDatenbank, "einrichten.jeDatenbank", ["variable", "schritte"]);
    if (je) {
      p.text(je.variable, "einrichten.jeDatenbank.variable", ENV_NAME, "Variablenname");
      p.liste(je.schritte, "einrichten.jeDatenbank.schritte", (x, q) => p.schritt(x, q));
    }
    p.liste(e.nachDatenbanken, "einrichten.nachDatenbanken", (x, q) => p.schritt(x, q));
    p.wahrheit(e.playwrightChromium, "einrichten.playwrightChromium");
  }

  const pr = p.objekt(o.pruefen, "pruefen", ["schritte", "nurUnter"]);
  if (pr) {
    p.liste(pr.schritte, "pruefen.schritte", (x, q) => p.schritt(x, q), 1);
    p.text(pr.nurUnter, "pruefen.nurUnter", /^([A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*)?$/, "leer oder Pfad relativ zum Worktree");
    if (Array.isArray(pr.schritte) && pr.schritte.filter((s) => s && typeof s === "object" && s.vitest === true).length > 1) {
      p.falsch("pruefen.schritte", 'höchstens ein Schritt mit "vitest": true');
    }
  }

  const a = p.objekt(o.ansehen, "ansehen", ["playwrightPaket", "server", "serverEnv", "gesundheit", "anmeldung", "ausblendenCss"], ["anmeldungen", "breiten"]);
  if (a) {
    p.text(a.playwrightPaket, "ansehen.playwrightPaket", /^(@[a-z0-9-]+\/)?[a-z0-9-]+$/, "npm-Paketname");
    const s = p.objekt(a.server, "ansehen.server", [], ["node", "npm"]);
    if (s) p.programm(s, "ansehen.server");
    p.zuordnung(a.serverEnv, "ansehen.serverEnv", (x, q) => p.text(x, q));
    p.seitenpfad(a.gesundheit, "ansehen.gesundheit");
    const an = p.objekt(a.anmeldung, "ansehen.anmeldung", ["seite", "knopf"], ["feld", "hinweis"]);
    if (an) {
      p.seitenpfad(an.seite, "ansehen.anmeldung.seite");
      p.text(an.knopf, "ansehen.anmeldung.knopf", /\S/, "nicht leer");
      if ("hinweis" in an) p.text(an.hinweis, "ansehen.anmeldung.hinweis");
      if ("feld" in an) p.anmeldeFeld(an.feld, "ansehen.anmeldung.feld");
    }
    if ("anmeldungen" in a) {
      const w = p.objekt(a.anmeldungen, "ansehen.anmeldungen", [], Object.keys(a.anmeldungen ?? {}));
      for (const [name, v] of Object.entries(w ?? {})) {
        const q = `ansehen.anmeldungen.${name}`;
        if (!ANMELDUNG_NAME.test(name)) p.falsch("ansehen.anmeldungen", `ungültiger Name "${name}" (${ANMELDUNG_NAME.source})`);
        const an = p.objekt(v, q, ["seite", "knopf"], ["felder", "vorbereitung", "hinweis"]);
        if (!an) continue;
        p.seitenpfad(an.seite, `${q}.seite`);
        p.text(an.knopf, `${q}.knopf`, /\S/, "nicht leer");
        if ("hinweis" in an) p.text(an.hinweis, `${q}.hinweis`);
        if ("felder" in an) p.liste(an.felder, `${q}.felder`, (x, r) => p.anmeldeFeld(x, r), 1);
        if ("vorbereitung" in an) {
          const vb = p.objekt(an.vorbereitung, `${q}.vorbereitung`, [], ["node", "npm"]);
          if (vb) p.programm(vb, `${q}.vorbereitung`);
        }
      }
    }
    if ("breiten" in a) {
      p.liste(a.breiten, "ansehen.breiten", (x, q) => p.zahl(x, q, BREITE_MIN, BREITE_MAX), 1);
      if (Array.isArray(a.breiten) && new Set(a.breiten).size !== a.breiten.length) p.falsch("ansehen.breiten", "doppelte Einträge");
    }
    p.text(a.ausblendenCss, "ansehen.ausblendenCss", /^[^<]*$/, "CSS ohne <");
  }

  if (p.fehler.length > 0) return { ok: false, fehler: p.fehler };
  return { ok: true, konfig: /** @type {Konfiguration} */ (/** @type {unknown} */ (o)) };
}

/**
 * Umgebung des Servers von `ansehen`: In den Werten wird nur {port} und {port+N} ersetzt; andere geschweifte
 * Klammern (etwa JSON) bleiben unverändert stehen.
 * @param {Record<string, string>} serverEnv @param {number} port @returns {Record<string, string>}
 */
export function serverUmgebung(serverEnv, port) {
  const ersetze = (/** @type {string} */ v) => v.replace(/\{port(?:\+(\d{1,5}))?\}/g, (_, plus) => String(port + Number(plus ?? 0)));
  return Object.fromEntries(Object.entries(serverEnv).map(([k, v]) => [k, ersetze(v)]));
}

/**
 * Ersetzt Platzhalter: {port}, {port+N}, {paket}, {worktree}, {datenbank:SUFFIX} (Name), {datenbankUrl:SUFFIX} (Adresse).
 * @param {string} text
 * @param {{ port?: number, paket?: string, worktree?: string, datenbank?: (suffix: string) => string, datenbankUrl?: (suffix: string) => string }} werte
 */
export function ersetzePlatzhalter(text, werte) {
  return text.replace(PLATZHALTER, (ganz, name) => {
    /** @type {string | undefined} */
    let wert;
    const plus = /^port\+(\d+)$/.exec(name);
    if (name === "port" && werte.port !== undefined) wert = String(werte.port);
    else if (plus && werte.port !== undefined) wert = String(werte.port + Number(plus[1]));
    else if (name === "paket") wert = werte.paket;
    else if (name === "worktree") wert = werte.worktree;
    else if (name.startsWith("datenbank:") && werte.datenbank) wert = werte.datenbank(name.slice("datenbank:".length));
    else if (name.startsWith("datenbankUrl:") && werte.datenbankUrl) wert = werte.datenbankUrl(name.slice("datenbankUrl:".length));
    if (wert === undefined) throw new Error(`Platzhalter ${ganz} hier nicht verfügbar.`);
    return wert;
  });
}
