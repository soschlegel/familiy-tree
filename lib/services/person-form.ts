/**
 * Stand einer Person für das Bearbeitungsformular: Werte in Formularform und
 * je Feld eine Kennung. Das Formular gibt die Kennungen beim Speichern
 * zurück; `updatePerson` (persons.ts) erkennt daran, WELCHE Felder sich seit
 * dem Laden geändert haben — `updatedAt` sagt nur, dass sich etwas geändert
 * hat. Regeln ohne Datenbank: lib/person-form.ts;
 * gemeinsamer Teil aller Formulare: form-base.ts.
 */
import type { Person } from "@prisma/client";

import { dateFieldFrom } from "../date-fields";
import { fuzzyField, toDateInput } from "../dates";
import { isRecordedDeceased } from "../life-status";
import { formStamp } from "./form-base";
import { PERSON_FIELDS, type PersonField, type PersonFormBase, type PersonFormState } from "../person-form";

/** Spalten eines Felds; ein Datum besteht aus sechs. */
export function columnsOfPersonField(field: PersonField): string[] {
  return field === "birthDate" || field === "deathDate"
    ? ["", "Precision", "Qualifier", "To", "ToPrecision", "Phrase"].map((s) => field + s)
    : [field];
}

/** Gespeicherter Wert eines Felds als Text zum Vergleichen; „verstorben“ als wirksamer Wert. */
export function personFieldKey(row: object, field: PersonField): string {
  if (field === "deceased") return String(isRecordedDeceased(row));
  const r = row as Record<string, unknown>;
  return JSON.stringify(columnsOfPersonField(field).map((c) => r[c] ?? null));
}

export const personFieldStamp = (row: object, field: PersonField) => formStamp(personFieldKey(row, field));

export function personFormState(p: Person): PersonFormState {
  // Als Eingabetext in der gespeicherten Genauigkeit, z.B. „um 1850“. Ein
  // Wortlaut ohne Datum (z.B. aus einem Import) steht als Text im Feld.
  const birth = dateFieldFrom(toDateInput(fuzzyField(p, "birthDate")), p.birthDatePhrase);
  const death = dateFieldFrom(toDateInput(fuzzyField(p, "deathDate")), p.deathDatePhrase);
  return {
    values: {
      givenName: p.givenName,
      familyName: p.familyName,
      birthName: p.birthName,
      gender: p.gender,
      birthDate: birth.text,
      birthDateAsPhrase: birth.asPhrase,
      birthDatePhrase: p.birthDatePhrase,
      birthPlace: p.birthPlace,
      deathDate: death.text,
      deathDateAsPhrase: death.asPhrase,
      deathDatePhrase: p.deathDatePhrase,
      deathPlace: p.deathPlace,
      deathCause: p.deathCause,
      deceased: p.deceased,
      nickname: p.nickname,
      namePrefix: p.namePrefix,
      nameSuffix: p.nameSuffix,
      notes: p.notes,
    },
    base: Object.fromEntries(PERSON_FIELDS.map((f) => [f, personFieldStamp(p, f)])) as PersonFormBase,
  };
}
