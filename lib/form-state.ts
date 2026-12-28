/**
 * Gemeinsame Regeln der Bearbeitungsformulare (Person, Ereignis, Beziehung,
 * Quelle, weiterer Name, Beleg) — reine Funktionen für Browser, Dienst und
 * Tests: Welche Felder hat der Benutzer geändert, was geht an die API, und
 * wie wird eine Eingabe auf einen inzwischen geänderten Stand übertragen.
 *
 * Ein „Feld“ ist, was der Benutzer als eine Angabe sieht: Ein Datum mit
 * Genauigkeit, Zusatz, Bereichsende und Wortlaut ist EIN Feld. In den
 * Formularwerten besteht es aus `<feld>` (Eingabetext), `<feld>AsPhrase`
 * (Häkchen „als Wortlaut“) und `<feld>Phrase` (gespeicherter Wortlaut neben
 * dem Datum, nur Anzeige).
 */
import { dateFieldFrom, datePayload } from "./date-fields";
import { formatDateWithPhrase, formatFuzzyDate, parseFuzzyDate, sameFuzzyDate, toDateInput, toFuzzyDate } from "./dates";

/** Kennung je Feld für den Stand, auf dem ein Formular beruht (lib/services/form-base.ts). */
export type FormBase<F extends string = string> = Record<F, string>;

/** Felder zu Formularwerten: alles außer den Nebenangaben eines Datums. */
export type FieldOf<V> = Exclude<keyof V & string, `${string}Phrase`>;

/** Gespeicherter Stand in Formularform samt Kennungen. */
export type FormState<V, F extends string = string> = { values: V; base: FormBase<F> };

/** Feld, das der Benutzer ändern will und das inzwischen anders gespeichert ist. */
export type FieldConflict<F extends string = string> = {
  field: F;
  label: string;
  /** Heutiger Wert in Anzeigeform, null = leer. */
  current: string | null;
  /** Die Eingabe ist nicht mehr möglich — es bleibt nur der heutige Wert. */
  fixed?: boolean;
};

type FormSpec<V, F extends string> = {
  /** Felder in der Reihenfolge des Formulars, mit ihrer Beschriftung in Meldungen. */
  labels: Record<F, string>;
  /** Beschriftung, die vom Stand abhängt (z.B. „Beruf“ statt „Beschreibung“). */
  label?: (values: V, field: F) => string | null | undefined;
  dates?: readonly F[];
  /** Anzeige statt des Texts selbst (Auswahllisten, Häkchen). */
  show?: Partial<Record<F, (values: V) => string | null>>;
  /** Wert, wie er wirkt und gesendet wird, wo er nicht einfach der Text ist. */
  value?: Partial<Record<F, (values: V) => unknown>>;
  /** Ändert sich dieses Feld gerade nur als Folge eines anderen? Dann zählt es nicht. */
  implied?: (values: V, field: F) => boolean;
  /** Zeigt das Formular das Feld in diesem Stand nicht? Ausgeblendet heißt: gilt als leer. */
  hidden?: (values: V, field: F) => boolean;
};

export type FormRules<V, F extends string> = {
  fields: readonly F[];
  labelOf: (values: V, field: F) => string;
  hidden: (values: V, field: F) => boolean;
  /** Werte, wie sie gespeichert würden: ausgeblendete Felder leer. */
  effective: (values: V) => V;
  changed: (loaded: V, values: V) => F[];
  payload: (values: V, fields?: readonly F[]) => Record<string, unknown>;
  copy: (into: V, from: V, field: F) => V;
  rebase: (loaded: V, values: V, current: V) => V;
  text: (values: V, field: F, stored?: boolean) => string | null;
  /** Wert eines gespeicherten Stands als Text zum Vergleichen. */
  key: (values: V, field: F) => string;
};

/** Textvergleich ohne Rand-Leerzeichen und Zeilenende-Art; leer = null. */
const norm = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() || null : (v ?? null));

