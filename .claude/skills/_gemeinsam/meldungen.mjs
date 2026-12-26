// Reine Auswertung von Ausgaben für die Statuszeilen der Skills: Ausschnitte,
// Vitest-Zusammenfassung, Hauptrepo-Hinweis, Browser-Meldungen (meldungen.test.ts).

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;

/** Zeilen ohne Farbcodes; bei Fortschrittsanzeigen (\r) zählt nur der letzte Stand. @param {string} text */
export function cleanLines(text) {
  return text.split("\n").map((l) => {
    const parts = l.replace(/\r$/, "").split("\r");
    return parts[parts.length - 1].replace(ANSI, "").trimEnd();
  });
}

const NOISE = [
  /^\s*$/,
  /^> /, // npm-Kopfzeilen „> projekt@1.0.0 typecheck“
  /^npm (notice|info|http|timing)\b/i,
  /^\s*✓ /, // bestandene Tests (vitest)
  /^\s*[↓·] /, // übersprungene Tests
];

/** @param {string} line */
export function isNoise(line) {
  return NOISE.some((r) => r.test(line));
}

/**
 * Die letzten relevanten Zeilen einer Ausgabe — mehr kommt bei einem Fehler
 * nicht in den Kontext, der Rest steht im Log.
 * @param {string} text @param {number} [max]
 */
export function excerpt(text, max = 30) {
  return cleanLines(text).filter((l) => !isNoise(l)).slice(-max);
}

/**
 * Zusammenfassung von `vitest run` (Zeile „Tests  3 failed | 40 passed | 2 skipped (45)“).
 * @param {string} text
 * @returns {{ passed: number, failed: number, skipped: number, todo: number, total: number } | null}
 */
export function parseVitestSummary(text) {
  const line = cleanLines(text)
    .filter((l) => /^\s*Tests\s+.*\(\d+\)\s*$/.test(l))
    .pop();
  if (!line) return null;
  const count = (/** @type {string} */ word) => {
    const m = new RegExp(`(\\d+) ${word}`).exec(line);
    return m ? Number(m[1]) : 0;
  };
  const total = Number(/\((\d+)\)\s*$/.exec(line)?.[1] ?? 0);
  return { passed: count("passed"), failed: count("failed"), skipped: count("skipped"), todo: count("todo"), total };
}

/**
 * Bewertung des Vitest-Laufs für die Statuszeile: FEHLER bei Exit ≠ 0,
 * WARNUNG bei übersprungenen Tests oder fehlender Zusammenfassung.
 * @param {number | null} code @param {string} output
 * @returns {{ status: "ok" | "WARNUNG" | "FEHLER", detail: string }}
 */
export function judgeVitest(code, output) {
  const s = parseVitestSummary(output);
  if (!s) return { status: code === 0 ? "WARNUNG" : "FEHLER", detail: code === 0 ? "keine Zusammenfassung gefunden" : `Exit ${code ?? "?"}` };
  const skipped = s.skipped + s.todo;
  const parts = [`${s.passed} bestanden`];
  if (s.failed > 0) parts.push(`${s.failed} fehlgeschlagen`);
  parts.push(`${skipped} übersprungen`);
  if (code !== 0 || s.failed > 0) return { status: "FEHLER", detail: parts.join(", ") };
  return { status: skipped > 0 ? "WARNUNG" : "ok", detail: parts.join(", ") };
}

/** Dauer für die Statuszeile. @param {number} ms */
export function formatDuration(ms) {
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

/**
 * Warnung zu nicht eingecheckten Änderungen im Hauptrepo (Ausgabe von `git status --porcelain`), sonst null. Nur ein
 * Hinweis, kein Abbruch: Pakete arbeiten in eigenen Worktrees, Änderungen im Hauptrepo sind meist ein Versehen.
 * Bilder des Skills „ansehen“ zählen nicht.
 * @param {string} porcelain
 */
export function mainRepoDirtyWarning(porcelain) {
  const lines = porcelain
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== "" && l.trim() !== "?? .agent-bilder/");
  if (lines.length === 0) return null;
  // Statusspalten (1–2 Zeichen) entfernen; robust auch gegen eine getrimmte erste Zeile („M datei“ statt „ M datei“).
  const files = lines.map((l) => l.trim().replace(/^\S{1,2}\s+/, ""));
  const shown = files.slice(0, 5).join(", ");
  const more = files.length > 5 ? ` und ${files.length - 5} weitere` : "";
  return `Hauptrepo hat ${files.length} nicht eingecheckte Änderung(en): ${shown}${more}`;
}

