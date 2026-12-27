import path from "node:path";

import { describe, expect, it } from "vitest";

import { skippedByFile } from "./no-skip-reporter";

const file = (moduleId: string, skipped: number) => ({
  moduleId: path.resolve(moduleId),
  children: { allTests: () => Array.from({ length: skipped }) },
});

describe("Übersprungene Tests im Image-Bau", () => {
  it("nennt nur Dateien mit übersprungenen Tests samt Anzahl", () => {
    expect(skippedByFile([file("a.test.ts", 0), file("b.db.test.ts", 3), file("c.db.test.ts", 1)])).toEqual([
      { file: "b.db.test.ts", count: 3 },
      { file: "c.db.test.ts", count: 1 },
    ]);
  });

  it("ist leer, wenn alles gelaufen ist", () => {
    expect(skippedByFile([file("a.test.ts", 0)])).toEqual([]);
  });
});
