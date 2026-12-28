/** Formular „Beleg ändern“. Gemeinsame Regeln: lib/form-state.ts. */
import { formRules, type FieldOf, type FormState } from "./form-state";
import { CITATION_FACT_LABEL, CONFIDENCE_LABEL } from "./source-labels";
import type { CitationConfidenceName, CitationFactName } from "./validation";

export type CitationFormValues = {
  fact: CitationFactName;
  /** Fundstelle, wie die App sie zeigt (displayCitation). */
  detail: string;
  /** Leer = nicht bewertet. */
  confidence: CitationConfidenceName | "";
};

export type CitationField = FieldOf<CitationFormValues>;
export const CITATION_FORM = formRules<CitationFormValues, CitationField>({
  labels: { fact: "Belegt", detail: "Fundstelle", confidence: "Verlässlichkeit" },
  show: {
    fact: (v) => CITATION_FACT_LABEL[v.fact],
    confidence: (v) => (v.confidence ? CONFIDENCE_LABEL[v.confidence] : "nicht bewertet"),
  },
});
export type CitationFormState = FormState<CitationFormValues, CitationField>;

export const citationFormValues = (c: {
  fact: CitationFactName;
  detail: string | null;
  confidence: CitationConfidenceName | null;
}): CitationFormValues => ({ fact: c.fact, detail: c.detail ?? "", confidence: c.confidence ?? "" });
