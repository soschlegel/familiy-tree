/**
 * Suche über die Freitexte — reine Bausteine ohne Datenbank (lib/search/):
 * Vergleichsform mit Umlauten, Suchwörter und tsquery, Ausschnitt mit
 * Hervorhebung, Reciprocal Rank Fusion, Zerlegung, Speicherform der Vektoren,
 * Ähnlichkeitsschwelle aus der Umgebung.
 */
import { describe, expect, it } from "vitest";

import { fold, makeSnippet, matchRanges, parseQuery, queryTokens, toTsQuery } from "@/lib/search/text";
import { reciprocalRankFusion } from "@/lib/search/rrf";
import { passageText, splitText } from "@/lib/search/chunk";
import { bytesToVector, dot, EMBEDDING_DIMENSIONS, embeddingsEnabled, vectorToBytes } from "@/lib/search/embedder";
import { minSimilarity, personLabel } from "@/lib/search/search";
import { autoIndexEnabled } from "@/lib/search/schedule";
import { buildDocument } from "@/lib/search/documents";

import { expectTiming } from "./timing";

describe("Vergleichsform (fold)", () => {
  it("schreibt Umlaute und ß aus, entfernt Akzente, klein", () => {
    expect(fold("Müller")).toBe("mueller");
    expect(fold("STRAẞE Straße")).toBe("strasse strasse");
    expect(fold("Ölmühle Übersee")).toBe("oelmuehle uebersee");
    expect(fold("Café Ñandú")).toBe("cafe nandu");
  });
});

describe("Suchwörter und tsquery", () => {
  it("faltet, entfernt Füllwörter und Doppelte", () => {
    expect(queryTokens("Wer ist nach Amerika ausgewandert?")).toEqual(["amerika", "ausgewandert"]);
    expect(queryTokens("Müller müller Mueller")).toEqual(["mueller"]);
    expect(queryTokens("für über")).toEqual([]);
  });
  it("ODER-Verknüpfung, Präfix ab 4 Zeichen, keine Operatoren einschleusbar", () => {
    expect(toTsQuery(["hof", "schmied"])).toBe("hof | schmied:*");
    expect(toTsQuery([])).toBeNull();
    expect(queryTokens("a & b | !c:* <-> (d)")).toEqual([]);
    expect(toTsQuery(queryTokens("Bauer & !Knecht"))).toBe("bauer:* | knecht:*");
  });
});

describe("Ausschnitt mit Hervorhebung", () => {
  it("markiert ganze Wörter, die ein Suchwort treffen — auch über Umlaute", () => {
    const s = makeSnippet("Der Müllermeister baute die Mühle neu.", queryTokens("Mueller muehle"));
    expect(s.parts.filter((p) => p.mark).map((p) => p.text)).toEqual(["Müllermeister", "Mühle"]);
    expect(s.text).toBe("Der Müllermeister baute die Mühle neu.");
  });
  it("kurze Wörter nur als ganzes Wort", () => {
    expect(matchRanges("Hof Hofgut", ["hof"]).length).toBe(1);
  });
  it("langer Text: Ausschnitt um die erste Fundstelle mit Auslassungszeichen", () => {
    const text = `${"Lorem ipsum dolor sit amet. ".repeat(30)}Hier steht das Zielwort Kornspeicher. ${"Weiter im Text. ".repeat(30)}`;
    const s = makeSnippet(text, ["kornspeicher"], 120);
    expect(s.text.startsWith("…")).toBe(true);
    expect(s.text.endsWith("…")).toBe(true);
    expect(s.parts.some((p) => p.mark && p.text === "Kornspeicher")).toBe(true);
    expect(s.text.length).toBeLessThanOrEqual(124);
  });
  it("ohne Fundstelle (nur sinngemäß): Anfang, nichts markiert", () => {
    const s = makeSnippet("Er arbeitete als Schuster.", ["schuhmacher"]);
    expect(s.parts).toEqual([{ text: "Er arbeitete als Schuster.", mark: false }]);
  });
});

