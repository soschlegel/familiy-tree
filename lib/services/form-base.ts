/**
 * Gemeinsamer Teil der Bearbeitungsformulare im Dienst: Stand-Kennung je
 * Feld, veraltete Felder finden, Konflikt melden. Das Formular gibt die
 * Kennungen beim Speichern zurück (`base`); daran erkennt der Dienst, WELCHE
 * Felder sich seit dem Laden geändert haben. Regeln ohne Datenbank:
 * lib/form-state.ts.
 *
 * Ohne `base` (KI-Zugang, einzelne Felder) gilt der letzte Schreibvorgang.
 */
import { createHash } from "node:crypto";

import { z } from "zod";

import type { FieldConflict, FormBase, FormRules, FormState } from "../form-state";
import { parseOrThrow, ServiceError } from "./errors";

/**
 * Grenzen der Transaktion, in der ein Formular gespeichert wird: Ein
 * laufender Import kann die Zeile länger sperren — warten statt abbrechen.
 */
export const FORM_TX = { timeout: 60_000, maxWait: 15_000 };

/** Kurze Kennung eines gespeicherten Werts. */
export const formStamp = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

/**
 * Stand für das Formular aus gespeicherten Werten in Formularform. `keys`:
 * Vergleichswert einzelner Felder, wenn die Anzeige nicht nur vom Datensatz
 * selbst abhängt (Art einer Quelle).
 */
export function formState<V extends object, F extends string>(
  rules: FormRules<V, F>,
  values: V,
  keys: Partial<Record<F, string>> = {},
): FormState<V, F> {
  return {
    values,
    base: Object.fromEntries(rules.fields.map((f) => [f, formStamp(keys[f] ?? rules.key(values, f))])) as FormBase<F>,
  };
}

/** Kennungen je Feld, wie das Formular sie schickt; unbekannte Schlüssel stören nicht. */
const baseInput = z.record(z.string().max(64), { invalid_type_error: "Ungültige Stand-Kennung" }).optional();

export const parseFormBase = (base: unknown) => parseOrThrow(baseInput.safeParse(base ?? undefined));

/**
 * Felder der Änderung `data`, die seit dem Stand `base` anders gespeichert
 * wurden. Kein Konflikt, wenn heute schon dasselbe drinsteht. `now` ist der
 * heutige Stand, `after` der nach der Änderung. `special` entscheidet einzelne
 * Felder selbst (`undefined` = übliche Regel, `null` = kein Konflikt).
 */
export function staleFields<V extends object, F extends string>(
  rules: FormRules<V, F>,
  data: Record<string, unknown>,
  base: Record<string, string>,
  now: FormState<V, F>,
  after: FormState<V, F>,
  special?: (entry: FieldConflict<F>) => FieldConflict<F> | null | undefined,
): FieldConflict<F>[] {
  const out: FieldConflict<F>[] = [];
  for (const field of rules.fields) {
    // Ein Datum kommt als Datum oder als Wortlaut.
    if (data[field] === undefined && data[`${field}Phrase`] === undefined) continue;
    const entry = { field, label: rules.labelOf(now.values, field), current: rules.text(now.values, field, true) };
    const own = special?.(entry);
    if (own !== undefined) {
      if (own) out.push(own);
      continue;
    }
    if (base[field] && base[field] !== now.base[field] && after.base[field] !== now.base[field]) out.push(entry);
  }
  return out;
}

/** Bei veralteten Feldern CONFLICT mit den Feldern und dem heutigen Stand — gespeichert wird nichts. */
export function assertNotStale(conflicts: FieldConflict[], current: FormState<object>): void {
  if (conflicts.length === 0) return;
  throw new ServiceError(
    "CONFLICT",
    `Inzwischen von jemand anderem geändert: ${conflicts.map((c) => c.label).join(", ")}. Gespeichert wurde nichts.`,
    {
      issues: conflicts.map((c) => ({ path: [c.field], message: "Inzwischen von jemand anderem geändert." })),
      details: { conflicts, current },
    },
  );
}

/** Regelverstoß samt heutigem Stand (nur für Formulare, sonst unverändert). */
export const withCurrent = (err: unknown, current: FormState<object> | undefined): unknown =>
  current && err instanceof ServiceError
    ? new ServiceError(err.code, err.message, { issues: err.issues, details: { ...err.details, current } })
    : err;
