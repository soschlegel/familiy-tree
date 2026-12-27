import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { plural } from "@/lib/plural";

describe("plural", () => {
  it("wählt Einzahl nur bei genau 1", () => {
    expect(plural(1, "Person", "Personen")).toBe("1 Person");
    expect(plural(0, "Person", "Personen")).toBe("0 Personen");
    expect(plural(3, "Bild ist", "Bilder sind")).toBe("3 Bilder sind");
  });

  it("keine Meldung mit Klammer-Mehrzahl wie „3 Person(en)“", () => {
    const root = path.join(__dirname, "..");
    const hits: string[] = [];
    for (const dir of ["app", "components", "lib"]) {
      for (const file of readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })) {
        if (!/\.tsx?$/.test(file)) continue;
        const lines = readFileSync(path.join(root, dir, file), "utf8").split("\n");
        lines.forEach((line, i) => {
          // Zahl aus einer Einsetzung, dann ein Hauptwort mit Endung in Klammern.
          if (/\}\s+[A-ZÄÖÜ][a-zäöüß]+\((e|n|en|er|s|se|nen|innen)\)/.test(line)) hits.push(`${dir}/${file}:${i + 1}`);
        });
      }
    }
    expect(hits).toEqual([]);
  });
});
