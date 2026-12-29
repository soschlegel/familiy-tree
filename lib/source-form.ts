/**
 * Formular „Quelle bearbeiten“: Felder und Besonderheiten. Gemeinsame Regeln:
 * lib/form-state.ts.
 */
import { formRules, type FieldOf, storedDateValues, type FormState } from "./form-state";
import { SOURCE_KIND_LABEL } from "./source-labels";
import type { SourceKindName } from "./validation";

export type SourceFormValues = {
  title: string;
  kind: SourceKindName;
  author: string;
  repository: string;
  callNumber: string;
  url: string;
  /** Eingabetext, z.B. „1858“ oder „um 1900“; Wortlaut siehe lib/form-state.ts. */
  date: string;
  dateAsPhrase?: boolean;
  datePhrase?: string | null;
  notes: string;
  mediaId: string;
};

export type SourceField = FieldOf<SourceFormValues>;
export const SOURCE_FORM = formRules<SourceFormValues, SourceField>({
  labels: {
    title: "Titel",
    kind: "Art",
    date: "Datum der Quelle",
    author: "Verfasser / Herkunft",
    url: "Internetadresse",
    repository: "Archiv / Aufbewahrungsort",
    callNumber: "Signatur",
    notes: "Abschrift und Notizen",
    mediaId: "Scan",
  },
  dates: ["date"],
  value: { title: (v) => v.title },
  show: {
    kind: (v) => SOURCE_KIND_LABEL[v.kind],
    // Welches Bild es ist, weiß das Formular (Beschriftung der Auswahl).
    mediaId: (v) => (v.mediaId ? "ein Scan" : null),
  },
});
export type SourceFormState = FormState<SourceFormValues, SourceField>;

/** Quelle, wie die App sie zeigt (SourceDto), in Formularform. */
export function sourceFormValues(s: {
  title: string;
  kind: SourceKindName;
  author: string | null;
  repository: string | null;
  callNumber: string | null;
  url: string | null;
  date: string | null;
  datePhrase: string | null;
  notes: string | null;
  mediaId: string | null;
}): SourceFormValues {
  return {
    title: s.title,
    kind: s.kind,
    author: s.author ?? "",
    repository: s.repository ?? "",
    callNumber: s.callNumber ?? "",
    url: s.url ?? "",
    ...storedDateValues(s, "date"),
    notes: s.notes ?? "",
    mediaId: s.mediaId ?? "",
  };
}