/**
 * Warnung zu seitlichem Überlauf je Bild (Inhalt breiter als das Fenster), sonst null.
 * @param {{ breite: number, inhalt: number }[]} messungen
 */
export function ueberlaufWarnung(messungen) {
  const zuBreit = messungen.filter((m) => m.inhalt > m.breite);
  if (zuBreit.length === 0) return null;
  return `läuft seitlich über: ${zuBreit.map((m) => `${m.breite}px (Inhalt ${m.inhalt}px)`).join(", ")}`;
}

/**
 * Warnung zu einer Seite, die woanders gelandet ist (die Bilder zeigen dann nicht die verlangte Seite), sonst null.
 * Ein Schrägstrich am Ende zählt nicht.
 * @param {string} verlangt Pfad des Aufrufs (mit oder ohne Abfrageteil) @param {string[]} gelandet Pfade nach dem Laden
 */
export function umleitungWarnung(verlangt, gelandet) {
  const norm = (/** @type {string} */ p) => p.split(/[?#]/)[0].replace(/(.)\/+$/, "$1");
  const ziele = [...new Set(gelandet.map(norm))].filter((p) => p !== norm(verlangt));
  return ziele.length === 0 ? null : `umgeleitet auf ${ziele.join(", ")} — Bilder zeigen diese Seite`;
}

// So meldet Chromium einen CSP-Verstoß auf der Konsole.
const CSP_KONSOLE = /Content[ -]Security[ -]Policy/i;

/**
 * Browser-Meldungen einer Seite ordnen: CSP-Verstöße (Ereignis
 * `securitypolicyviolation`) und Konsolenfehler (console.error, Seitenfehler),
 * je ohne Doppelte. Chromium meldet einen Verstoß zusätzlich auf der Konsole —
 * diese Zeilen zählen als CSP-Verstoß, nicht als Konsolenfehler, und nur dann
 * einzeln, wenn kein Ereignis kam (sonst wäre jeder Verstoß doppelt gezählt).
 * @param {{ cspEreignisse: string[], konsole: string[] }} roh
 * @returns {{ csp: string[], konsole: string[] }}
 */
export function ordneBrowserMeldungen({ cspEreignisse, konsole }) {
  const cspKonsole = konsole.filter((k) => CSP_KONSOLE.test(k));
  const csp = [...new Set(cspEreignisse.length > 0 ? cspEreignisse : cspKonsole)];
  return { csp, konsole: [...new Set(konsole.filter((k) => !CSP_KONSOLE.test(k)))] };
}

/**
 * Statuszeile zu den Browser-Meldungen: ok ohne Meldungen, sonst WARNUNG
 * (mit `streng` FEHLER).
 * @param {{ csp: string[], konsole: string[] }} m @param {boolean} streng
 * @returns {{ status: "ok" | "WARNUNG" | "FEHLER", detail: string }}
 */
export function bewerteBrowserMeldungen(m, streng) {
  const zahl = (/** @type {number} */ n, /** @type {string} */ eins, /** @type {string} */ viele) => (n === 0 ? `keine ${viele}` : `${n} ${n === 1 ? eins : viele}`);
  const detail = `${zahl(m.csp.length, "CSP-Verstoß", "CSP-Verstöße")}, ${zahl(m.konsole.length, "Konsolenfehler", "Konsolenfehler")}`;
  if (m.csp.length === 0 && m.konsole.length === 0) return { status: "ok", detail };
  return { status: streng ? "FEHLER" : "WARNUNG", detail: `${detail} — Details in .agent-run.log` };
}
