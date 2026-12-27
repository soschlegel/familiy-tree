/**
 * Dublettenerkennung (lib/duplicates.ts) — ohne Datenbank, erfundene Namen.
 */
import { describe, expect, it } from "vitest";

import { toFuzzyDate } from "@/lib/dates";
import { findDuplicatePairs, lineageFromParents, lineageOf, reasonTexts, scoreDuplicate, type DupPerson } from "@/lib/duplicates";

import { expectTiming } from "./timing";

const d = (iso: string, precision: "DAY" | "MONTH" | "YEAR" = "DAY", qualifier = "EXACT") => toFuzzyDate(iso, precision, qualifier)!;

let n = 0;
function p(x: Partial<DupPerson>): DupPerson {
  return {
    id: `p${String(++n).padStart(5, "0")}`,
    givenName: "Anna",
    familyName: "Kelvaro",
    birthName: null,
    gender: "FEMALE",
    birth: null,
    death: null,
    birthPlace: null,
    variants: [],
    parents: [],
    partners: [],
    children: [],
    parentNames: [],
    partnerNames: [],
    trees: [],
    ...x,
  };
}

describe("scoreDuplicate", () => {
  it("Ehename/Geburtsname mit gleichen genauen Daten: sicher, aus verschiedenen Bäumen", () => {
    const a = p({ familyName: "Wendtner", birthName: "Kelvaro", birth: d("1801-04-02"), death: d("1870-01-05"), trees: ["A"] });
    const b = p({ familyName: "Kelvaro", birth: d("1801-04-02"), death: d("1870-01-05"), trees: ["B"] });
    const s = scoreDuplicate(a, b)!;
    expect(s.confidence).toBe("high");
    expect(s.crossTree).toBe(true);
    expect(reasonTexts(s.reasons).join(" ")).toContain("Geburtsname");
    expect(s.reasons).toContainEqual({ code: "CROSS_IMPORT", text: "aus verschiedenen Importen" });
  });

  it("Name über eine Namensvariante", () => {
    const a = p({ familyName: "Wendtner", variants: [{ givenName: "Anna", familyName: "Kelvaro" }], birth: d("1801-04-02") });
    const b = p({ familyName: "Kelvaro", birth: d("1801-04-02") });
    expect(reasonTexts(scoreDuplicate(a, b)!.reasons).join(" ")).toContain("Namensvariante");
  });

  it("ungenau und genau vereinbar: Kandidat, aber nicht sicher", () => {
    const s = scoreDuplicate(p({ birth: d("1760-01-01", "YEAR", "ABOUT") }), p({ birth: d("1760-03-12") }))!;
    expect(reasonTexts(s.reasons).join(" ")).toContain("passt zu");
    expect(s.confidence).not.toBe("high");
  });

  it("Vater und Sohn gleichen Namens (verbunden): nie", () => {
    const father = p({ givenName: "Johann", gender: "MALE", birth: d("1800-01-01", "YEAR") });
    const son = p({ givenName: "Johann", gender: "MALE", birth: d("1801-01-01", "YEAR"), parents: [father.id] });
    father.children = [son.id];
    expect(scoreDuplicate(father, son)).toBeNull();
  });

  it("gleichnamige Geschwister (Name nach frühem Tod neu vergeben): kein Kandidat", () => {
    const first = p({ givenName: "Maria", birth: d("1830-02-01"), death: d("1830-05-01"), parents: ["vater", "mutter"] });
    const second = p({ givenName: "Maria", birth: d("1834-07-01"), parents: ["vater", "mutter"] });
    expect(scoreDuplicate(first, second)).toBeNull();
  });

  it("Zwillinge: verschiedene Vornamen → kein Kandidat; gleicher Name mit verschiedenem Tod → Widerspruch, unklar", () => {
    expect(scoreDuplicate(p({ givenName: "Paul", gender: "MALE", birth: d("1900-01-01") }), p({ givenName: "Peter", gender: "MALE", birth: d("1900-01-01") }))).toBeNull();
    const s = scoreDuplicate(
      p({ givenName: "Paul", gender: "MALE", birth: d("1900-01-01"), death: d("1901-01-01") }),
      p({ givenName: "Paul", gender: "MALE", birth: d("1900-01-01"), death: d("1980-01-01") }),
    )!;
    expect(s.conflicts.length).toBeGreaterThan(0);
    expect(s.confidence).toBe("low");
  });

  it("Dublette innerhalb eines Baums: dieselben eingetragenen Eltern, kein Tod → sicher", () => {
    const s = scoreDuplicate(
      p({ familyName: "Wendtner", birthName: "Kelvaro", birth: d("1801-04-02"), parents: ["karl"] }),
      p({ birth: d("1801-04-02"), parents: ["karl"] }),
    )!;
    expect(s.confidence).toBe("high");
  });

  it("verschiedene Elternpaare: Widerspruch, nie sicher", () => {
    const s = scoreDuplicate(
      p({ birth: d("1801-04-02"), death: d("1870-01-05"), parentNames: ["karl kelvaro", "liese kelvaro"] }),
      p({ birth: d("1801-04-02"), death: d("1870-01-05"), parentNames: ["oto mustermann", "olga mustermann"] }),
    )!;
    expect(s.conflicts).toContain("verschiedene Eltern");
    expect(s.confidence).not.toBe("high");
  });

  it("ohne Tod und ohne Verwandte: höchstens wahrscheinlich", () => {
    expect(scoreDuplicate(p({ birth: d("1801-04-02") }), p({ birth: d("1801-04-02") }))!.confidence).toBe("medium");
  });

  it("verschiedenes Geschlecht, ganz anderer Nachname: kein Kandidat", () => {
    expect(scoreDuplicate(p({ gender: "MALE" }), p({ gender: "FEMALE" }))).toBeNull();
    expect(scoreDuplicate(p({ familyName: "Kelvaro" }), p({ familyName: "Zubitan" }))).toBeNull();
  });
});

