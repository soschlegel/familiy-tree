/**
 * Aufklappbare Bereiche der Seite „Daten“ (/admin/data), die sich der Browser
 * merkt. Das Cookie nennt die offenen; der Server liest es und liefert die
 * Seite gleich so aus — ohne Flackern und ohne Abweichung beim Hydrieren.
 */
export const DATA_FOLDS = ["gedcom-format", "import-raw", "duplicate-cleanup", "backup-import", "import-previews"] as const;
export type DataFold = (typeof DATA_FOLDS)[number];

export const OPEN_FOLDS_COOKIE = "daten-offen";

/** Offene Bereiche aus dem Cookie-Wert; Unbekanntes (alte oder fremde Werte) fällt weg. */
export function parseOpenFolds(value: string | null | undefined): DataFold[] {
  const open = new Set((value ?? "").split("."));
  return DATA_FOLDS.filter((f) => open.has(f));
}

/** Offene Bereiche aus `document.cookie`. */
export function openFoldsFromCookies(cookies: string): DataFold[] {
  const prefix = `${OPEN_FOLDS_COOKIE}=`;
  return parseOpenFolds(cookies.split("; ").find((c) => c.startsWith(prefix))?.slice(prefix.length));
}

/** Cookie-Zeile zum Setzen im Browser: ein Jahr gültig, nur für diese Seite; ohne offene Bereiche gelöscht. */
export function openFoldsCookie(open: readonly DataFold[]): string {
  const value = DATA_FOLDS.filter((f) => open.includes(f)).join(".");
  return `${OPEN_FOLDS_COOKIE}=${value}; path=/admin/data; max-age=${value ? 60 * 60 * 24 * 365 : 0}; samesite=lax`;
}
