import { describe, expect, it } from "vitest";

import { dateTerm, foundByName, pickerTerms, searchWords } from "@/lib/picker";

const range = (word: string) => {
  const t = dateTerm(word);
  return t && [t.from.toISOString().slice(0, 10), t.to.toISOString().slice(0, 10), t.needs];
};

describe("Auswahlfelder: Suchtext", () => {
  it("zerlegt in höchstens acht Wörter", () => {
    expect(searchWords("  Anna   Becker ")).toEqual(["Anna", "Becker"]);
    expect(searchWords("")).toEqual([]);
    expect(searchWords(null)).toEqual([]);
    expect(searchWords("a b c d e f g h i j")).toHaveLength(8);
  });

  it("liest Jahr, angefangenes Jahr, Monat und Tag", () => {
    expect(range("1850")).toEqual(["1850-01-01", "1851-01-01", "YEAR"]);
    expect(range("185")).toEqual(["1850-01-01", "1860-01-01", "YEAR"]);
    expect(range("18")).toEqual(["1800-01-01", "1900-01-01", "YEAR"]);
    expect(range("03.1850")).toEqual(["1850-03-01", "1850-04-01", "MONTH"]);
    expect(range("12.1850")).toEqual(["1850-12-01", "1851-01-01", "MONTH"]);
    expect(range("31.12.1850")).toEqual(["1850-12-31", "1851-01-01", "DAY"]);
  });

  it("alles andere ist kein Datum", () => {
    for (const w of ["Anna", "1", "0850", "09", "13.1850", "31.02.1850", "12.03.18", "18505", "1850er"]) expect(range(w), w).toBeNull();
  });

  it("lässt Zusätze nur vor einem Datum weg", () => {
    expect(pickerTerms("Anna um 1850").map((t) => t.text)).toEqual(["Anna", "1850"]);
    expect(pickerTerms("Anna * 1850").map((t) => t.text)).toEqual(["Anna", "1850"]);
    expect(pickerTerms("*1850")[0].date?.needs).toBe("YEAR");
    expect(pickerTerms("um").map((t) => t.text)).toEqual(["um"]);
  });
});

describe("Auswahlfelder: über welchen Namen gefunden", () => {
  const p = {
    givenName: "Anna",
    familyName: "Becker",
    birthName: "Vogt",
    nickname: "Änne",
    names: [{ givenName: null, familyName: "Beckmann", nickname: null }],
  };
  const by = (q: string) => foundByName(p, pickerTerms(q));

  it("schweigt, wenn der angezeigte Name oder das Datum passt", () => {
    expect(by("")).toBeNull();
    expect(by("anna beck")).toBeNull();
    expect(by("Anna 1850")).toBeNull();
  });

  it("nennt Geburts-, Ruf- und weiteren Namen", () => {
    expect(by("Anna vogt")).toBe("geb. Vogt");
    expect(by("änne")).toBe("genannt Änne");
    expect(by("beckmann")).toBe("auch Beckmann");
  });
});
