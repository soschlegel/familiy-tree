"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { navSectionFor } from "@/lib/nav-section";
import { RINGS_PRINT_PATH } from "@/lib/rings-print-path";
import { DisclosureIcon } from "./DisclosureIcon";
import { NAV_WIDTH_CLASS, PAGE_WIDTH_CLASS, pageWidthFor } from "./pageWidth";
import { useInstallMode } from "./pwa/install-state";
import { useDismiss } from "./useDismiss";

/**
 * `group: "admin"` = im Untermenü „Verwaltung“ statt in der Hauptzeile.
 * `hideWhenInstalled` = nur zeigen, solange die Seite nicht als installierte
 * App läuft („App installieren“, components/pwa/install-state.ts).
 */
export type NavItem = { href: string; label: string; group?: "admin"; hideWhenInstalled?: boolean };

/**
 * Kopfzeile. Auf breiten Bildschirmen eine Zeile, auf schmalen ein
 * aufklappbares Menü. Der aktuelle Bereich ist markiert (aria-current).
 */
export function NavBar({
  items,
  userLabel,
  signOut,
}: {
  items: NavItem[];
  userLabel: string;
  signOut: React.ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  // Nach einem Seitenwechsel ist das Menü wieder zu.
  useEffect(() => setOpen(false), [pathname]);

  // Klick daneben, Escape (Fokus zurück auf „Menü") und Tab aus dem Menü
  // heraus schließen es.
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, [menuRef, toggleRef], toggleRef);

  // In der installierten App hat „App installieren“ nichts mehr zu tun.
  const installed = useInstallMode() === "installed";
  const shown = installed ? items.filter((i) => !i.hideWhenInstalled) : items;

  // Zugehöriger Menüpunkt der Seite, auch auf Unterseiten (lib/nav-section.ts).
  const section = navSectionFor(pathname, shown.map((i) => i.href));

  // Untermenü „Verwaltung“ (ab lg): Familien, Benutzer, Änderungen, KI-Zugang …
  const mainItems = shown.filter((i) => !i.group);
  const adminItems = shown.filter((i) => i.group === "admin");
  const adminActive = adminItems.some((i) => i.href === section);
  const [adminOpen, setAdminOpen] = useState(false);
  const adminRef = useRef<HTMLUListElement>(null);
  const adminToggleRef = useRef<HTMLButtonElement>(null);
  useEffect(() => setAdminOpen(false), [pathname]);
  const closeAdmin = useCallback(() => setAdminOpen(false), []);
  useDismiss(adminOpen, closeAdmin, [adminRef, adminToggleRef], adminToggleRef);

  const linkClass = (active: boolean) =>
    `whitespace-nowrap rounded-full px-3 py-1 text-sm font-medium transition ${
      active
        ? "bg-accent-700 text-white dark:bg-accent-300 dark:text-stone-950"
        : "text-stone-600 hover:bg-stone-900/5 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-white/10 dark:hover:text-stone-50"
    }`;

  // Druckansicht der Ringe: ein Blatt ohne Kopfzeile (app/tree/print).
  if (pathname === RINGS_PRINT_PATH) return null;

  return (
    // pt: sicherer Bereich oben (Statusleiste/Kerbe der installierten App,
    // --safe-top in globals.css; sonst 0 — die 55 px bleiben).
    <header className="relative z-30 border-b border-stone-900/10 bg-surface/90 pt-[var(--safe-top)] backdrop-blur dark:border-white/10">
      {/* Unter md ist der Menü-Knopf 44 px hoch (Tippziel); der kleinere
          Innenabstand hält die Kopfzeile bei 55 px — damit rechnet die Baumseite.
          Breite wie der Inhalt der Seite (components/pageWidth.ts), damit
          Logo und Seitentitel auf einer Kante stehen. */}
      <nav
        aria-label="Hauptnavigation"
        // Immer dieselbe Kante, unabhängig von der Breitenstufe der Seite —
        // sonst springt die Kopfzeile beim Seitenwechsel (pageWidth.ts).
        className={`mx-auto flex ${NAV_WIDTH_CLASS} items-center gap-2 py-2.5 max-md:py-[5px]`}
      >
        <Link href="/" className="mr-4 flex items-center gap-2 max-lg:-my-2 max-lg:py-2" aria-label="Stammbaum — Startseite">
          <BrandMark />
          <span className="font-serif text-lg font-semibold tracking-tight">Stammbaum</span>
        </Link>

        <ul className="hidden items-center gap-1 lg:flex">
          {mainItems.map((item) => {
            const active = item.href === section;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={linkClass(active)}
                >
                  {item.label}
                </Link>
              </li>
            );
          })}
          {adminItems.length > 0 && (
            <li className="relative">
              <button
                ref={adminToggleRef}
                type="button"
                aria-expanded={adminOpen}
                aria-controls="admin-menu"
                data-active={adminActive || undefined}
                className={`${linkClass(adminActive)} inline-flex items-center gap-1`}
                onClick={() => setAdminOpen((o) => !o)}
              >
                Verwaltung
                <DisclosureIcon className="-mr-1 h-3.5 w-3.5 text-current" />
              </button>
              {adminOpen && (
                <ul
                  ref={adminRef}
                  id="admin-menu"
                  aria-label="Verwaltung"
                  className="absolute left-0 top-full z-40 mt-1.5 flex min-w-44 flex-col gap-1 rounded-xl border border-stone-200 bg-white p-1.5 shadow-lg dark:border-stone-800 dark:bg-stone-900"
                >
                  {adminItems.map((item) => {
                    const active = item.href === section;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className={`block ${linkClass(active)} py-1.5`}
                        >
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          )}
        </ul>

        {/* Bei knapper Breite (ab lg mit allen Menüpunkten) wird der Name
            gekürzt statt umzubrechen; vollständig steht er im Tooltip. */}
        <div className="ml-auto hidden min-w-0 items-center gap-3 text-sm lg:flex">
          <span className="muted min-w-0 truncate" title={userLabel}>
            {userLabel}
          </span>
          {signOut}
        </div>

        <button
          ref={toggleRef}
          type="button"
          className="btn-secondary ml-auto lg:hidden"
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen((o) => !o)}
        >
          <span aria-hidden>{open ? "✕" : "☰"}</span>
          Menü
        </button>
      </nav>

      {open && (
        <div
          ref={menuRef}
          id="mobile-menu"
          className="absolute inset-x-0 top-full z-40 border-b border-stone-200 bg-white px-4 pb-4 pt-2 shadow-lg lg:hidden dark:border-stone-800 dark:bg-stone-900"
        >
          <ul className="flex flex-col gap-1">
            {mainItems.map((item) => {
              const active = item.href === section;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`block ${linkClass(active)} py-3`}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
          {/* Auf dem Telefon kein zweites Aufklappen: die Verwaltung als
              beschriftete Gruppe im selben Menü. */}
          {adminItems.length > 0 && (
            <>
              <p id="mobile-admin-h" className="eyebrow mt-3 px-3">
                Verwaltung
              </p>
              <ul className="mt-1 flex flex-col gap-1" aria-labelledby="mobile-admin-h">
                {adminItems.map((item) => {
                  const active = item.href === section;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={`block ${linkClass(active)} py-3`}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-stone-200 pt-3 text-sm dark:border-stone-800">
            <span className="muted min-w-0 truncate">{userLabel}</span>
            {signOut}
          </div>
        </div>
      )}
    </header>
  );
}

/** Kleines Zeichen: Wurzel, Stamm und Krone als stilisierter Stammbaum. */
export function BrandMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
      <rect width="32" height="32" rx="9" className="fill-accent-700 dark:fill-accent-300" />
      <g className="stroke-white dark:stroke-stone-950" strokeWidth="1.8" fill="none" strokeLinecap="round">
        <path d="M16 25V15M16 15l-5-4M16 15l5-4M11 11V8M21 11V8" />
      </g>
      <g className="fill-brass-300 dark:fill-brass-600">
        <circle cx="11" cy="7.5" r="2.2" />
        <circle cx="21" cy="7.5" r="2.2" />
        <circle cx="16" cy="25.5" r="2.2" />
      </g>
    </svg>
  );
}

/**
 * Inhaltsbereich. Die Breite hängt von der Seite ab (components/pageWidth.ts):
 * Baum und Karte nutzen die volle Breite, Übersichten die Fensterbreite mit
 * mitwachsendem Rand, Formulare stehen mittig auf 48rem, alle anderen Seiten
 * bleiben bei 72rem.
 */
export function MainContainer({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const width = pageWidthFor(pathname);
  // Druckansicht: ohne Innenabstand, das Blatt bestimmt den Rand.
  if (pathname === RINGS_PRINT_PATH) {
    return (
      <main id="inhalt" className="w-full flex-1">
        {children}
      </main>
    );
  }
  return (
    <main
      id="inhalt"
      // flex-1: füllt die Höhe zwischen Kopf- und Fußzeile (body ist eine
      // Spalte, app/layout.tsx); w-full, weil auto-Ränder sonst die Breite
      // auf den Inhalt schrumpfen ließen.
      className={
        width === "voll"
          ? "w-full flex-1 px-2 py-3 sm:px-4"
          : `mx-auto w-full ${PAGE_WIDTH_CLASS[width]} flex-1 py-6`
      }
    >
      {children}
    </main>
  );
}
