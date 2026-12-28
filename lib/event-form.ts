/**
 * Formular „Ereignis ändern“: Felder und Besonderheiten. Gemeinsame Regeln
 * (was ist geändert, Übertragen auf einen neueren Stand): lib/form-state.ts.
 */
import { valueCaption } from "./event-labels";
import { ALTERNATIVE_ONLY_TYPES, EVENT_TYPE_LABEL, eventLabelText, type EventTypeName } from "./events";
import { formRules, type FieldOf, storedDateValues, type FormState } from "./form-state";

export type EventFormValues = {
  type: EventTypeName;
  label: string;
  isAlternative: boolean;
  /** Datum als Eingabetext (lib/dates.ts); Wortlaut siehe lib/form-state.ts. */
  date: string;
  dateAsPhrase: boolean;
  datePhrase?: string | null;
  place: string;
  value: string;
  cause: string;
  age: string;
  agency: string;
  address: string;
  notes: string;
};

/** Arten, die es nur als abweichende Zweitangabe gibt — das Häkchen ergibt sich. */
export const isAltOnly = (t: EventTypeName) => ALTERNATIVE_ONLY_TYPES.includes(t);
const alternativeIn = (v: EventFormValues) => isAltOnly(v.type) || v.isAlternative;

export type EventField = FieldOf<EventFormValues>;
export const EVENT_FORM = formRules<EventFormValues, EventField>({
  labels: {
    type: "Art",
    label: "Bezeichnung",
    date: "Datum",
    place: "Ort",
    value: "Beschreibung",
    isAlternative: "Abweichende Angabe",
    cause: "Ursache",
    age: "Alter laut Quelle",
    agency: "Institution / Behörde / Pfarrei",
    address: "Anschrift",
    notes: "Notizen",
  },
  label: (v, field) => (field === "value" ? valueCaption(v.type) : null),
  dates: ["date"],
  value: { isAlternative: alternativeIn },
  show: {
    type: (v) => EVENT_TYPE_LABEL[v.type],
    isAlternative: (v) => (alternativeIn(v) ? "ja" : "nein"),
  },
});
export type EventFormState = FormState<EventFormValues, EventField>;

/**
 * Gespeichertes Ereignis in Formularform. Die Bezeichnung zeigt ein
 * GEDCOM-Kürzel übersetzt; solange der Benutzer sie nicht ändert, wird sie
 * nicht gesendet und gespeichert bleibt, was in der Datei stand.
 */
export function eventFormValues(e: {
  type: EventTypeName;
  label: string | null;
  isAlternative: boolean;
  date: string | null;
  datePhrase: string | null;
  place: string | null;
  value: string | null;
  cause: string | null;
  age: string | null;
  agency: string | null;
  address: string | null;
  notes: string | null;
}): EventFormValues {
  return {
    type: e.type,
    label: eventLabelText(e.label) ?? "",
    isAlternative: e.isAlternative,
    ...storedDateValues(e, "date"),
    place: e.place ?? "",
    value: e.value ?? "",
    cause: e.cause ?? "",
    age: e.age ?? "",
    agency: e.agency ?? "",
    address: e.address ?? "",
    notes: e.notes ?? "",
  };
}
