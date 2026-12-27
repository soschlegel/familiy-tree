import Link from "next/link";

import { HELP_LINKS, type HelpLinkKey } from "@/lib/help/links";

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
 * Kontexthilfe: kleiner Link zur passenden Seite der Anwender-Hilfe
 * (/hilfe/…). Standardtext „Wie funktioniert das?“; mit `compact` nur ein
 * „?“ im Kreis, der Text steht dann für Screenreader und als Tooltip da.
 * Der Kreis steht immer in derselben Zeile hinter dem, was er erklärt
 * (Überschrift, Beschriftung, Satz) — Größe und Tippfläche in app/globals.css.
 * Ziele in lib/help/links.ts (dort per Test gegen docs/anwender/ geprüft).
 * `newTab` öffnet die Hilfe in einem neuen Tab — in Formularen, damit
 * Eingaben nicht verloren gehen.
 */
export function HelpLink({
  to,
  label = "Wie funktioniert das?",
  compact = false,
  className = "",
  testId = "help-link",
  newTab = false,
}: {
  to: HelpLinkKey;
  label?: string;
  compact?: boolean;
  className?: string;
  testId?: string;
  newTab?: boolean;
}) {
  const href = HELP_LINKS[to];
  const target = newTab ? { target: "_blank", rel: "noopener" } : {};
  if (compact) {
    return (
      <Link
        href={href}
        {...target}
        title={label}
        data-testid={testId}
        className={`help-dot ${className}`}
      >
        <span aria-hidden className="help-circle">
          ?
        </span>
        <span className="sr-only">
          {label}
          {newTab && " (neuer Tab)"}
        </span>
      </Link>
    );
  }
  return (
    <Link href={href} {...target} data-testid={testId} className={`btn-link inline-flex items-center gap-1.5 ${className}`}>
      <span aria-hidden className="help-circle">
        ?
      </span>
      {label}
      {newTab && <span className="sr-only"> (neuer Tab)</span>}
    </Link>
  );
}