describe("Wortfolgen in Anführungszeichen (parseQuery)", () => {
  it("ohne Anführungszeichen: wie bisher nur Suchwörter", () => {
    expect(parseQuery("Wer ist nach Amerika ausgewandert?")).toEqual({
      phrases: [],
      phraseWords: [],
      tokens: ["amerika", "ausgewandert"],
      plain: "Wer ist nach Amerika ausgewandert?",
    });
  });
  it("gerade und typografische Anführungszeichen, gefaltet, Leerraum zusammengezogen", () => {
    for (const q of [`"Jörg  Kesselring"`, "„Jörg Kesselring“", "“Jörg Kesselring”", "»Jörg Kesselring«", "«Jörg Kesselring»"]) {
      const p = parseQuery(q);
      expect(p.phrases, q).toEqual(["joerg kesselring"]);
      expect(p.phraseWords, q).toEqual([["joerg", "kesselring"]]);
      expect(p.tokens, q).toEqual([]);
      expect(p.plain, q).toBe("Jörg Kesselring");
    }
  });
  it("gemischt: Wortfolge Pflicht, übrige Wörter getrennt; mehrere Wortfolgen, Doppelte einmal", () => {
    const p = parseQuery(`"Jörg Kesselring" Schmied "am Mühlbach" "jörg  kesselring"`);
    expect(p.phrases).toEqual(["joerg kesselring", "am muehlbach"]);
    expect(p.phraseWords).toEqual([["joerg", "kesselring"], ["am", "muehlbach"]]);
    expect(p.tokens).toEqual(["schmied"]);
  });
  it("Wortfolge behält Füllwörter und kurze Wörter; ein Wort allein ist auch eine Wortfolge", () => {
    expect(parseQuery(`"von der Au"`).phraseWords).toEqual([["von", "der", "au"]]);
    expect(parseQuery(`"Kesselring"`)).toMatchObject({ phrases: ["kesselring"], tokens: [] });
  });
  it("nicht geschlossen: der Rest ist die Wortfolge; leere Anführungszeichen zählen nicht", () => {
    expect(parseQuery(`Schmied "Jörg Kesselring`)).toMatchObject({ phrases: ["joerg kesselring"], tokens: ["schmied"] });
    expect(parseQuery(`Schmied "" „ “ "?!"`)).toMatchObject({ phrases: [], tokens: ["schmied"] });
    expect(parseQuery(`"`)).toMatchObject({ phrases: [], tokens: [], plain: "" });
  });
  it("tsquery-Operatoren in der Wortfolge bleiben Text (phraseto_tsquery kennt keine)", () => {
    const p = parseQuery(`"Bauer & !Knecht <-> (x)" a | b`);
    expect(p.phraseWords).toEqual([["bauer", "knecht", "x"]]);
    expect(p.tokens).toEqual([]);
  });
  it("lange Eingabe mit vielen Anführungszeichen: linear, kein Hängen", () => {
    const q = `${'"a '.repeat(5000)}"`;
    const t = Date.now();
    const p = parseQuery(q);
    expectTiming("parseQuery", Date.now() - t, 500);
    expect(p.phrases).toEqual(["a"]);
  });
});

describe("Hervorhebung von Wortfolgen", () => {
  it("markiert die Wortfolge als ein Stück, nicht die einzelnen Wörter anderswo", () => {
    const s = makeSnippet("Jörg kam spät. Später heiratete Jörg Kesselring die Witwe.", [], undefined, [["joerg", "kesselring"]]);
    expect(s.parts.filter((p) => p.mark).map((p) => p.text)).toEqual(["Jörg Kesselring"]);
  });
  it("übrige Suchwörter weiter markiert; genaue Wörter in der Wortfolge (kein Präfix)", () => {
    const s = makeSnippet("Jörg Kesselringer, Jörg Kesselring, Schmiedemeister.", ["schmied"], undefined, [["joerg", "kesselring"]]);
    expect(s.parts.filter((p) => p.mark).map((p) => p.text)).toEqual(["Jörg Kesselring", "Schmiedemeister"]);
  });
  it("über Satzzeichen und Bindestrich hinweg wie im Index", () => {
    const s = makeSnippet("Taufpate: Hans-Jörg, Kesselring.", [], undefined, [["joerg", "kesselring"]]);
    expect(s.parts.filter((p) => p.mark).map((p) => p.text)).toEqual(["Jörg, Kesselring"]);
  });
  it("langer Text: Ausschnitt um die Wortfolge, nicht um ein früheres Einzelwort", () => {
    const text = `Jörg ${"Lorem ipsum dolor sit amet. ".repeat(30)}Hier steht Jörg Kesselring am Ende. ${"Weiter im Text. ".repeat(30)}`;
    const s = makeSnippet(text, [], 120, [["joerg", "kesselring"]]);
    expect(s.text.startsWith("…")).toBe(true);
    expect(s.parts.some((p) => p.mark && p.text === "Jörg Kesselring")).toBe(true);
  });
});

describe("Reciprocal Rank Fusion", () => {
  it("wer in beiden Listen steht, gewinnt; k = 60", () => {
    const f = reciprocalRankFusion<number>([
      [1, 2, 3],
      [3, 4],
    ]);
    expect(f[0].id).toBe(3);
    expect(f[0].score).toBeCloseTo(1 / 63 + 1 / 61);
    expect(f[0].ranks).toEqual([3, 1]);
    // 2 und 4 haben beide Rang 2 in einer Liste — Gleichstand nach Kennung.
    expect(f.map((x) => x.id)).toEqual([3, 1, 2, 4]);
  });
  it("leere Listen", () => {
    expect(reciprocalRankFusion<number>([[], []])).toEqual([]);
  });
});

