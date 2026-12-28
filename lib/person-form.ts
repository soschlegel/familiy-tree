/**
 * Stand des Personenformulars — reine Funktionen für Browser, Dienst und
 * Tests. Die gemeinsamen Regeln aller Bearbeitungsformulare (was ist
 * geändert, was geht an die API, Übertragen auf einen neueren Stand) stehen
 * in lib/form-state.ts; hier nur, was für Personen gilt.
 */
import { formRules, type FieldConflict, type FormBase, type FormState } from "./form-state";
import { hasDeathDetails } from "./life-status";

export type PersonFormValues = {
  givenName: string;
  familyName: string | null;
  birthName: string | null;
  gender: "MALE" | "FEMALE" | "OTHER" | "UNKNOWN";
  /** Datum als Eingabetext (z.B. „12.03.1850“, „um 1850“), siehe lib/dates.ts. */
  birthDate: string | null;
  birthPlace: string | null;
  deathDate: string | null;
  deathPlace: string | null;
  deathCause: string | null;
  /**
   * Häkchen „verstorben“ — auch ohne Sterbedatum und -ort. Mit einer
   * Sterbeangabe immer gesetzt (lib/life-status.ts).
   */
  deceased?: boolean;
  nickname: string | null;
  namePrefix: string | null;
  nameSuffix: string | null;
  notes: string | null;
  /** Unlesbarer Text im Datumsfeld wird als Wortlaut gespeichert. */
  birthDateAsPhrase?: boolean;
  deathDateAsPhrase?: boolean;
  /** Gespeicherter Wortlaut neben einem Datum (nur Anzeige). */
  birthDatePhrase?: string | null;
  deathDatePhrase?: string | null;
};

/** Felder in der Reihenfolge des Formulars, mit ihrer Beschriftung in Meldungen. */
export const PERSON_FIELD_LABEL = {
  givenName: "Vorname",
  familyName: "Nachname",
  birthName: "Geburtsname",
  gender: "Geschlecht",
  birthDate: "Geburtsdatum",
  birthPlace: "Geburtsort",
  deathDate: "Sterbedatum",
  deathPlace: "Sterbeort",
  deceased: "Verstorben",
  nickname: "Rufname / Spitzname",
  namePrefix: "Namenszusatz vorn",
  nameSuffix: "Namenszusatz hinten",
  deathCause: "Todesursache",
  notes: "Notizen",
} as const;

export type PersonField = keyof typeof PERSON_FIELD_LABEL;
export const PERSON_FIELDS = Object.keys(PERSON_FIELD_LABEL) as PersonField[];

export type PersonFormBase = FormBase<PersonField>;
export type PersonFormState = FormState<PersonFormValues, PersonField>;
export type PersonFieldConflict = FieldConflict<PersonField>;

/** Steht im Formular eine Sterbeangabe? Dann gilt die Person ohnehin als verstorben. */
export const deathRecordedIn = (v: PersonFormValues) =>
  hasDeathDetails({ deathDate: v.deathDate?.trim(), deathPlace: v.deathPlace, deathCause: v.deathCause });

/** Häkchen „verstorben“, wie das Formular es zeigt. */
export const deceasedIn = (v: PersonFormValues) => deathRecordedIn(v) || Boolean(v.deceased);

const GENDER_TEXT = { MALE: "männlich", FEMALE: "weiblich", OTHER: "divers", UNKNOWN: "unbekannt" } as const;

export const PERSON_FORM = formRules<PersonFormValues, PersonField>({
  labels: PERSON_FIELD_LABEL,
  dates: ["birthDate", "deathDate"],
  value: { givenName: (v) => v.givenName, deceased: deceasedIn },
  show: {
    deceased: (v) => (deceasedIn(v) ? "verstorben" : "nicht verstorben"),
    gender: (v) => GENDER_TEXT[v.gender],
  },
  // Das Häkchen „verstorben“ zählt nur ohne Sterbeangabe — mit einer ergibt es sich.
  implied: (v, field) => field === "deceased" && deathRecordedIn(v),
});

export const changedPersonFields = PERSON_FORM.changed;
export const personPayload = PERSON_FORM.payload;
export const rebasePersonForm = PERSON_FORM.rebase;
export const personFieldText = PERSON_FORM.text;