describe("findDuplicatePairs", () => {
  it("bleibt schnell bei einigen tausend Personen (Blöcke nach Vornamen)", () => {
    const given = ["Johann", "Anna", "Maria", "Georg", "Elisabeth", "Heinrich", "Katharina", "Peter", "Margarete", "Friedrich"];
    const family = ["Kelvaro", "Wendtner", "Zubitan", "Mortes", "Lavinsk", "Pemura", "Toskal", "Rivane", "Bolden", "Sartek"];
    const people: DupPerson[] = [];
    for (let i = 0; i < 4000; i++) {
      people.push(
        p({
          givenName: given[i % given.length],
          familyName: family[Math.floor(i / given.length) % family.length],
          gender: i % 2 ? "MALE" : "FEMALE",
          birth: d(`${1700 + (i % 250)}-0${1 + (i % 9)}-1${i % 10}`),
        }),
      );
    }
    const t0 = performance.now();
    findDuplicatePairs(people);
    expectTiming("4000 Personen", performance.now() - t0, 3000);
  });

  it("sortiert sicher zuerst; filtert über include", () => {
    const a = p({ birth: d("1801-04-02"), death: d("1870-01-05") });
    const b = p({ birth: d("1801-04-02"), death: d("1870-01-05") });
    const c = p({ birth: d("1802-01-01", "YEAR") });
    const pairs = findDuplicatePairs([c, a, b]);
    expect(pairs[0]).toMatchObject({ confidence: "high", a: a.id, b: b.id });
    expect(findDuplicatePairs([a, b], { include: () => false })).toEqual([]);
  });
});

