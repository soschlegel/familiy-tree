/** Formular „Namen ändern“ (weitere Namen). Gemeinsame Regeln: lib/form-state.ts. */
import { PERSON_NAME_TYPE_LABEL, type PersonNameTypeName } from "./events";
import { formRules, type FieldOf, type FormState } from "./form-state";

const TEXTS = ["givenName", "familyName", "prefix", "suffix", "nickname", "label", "notes"] as const;
export type NameFormValues = { type: PersonNameTypeName } & Record<(typeof TEXTS)[number], string>;

export type NameField = FieldOf<NameFormValues>;
export const NAME_FORM = formRules<NameFormValues, NameField>({
  labels: {
    type: "Art des Namens",
    label: "Bezeichnung",
    givenName: "Vorname",
    familyName: "Nachname",
    prefix: "Zusatz vorn",
    suffix: "Zusatz hinten",
    nickname: "Rufname",
    notes: "Notiz",
  },
  show: { type: (v) => PERSON_NAME_TYPE_LABEL[v.type] },
});
export type NameFormState = FormState<NameFormValues, NameField>;

export const nameFormValues = (
  n: { type: PersonNameTypeName } & Record<(typeof TEXTS)[number], string | null>,
): NameFormValues => ({
  type: n.type,
  ...(Object.fromEntries(TEXTS.map((k) => [k, n[k] ?? ""])) as Record<(typeof TEXTS)[number], string>),
});
