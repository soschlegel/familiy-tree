"use client";

import { useEffect } from "react";

/** Vom Browser angebotene Installation (Chromium: Chrome, Edge, Android). */
export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

declare global {
  interface Window {
    __stammbaumInstallPrompt?: InstallPromptEvent | null;
  }
}

/** Ereignis an `window`: Das Installationsangebot ist da oder weg. */
export const INSTALL_PROMPT_EVENT = "stammbaum-install-prompt";

/**
 * Meldet den Service Worker an (/sw.js, docs/komponenten/pwa.md) und merkt
 * sich `beforeinstallprompt`, damit der Hinweis „Als App installieren“
 * (InstallHint) es auch später nutzen kann. Im Root-Layout, auf jeder Seite.
 *
 * Nur im Produktions-Build: Im Entwicklungsserver ändern sich Dateien ohne
 * neuen Namen — dort wird ein zuvor angemeldeter Worker abgemeldet.
 */
export function PwaRegister() {
  useEffect(() => {
    const onPrompt = (e: Event) => {
      // Die Mini-Infoleiste des Browsers unterdrücken; angeboten wird über den Hinweis.
      e.preventDefault();
      window.__stammbaumInstallPrompt = e as InstallPromptEvent;
      window.dispatchEvent(new Event(INSTALL_PROMPT_EVENT));
    };
    const onInstalled = () => {
      window.__stammbaumInstallPrompt = null;
      window.dispatchEvent(new Event(INSTALL_PROMPT_EVENT));
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);

    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        // updateViaCache "none": /sw.js nie aus dem HTTP-Cache prüfen — eine
        // neue Version kommt beim nächsten Seitenaufruf an.
        navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => undefined);
      } else {
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => regs.forEach((r) => void r.unregister()))
          .catch(() => undefined);
      }
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  return null;
}
