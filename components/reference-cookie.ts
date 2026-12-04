import { REFERENCE_COOKIE } from "@/lib/reference";

const YEAR = 60 * 60 * 24 * 365;

/**
 * Bezugsperson im Browser merken (Cookie `tree-bezug`, gilt für Baum, Karte,
 * Forschungs-Fortschritt und Personenseiten); `null` vergisst sie — dann gilt
 * wieder die eigene Person. Der Server prüft die Kennung bei jedem Aufruf auf
 * Sichtbarkeit (resolveReference), das Cookie selbst ist nur ein Wunsch.
 */
export function rememberReference(id: string | null) {
  try {
    document.cookie = id
      ? `${REFERENCE_COOKIE}=${encodeURIComponent(id)}; path=/; max-age=${YEAR}; samesite=lax`
      : `${REFERENCE_COOKIE}=; path=/; max-age=0; samesite=lax`;
  } catch {
    // ohne Cookie gilt die Wahl nur für die aktuelle Adresse
  }
}

/**
 * Parameter, die eine einmalige Wahl in der Adresse festhalten und nach
 * einem Wechsel der Bezugsperson wegfallen: `bezug` (vorübergehende Sicht),
 * `focus` (Mitte im Baum — die neue Bezugsperson rückt in die Mitte) und
 * `person` (einmalige Ansicht auf Karte und Fortschritt).
 */
export const REFERENCE_DROP_PARAMS = ["bezug", "focus", "person"] as const;

/** Aktuelle Adresse ohne die genannten Suchparameter (Pfad + Suche). */
export function addressWithout(names: readonly string[]): string {
  const url = new URL(window.location.href);
  for (const n of names) url.searchParams.delete(n);
  return url.pathname + url.search;
}
