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
import { goOn, historySteps, readTrail, trailState, type HelpTrail } from "@/lib/help/trail";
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
 * Jede Erklärung im Fenster hat einen Verlaufseintrag mit derselben Adresse
 * (lib/help/trail.ts): „Zurück“ im Browser (Taste oder Geste am Telefon) führt
 * zur vorigen Erklärung und bei der ersten aus dem Fenster, „Vor“ wieder hin.
 * „Schließen“ geht alle eigenen Einträge auf einmal zurück.
 */
export function HelpWindowProvider({ children }: { children: ReactNode }) {
  const [trail, setTrail] = useState<HelpTrail>([]);
  /** Zählt die Öffnungen: Jede bekommt ein frisches Fenster. */
  const [session, setSession] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  /** Was das Fenster zeigt (wie `trail`, sofort lesbar). */
  const shown = useRef<HelpTrail>([]);
  /** Zu welchem Weg der aktuelle Verlaufseintrag gehört. */
  const entry = useRef<HelpTrail>([]);
  /** history.go() ist unterwegs (läuft asynchron). */
  const travelling = useRef(false);

  const show = useCallback((next: HelpTrail) => {
    const before = shown.current;
    shown.current = next;
    if (before.length && !next.length) {
      // Erst zu, dann der Fokus: Solange das Fenster offen ist, nimmt die Seite ihn nicht an.
      dialogRef.current?.close();
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    }
    if (!before.length && next.length) setSession((n) => n + 1);
    setTrail(next);
  }, []);

  /** Verlauf an das Gezeigte angleichen; ist ein Schritt unterwegs, erst danach. */
  const syncHistory = useCallback(() => {
    if (travelling.current) return;
    const { back, push } = historySteps(entry.current, shown.current);
    if (back) {
      travelling.current = true;
      window.history.go(-back);
      return;
    }
    if (!push.length) return;
    // Lädt Next.js die Seite dahinter neu, geht der Vermerk am Eintrag verloren.
    if (entry.current.length && !readTrail(window.history.state).length) {
      window.history.replaceState(trailState(entry.current), "");
    }
    for (const t of push) window.history.pushState(trailState(t), "");
    entry.current = shown.current;
  }, []);

  const change = useCallback(
    (next: HelpTrail) => {
      show(next);
      syncHistory();
    },
    [show, syncHistory],
  );

  const open = useCallback<OpenHelp>(
    (target, from) => {
      if (shown.current.length) return;
      opener.current = from;
      change([{ ...target, title: null }]);
    },
    [change],
  );

  useEffect(() => {
    const onPopState = () => {
      entry.current = readTrail(window.history.state);
      if (travelling.current) {
        travelling.current = false;
        syncHistory();
      } else show(entry.current);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [show, syncHistory]);

  // Seite geladen oder gewechselt: Es gilt, was am Verlaufseintrag steht —
  // auf einer neuen Seite nichts, nach dem Neuladen die offene Erklärung.
  const pathname = usePathname();
  useEffect(() => {
    travelling.current = false;
    entry.current = readTrail(window.history.state);
    show(entry.current);
  }, [pathname, show]);

  return (
    <HelpWindowContext.Provider value={open}>
      {children}
      {trail.length > 0 && (
        <HelpWindow
          key={session}
          dialogRef={dialogRef}
          trail={trail}
          onShow={(title, next) => change(goOn(shown.current, title, next))}
          onBack={() => change(shown.current.slice(0, -1))}
          onClose={() => {
            if (shown.current.length) change([]);
          }}
        />
      )}
    </HelpWindowContext.Provider>
  );
}

/**
 * Das Fenster: Überschrift des Abschnitts, sein Text (derselbe Renderer wie
 * die Hilfeseite) und unten der Weg zur ganzen Hilfeseite. Verweise auf andere
 * Hilfestellen blättern im Fenster weiter; alles, was aus der Hilfe
 * hinausführt, öffnet einen neuen Tab — die Seite dahinter bleibt stehen.
 */
function HelpWindow({
  dialogRef,
  trail,
  onShow,
  onBack,
  onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  trail: HelpTrail;
  /** Weiterblättern; `title` ist die Überschrift der verlassenen Erklärung. */
  onShow: (title: string, next: HelpTarget) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const depth = trail.length;
  const target = trail[depth - 1];
  const previous = depth > 1 ? trail[depth - 2] : null;
  const href = helpPageHref(target);
  /** Schon geladene Abschnitte je Hilfeadresse. */
  const [sections, setSections] = useState<Record<string, HelpSectionDto>>({});
  const section = sections[href] ?? null;
  const [failed, setFailed] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  /** Rollposition je Station des Wegs. */
  const scrolls = useRef<number[]>([]);
  const titleId = useId();

  useEffect(() => {
    setFailed(false);
    if (section) return;
    let stale = false;
    const { slug, hash } = target;
    void apiFetch<HelpSectionDto>(`/api/help/${slug}${hash ? `?section=${hash}` : ""}`).then((res) => {
      if (stale) return;
      if (res.ok && res.data) {
        const { data } = res;
        setSections((all) => ({ ...all, [href]: data }));
      } else setFailed(true);
    });
    return () => {
      stale = true;
    };
    // `target` ist durch die Adresse bestimmt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [href, section]);

  // Neuer Inhalt: Fokus auf die Überschrift (Vorlesen beginnt dort,
  // Pfeiltasten rollen das Fenster), Rollposition oben bzw. wie verlassen.
  // Solange geladen wird, bleibt der Fokus auf „Schließen“ im Fenster.
  useEffect(() => {
    if (!section) {
      closeRef.current?.focus({ preventScroll: true });
      return;
    }
    titleRef.current?.focus({ preventScroll: true });
    if (dialogRef.current) dialogRef.current.scrollTop = scrolls.current[depth - 1] ?? 0;
  }, [section, depth, dialogRef]);

  function follow(next: HelpTarget) {
    if (!section) return;
    // Was hinter dieser Station lag, gibt es nicht mehr.
    scrolls.current.length = depth;
    onShow(section.title, next);
  }

  function link(to: HelpHref, children: ReactNode[], key: number): ReactNode {
    if (to.kind === "help" || to.kind === "anchor") {
      const next = { slug: to.kind === "help" ? to.slug : target.slug, hash: to.hash };
      return (
        <a
          key={key}
          href={helpPageHref(next)}
          className="link"
          onClick={(e) => {
            if (!isPlainClick(e)) return;
            e.preventDefault();
            follow(next);
          }}
        >
          {children}
        </a>
      );
    }
    return (
      <a key={key} href={hrefOf(to)} target="_blank" rel="noopener noreferrer" className="link">
        {children}
        <span className="sr-only"> (neuer Tab)</span>
      </a>
    );
  }

  return (
    <ModalDialog
      dialogRef={dialogRef}
      initialFocus={closeRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onScroll={(e) => {
        scrolls.current[depth - 1] = e.currentTarget.scrollTop;
      }}
      data-testid="help-window"
      // Telefon: fast bildschirmfüllend; die Größe springt beim Laden nicht.
      className="max-h-[calc(100dvh-2rem)] min-h-48 w-[min(46rem,calc(100vw-2rem))] overscroll-contain max-md:h-[calc(100dvh-1rem-var(--safe-top)-var(--safe-bottom))] max-md:max-h-none max-md:w-[calc(100vw-1rem)] max-md:max-w-none"
    >
      <div className="flex min-h-[inherit] flex-col max-md:min-h-full">
        <div className="sticky top-0 z-10 border-b border-stone-200 bg-surface px-5 pb-3 pt-4 dark:border-stone-800">
          {previous && (
            <button type="button" className="btn-link max-w-full text-left text-sm max-md:min-h-11" onClick={onBack} data-testid="help-window-back">
              ← Zurück{previous.title && ` zu „${previous.title}“`}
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
            href={href}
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
