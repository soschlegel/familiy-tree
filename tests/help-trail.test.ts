import { describe, expect, it } from "vitest";

import { goOn, historySteps, readTrail, trailState, type HelpTrail } from "@/lib/help/trail";

const step = (slug: string, title: string | null = null) => ({ slug, hash: null, title });
const a: HelpTrail = [step("a")];
const ab = goOn(a, "Thema A", { slug: "b", hash: null });
const abc = goOn(ab, "Thema B", { slug: "c", hash: "x" });

describe("Weg durch das Hilfe-Fenster", () => {
  it("Weiterblättern merkt sich den Titel der verlassenen Erklärung", () => {
    expect(abc).toEqual([step("a", "Thema A"), step("b", "Thema B"), { slug: "c", hash: "x", title: null }]);
    expect(a).toEqual([step("a")]);
  });

  it("steht im Verlaufseintrag; fremde Einträge ergeben den leeren Weg", () => {
    expect(readTrail({ __NA: true, ...trailState(ab) })).toEqual(ab);
    for (const state of [null, undefined, {}, { __NA: true }, { helpTrail: "a" }, 3]) expect(readTrail(state)).toEqual([]);
  });

  it("Öffnen und Weiterblättern: je Erklärung ein Eintrag", () => {
    expect(historySteps([], a)).toEqual({ back: 0, push: [a] });
    expect(historySteps(a, ab)).toEqual({ back: 0, push: [ab] });
    expect(historySteps([], abc)).toEqual({ back: 0, push: [abc.slice(0, 1), abc.slice(0, 2), abc] });
  });

  it("Zurück und Schließen: genau die eigenen Einträge", () => {
    expect(historySteps(abc, ab)).toEqual({ back: 1, push: [] });
    expect(historySteps(abc, [])).toEqual({ back: 3, push: [] });
    expect(historySteps(ab, ab)).toEqual({ back: 0, push: [] });
    expect(historySteps([], [])).toEqual({ back: 0, push: [] });
  });

  it("anderes Ziel: zurück bis zur gemeinsamen Stelle, dann neu; gleiche Stelle auf anderer Tiefe zählt einzeln", () => {
    const ac = goOn(a, "Thema A", { slug: "c", hash: null });
    expect(historySteps(abc, ac)).toEqual({ back: 2, push: [ac] });
    const aa = goOn(a, "Thema A", { slug: "a", hash: null });
    expect(historySteps(aa, a)).toEqual({ back: 1, push: [] });
    expect(historySteps([{ ...step("a"), hash: "x" }], a)).toEqual({ back: 1, push: [a] });
  });
});
