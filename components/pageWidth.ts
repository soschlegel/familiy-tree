/**
 * Breitenstufen der Seiten — zentral festgelegt, damit Kopfzeile und Inhalt
 * dieselbe Kante haben (components/NavBar.tsx: `NavBar`, `MainContainer`).
 *
 * - `standard`: wie bisher höchstens 72rem (1152 px). Formulare, Hilfe,
 *   Neuigkeiten, Suche, einspaltige Listen (Änderungen, Dubletten, Orte)
 *   und Verwaltungsseiten mit Erklärtext.
 * - `breit`: bis 2xl (1536 px) genau wie `standard` — auf Laptops ändert sich
 *   nichts —, ab 2xl bis 110rem (1760 px). Übersichten, Listen, Raster und
 *   Diagramme, die mehr Spalten zeigen können.
 * - `voll`: ganze Fensterbreite (Baum, Karte).
 *
 * Fließtext bleibt innerhalb jeder Stufe auf Lesebreite (`max-w-3xl`, bei
 * Seiteneinleitungen auch `max-w-2xl`): Zeilen über etwa 90 Zeichen liest
 * man schlechter.
 *
 * Liegt unter components/, weil Tailwind nur app/ und components/ nach
 * Klassennamen durchsucht (tailwind.config.ts).
 */
export type PageWidth = "standard" | "breit" | "voll";

/** Höchstbreite je Stufe (Tailwind-Klassen, ohne Innenabstand). */
export const PAGE_WIDTH_CLASS: Record<PageWidth, string> = {
  standard: "max-w-6xl",
  breit: "max-w-6xl 2xl:max-w-[110rem]",
  voll: "max-w-none",
};

/** Übersichten, die die Breite nutzen (exakter Pfad). */
const BREIT_EXACT = new Set([
  "/",
  "/people",
  "/research",
  "/statistics",
  "/records",
  "/progress",
  "/sources",
  "/admin/users",
]);

/** Detailseiten: /people/<id> und /sources/<id>, nicht aber …/edit, /people/new usw. */
const BREIT_DETAIL = /^\/(people|sources)\/(?!new$|merge$)[^/]+$/;

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** Welche Breitenstufe eine Seite bekommt. */
export function pageWidthFor(pathname: string): PageWidth {
  if (under(pathname, "/tree") || under(pathname, "/map")) return "voll";
  if (BREIT_EXACT.has(pathname) || BREIT_DETAIL.test(pathname)) return "breit";
  return "standard";
}
