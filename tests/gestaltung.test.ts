import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Hält die gemeinsamen Gestaltungsregeln fest (docs/komponenten/
 * oberflaeche-komponenten.md, „Gestaltungssystem“): Aussehen steht in
 * app/globals.css, nicht je Seite.
 */
const root = path.join(__dirname, "..");
const sources = ["app", "components"].flatMap((dir) =>
  readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => ({ file: path.join(dir, f), text: readFileSync(path.join(root, dir, f), "utf8") })),
);
const hits = (pattern: RegExp) => sources.filter((s) => pattern.test(s.text)).map((s) => s.file);

describe("Auswählen", () => {
  it("Kästchen, Auswahlpunkte und Regler bekommen ihre Farbe nur aus globals.css", () => {
    expect(hits(/[\s"`]accent-(?:\[|(?:accent|brass|amber|rose|sky|stone|emerald|orange)-\d)/)).toEqual([]);
  });

  it("„ausgewählt“ ist nirgends von Hand gezeichnet", () => {
    // Früher: Schatten per style-Attribut bzw. Hauptknopf als Filter.
    expect(hits(/boxShadow: "inset/)).toEqual([]);
    expect(hits(/\? "btn-primary btn-sm" : "btn-secondary btn-sm"/)).toEqual([]);
  });
});

describe("Textlinks und Hilfe-Kreis", () => {
  it("Links bekommen ihr Aussehen nur über .link, .link-title und .btn-link", () => {
    expect(hits(/className="[^"]*(?<![-:])\bunderline\b(?!-offset)/)).toEqual([]);
    expect(hits(/text-accent-700[^"`]*hover:underline/)).toEqual([]);
  });

  it("der Hilfe-Kreis bekommt an keiner Stelle eigene Abstände", () => {
    for (const s of sources) {
      for (const tag of s.text.match(/<HelpLink [^>]*\bcompact\b[^>]*>/g) ?? []) {
        expect(tag, s.file).not.toMatch(/className="[^"]*\b(ml|mr|mx|mt|align|h|w)-/);
      }
    }
  });
});
