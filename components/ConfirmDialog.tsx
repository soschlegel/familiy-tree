"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

/** Eine Rückfrage: Frage als Überschrift, Folge als Text, benannter Knopf. */
export type ConfirmQuestion = {
  /** Die Frage selbst, z.B. „Bild wirklich löschen?“. */
  title: string;
  /** Folge: was passiert, was bleibt. Ein Satz als Text; Aufzählungen als eigene Absätze. */
  text: ReactNode;
  /** Beschriftung des bestätigenden Knopfs: das Verb der Aktion, nie „OK“. */
  confirmLabel: string;
  /** Löscht, überschreibt oder legt zusammen: Warnzeichen und roter Knopf. */
  danger?: boolean;
  /**
   * Wohin der Fokus danach geht. Nur nötig, wenn beim Fragen nicht der
   * auslösende Knopf den Fokus hat (etwa bei einer zweiten Rückfrage).
   */
  returnFocus?: HTMLElement | null;
};

type Pending = {
  question: ConfirmQuestion;
  /** Wer fragt: Verschwindet die Komponente, gilt die Frage als abgebrochen. */
  owner: object;
  opener: HTMLElement | null;
  resolve: (ok: boolean) => void;
};

type ConfirmApi = {
  ask: (question: ConfirmQuestion, owner: object) => Promise<boolean>;
  cancel: (owner: object) => void;
};

const ConfirmContext = createContext<ConfirmApi | null>(null);

/**
 * Hält die eine Dialog-Instanz der App (eingehängt in app/layout.tsx). Es ist
 * höchstens eine Rückfrage offen; eine zweite währenddessen gilt als
 * abgebrochen. Zurück im Browser bricht die offene Rückfrage ab, damit sie
 * nicht über einer anderen Seite stehen bleibt.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Pending | null>(null);
  const pending = useRef<Pending | null>(null);

  const settle = useCallback((ok: boolean) => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    setCurrent(null);
    const target = p.question.returnFocus ?? p.opener;
    if (target?.isConnected && target !== document.body) target.focus();
    p.resolve(ok);
  }, []);

  const api = useMemo<ConfirmApi>(
    () => ({
      ask: (question, owner) => {
        if (pending.current) return Promise.resolve(false);
        return new Promise<boolean>((resolve) => {
          const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          pending.current = { question, owner, opener, resolve };
          setCurrent(pending.current);
        });
      },
      cancel: (owner) => {
        if (pending.current?.owner === owner) settle(false);
      },
    }),
    [settle],
  );

  useEffect(() => {
    if (!current) return;
    const onBack = () => settle(false);
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, [current, settle]);

  return (
    <ConfirmContext.Provider value={api}>
      {children}
      {current && <ConfirmDialog question={current.question} onAnswer={settle} />}
    </ConfirmContext.Provider>
  );
}

/**
 * Rückfrage stellen: `if (!(await confirm({ title, text, confirmLabel }))) return;`
 * — `true` nur nach einem Klick auf den benannten Knopf.
 */
export function useConfirm(): (question: ConfirmQuestion) => Promise<boolean> {
  const api = useContext(ConfirmContext);
  if (!api) throw new Error("useConfirm braucht den ConfirmProvider (app/layout.tsx).");
  const [owner] = useState(() => ({}));
  useEffect(() => () => api.cancel(owner), [api, owner]);
  return useCallback((question) => api.ask(question, owner), [api, owner]);
}

/**
 * Das Fenster selbst: echtes `<dialog>` (showModal), der Fokus bleibt darin
 * und liegt zuerst auf „Abbrechen“ (Enter löscht nichts versehentlich).
 * Escape und ein Klick auf den abgedunkelten Hintergrund brechen ab.
 * Geantwortet wird erst, wenn das Fenster zu ist.
 */
function ConfirmDialog({ question, onAnswer }: { question: ConfirmQuestion; onAnswer: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const ok = useRef(false);
  const titleId = useId();
  const textId = useId();
  const { title, text, confirmLabel, danger = false } = question;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    cancelRef.current?.focus();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={textId}
      onClose={() => onAnswer(ok.current)}
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-stone-200 bg-surface p-0 text-left text-stone-900 shadow-xl backdrop:bg-stone-950/50 dark:border-stone-700 dark:text-stone-100"
      data-testid="confirm-dialog"
      data-danger={danger || undefined}
    >
      {/* Lange Dateinamen, Adressen und E-Mails brechen um. */}
      <div className="px-5 pb-3 pt-4 [overflow-wrap:anywhere]">
        <h2 id={titleId} className="section-title flex items-start gap-2">
          {danger && (
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              className="mt-1 h-5 w-5 shrink-0 fill-none stroke-red-700 stroke-2 dark:stroke-red-300"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M10 2.8 18.2 17H1.8L10 2.8Z" />
              <path d="M10 8v4M10 14.4v.1" />
            </svg>
          )}
          <span className="min-w-0">{title}</span>
        </h2>
        <div id={textId} className="mt-2 space-y-2 text-sm" data-testid="confirm-text">
          {typeof text === "string" ? <p>{text}</p> : text}
        </div>
      </div>
      {/* Bei langem Text rollt das Fenster; die Knöpfe bleiben unten stehen. */}
      <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-stone-200 bg-surface px-5 py-3 dark:border-stone-800">
        <button ref={cancelRef} type="button" className="btn-secondary" onClick={() => ref.current?.close()}>
          Abbrechen
        </button>
        <button
          type="button"
          className={danger ? "btn-danger" : "btn-primary"}
          onClick={() => {
            ok.current = true;
            ref.current?.close();
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
