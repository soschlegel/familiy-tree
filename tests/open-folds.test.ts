import { describe, expect, it } from "vitest";

import { openFoldsCookie, openFoldsFromCookies, parseOpenFolds } from "@/lib/open-folds";

describe("Seite „Daten“: gemerkte Aufklappbereiche", () => {
  it("ohne oder mit unbekanntem Wert ist alles zu", () => {
    expect(parseOpenFolds(undefined)).toEqual([]);
    expect(parseOpenFolds("")).toEqual([]);
    expect(parseOpenFolds("frueher.<script>")).toEqual([]);
  });

  it("liest zurück, was es schreibt, und findet das eigene Cookie zwischen anderen", () => {
    const line = openFoldsCookie(["backup-import", "import-raw"]);
    expect(line).toMatch(/^daten-offen=import-raw\.backup-import; path=\/admin\/data; max-age=31536000; samesite=lax$/);
    expect(openFoldsFromCookies(`zeitgeschichte=0; ${line.split("; ")[0]}; tree-bezug=x`)).toEqual(["import-raw", "backup-import"]);
    expect(openFoldsFromCookies("nicht-daten-offen=import-raw")).toEqual([]);
  });

  it("ist nichts mehr offen, wird das Cookie gelöscht", () => {
    expect(openFoldsCookie([])).toContain("max-age=0");
  });
});
