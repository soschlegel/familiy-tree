"use client";

import { useId, useState, type ReactNode } from "react";

import { DisclosureIcon } from "./DisclosureIcon";

/**
 * Bedienelemente, die auf dem Telefon (unter 640 px) eingeklappt sind, damit
 * der Inhalt — Baum bzw. Karte — beim Öffnen zu sehen ist. Ab `sm` steht
 * alles offen da und der Knopf fehlt. Allein über CSS, also ohne Sprung beim
 * Laden.
 */

/** Klassen des einklappbaren Teils; `contents` lässt die Anordnung der Leiste unverändert. */
export const phoneToolsClass = (open: boolean) => (open ? "contents" : "hidden sm:contents");

/** Aufklapp-Knopf, nur auf dem Telefon zu sehen. `controls`: Kennung(en) des eingeklappten Teils. */
export function PhoneToolsButton({
  open,
  onToggle,
  controls,
  testId,
  className = "btn-secondary px-2.5 font-normal",
  children,
}: {
  open: boolean;
  onToggle: () => void;
  controls: string;
  testId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      data-testid={testId}
      className={`${className} sm:hidden`}
    >
      <DisclosureIcon />
      {children}
    </button>
  );
}

/**
 * Ganze Leiste zum Einklappen: Knopf mit einer Kurzfassung (`summary`) über
 * die volle Breite, darunter die Bedienelemente. Ändert sich `resetKey` (es
 * wurde etwas gewählt), klappt sie wieder zu.
 */
export function PhoneDisclosure({
  summary,
  resetKey,
  defaultOpen = false,
  testId,
  children,
}: {
  summary: ReactNode;
  resetKey: string;
  defaultOpen?: boolean;
  testId: string;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [shownFor, setShownFor] = useState(resetKey);
  if (shownFor !== resetKey) {
    setShownFor(resetKey);
    setOpen(defaultOpen);
  }
  return (
    <>
      <PhoneToolsButton
        open={open}
        onToggle={() => setOpen((o) => !o)}
        controls={id}
        testId={testId}
        className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg text-left"
      >
        <span className="min-w-0 truncate">{summary}</span>
      </PhoneToolsButton>
      <div id={id} className={phoneToolsClass(open)}>
        {children}
      </div>
    </>
  );
}
