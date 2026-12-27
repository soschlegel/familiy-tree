import { describe, expect, it } from "vitest";

import { openFoldsCookie, openFoldsFromCookies, openFoldsValue, parseOpenFolds } from "@/lib/open-folds";

describe("Seite „Daten“: gemerkte Aufklappbereiche", () => {
  it("ohne oder mit unbekanntem Wert ist alles zu", () => {
    expect(parseOpenFolds(undefined, "u1")).toEqual([]);
    expect(parseOpenFolds("", "u1")).toEqual([]);
    expect(parseOpenFolds("frueher.<script>", "u1")).toEqual([]);
    // Wert aus der Fassung ohne Personenbezug: gilt für niemanden.
    expect(parseOpenFolds("import-raw.backup-import", "u1")).toEqual([]);
  });

  it("liest zurück, was es schreibt, und findet das eigene Cookie zwischen anderen", () => {
    const line = openFoldsCookie(["backup-import", "import-raw"], "u1");
    expect(line).toMatch(/^daten-offen=u1~import-raw\.backup-import; path=\/admin\/data; max-age=31536000; samesite=lax$/);
    const cookies = `zeitgeschichte=0; ${line.split("; ")[0]}; tree-bezug=x`;
    expect(openFoldsFromCookies(cookies, "u1")).toEqual(["import-raw", "backup-import"]);
    expect(openFoldsFromCookies("nicht-daten-offen=u1~import-raw", "u1")).toEqual([]);
  });

  it("gilt je Person: eine andere findet alles zu, und der Stand der ersten bleibt", () => {
    const first = openFoldsValue(openFoldsCookie(["import-raw"], "u1").split("; ")[0]);
    expect(parseOpenFolds(first, "u2")).toEqual([]);
    const both = openFoldsValue(openFoldsCookie(["duplicate-cleanup"], "u2", first).split("; ")[0]);
    expect(parseOpenFolds(both, "u1")).toEqual(["import-raw"]);
    expect(parseOpenFolds(both, "u2")).toEqual(["duplicate-cleanup"]);
    // Klappt die zweite alles zu, bleibt nur die erste.
    const again = openFoldsValue(openFoldsCookie([], "u2", both).split("; ")[0]);
    expect(again).toBe("u1~import-raw");
  });

  it("merkt sich höchstens fünf Personen, die zuletzt aktive zuerst", () => {
    let value = "";
    for (const user of ["a", "b", "c", "d", "e", "f"]) value = openFoldsValue(openFoldsCookie(["import-raw"], user, value).split("; ")[0]);
    expect(value.split("|").map((p) => p.split("~")[0])).toEqual(["f", "e", "d", "c", "b"]);
  });

  it("ist bei niemandem mehr etwas offen, wird das Cookie gelöscht", () => {
    expect(openFoldsCookie([], "u1")).toContain("max-age=0");
  });
});
