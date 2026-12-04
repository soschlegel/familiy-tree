/**
 * Breitenstufen der Seiten — zentral festgelegt, damit Kopfzeile und Inhalt
 * dieselbe Kante haben (components/NavBar.tsx: `NavBar`, `MainContainer`).
 *
 * - `standard`: höchstens 72rem (1152 px). Formulare, Hilfe, Neuigkeiten,
 *   Suche, die chronologische Liste der Änderungen, Tabellen zum Bearbeiten
 *   (Orte zuordnen) und Verwaltungsseiten mit Erklärtext — dort würden mehr
 *   Breite nur die Zeilen verlängern.
 * - `breit`: ganze Fensterbreite ohne Obergrenze, mit einem Seitenrand, der
 *   mit dem Fenster wächst (3 % der Breite, mindestens 1 rem, höchstens
 *   4 rem). Übersichten, Listen, Raster und Diagramme, dazu die Verwaltung
 *   von Benutzern und Zugriffen (Karten je Benutzer). Inhalt auf einer
 *   solchen Seite bekommt keine eigene Höchstbreite ohne `mx-auto` — sonst
 *   klebt er links, und der Rest des Fensters bleibt leer.
 * - `voll`: ganze Fensterbreite mit schmalem Rand (Baum, Karte).
 *
 * Auf `breit`-Seiten ergibt sich die Spaltenzahl aus dem Platz: fließende
 * Raster und Aufteilungen aus app/globals.css (`cols-person`, `cols-source`,
 * `cols-metric`, `cols-hint`, `cols-card`, `cols-panel`, `cols-entry`,
 * `cols-section`, `cols-user`, `cols-field`, `flow-panels`, `split`) — je Inhaltsart eine benannte
 * Mindestbreite statt fester Spaltenzahlen je Breakpoint.
 *
 * Fließtext bleibt innerhalb jeder Stufe auf Lesebreite (`max-w-3xl`, bei
 * Seiteneinleitungen auch `max-w-2xl`): Zeilen über etwa 90 Zeichen liest
 * man schlechter.
 *
 * Liegt unter components/, weil Tailwind nur app/ und components/ nach
 * Klassennamen durchsucht (tailwind.config.ts).
 */
export type PageWidth = "standard" | "breit" | "voll";

/** Höchstbreite und waagerechter Innenabstand je Stufe (Tailwind-Klassen). */
export const PAGE_WIDTH_CLASS: Record<PageWidth, string> = {
  standard: "max-w-6xl px-4",
  breit: "max-w-none px-[clamp(1rem,3vw,4rem)]",
  voll: "max-w-none px-4",
};

/**
 * Kopfzeile: auf jeder Seite dieselbe Kante (ganze Breite mit dem
 * mitwachsenden Rand von `breit`). Sie folgt bewusst NICHT der Stufe der
 * Seite — sonst springen Logo und Menü beim Wechsel zwischen zentrierten und
 * breiten Seiten (Rückmeldung des Eigentümers, 04.12.2026).
 */
export const NAV_WIDTH_CLASS = PAGE_WIDTH_CLASS.breit;

/** Übersichten, die die Breite nutzen (exakter Pfad). */
const BREIT_EXACT = new Set([
  "/",
  "/people",
  "/research",
  "/research/duplicates",
  "/statistics",
  "/records",
  "/progress",
  "/sources",
  "/admin/users",
  "/admin/families",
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
