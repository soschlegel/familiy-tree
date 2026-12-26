import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ersetzePlatzhalter, pruefeKonfiguration, serverUmgebung } from "./konfiguration.mjs";
import { testKonfig } from "./testkonfig.mjs";

const HIER = path.dirname(fileURLToPath(import.meta.url));

/** Fehlerliste zu einer veränderten Testkonfiguration. */
function fehler(aendern: (k: Record<string, unknown>) => void): string[] {
  const k = structuredClone(testKonfig()) as unknown as Record<string, unknown>;
  aendern(k);
  const r = pruefeKonfiguration(k);
  return r.ok ? [] : r.fehler;
}

describe("pruefeKonfiguration", () => {
  it("nimmt eine vollständige Konfiguration", () => {
    expect(pruefeKonfiguration(testKonfig())).toEqual({ ok: true, konfig: testKonfig() });
  });
  it("lehnt Nicht-Objekte ab", () => {
    expect(pruefeKonfiguration(null)).toEqual({ ok: false, fehler: ["projekt.json: muss ein Objekt sein"] });
    expect(pruefeKonfiguration([]).ok).toBe(false);
  });
  it("meldet fehlende und unbekannte Felder", () => {
    expect(fehler((k) => delete k.praefix)).toContain('projekt.json: Feld "praefix" fehlt');
    expect(fehler((k) => (k.prefix = "x"))).toContain('projekt.json: unbekanntes Feld "prefix"');
    expect(fehler((k) => delete (k.ports as Record<string, unknown>).variablen)).toContain('ports: Feld "variablen" fehlt');
  });
  it("prüft Werte", () => {
    expect(fehler((k) => (k.praefix = "Immo-1"))).toEqual([expect.stringMatching(/^praefix: "Immo-1" passt nicht/)]);
    expect(fehler((k) => (k.integrationsbranch = "paket/x"))).toHaveLength(1);
    expect(fehler((k) => (k.worktreeOrdner = "{repo}"))).toHaveLength(1);
    expect(fehler((k) => (k.worktreeOrdner = "../{paket}"))).toHaveLength(1);
    expect(fehler((k) => (k.worktreeOrdner = "{repo}-{name}-{paket}"))).toEqual(["worktreeOrdner: nur {repo} und {paket} erlaubt, nicht {name}"]);
    expect(fehler((k) => ((k.ports as Record<string, unknown>).erster = 80))).toHaveLength(1);
    expect(fehler((k) => ((k.ports as Record<string, unknown>).erster = 5000))).toEqual(["ports: erster muss kleiner als bis sein"]);
    expect(fehler((k) => ((k.datenbank as Record<string, unknown>).suffixe = []))).toHaveLength(1);
    expect(fehler((k) => ((k.datenbank as Record<string, unknown>).suffixe = ["dev", "dev"]))).toHaveLength(1);
    expect(fehler((k) => ((k.geschuetzt as Record<string, unknown>).namensteile = ["ab"]))).toHaveLength(1);
  });
  it("prüft Platzhalter und Variablennamen", () => {
    expect(fehler((k) => ((k.env as Record<string, unknown>).X = "{unbekannt}"))).toEqual(["env.X: unbekannter Platzhalter {unbekannt}"]);
    expect(fehler((k) => ((k.env as Record<string, unknown>)["1X"] = "a"))).toEqual(['env: ungültiger Variablenname "1X"']);
    expect(fehler((k) => ((k.env as Record<string, unknown>).X = "{port+200}{datenbank:}{datenbankUrl:e2e}{paket}{worktree}"))).toEqual([]);
  });
  it("prüft Schritte", () => {
    const pr = (k: Record<string, unknown>) => k.pruefen as { schritte: unknown[] };
    expect(fehler((k) => pr(k).schritte.push({ name: "x" }))).toEqual(['pruefen.schritte[2]: braucht genau eines von "node" oder "npm"']);
    expect(fehler((k) => pr(k).schritte.push({ name: "x", node: ["../x.js"] }))).toHaveLength(1);
    expect(fehler((k) => pr(k).schritte.push({ name: "x", node: [] }))).toHaveLength(1);
    expect(fehler((k) => pr(k).schritte.push({ name: "x", npm: ["test"], vitest: true }))).toEqual(['pruefen.schritte: höchstens ein Schritt mit "vitest": true']);
    expect(fehler((k) => pr(k).schritte.push({ name: "x", npm: ["test"], wichtig: true }))).toEqual(['pruefen.schritte[2]: unbekanntes Feld "wichtig"']);
    expect(fehler((k) => (pr(k).schritte = []))).toHaveLength(1);
  });
  it("prüft ansehen", () => {
    const an = (k: Record<string, unknown>) => (k.ansehen as { anmeldung: Record<string, unknown> }).anmeldung;
    expect(fehler((k) => (an(k).feld = { beschriftung: "E-Mail", wertAusEnv: "ADMIN_EMAIL" }))).toEqual([]);
    expect(fehler((k) => (an(k).feld = { beschriftung: "E-Mail", wert: "admin@example.com" }))).toEqual([]);
    const genauEines = ['ansehen.anmeldung.feld: braucht genau eines von "wert" oder "wertAusEnv"'];
    expect(fehler((k) => (an(k).feld = { beschriftung: "E-Mail" }))).toEqual(genauEines);
    expect(fehler((k) => (an(k).feld = { beschriftung: "E-Mail", wert: "a", wertAusEnv: "B" }))).toEqual(genauEines);
    expect(fehler((k) => (an(k).feld = { wert: "a" }))).toEqual(['ansehen.anmeldung.feld: Feld "beschriftung" fehlt']);
    expect(fehler((k) => (an(k).seite = "anmelden"))).toHaveLength(1);
    expect(fehler((k) => ((k.ansehen as Record<string, unknown>).server = { npm: ["run", "dev"], node: ["x.js"] }))).toHaveLength(1);
  });
  it("prüft ansehen.breiten (optional)", () => {
    const setze = (wert: unknown) => (k: Record<string, unknown>) => ((k.ansehen as Record<string, unknown>).breiten = wert);
    expect(fehler((k) => delete (k.ansehen as Record<string, unknown>).breiten)).toEqual([]);
    expect(fehler(setze([390, 2560]))).toEqual([]);
    expect(fehler(setze([]))).toHaveLength(1);
    expect(fehler(setze([390, 390]))).toEqual(["ansehen.breiten: doppelte Einträge"]);
    expect(fehler(setze([390.5]))).toHaveLength(1);
    expect(fehler(setze(["390"]))).toHaveLength(1);
    expect(fehler(setze([100]))).toHaveLength(1);
    expect(fehler(setze(390))).toEqual(["ansehen.breiten: muss eine Liste sein"]);
  });
  it("prüft ansehen.anmeldungen (optional, für --als)", () => {
    const setze = (wert: unknown) => (k: Record<string, unknown>) => ((k.ansehen as Record<string, unknown>).anmeldungen = wert);
    const mieter = {
      seite: "/anmelden",
      knopf: "Anmelden",
      felder: [
        { beschriftung: "E-Mail", wert: "m@example.com" },
        { beschriftung: "Passwort", wertAusEnv: "MIETER_PASSWORT" },
      ],
      vorbereitung: { node: ["scripts/konto.mjs", "m@example.com"] },
      hinweis: "nur Entwicklung",
    };
    expect(fehler(setze({ mieter }))).toEqual([]);
    expect(fehler(setze({ mieter: { seite: "/anmelden", knopf: "Anmelden" } }))).toEqual([]);
    expect(fehler(setze({}))).toEqual([]);
    expect(fehler(setze({ Mieter: mieter }))).toEqual([expect.stringMatching(/^ansehen\.anmeldungen: ungültiger Name "Mieter"/)]);
    expect(fehler(setze({ mieter: { ...mieter, knopf: undefined } }))).toEqual(['ansehen.anmeldungen.mieter.knopf: muss Text sein']);
    expect(fehler(setze({ mieter: { ...mieter, seite: "anmelden" } }))).toHaveLength(1);
    expect(fehler(setze({ mieter: { ...mieter, extra: 1 } }))).toEqual(['ansehen.anmeldungen.mieter: unbekanntes Feld "extra"']);
    expect(fehler(setze({ mieter: { ...mieter, felder: [] } }))).toEqual(["ansehen.anmeldungen.mieter.felder: braucht mindestens 1 Eintrag/Einträge"]);
    expect(fehler(setze({ mieter: { ...mieter, felder: [{ beschriftung: "E-Mail" }] } }))).toEqual([
      'ansehen.anmeldungen.mieter.felder[0]: braucht genau eines von "wert" oder "wertAusEnv"',
    ]);
    expect(fehler(setze({ mieter: { ...mieter, felder: [{ beschriftung: "E-Mail", wert: "a", wertAusEnv: "B" }] } }))).toHaveLength(1);
    expect(fehler(setze({ mieter: { ...mieter, felder: [{ beschriftung: "E-Mail", wertAusEnv: "1B" }] } }))).toHaveLength(1);
    expect(fehler(setze({ mieter: { ...mieter, vorbereitung: { node: ["../x.mjs"] } } }))).toHaveLength(1);
    expect(fehler(setze({ mieter: { ...mieter, vorbereitung: {} } }))).toEqual(['ansehen.anmeldungen.mieter.vorbereitung: braucht genau eines von "node" oder "npm"']);
    expect(fehler(setze([]))).toEqual(["ansehen.anmeldungen: muss ein Objekt sein"]);
  });
});

