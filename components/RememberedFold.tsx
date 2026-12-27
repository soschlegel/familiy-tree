"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { openFoldsCookie, openFoldsValue, parseOpenFolds, type DataFold } from "@/lib/open-folds";

const InitialFolds = createContext<{ open: readonly DataFold[]; userId: string }>({ open: [], userId: "" });

/**
 * Reicht die gemerkten offenen Bereiche der angemeldeten Person (vom Server
 * aus dem Cookie gelesen) an alle `RememberedFold` darin weiter.
 */
export function RememberedFolds({ open, userId, children }: { open: readonly DataFold[]; userId: string; children: ReactNode }) {
  return <InitialFolds.Provider value={{ open, userId }}>{children}</InitialFolds.Provider>;
}

function readOpen(userId: string): DataFold[] {
  try {
    return parseOpenFolds(openFoldsValue(document.cookie), userId);
  } catch {
    return [];
  }
}

function remember(fold: DataFold, open: boolean, userId: string) {
  try {
    const now = readOpen(userId);
    if (now.includes(fold) !== open) {
      document.cookie = openFoldsCookie(open ? [...now, fold] : now.filter((f) => f !== fold), userId, openFoldsValue(document.cookie));
    }
  } catch {
    // Ohne Cookies gilt der Zustand nur bis zum Neuladen.
  }
}

/**
 * `<details>`, das sich auf diesem Gerät je angemeldeter Person merkt, ob es offen ist (Cookie,
 * lib/open-folds.ts). Den Zustand führt der Browser; React setzt nur den
 * Anfangswert. `onOpen` läuft bei jedem Aufklappen und wenn der Bereich schon
 * offen erscheint.
 */
export function RememberedFold({ fold, onOpen, ...props }: { fold: DataFold; onOpen?: () => void } & Omit<ComponentProps<"details">, "open" | "onToggle" | "ref">) {
  const { open: initialOpen, userId } = useContext(InitialFolds);
  const given = initialOpen.includes(fold);
  const [initial] = useState(given);
  const ref = useRef<HTMLDetailsElement>(null);

  // Vor dem ersten Zeichnen im Browser abgleichen.
  useLayoutEffect(() => {
    const el = ref.current!;
    // Schon vor dem Hydrieren geklickt: gilt und wird gemerkt. Sonst zählt das
    // Cookie — beim Zurückblättern kann der Stand vom Server älter sein.
    if (el.open !== initial) remember(fold, el.open, userId);
    else el.open = readOpen(userId).includes(fold);
    if (el.open) onOpen?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur beim Einhängen
  }, []);

  return (
    <details
      {...props}
      ref={ref}
      open={initial}
      onToggle={(e) => {
        // toggle innerer <details> steigt in React auf — hier zählt nur dieses.
        if (e.target !== e.currentTarget) return;
        remember(fold, e.currentTarget.open, userId);
        if (e.currentTarget.open) onOpen?.();
      }}
    />
  );
}
