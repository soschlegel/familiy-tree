"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/** Was der Dialog fragt; `null` = geschlossen. */
export type ConfirmRequest = {
  title: string;
  /** Erklärung: was passiert, was bleibt. */
  body: ReactNode;
  /** Beschriftung des bestätigenden Knopfs, z.B. „Endgültig löschen“. */
  confirmLabel: string;
  /** Rot statt Hauptfarbe — für Löschen. */
  danger?: boolean;
  onConfirm: () => void | Promise<unknown>;
};

/**
 * Rückfrage als echtes `<dialog>` (showModal) statt `confirm()`: Platz für
 * eine Aufzählung, was gelöscht wird und was bleibt, und ein deutlich
 * benannter Knopf. Fokus bleibt im Dialog und liegt zuerst auf „Abbrechen“
 * (Enter löscht nichts versehentlich); Escape und ein Klick auf den
 * abgedunkelten Hintergrund schließen; danach kehrt der Fokus zum auslösenden
 * Knopf zurück.
 */
export function ConfirmDialog({
  request,
  onClose,
  testId = "confirm-dialog",
}: {
  request: ConfirmRequest | null;
  onClose: () => void;
  testId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (request && !dialog.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      cancelRef.current?.focus();
    } else if (!request && dialog.open) {
      dialog.close();
    }
  }, [request]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onClose={() => {
        onClose();
        opener.current?.focus();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close();
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-stone-200 bg-surface p-0 text-left text-stone-900 shadow-xl backdrop:bg-stone-950/50 dark:border-stone-700 dark:text-stone-100"
      data-testid={testId}
    >
      {request && (
        <>
          <div className="px-5 pb-3 pt-4">
            <h2 id={titleId} className="section-title">
              {request.title}
            </h2>
            <div id={bodyId} className="mt-2 space-y-2 text-sm">
              {request.body}
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-stone-200 px-5 py-3 dark:border-stone-800">
            <button ref={cancelRef} type="button" className="btn-secondary" onClick={() => ref.current?.close()}>
              Abbrechen
            </button>
            <button
              type="button"
              className={request.danger ? "btn-danger" : "btn-primary"}
              onClick={() => {
                const run = request.onConfirm;
                ref.current?.close();
                void run();
              }}
            >
              {request.confirmLabel}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
