"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";

import type { HelpHref } from "@/lib/help/markdown";
import { helpPageHref, type HelpSectionDto, type HelpTarget } from "@/lib/help/section";
import { apiFetch } from "./api-client";
import { hrefOf, renderHelpBlocks } from "./help-render";
import { ModalDialog } from "./ModalDialog";

type OpenHelp = (target: HelpTarget, opener: HTMLElement) => void;

const HelpWindowContext = createContext<OpenHelp | null>(null);

/** Öffnet das Hilfe-Fenster; null außerhalb des Providers (dann bleibt es beim Link). */
export const useHelpWindow = () => useContext(HelpWindowContext);

/** Gewöhnlicher Klick — nicht „in neuem Tab/Fenster öffnen“ (Strg, Cmd, Umschalt, mittlere Taste). */
export const isPlainClick = (e: MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * Hält das eine Hilfe-Fenster der App (eingehängt in app/layout.tsx).
 *
 * Beim Öffnen kommt ein Verlaufseintrag mit derselben Adresse dazu: „Zurück“
 * im Browser (Taste oder Geste am Telefon) nimmt ihn weg und schließt nur das
 * Fenster. Auf jedem anderen Weg geschlossen, geht die App diesen Schritt
 * selbst zurück, damit kein überzähliger Eintrag bleibt.
 */
export function HelpWindowProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ target: HelpTarget; opener: HTMLElement } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const isOpen = useRef(false);
  /** Der eigene Verlaufseintrag liegt noch obenauf. */
  const entry = useRef(false);
  /** history.back() ist unterwegs (läuft asynchron). */
  const leaving = useRef(false);

  const pushEntry = () => {
    window.history.pushState(null, "");
    entry.current = true;
  };

  const open = useCallback<OpenHelp>((target, opener) => {
    if (isOpen.current) return;
    isOpen.current = true;
    setCurrent({ target, opener });
    // Gleich nach dem Schließen wieder geöffnet: erst den Schritt zurück abwarten.
    if (!leaving.current) pushEntry();
  }, []);

  useEffect(() => {
    const onPopState = () => {
      if (leaving.current) {
        leaving.current = false;
        if (isOpen.current) pushEntry();
        return;
      }
      entry.current = false;
      dialogRef.current?.close();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Die Seite dahinter hat gewechselt: Das Fenster gehört nicht mehr dazu,
  // und der Verlauf ist weitergegangen.
  const pathname = usePathname();
  useEffect(() => {
    entry.current = false;
    dialogRef.current?.close();
  }, [pathname]);

  function onClose() {
    if (!current) return;
    isOpen.current = false;
    setCurrent(null);
    if (current.opener.isConnected) current.opener.focus({ preventScroll: true });
    if (entry.current) {
      entry.current = false;
      leaving.current = true;
      window.history.back();
    }
  }

  return (
    <HelpWindowContext.Provider value={open}>
      {children}
      {current && <HelpWindow dialogRef={dialogRef} start={current.target} onClose={onClose} />}
    </HelpWindowContext.Provider>
  );
}

/** Eine Stelle, an der man im Fenster schon war (für „Zurück zu …“). */
type Visited = { target: HelpTarget; section: HelpSectionDto; scroll: number };

/**
 * Das Fenster: Überschrift des Abschnitts, sein Text (derselbe Renderer wie
 * die Hilfeseite) und unten der Weg zur ganzen Hilfeseite. Verweise auf andere
 * Hilfestellen blättern im Fenster weiter; alles, was aus der Hilfe
 * hinausführt, öffnet einen neuen Tab — die Seite dahinter bleibt stehen.
 */
function HelpWindow({
  dialogRef,
  start,
  onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  start: HelpTarget;
  onClose: () => void;
}) {
  const [target, setTarget] = useState(start);
  const [section, setSection] = useState<HelpSectionDto | null>(null);
  const [failed, setFailed] = useState(false);
  const [visited, setVisited] = useState<Visited[]>([]);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const scrollTo = useRef(0);
  const titleId = useId();

  useEffect(() => {
    if (section) return;
    let stale = false;
    const query = target.hash ? `?section=${target.hash}` : "";
    void apiFetch<HelpSectionDto>(`/api/help/${target.slug}${query}`).then((res) => {
      if (stale) return;
      if (res.ok && res.data) setSection(res.data);
      else setFailed(true);
    });
    return () => {
      stale = true;
    };
  }, [target, section]);

  // Neuer Inhalt: Fokus auf die Überschrift (Vorlesen beginnt dort,
  // Pfeiltasten rollen das Fenster), Rollposition oben bzw. wie verlassen.
  useEffect(() => {
    if (!section) return;
    titleRef.current?.focus({ preventScroll: true });
    if (dialogRef.current) dialogRef.current.scrollTop = scrollTo.current;
  }, [section, dialogRef]);

  function show(next: HelpTarget) {
    // Der angeklickte Verweis verschwindet gleich; der Fokus bleibt im Fenster.
    closeRef.current?.focus({ preventScroll: true });
    if (section) setVisited([...visited, { target, section, scroll: dialogRef.current?.scrollTop ?? 0 }]);
    scrollTo.current = 0;
    setTarget(next);
    setSection(null);
    setFailed(false);
  }

  function back() {
    const last = visited[visited.length - 1];
    setVisited(visited.slice(0, -1));
    scrollTo.current = last.scroll;
    setTarget(last.target);
    setSection(last.section);
    setFailed(false);
  }

  function link(href: HelpHref, children: ReactNode[], key: number): ReactNode {
    if (href.kind === "help" || href.kind === "anchor") {
      const next = { slug: href.kind === "help" ? href.slug : target.slug, hash: href.hash };
      return (
        <a
          key={key}
          href={helpPageHref(next)}
          className="link"
          onClick={(e) => {
            if (!isPlainClick(e)) return;
            e.preventDefault();
            show(next);
          }}
        >
          {children}
        </a>
      );
    }
    return (
      <a key={key} href={hrefOf(href)} target="_blank" rel="noopener noreferrer" className="link">
        {children}
        <span className="sr-only"> (neuer Tab)</span>
      </a>
    );
  }

  const previous = visited[visited.length - 1];

  return (
    <ModalDialog
      dialogRef={dialogRef}
      initialFocus={closeRef}
      aria-labelledby={titleId}
      onClose={onClose}
      data-testid="help-window"
      // Telefon: fast bildschirmfüllend; die Größe springt beim Laden nicht.
      className="max-h-[calc(100dvh-2rem)] min-h-48 w-[min(46rem,calc(100vw-2rem))] overscroll-contain max-md:h-[calc(100dvh-1rem-var(--safe-top)-var(--safe-bottom))] max-md:max-h-none max-md:w-[calc(100vw-1rem)] max-md:max-w-none"
    >
      <div className="flex min-h-[inherit] flex-col max-md:min-h-full">
        <div className="sticky top-0 z-10 border-b border-stone-200 bg-surface px-5 pb-3 pt-4 dark:border-stone-800">
          {previous && (
            <button type="button" className="btn-link max-w-full text-left text-sm max-md:min-h-11" onClick={back} data-testid="help-window-back">
              ← Zurück zu „{previous.section.title}“
            </button>
          )}
          <p className="eyebrow">{section && section.level > 1 ? `Hilfe · ${section.topicTitle}` : "Hilfe"}</p>
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className="section-title text-xl outline-none [overflow-wrap:anywhere]">
            {section?.title ?? (failed ? "Gerade nicht erreichbar" : "Einen Moment …")}
          </h2>
        </div>
        <div className="flex-1 px-5 py-4">
          {section ? (
            renderHelpBlocks(section.blocks, { link, baseLevel: section.level })
          ) : failed ? (
            <p role="alert" className="alert-warning">
              Die Erklärung lässt sich hier gerade nicht laden. Du findest sie auch auf der Hilfeseite — der Link steht unten.
            </p>
          ) : (
            <p role="status" className="text-sm muted">
              Die Hilfe wird geladen …
            </p>
          )}
        </div>
        <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 bg-surface px-5 py-3 dark:border-stone-800">
          <a
            href={helpPageHref(target)}
            target="_blank"
            rel="noopener"
            className="btn-link inline-flex items-center text-sm max-md:min-h-11"
            data-testid="help-window-page"
          >
            Ganze Hilfeseite öffnen
            <span aria-hidden>&nbsp;↗</span>
            <span className="sr-only"> (neuer Tab)</span>
          </a>
          <button ref={closeRef} type="button" className="btn-secondary max-md:min-h-11" onClick={() => dialogRef.current?.close()}>
            Schließen
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
