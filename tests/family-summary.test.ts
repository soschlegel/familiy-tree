import { describe, expect, it } from "vitest";

import { familySummary } from "@/lib/family-summary";

describe("familySummary", () => {
  it("nennt Eltern, Geschwister, Partner und Kinder in dieser Reihenfolge", () => {
    expect(familySummary({ parents: 2, siblings: 3, partners: 2, children: 4 })).toBe("2 Eltern · 3 Geschwister · 2 Partner · 4 Kinder");
  });

  it("beugt die Einzahl und lässt leere Gruppen weg", () => {
    expect(familySummary({ parents: 1, siblings: 0, partners: 0, children: 1 })).toBe("1 Elternteil · 1 Kind");
  });

  it("ist ohne Verwandte leer", () => {
    expect(familySummary({ parents: 0, siblings: 0, partners: 0, children: 0 })).toBe("");
  });
});