export function formRules<V extends object, F extends string>(spec: FormSpec<V, F>): FormRules<V, F> {
  const fields = Object.keys(spec.labels) as F[];
  const isDate = (f: F) => spec.dates?.includes(f) ?? false;
  const raw = (v: V, key: string) => (v as Record<string, unknown>)[key];
  const text = (v: V, key: string) => (raw(v, key) as string | null | undefined) ?? "";
  const dateOf = (v: V, f: F) => datePayload(f, text(v, f), Boolean(raw(v, `${f}AsPhrase`)));
  const valueOf = (v: V, f: F) => (spec.value?.[f] ? spec.value[f](v) : raw(v, f));
  const hidden = (v: V, f: F) => spec.hidden?.(v, f) ?? false;

  /** Unterscheidet sich ein Feld zwischen zwei Formularständen? */
  function differs(a: V, b: V, f: F): boolean {
    if (!isDate(f)) return norm(valueOf(a, f)) !== norm(valueOf(b, f));
    if (JSON.stringify(dateOf(a, f)) === JSON.stringify(dateOf(b, f))) return false;
    // „1.2.1850“ statt „01.02.1850“ ist keine Änderung.
    const [x, y] = [parseFuzzyDate(text(a, f)), parseFuzzyDate(text(b, f))];
    return !(x.ok && y.ok && x.value && y.value && sameFuzzyDate(x.value, y.value));
  }

  const rules: FormRules<V, F> = {
    fields,
    hidden,
    labelOf: (v, f) => spec.label?.(v, f) ?? spec.labels[f],
    effective: (v) =>
      fields
        .filter((f) => hidden(v, f))
        .reduce((next, f) => ({ ...next, [f]: "", ...(isDate(f) ? { [`${f}AsPhrase`]: false } : {}) }), v),

    /**
     * Felder, die der Benutzer gegenüber dem geladenen Stand geändert hat.
     * Blendet seine Auswahl ein Feld aus, das vorher zu sehen war, gehört
     * dessen Leeren dazu; was er nie gesehen hat, bleibt unberührt.
     */
    changed(loaded, values) {
      const now = rules.effective(values);
      return fields.filter(
        (f) => !spec.implied?.(values, f) && !(hidden(loaded, f) && hidden(values, f)) && differs(loaded, now, f),
      );
    },

    /** API-Felder für die genannten Felder; leere Texte als null, damit sie wirklich geleert werden. */
    payload(values, only = fields) {
      const v = rules.effective(values);
      const out: Record<string, unknown> = {};
      for (const f of only) {
        if (isDate(f)) Object.assign(out, dateOf(v, f));
        else if (spec.value?.[f]) out[f] = spec.value[f](v);
        else out[f] = typeof raw(v, f) === "string" && !text(v, f).trim() ? null : (raw(v, f) ?? null);
      }
      return out;
    },

    /** Ein Feld aus `from` nach `into` übernehmen (ein Datum samt Wortlaut-Häkchen). */
    copy: (into, from, f) => ({
      ...into,
      [f]: raw(from, f),
      // Der gespeicherte Wortlaut neben dem Datum (…Phrase) ist nur Anzeige
      // des heutigen Stands und wird nie aus einer Eingabe übernommen.
      ...(isDate(f) ? { [`${f}AsPhrase`]: raw(from, `${f}AsPhrase`) } : {}),
    }),

    /** Eingaben auf einen neueren Stand übertragen: Geändertes bleibt, der Rest ist der heutige Stand. */
    rebase: (loaded, values, current) =>
      rules
        .changed(loaded, values)
        // Nur ausgeblendet, nicht selbst eingegeben: Darunter steht der
        // heutige Wert, falls der Benutzer das Feld wieder einblendet.
        .filter((f) => !hidden(values, f) || differs(loaded, values, f))
        .reduce((next, f) => rules.copy(next, values, f), current),

    /** Feldwert in Anzeigeform, null = leer. `stored`: gespeicherter Stand, ein Datum dann samt Wortlaut. */
    text(values, f, stored = false) {
      if (spec.show?.[f]) return spec.show[f](values);
      if (!isDate(f)) return norm(raw(values, f)) as string | null;
      const r = parseFuzzyDate(text(values, f));
      if (!r.ok) return norm(raw(values, f)) as string | null;
      const phrase = raw(values, `${f}Phrase`) as string | null | undefined;
      return (stored ? formatDateWithPhrase(r.value, phrase) : formatFuzzyDate(r.value)) || null;
    },

    key: (values, f) =>
      JSON.stringify(
        isDate(f)
          ? [text(values, f), Boolean(raw(values, `${f}AsPhrase`)), raw(values, `${f}Phrase`) ?? null]
          : norm(valueOf(values, f)),
      ),
  };
  return rules;
}

/**
 * Gespeichertes Datum in Formularform: Eingabetext in der gespeicherten
 * Genauigkeit („um 1850“, mit Bereichsende); ein Wortlaut ohne Datum steht
 * als Text im Feld. `row` hat die Spalten bzw. DTO-Felder des Datums.
 */
export function storedDateValues<K extends string>(
  row: object,
  key: K,
): Record<K, string> & Record<`${K}AsPhrase`, boolean> & Record<`${K}Phrase`, string | null> {
  const r = row as Record<string, string | null | undefined>;
  const phrase = r[`${key}Phrase`] ?? null;
  const f = dateFieldFrom(
    toDateInput(toFuzzyDate(r[key], r[`${key}Precision`], r[`${key}Qualifier`], r[`${key}To`], r[`${key}ToPrecision`])),
    phrase,
  );
  return { [key]: f.text, [`${key}AsPhrase`]: f.asPhrase, [`${key}Phrase`]: phrase } as never;
}
