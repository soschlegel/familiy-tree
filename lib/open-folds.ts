/**
 * Aufklappbare Bereiche der Seite „Daten“ (/admin/data), die sich der Browser
 * je angemeldeter Person merkt. Das Cookie nennt je Benutzer die offenen; der
 * Server liest es und liefert die Seite gleich so aus — ohne Flackern und ohne
 * Abweichung beim Hydrieren. Meldet sich am selben Gerät jemand anderes an,
 * ist bei ihm alles zu, und der Stand der ersten Person bleibt erhalten.
 */
export const DATA_FOLDS = ["gedcom-format", "import-raw", "duplicate-cleanup", "backup-import", "import-previews"] as const;
export type DataFold = (typeof DATA_FOLDS)[number];

export const OPEN_FOLDS_COOKIE = "daten-offen";

/** So viele Personen merkt sich ein Gerät; die zuletzt aktive steht vorn. */
const MAX_USERS = 5;
/** Trennt Personen bzw. Kennung und Bereiche; beides kommt in Kennungen nicht vor. */
const USER_SEPARATOR = "|";
const OWNER_SEPARATOR = "~";

/** Einträge „Kennung~bereich.bereich“ des Cookie-Werts; Unlesbares fällt weg. */
function entries(value: string | null | undefined): [string, DataFold[]][] {
  return (value ?? "")
    .split(USER_SEPARATOR)
    .map((part): [string, DataFold[]] => {
      const at = part.indexOf(OWNER_SEPARATOR);
      const open = new Set(at < 0 ? [] : part.slice(at + 1).split("."));
      return [at < 0 ? "" : part.slice(0, at), DATA_FOLDS.filter((f) => open.has(f))];
    })
    .filter(([user, open]) => /^[A-Za-z0-9_-]+$/.test(user) && open.length > 0);
}

/** Offene Bereiche dieser Person aus dem Cookie-Wert; Unbekanntes (alte oder fremde Werte) fällt weg. */
export function parseOpenFolds(value: string | null | undefined, userId: string): DataFold[] {
  return entries(value).find(([user]) => user === userId)?.[1] ?? [];
}

/** Wert des Cookies aus `document.cookie`. */
export function openFoldsValue(cookies: string): string {
  const prefix = `${OPEN_FOLDS_COOKIE}=`;
  return cookies.split("; ").find((c) => c.startsWith(prefix))?.slice(prefix.length) ?? "";
}

/** Offene Bereiche dieser Person aus `document.cookie`. */
export function openFoldsFromCookies(cookies: string, userId: string): DataFold[] {
  return parseOpenFolds(openFoldsValue(cookies), userId);
}

/**
 * Cookie-Zeile zum Setzen im Browser: ein Jahr gültig, nur für diese Seite.
 * `current` ist der bisherige Wert — die Einträge anderer Personen bleiben.
 * Ist bei niemandem mehr etwas offen, wird das Cookie gelöscht.
 */
export function openFoldsCookie(open: readonly DataFold[], userId: string, current = ""): string {
  const mine = DATA_FOLDS.filter((f) => open.includes(f));
  const others = entries(current).filter(([user]) => user !== userId);
  const all = [...(mine.length ? [[userId, mine] as [string, DataFold[]]] : []), ...others].slice(0, MAX_USERS);
  const value = all.map(([user, folds]) => `${user}${OWNER_SEPARATOR}${folds.join(".")}`).join(USER_SEPARATOR);
  return `${OPEN_FOLDS_COOKIE}=${value}; path=/admin/data; max-age=${value ? 60 * 60 * 24 * 365 : 0}; samesite=lax`;
}
