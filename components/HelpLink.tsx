"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { HELP_LINKS, type HelpLinkKey } from "@/lib/help/links";
import { parseHelpHref } from "@/lib/help/section";
import { isPlainClick, useHelpWindow } from "./HelpWindow";

/**
 * Link „Hilfe“ in der Fußzeile (app/layout.tsx), nur für Angemeldete. Die
 * Fußzeile hat eine feste Höhe (--footer-h) — deshalb einzeilig, ohne
 * eigenen Innenabstand nach oben/unten.
 */
export function FooterHelpLink() {
  return (
    <>
      <span aria-hidden className="mx-2">
        ·
      </span>
      <Link href="/hilfe" className="link max-md:py-0" data-testid="footer-help">
        Hilfe
      </Link>
    </>
  );
}

/**
 * Verweis auf eine Stelle der Anwender-Hilfe mit eigenem Aussehen. Ein
 * gewöhnlicher Klick öffnet den Abschnitt im Fenster über der Seite
 * (HelpWindow) — Eingaben und Rollposition bleiben. Ohne JavaScript und mit
 * Strg-, Umschalt- oder mittlerem Klick ist es ein normaler Link zu /hilfe/….
 */
export function HelpAnchor({
  to,
  className,
  title,
  testId = "help-link",
  children,
}: {
  to: HelpLinkKey;
  className: string;
  title?: string;
  testId?: string;
  children: ReactNode;
}) {
  const openHelp = useHelpWindow();
  const href = HELP_LINKS[to];
  return (
    <Link
      href={href}
      // Meist öffnet der Link das Fenster — die Hilfeseite nicht vorab laden.
      prefetch={false}
      aria-haspopup={openHelp ? "dialog" : undefined}
      title={title}
      data-testid={testId}
      className={className}
      onClick={(e) => {
        const target = parseHelpHref(href);
        if (!openHelp || !target || !isPlainClick(e)) return;
        e.preventDefault();
        openHelp(target, e.currentTarget);
      }}
    >
      {children}
    </Link>
  );
}

/**
 * Kontexthilfe: kleiner Link, der die passende Stelle der Anwender-Hilfe im
 * Fenster zeigt (HelpAnchor). Standardtext „Wie funktioniert das?“; mit
 * `compact` nur ein „?“ im Kreis, der Text steht dann für Screenreader und als Tooltip da.
 * Der Kreis steht immer in derselben Zeile hinter dem, was er erklärt
 * (Überschrift, Beschriftung, Satz) — Größe und Tippfläche in app/globals.css.
 * Ziele in lib/help/links.ts (dort per Test gegen docs/anwender/ geprüft).
 */
export function HelpLink({
  to,
  label = "Wie funktioniert das?",
  compact = false,
  className = "",
  testId,
}: {
  to: HelpLinkKey;
  label?: string;
  compact?: boolean;
  className?: string;
  testId?: string;
}) {
  if (compact) {
    return (
      <HelpAnchor to={to} title={label} testId={testId} className={`help-dot ${className}`}>
        <span aria-hidden className="help-circle">
          ?
        </span>
        <span className="sr-only">{label}</span>
      </HelpAnchor>
    );
  }
  return (
    <HelpAnchor to={to} testId={testId} className={`btn-link inline-flex items-center gap-1.5 ${className}`}>
      <span aria-hidden className="help-circle">
        ?
      </span>
      {label}
    </HelpAnchor>
  );
}