describe("Vorfahren und Nachkommen (lineage)", () => {
  /** Kette top → … → bottom über `depth` Zwischengenerationen; Namen wie im echten Fall: Urgroßvater ohne Daten. */
  function chain(depth: number) {
    const top = p({ givenName: "Ortwin", familyName: "Quellmar", gender: "MALE" });
    const people = [top];
    let prev = top;
    for (let i = 0; i < depth; i++) {
      const mid = p({ givenName: `Zwischen${i}`, familyName: "Quellmar", gender: "MALE", parents: [prev.id] });
      prev.children.push(mid.id);
      people.push(mid);
      prev = mid;
    }
    const bottom = p({ givenName: "Ortwin", familyName: "Quellmar", gender: "MALE", birth: d("1746-03-01"), parents: [prev.id] });
    prev.children.push(bottom.id);
    people.push(bottom);
    return { top, bottom, people };
  }

  it("ohne Abstammungsprüfung wäre der Urgroßvater ein „unklar“-Kandidat seines Urenkels", () => {
    const { top, bottom } = chain(2);
    expect(scoreDuplicate(top, bottom)?.confidence).toBe("low");
  });

  for (const depth of [1, 2, 5]) {
    it(`findDuplicatePairs schließt Vorfahre/Nachkomme über ${depth + 1} Generationen aus — in beiden Richtungen`, () => {
      const { top, bottom, people } = chain(depth);
      const stranger = p({ givenName: "Ortwin", familyName: "Quellmar", gender: "MALE" });
      const pairs = findDuplicatePairs([...people, stranger]);
      const has = (x: DupPerson, y: DupPerson) => pairs.some((q) => (q.a === x.id && q.b === y.id) || (q.a === y.id && q.b === x.id));
      expect(has(top, bottom)).toBe(false);
      expect(has(top, stranger)).toBe(true);
      expect(has(bottom, stranger)).toBe(true);
      const lineage = lineageOf(people);
      expect(lineage(top.id, bottom.id)).toBe(true);
      expect(lineage(bottom.id, top.id)).toBe(true);
      expect(lineage(top.id, stranger.id)).toBe(false);
      expect(scoreDuplicate(top, bottom, { lineage })).toBeNull();
    });
  }

  it("die Kette läuft nur über übergebene (sichtbare) Personen", () => {
    const { top, bottom, people } = chain(2);
    // Mittlere Generation fehlt (für den Benutzer unsichtbar): keine Aussage über die Abstammung.
    const visible = people.filter((x) => x === top || x === bottom || x.givenName === "Zwischen1");
    expect(lineageOf(visible)(top.id, bottom.id)).toBe(false);
    const pairs = findDuplicatePairs(visible);
    expect(pairs.some((q) => [q.a, q.b].includes(top.id) && [q.a, q.b].includes(bottom.id))).toBe(true);
  });

  it("verträgt Kreise in fehlerhaften Daten", () => {
    const parents = new Map([
      ["x", ["y"]],
      ["y", ["z"]],
      ["z", ["x"]],
    ]);
    const lineage = lineageFromParents((id) => parents.get(id));
    expect(lineage("x", "z")).toBe(true);
    expect(lineage("x", "q")).toBe(false);
  });

  it("Geschwister, Cousins und Partner sind keine Vorfahren (bleiben Kandidaten, wenn sonst passend)", () => {
    const parent = p({ givenName: "Konrad", familyName: "Quellmar", gender: "MALE" });
    const a = p({ givenName: "Ortwin", familyName: "Quellmar", gender: "MALE", birth: d("1800-01-01"), parents: [parent.id] });
    const b = p({ givenName: "Ortwin", familyName: "Quellmar", gender: "MALE", birth: d("1800-01-01"), parents: [parent.id] });
    parent.children.push(a.id, b.id);
    expect(lineageOf([parent, a, b])(a.id, b.id)).toBe(false);
    expect(findDuplicatePairs([parent, a, b]).some((q) => [q.a, q.b].includes(a.id) && [q.a, q.b].includes(b.id))).toBe(true);
  });
});
