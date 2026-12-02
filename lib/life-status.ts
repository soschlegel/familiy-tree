/**
 * Zentrale Regel „lebt noch / verstorben“ — reine Funktionen ohne
 * Datenbank. Alle Stellen, die danach unterscheiden (Startseite,
 * Geburtstage, Statistik, Rekorde, Lebenslauf, Forschungs-Fortschritt,
 * Datenlücken, Konsistenzprüfung, Lebensspanne, Baum, MCP), leiten es von
 * hier ab. Fachliche Beschreibung: docs/komponenten/bibliotheken.md
 * („lib/life-status.ts“).
 *
 * Zwei Stufen:
 * 1. **Als verstorben erfasst** (`isRecordedDeceased`): Häkchen „verstorben“
 *    (`Person.deceased`) oder irgendeine Sterbeangabe — Sterbedatum,
 *    Wortlaut des Sterbedatums, Sterbeort oder Todesursache. Das Häkchen
 *    erlaubt, jemanden als verstorben zu markieren, ohne ein Datum zu
 *    erfinden.
 * 2. **Vermutlich verstorben** (`presumedDeadByBirth`): nicht erfasst, aber
 *    laut Geburtsdatum über PRESUMED_LIFESPAN Jahre alt (bei ungenauem
 *    Datum zählt der späteste mögliche Zeitpunkt).
 *
 * Lebend ist, wer weder erfasst noch vermutlich verstorben ist
 * (`isLivingPerson`).
 */
import { PRESUMED_LIFESPAN } from "./consistency";
import { dateBounds, type FuzzyDate } from "./dates";

/** Sterbeangaben einer Person, wie sie in Datensätzen und DTOs vorkommen. */
export type DeathFacts = {
  /** Häkchen „verstorben“ (auch ohne Sterbedaten). */
  deceased?: boolean | null;
  /** Sterbedatum in beliebiger Form (Date, ISO-String, FuzzyDate) oder leer. */
  deathDate?: unknown;
  deathDatePhrase?: string | null;
  deathPlace?: string | null;
  deathCause?: string | null;
};

const hasText = (v: unknown) => typeof v === "string" && v.trim().length > 0;
const hasDate = (v: unknown) => v !== null && v !== undefined && v !== "";

/** Irgendeine Sterbeangabe: Datum, Wortlaut, Ort oder Ursache (ohne das Häkchen). */
export function hasDeathDetails(p: DeathFacts): boolean {
  return hasDate(p.deathDate) || hasText(p.deathDatePhrase) || hasText(p.deathPlace) || hasText(p.deathCause);
}

/** Als verstorben erfasst: Häkchen „verstorben“ oder irgendeine Sterbeangabe. */
export function isRecordedDeceased(p: DeathFacts): boolean {
  return p.deceased === true || hasDeathDetails(p);
}

/**
 * Verstorben, aber ohne Sterbedatum (nur Häkchen, Wortlaut, Ort oder
 * Ursache). Eingabe der reinen Auswertungen (lib/today.ts,
 * lib/statistics.ts, lib/records.ts) neben dem Sterbedatum.
 */
export function deceasedWithoutDeathDate(p: DeathFacts): boolean {
  return !hasDate(p.deathDate) && isRecordedDeceased(p);
}

/**
 * Laut Geburt älter als PRESUMED_LIFESPAN Jahre im Jahr `year`, wenn
 * spätestens zum Zeitpunkt `latestBirthMs` geboren (ms, Ende des
 * Geburtszeitraums). Unendlich bzw. ungültig = nein.
 */
export function bornOverLifespanAgo(latestBirthMs: number, year: number): boolean {
  if (!Number.isFinite(latestBirthMs)) return false;
  return year - new Date(latestBirthMs - 1).getUTCFullYear() > PRESUMED_LIFESPAN;
}

/** Vermutlich verstorben laut Geburtsdatum (ohne Rücksicht auf Sterbeangaben). */
export function presumedDeadByBirth(birth: FuzzyDate | null | undefined, year: number): boolean {
  if (!birth) return false;
  return bornOverLifespanAgo(dateBounds(birth).end, year);
}

/**
 * Lebt die Person im Jahr `year`? Nein, wenn sie als verstorben erfasst ist
 * (`recordedDeceased`, siehe isRecordedDeceased) oder vermutlich verstorben.
 */
export function isLivingPerson(recordedDeceased: boolean, birth: FuzzyDate | null | undefined, year: number): boolean {
  return !recordedDeceased && !presumedDeadByBirth(birth, year);
}
