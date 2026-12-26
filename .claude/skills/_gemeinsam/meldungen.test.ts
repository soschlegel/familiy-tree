import { describe, expect, it } from "vitest";
import { bewerteBrowserMeldungen, excerpt, judgeVitest, mainRepoDirtyWarning, ordneBrowserMeldungen, parseVitestSummary, ueberlaufWarnung, umleitungWarnung } from "./meldungen.mjs";

describe("Ausschnitt", () => {
  it("lässt Rauschen und Farbcodes weg", () => {
    expect(excerpt("> app@1.0.0 lint\n\u001b[31mFehler\u001b[0m\n  ✓ ok\nfort\rschritt\n")).toEqual(["Fehler", "schritt"]);
  });
});

describe("Vitest-Auswertung", () => {
  const ok = " Test Files  4 passed (4)\n      Tests  40 passed (40)\n   Start at  10:00:00\n";
  const skip = " Test Files  4 passed | 1 skipped (5)\n      Tests  38 passed | 2 skipped (40)\n";
  const rot = " Test Files  1 failed | 3 passed (4)\n      Tests  1 failed | 39 passed (40)\n";
  it("liest die Zusammenfassung", () => {
    expect(parseVitestSummary(skip)).toEqual({ passed: 38, failed: 0, skipped: 2, todo: 0, total: 40 });
    expect(parseVitestSummary("\u001b[2m      Tests \u001b[22m 3 passed | 1 todo (4)")).toEqual({ passed: 3, failed: 0, skipped: 0, todo: 1, total: 4 });
    expect(parseVitestSummary("nichts")).toBeNull();
  });
  it("bewertet ok, WARNUNG und FEHLER", () => {
    expect(judgeVitest(0, ok)).toEqual({ status: "ok", detail: "40 bestanden, 0 übersprungen" });
    expect(judgeVitest(0, skip)).toEqual({ status: "WARNUNG", detail: "38 bestanden, 2 übersprungen" });
    expect(judgeVitest(1, rot)).toEqual({ status: "FEHLER", detail: "39 bestanden, 1 fehlgeschlagen, 0 übersprungen" });
    expect(judgeVitest(1, "Error: kaputt")).toEqual({ status: "FEHLER", detail: "Exit 1" });
    expect(judgeVitest(0, "")).toEqual({ status: "WARNUNG", detail: "keine Zusammenfassung gefunden" });
  });
});

describe("mainRepoDirtyWarning", () => {
  it("ohne Änderungen (oder nur Bilder von ansehen) keine Warnung", () => {
    expect(mainRepoDirtyWarning("")).toBeNull();
    expect(mainRepoDirtyWarning("\n")).toBeNull();
    expect(mainRepoDirtyWarning("?? .agent-bilder/\n")).toBeNull();
  });
  it("nennt Zahl und Dateien", () => {
    expect(mainRepoDirtyWarning(" M docs/a.md\r\n?? neu.txt\n")).toBe("Hauptrepo hat 2 nicht eingecheckte Änderung(en): docs/a.md, neu.txt");
    // Ausgabe von git() ist getrimmt: erste Zeile ohne führendes Leerzeichen.
    expect(mainRepoDirtyWarning("M a.ts\nMM b.ts\nR  c.ts -> d.ts")).toBe("Hauptrepo hat 3 nicht eingecheckte Änderung(en): a.ts, b.ts, c.ts -> d.ts");
  });
  it("kürzt lange Listen", () => {
    const viele = Array.from({ length: 7 }, (_, i) => ` M d${i}.ts`).join("\n");
    expect(mainRepoDirtyWarning(viele)).toBe("Hauptrepo hat 7 nicht eingecheckte Änderung(en): d0.ts, d1.ts, d2.ts, d3.ts, d4.ts und 2 weitere");
  });
});

describe("ueberlaufWarnung", () => {
  it("nennt nur Breiten, deren Inhalt breiter als das Fenster ist", () => {
    expect(ueberlaufWarnung([{ breite: 390, inhalt: 390 }, { breite: 1440, inhalt: 1440 }])).toBeNull();
    expect(ueberlaufWarnung([{ breite: 390, inhalt: 412 }, { breite: 900, inhalt: 900 }, { breite: 1920, inhalt: 2000 }])).toBe(
      "läuft seitlich über: 390px (Inhalt 412px), 1920px (Inhalt 2000px)",
    );
  });
});

describe("umleitungWarnung", () => {
  it("meldet nur eine andere Seite, nicht Abfrageteil oder Schrägstrich am Ende", () => {
    expect(umleitungWarnung("/suche?q=test", ["/suche", "/suche/"])).toBeNull();
    expect(umleitungWarnung("/", ["/"])).toBeNull();
    expect(umleitungWarnung("/anmelden", ["/", "/"])).toBe("umgeleitet auf / — Bilder zeigen diese Seite");
  });
});

describe("Browser-Meldungen", () => {
  const cspKonsole = "Refused to execute inline script because it violates the following Content Security Policy directive: \"script-src 'self'\"";
  it("trennt CSP-Verstöße von Konsolenfehlern und entfernt Doppelte", () => {
    expect(ordneBrowserMeldungen({ cspEreignisse: ["script-src blockiert inline (x:1)", "script-src blockiert inline (x:1)"], konsole: [cspKonsole, "Fehler A", "Fehler A"] })).toEqual({
      csp: ["script-src blockiert inline (x:1)"],
      konsole: ["Fehler A"],
    });
  });
  it("zählt CSP-Zeilen der Konsole, wenn kein Ereignis kam", () => {
    expect(ordneBrowserMeldungen({ cspEreignisse: [], konsole: [cspKonsole] })).toEqual({ csp: [cspKonsole], konsole: [] });
  });
  it("bewertet ok, WARNUNG und mit --streng FEHLER", () => {
    expect(bewerteBrowserMeldungen({ csp: [], konsole: [] }, false)).toEqual({ status: "ok", detail: "keine CSP-Verstöße, keine Konsolenfehler" });
    expect(bewerteBrowserMeldungen({ csp: ["a"], konsole: ["b", "c"] }, false)).toEqual({
      status: "WARNUNG",
      detail: "1 CSP-Verstoß, 2 Konsolenfehler — Details in .agent-run.log",
    });
    expect(bewerteBrowserMeldungen({ csp: [], konsole: ["b"] }, true).status).toBe("FEHLER");
  });
});
