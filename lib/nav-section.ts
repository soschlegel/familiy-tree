/**
 * Welcher Menüpunkt der Kopfzeile gehört zu einer Seite? (components/NavBar.tsx)
 *
 * Grundregel: der Menüpunkt, unter dessen Adresse die Seite liegt
 * (`/people/<id>` → `/people`). Seiten, deren Adresse unter keinem Menüpunkt
 * liegt, stehen in `HOME_OF` mit dem Bereich, von dem aus man sie erreicht.
 * Ohne Zuordnung (Startseite, Neuigkeiten) ist nichts markiert.
 */
const HOME_OF: Record<string, string> = {
  "/kinship": "/research",
  "/progress": "/research",
  "/records": "/statistics",
  "/places": "/map",
  "/admin/places": "/admin/data",
};

const isUnder = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** Adresse des zugehörigen Menüpunkts aus `hrefs`, sonst `null`. */
export function navSectionFor(pathname: string, hrefs: readonly string[]): string | null {
  const own = hrefs.filter((h) => isUnder(pathname, h)).sort((a, b) => b.length - a.length)[0];
  if (own) return own;
  const base = Object.keys(HOME_OF).find((b) => isUnder(pathname, b));
  return base && hrefs.includes(HOME_OF[base]) ? HOME_OF[base] : null;
}
