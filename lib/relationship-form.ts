/**
 * Formular „Beziehung ändern“: Felder und Besonderheiten. Gemeinsame Regeln:
 * lib/form-state.ts.
 *
 * Welche Datums- und Ortsfelder es gibt, hängt von „Näheres“ ab. Wechselt der
 * Benutzer die Art und verschwindet dadurch ein Feld, wird es geleert; ein
 * gespeicherter Wert, den das Formular nie gezeigt hat, bleibt stehen.
 */
import { formRules, type FieldOf, storedDateValues, type FormState } from "./form-state";
import { PARTNER_SUBTYPE_LABEL } from "./partner-labels";

export type RelationshipFormValues = {
  subtype: string;
  startDate: string;
  startDateAsPhrase: boolean;
  startDatePhrase?: string | null;
  startPlace: string;
  endDate: string;
  endDateAsPhrase: boolean;
  endDatePhrase?: string | null;
  endPlace: string;
};

export const SUBTYPE_LABEL: Record<string, string> = {
  BIOLOGICAL: "leiblich",
  ADOPTIVE: "adoptiert",
  STEP: "Stief",
  FOSTER: "Pflege",
  MARRIED: "verheiratet",
  UNMARRIED: "unverheiratet",
  DIVORCED: "geschieden",
  PARTNER_UNKNOWN: PARTNER_SUBTYPE_LABEL.PARTNER_UNKNOWN,
};

type DetailField = "startDate" | "startPlace" | "endDate" | "endPlace";
type DetailLabels = Record<DetailField, string | null>;

/**
 * Beschriftung der Datums- und Ortsfelder je Beziehungsart. null = Feld
 * ausblenden. „Hochzeit“ nur bei einer Ehe — bei unverheirateten
 * Partnerschaften und unbekanntem Ehestand neutral.
 */
const DETAIL_LABELS: Record<string, DetailLabels> = {
  MARRIED: { startDate: "Hochzeitsdatum", endDate: null, startPlace: "Hochzeitsort", endPlace: null },
  UNMARRIED: { startDate: "Zusammen seit", endDate: null, startPlace: "Ort", endPlace: null },
  PARTNER_UNKNOWN: { startDate: "Zusammen seit", endDate: null, startPlace: "Ort", endPlace: null },
  DIVORCED: { startDate: "Hochzeitsdatum", endDate: "Scheidungsdatum", startPlace: "Hochzeitsort", endPlace: "Scheidungsort" },
  ADOPTIVE: { startDate: "Adoption am", endDate: null, startPlace: null, endPlace: null },
  FOSTER: { startDate: "In Pflege seit", endDate: null, startPlace: null, endPlace: null },
};
const NO_DETAILS: DetailLabels = { startDate: null, endDate: null, startPlace: null, endPlace: null };

export const relationDetailLabels = (subtype: string): DetailLabels => DETAIL_LABELS[subtype] ?? NO_DETAILS;

const detail = (v: RelationshipFormValues, field: string) =>
  field === "subtype" ? undefined : relationDetailLabels(v.subtype)[field as DetailField];

export type RelationshipField = FieldOf<RelationshipFormValues>;
export const RELATIONSHIP_FORM = formRules<RelationshipFormValues, RelationshipField>({
  labels: {
    subtype: "Näheres",
    startDate: "Beginn",
    startPlace: "Ort des Beginns",
    endDate: "Ende",
    endPlace: "Ort des Endes",
  },
  label: detail,
  dates: ["startDate", "endDate"],
  show: { subtype: (v) => SUBTYPE_LABEL[v.subtype] ?? v.subtype },
  hidden: (v, field) => detail(v, field) === null,
});
export type RelationshipFormState = FormState<RelationshipFormValues, RelationshipField>;

/** Gespeicherte Beziehung (Zeile der Personenseite bzw. DTO) in Formularform. */
export function relationshipFormValues(r: {
  subtype: string;
  startDate: string | null;
  endDate: string | null;
  startPlace?: string | null;
  endPlace?: string | null;
}): RelationshipFormValues {
  return {
    subtype: r.subtype,
    ...storedDateValues(r, "startDate"),
    startPlace: r.startPlace ?? "",
    ...storedDateValues(r, "endDate"),
    endPlace: r.endPlace ?? "",
  };
}
