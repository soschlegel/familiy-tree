/**
 * Stand des Personenformulars — reine Funktionen für Browser, Dienst und
 * Tests: Welche Felder hat der Benutzer geändert, was geht an die API, und
 * wie wird eine Eingabe auf einen inzwischen geänderten Stand übertragen.
 *
 * Ein „Feld“ ist, was der Benutzer als eine Angabe sieht: Ein Datum mit
 * Genauigkeit, Zusatz, Bereichsende und Wortlaut ist EIN Feld.
 */
import { datePayload } from "./date-fields";
import { formatDateWithPhrase, formatFuzzyDate, parseFuzzyDate, sameFuzzyDate } from "./dates";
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

/** Kennung je Feld für den Stand, auf dem ein Formular beruht (lib/services/person-form.ts). */
export type PersonFormBase = Record<PersonField, string>;

/** Gespeicherter Stand in Formularform samt Kennungen. */
export type PersonFormState = { values: PersonFormValues; base: PersonFormBase };

/** Feld, das der Benutzer ändern will und das inzwischen anders gespeichert ist. */
export type PersonFieldConflict = {
  field: PersonField;
  label: string;
  /** Heutiger Wert in Anzeigeform, null = leer. */
  current: string | null;
  /** Die Eingabe ist nicht mehr möglich — es bleibt nur der heutige Wert. */
  fixed?: boolean;
};

const isDateField = (f: PersonField): f is "birthDate" | "deathDate" => f === "birthDate" || f === "deathDate";

/** Textvergleich ohne Rand-Leerzeichen und Zeilenende-Art; leer = null. */
const norm = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() || null : (v ?? null));

/** Steht im Formular eine Sterbeangabe? Dann gilt die Person ohnehin als verstorben. */
export const deathRecordedIn = (v: PersonFormValues) =>
  hasDeathDetails({ deathDate: v.deathDate?.trim(), deathPlace: v.deathPlace, deathCause: v.deathCause });

/** Häkchen „verstorben“, wie das Formular es zeigt. */
export const deceasedIn = (v: PersonFormValues) => deathRecordedIn(v) || Boolean(v.deceased);

const dateOf = (v: PersonFormValues, key: "birthDate" | "deathDate") =>
  datePayload(key, v[key] ?? "", v[`${key}AsPhrase`]);

/** Unterscheidet sich ein Feld zwischen zwei Formularständen? */
function differs(a: PersonFormValues, b: PersonFormValues, field: PersonField): boolean {
  if (isDateField(field)) {
    if (JSON.stringify(dateOf(a, field)) === JSON.stringify(dateOf(b, field))) return false;
    // „1.2.1850“ statt „01.02.1850“ ist keine Änderung.
    const [x, y] = [parseFuzzyDate(a[field]), parseFuzzyDate(b[field])];
    return !(x.ok && y.ok && x.value && y.value && sameFuzzyDate(x.value, y.value));
  }
  if (field === "deceased") return deceasedIn(a) !== deceasedIn(b);
  return norm(a[field]) !== norm(b[field]);
}

/**
 * Felder, die der Benutzer gegenüber dem geladenen Stand geändert hat. Das
 * Häkchen „verstorben“ zählt nur ohne Sterbeangabe — mit einer ergibt es sich.
 */
export function changedPersonFields(loaded: PersonFormValues, values: PersonFormValues): PersonField[] {
  return PERSON_FIELDS.filter((f) => !(f === "deceased" && deathRecordedIn(values)) && differs(loaded, values, f));
}

/** API-Felder für die genannten Felder; leere Texte als null, damit sie wirklich geleert werden. */
export function personPayload(values: PersonFormValues, fields: readonly PersonField[] = PERSON_FIELDS): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (isDateField(f)) Object.assign(out, dateOf(values, f));
    else if (f === "deceased") out.deceased = deceasedIn(values);
    else if (f === "givenName") out.givenName = values.givenName;
    else out[f] = values[f]?.trim() ? values[f] : null;
  }
  return out;
}

/** Ein Feld aus `from` nach `into` übernehmen (ein Datum samt Wortlaut-Häkchen). */
export function copyPersonField(into: PersonFormValues, from: PersonFormValues, field: PersonField): PersonFormValues {
  return {
    ...into,
    [field]: from[field],
    // Der gespeicherte Wortlaut neben dem Datum (…Phrase) ist nur Anzeige
    // des heutigen Stands und wird nie aus einer Eingabe übernommen.
    ...(isDateField(field) ? { [`${field}AsPhrase`]: from[`${field}AsPhrase`] } : {}),
  };
}

/** Eingaben auf einen neueren Stand übertragen: Geändertes bleibt, der Rest ist der heutige Stand. */
export function rebasePersonForm(
  loaded: PersonFormValues,
  values: PersonFormValues,
  current: PersonFormValues,
): PersonFormValues {
  return changedPersonFields(loaded, values).reduce((next, f) => copyPersonField(next, values, f), current);
}

const GENDER_TEXT = { MALE: "männlich", FEMALE: "weiblich", OTHER: "divers", UNKNOWN: "unbekannt" } as const;

/** Feldwert in Anzeigeform, null = leer. `stored`: gespeicherter Stand, ein Datum dann samt Wortlaut. */
export function personFieldText(values: PersonFormValues, field: PersonField, stored = false): string | null {
  if (isDateField(field)) {
    const r = parseFuzzyDate(values[field]);
    if (!r.ok) return norm(values[field]) as string | null;
    return (stored ? formatDateWithPhrase(r.value, values[`${field}Phrase`]) : formatFuzzyDate(r.value)) || null;
  }
  if (field === "deceased") return deceasedIn(values) ? "verstorben" : "nicht verstorben";
  if (field === "gender") return GENDER_TEXT[values.gender];
  return norm(values[field]) as string | null;
}
