import { describe, expect, it } from "vitest";

import { groupBy } from "@/lib/group-by";

describe("groupBy", () => {
  it("Gruppen nach erster Zeile, darin die Reihenfolge der Liste; ohne Schlüssel fehlt die Zeile", () => {
    const rows = [
      { k: "b", n: 1 },
      { k: "a", n: 2 },
      { k: null, n: 3 },
      { k: "b", n: 4 },
    ];
    expect([...groupBy(rows, (r) => r.k)]).toEqual([
      ["b", [rows[0], rows[3]]],
      ["a", [rows[1]]],
    ]);
  });

  it("mit eigenem Wert je Zeile, auch null", () => {
    const rows = [
      { k: "a", v: null },
      { k: "a", v: "x" },
    ];
    expect([...groupBy(rows, (r) => r.k, (r) => r.v)]).toEqual([["a", [null, "x"]]]);
  });

  it("Zahlen als Schlüssel (auch 0) und leerer Text gelten als Schlüssel", () => {
    expect([...groupBy([0, 1, 2, 3], (n) => n % 2)]).toEqual([
      [0, [0, 2]],
      [1, [1, 3]],
    ]);
    expect([...groupBy(["", "x"], (s) => s).keys()]).toEqual(["", "x"]);
  });

  it("nimmt jede durchlaufbare Menge", () => {
    expect([...groupBy(new Set(["ab", "ac", "b"]), (s) => s[0])]).toEqual([
      ["a", ["ab", "ac"]],
      ["b", ["b"]],
    ]);
  });
});
