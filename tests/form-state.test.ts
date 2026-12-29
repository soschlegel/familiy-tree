/**
 * Gemeinsame Regeln der Bearbeitungsformulare (lib/form-state.ts) an einem
 * kleinen Formular, dessen Auswahl „kind“ das Feld „end“ ein- und ausblendet.
 */
import { describe, expect, it } from "vitest";

import { formRules } from "@/lib/form-state";

type V = { kind: "open" | "closed"; place: string; end: string; endAsPhrase?: boolean; endPhrase?: string | null; flag: boolean };
const RULES = formRules<V, "kind" | "place" | "end" | "flag">({
  labels: { kind: "Art", place: "Ort", end: "Ende", flag: "Häkchen" },
  dates: ["end"],
  show: { kind: (v) => (v.kind === "open" ? "offen" : "beendet") },
  hidden: (v, f) => f === "end" && v.kind === "open",
});
const CLOSED: V = { kind: "closed", place: "Musterdorf", end: "1850", endAsPhrase: false, endPhrase: "Ostern 1850", flag: false };
const OPEN: V = { ...CLOSED, kind: "open" };

describe("Formularregeln", () => {
  it("nur Geändertes; andere Schreibweise ist keine Änderung", () => {
    expect(RULES.changed(CLOSED, { ...CLOSED, place: " Musterdorf ", end: " 1850" })).toEqual([]);
    expect(RULES.changed(CLOSED, { ...CLOSED, place: "", flag: true })).toEqual(["place", "flag"]);
    expect(RULES.payload({ ...CLOSED, place: " ", flag: true }, ["place", "flag"])).toEqual({ place: null, flag: true });
  });

  it("ausblenden leert ein Feld, das zu sehen war — nie eines, das der Benutzer nicht sah", () => {
    const mine = { ...CLOSED, kind: "open" as const };
    expect(RULES.changed(CLOSED, mine)).toEqual(["kind", "end"]);
    expect(RULES.payload(mine, ["kind", "end"])).toEqual({ kind: "open", end: null, endPhrase: null });
    expect(RULES.changed(OPEN, { ...OPEN, place: "Altdorf" })).toEqual(["place"]);
    // Einblenden zeigt den gespeicherten Wert, das ist keine Änderung.
    expect(RULES.changed(OPEN, { ...OPEN, kind: "closed" })).toEqual(["kind"]);
  });

  it("übertragen: unter einem nur ausgeblendeten Feld liegt der heutige Wert, Eingegebenes bleibt", () => {
    const current = { ...CLOSED, end: "1860", endPhrase: null, place: "Neudorf" };
    expect(RULES.rebase(CLOSED, { ...CLOSED, kind: "open" }, current)).toMatchObject({ kind: "open", end: "1860", place: "Neudorf" });
    expect(RULES.rebase(CLOSED, { ...CLOSED, end: "1855" }, current)).toMatchObject({ end: "1855", endPhrase: null });
    expect(RULES.effective({ ...CLOSED, kind: "open" }).end).toBe("");
  });

  it("Vergleichswert: Datum samt Wortlaut ist ein Feld; Anzeige", () => {
    expect(RULES.key(CLOSED, "end")).not.toBe(RULES.key({ ...CLOSED, endPhrase: null }, "end"));
    expect(RULES.key(CLOSED, "place")).toBe(RULES.key({ ...CLOSED, place: "Musterdorf\r\n" }, "place"));
    expect(RULES.text(CLOSED, "end", true)).toBe("1850 („Ostern 1850“)");
    expect(RULES.text(CLOSED, "kind")).toBe("beendet");
  });
});
