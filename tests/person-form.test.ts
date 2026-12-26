/** Reine Regeln des Personenformulars (lib/person-form.ts). */
import { describe, expect, it } from "vitest";

import {
  changedPersonFields,
  personFieldText,
  personPayload,
  rebasePersonForm,
  type PersonFormValues,
} from "@/lib/person-form";

const LOADED: PersonFormValues = {
  givenName: "Anna",
  familyName: null,
  birthName: null,
  gender: "UNKNOWN",
  birthDate: "01.02.1850",
  birthDateAsPhrase: false,
  birthDatePhrase: "Lichtmess 1850",
  birthPlace: "Musterdorf",
  deathDate: "",
  deathDateAsPhrase: false,
  deathDatePhrase: null,
  deathPlace: null,
  deathCause: null,
  deceased: false,
  nickname: null,
  namePrefix: null,
  nameSuffix: null,
  notes: "eins\r\nzwei",
};
const changed = (edits: Partial<PersonFormValues>, loaded = LOADED) => changedPersonFields(loaded, { ...loaded, ...edits });
const patch = (edits: Partial<PersonFormValues>, loaded = LOADED) =>
  personPayload({ ...loaded, ...edits }, changed(edits, loaded));

describe("Personenformular: nur Geändertes senden", () => {
  it("unverändert ist nichts — auch andere Schreibweise, Leerzeichen, Zeilenenden", () => {
    expect(changed({})).toEqual([]);
    expect(changed({ familyName: " ", birthPlace: "Musterdorf ", birthDate: "1. Februar 1850", notes: "eins\nzwei" })).toEqual([]);
  });

  it("geänderte und geleerte Texte", () => {
    expect(patch({ birthPlace: "", notes: "neu" })).toEqual({ birthPlace: null, notes: "neu" });
  });

  it("ein Datum geht als Ganzes: Datum, Leeren, Wortlaut", () => {
    expect(patch({ birthDate: "um 1850" })).toEqual({ birthDate: "um 1850" });
    expect(patch({ birthDate: "" })).toEqual({ birthDate: null, birthDatePhrase: null });
    expect(patch({ birthDate: "Lichtmess", birthDateAsPhrase: true })).toEqual({ birthDate: null, birthDatePhrase: "Lichtmess" });
  });

  it("„verstorben“ zählt nur ohne Sterbeangabe", () => {
    expect(patch({ deceased: true })).toEqual({ deceased: true });
    expect(patch({ deathPlace: "Musterdorf" })).toEqual({ deathPlace: "Musterdorf" });
    // Letzte Sterbeangabe geleert, Häkchen nicht gesetzt: wie angezeigt speichern.
    expect(patch({ deathPlace: "" }, { ...LOADED, deathPlace: "Musterdorf" })).toEqual({ deathPlace: null, deceased: false });
  });

  it("neuerer Stand: eigene Eingaben bleiben, der Rest ist der heutige", () => {
    const current = { ...LOADED, birthPlace: "Beispielstadt", nickname: "Anni", birthDate: "1850", birthDatePhrase: null };
    const next = rebasePersonForm(LOADED, { ...LOADED, birthPlace: "Altdorf", birthDate: "1851" }, current);
    expect(next).toMatchObject({ birthPlace: "Altdorf", nickname: "Anni", birthDate: "1851", birthDatePhrase: null });
  });

  it("Anzeige der Werte", () => {
    expect(personFieldText(LOADED, "birthDate", true)).toBe("01.02.1850 („Lichtmess 1850“)");
    expect(personFieldText({ ...LOADED, birthDate: "03.1850" }, "birthDate")).toBe("März 1850");
    expect(personFieldText(LOADED, "familyName")).toBeNull();
    expect(personFieldText(LOADED, "gender")).toBe("unbekannt");
    expect(personFieldText(LOADED, "deceased")).toBe("nicht verstorben");
  });
});