describe("ersetzePlatzhalter", () => {
  it("ersetzt alle bekannten Platzhalter", () => {
    const werte = { port: 3010, paket: "p", worktree: "C:/w", datenbank: (s: string) => `db_${s}`, datenbankUrl: (s: string) => `pg://h/db_${s}` };
    expect(ersetzePlatzhalter("{port} {port+200} {paket} {worktree} {datenbank:e2e} {datenbankUrl:dev}", werte)).toBe("3010 3210 p C:/w db_e2e pg://h/db_dev");
  });
  it("meldet Platzhalter ohne Wert", () => {
    expect(() => ersetzePlatzhalter("{port}", {})).toThrow("{port}");
  });
});

describe("serverUmgebung", () => {
  it("ersetzt nur {port} und {port+N}", () => {
    expect(serverUmgebung({ APP_PORT: "{port}", WS: "ws://localhost:{port+200}", JSON: '{"a":1}', X: "{paket}" }, 3010)).toEqual({
      APP_PORT: "3010",
      WS: "ws://localhost:3210",
      JSON: '{"a":1}',
      X: "{paket}",
    });
  });
});

describe("projekt.json des Projekts", () => {
  // Im Projekt: .claude/skills/projekt.json; in der Skills-Vorlage selbst: projekt.beispiel.json.
  const kandidaten = [path.join(HIER, "..", "projekt.json"), path.join(HIER, "..", "..", "projekt.beispiel.json")];
  it("ist gültig", () => {
    const datei = kandidaten.find((d) => existsSync(d));
    expect(datei, `weder ${kandidaten.join(" noch ")} gefunden`).toBeDefined();
    const r = pruefeKonfiguration(JSON.parse(readFileSync(datei as string, "utf8")));
    expect(r.ok ? [] : r.fehler).toEqual([]);
  });
});