describe("Zerlegung", () => {
  it("kurze Notiz = ein Abschnitt, lange überlappend unter der Höchstgrenze", () => {
    expect(splitText("Kurze Notiz.")).toEqual(["Kurze Notiz."]);
    const long = Array.from({ length: 40 }, (_, i) => `Absatz ${i} mit etwas Text, der eine Zeile füllt und noch ein wenig weiter geht.`).join("\n\n");
    const parts = splitText(long);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1600);
    expect(parts[1].startsWith("Absatz") || parts[1].startsWith("…")).toBe(true);
  });
  it("Passage mit e5-Präfix und Einordnung", () => {
    expect(passageText("Beruf", "Schuhmacher")).toBe("passage: Beruf\nSchuhmacher");
  });
});

describe("Dokumente", () => {
  it("Ereignis: Wert, Ursache, Stelle, Notiz; Einordnung aus der Art", () => {
    const d = buildDocument("EVENT", { id: "e1", h: "x", value: "Schuhmacher", cause: null, agency: "Zunft", notes: "Lehre beim Onkel", type: "OCCUPATION", label: null });
    expect(d.context).toBe("Beruf");
    expect(d.text).toBe("Schuhmacher\n\nStelle: Zunft\n\nLehre beim Onkel");
  });
  it("Beleg: Fundstelle und Abschrift, HTML wird Text", () => {
    const d = buildDocument("CITATION", { id: "c1", h: "x", detail: "S. 12, Nr. 3", text: "<p>Getauft am <b>Sonntag</b></p>", title: "Kirchenbuch Musterdorf" });
    expect(d.context).toBe("Beleg aus: Kirchenbuch Musterdorf");
    expect(d.text).toContain("Fundstelle: S. 12, Nr. 3");
    expect(d.text).toContain("Getauft am Sonntag");
    expect(d.text).not.toContain("<");
  });
});

describe("Vektoren und Einstellungen", () => {
  it("Speicherform float32 little-endian, verlustfrei", () => {
    const v = new Float32Array(EMBEDDING_DIMENSIONS).map((_, i) => Math.sin(i) / 10);
    const back = bytesToVector(vectorToBytes(v))!;
    expect(Array.from(back)).toEqual(Array.from(v));
    expect(dot(v, back)).toBeCloseTo(dot(v, v));
    expect(bytesToVector(new Uint8Array(10))).toBeNull();
    expect(() => vectorToBytes(new Float32Array(3))).toThrow();
  });
  it("Schwelle: Standard 0,80, Komma erlaubt, ungültig → Standard, 0 = aus", () => {
    expect(minSimilarity({})).toBe(0.8);
    expect(minSimilarity({ SEARCH_MIN_SIMILARITY: "0,75" })).toBe(0.75);
    expect(minSimilarity({ SEARCH_MIN_SIMILARITY: "0" })).toBe(0);
    expect(minSimilarity({ SEARCH_MIN_SIMILARITY: "abc" })).toBe(0.8);
    expect(minSimilarity({ SEARCH_MIN_SIMILARITY: "1.5" })).toBe(0.8);
  });
  it("Schalter SEARCH_EMBEDDINGS und SEARCH_INDEX_AUTO", () => {
    expect(embeddingsEnabled({})).toBe(true);
    expect(embeddingsEnabled({ SEARCH_EMBEDDINGS: "off" })).toBe(false);
    expect(autoIndexEnabled({})).toBe(true);
    expect(autoIndexEnabled({ SEARCH_INDEX_AUTO: "off" })).toBe(false);
  });
});

describe("Titel der Treffer (personLabel)", () => {
  const p = { id: "p", givenName: "Anna", familyName: "Beispiel", birthDate: null, deathDate: null };
  const year = (y: number) => new Date(Date.UTC(y, 0, 1));

  it("Lebensdaten wie überall: ungenaue Angaben mit Zusatz, Lebende mit „*“", () => {
    expect(
      personLabel({ ...p, birthDate: year(1850), birthDatePrecision: "YEAR", birthDateQualifier: "ABOUT", deathDate: year(1900), deathDatePrecision: "YEAR", deathDateQualifier: "BEFORE" }),
    ).toBe("Anna Beispiel (um 1850 – vor 1900)");
    expect(personLabel({ ...p, birthDate: year(1956) })).toBe("Anna Beispiel (* 1956)");
    expect(personLabel({ ...p, deathDate: year(1912) })).toBe("Anna Beispiel († 1912)");
  });

  it("verstorben ohne Sterbedatum, Wortlaut, ohne Angaben", () => {
    expect(personLabel({ ...p, birthDate: year(1925), deathPlace: "Musterstadt" })).toBe("Anna Beispiel (1925 – ?)");
    expect(personLabel({ ...p, birthDate: year(1810), deathDatePhrase: "Palmsonntag 1864" })).toBe("Anna Beispiel (1810 – Palmsonntag 1864)");
    expect(personLabel(p)).toBe("Anna Beispiel");
    expect(personLabel({ ...p, givenName: "", familyName: null })).toBe("Unbekannt");
  });
});
