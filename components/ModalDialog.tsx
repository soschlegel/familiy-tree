"use client";

import { useEffect, useRef, type ComponentPropsWithoutRef, type RefObject } from "react";

/**
 * Gemeinsames Fenster über der Seite (ConfirmDialog, HelpWindow): echtes
 * `<dialog>`, das sich beim Einhängen mit showModal öffnet. Der Fokus geht
 * auf `initialFocus` und bleibt im Fenster. Escape und ein Klick auf den
 * abgedunkelten Hintergrund schließen; danach läuft `onClose`. Größe und
 * Innenabstände bestimmt die aufrufende Stelle.
 */
export function ModalDialog({
  dialogRef,
  initialFocus,
  className = "",
  children,
  ...rest
}: Omit<ComponentPropsWithoutRef<"dialog">, "onClick" | "onPointerDown"> & {
  dialogRef: RefObject<HTMLDialogElement | null>;
  initialFocus: RefObject<HTMLElement | null>;
}) {
  const pressedOutside = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // Escape gilt nur dem Fenster, nicht auch der Seite dahinter (deren
    // Vollbild oder Menüs hören am Dokument bzw. Fenster des Browsers mit).
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") e.stopPropagation();
    };
    dialog.addEventListener("keydown", onKey);
    if (!dialog.open) {
      dialog.showModal();
      initialFocus.current?.focus();
    }
    return () => dialog.removeEventListener("keydown", onKey);
  }, [dialogRef, initialFocus]);

  return (
    <dialog
      {...rest}
      ref={dialogRef}
      // Das Ziel ist nur beim Hintergrund das <dialog> selbst. Auch der Druck
      // muss dort beginnen: Wer Text markiert und dabei über den Rand
      // hinausfährt, will das Fenster nicht schließen.
      onPointerDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressedOutside.current) dialogRef.current?.close();
      }}
      className={`m-auto overflow-y-auto rounded-xl border border-stone-200 bg-surface p-0 text-left text-stone-900 shadow-xl backdrop:bg-stone-950/50 dark:border-stone-700 dark:text-stone-100 ${className}`}
    >
      {children}
    </dialog>
  );
}
