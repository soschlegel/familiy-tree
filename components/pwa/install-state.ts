"use client";

import { useEffect, useState } from "react";

import { isAndroid, isIos, isStandalone } from "./platform";
import { INSTALL_PROMPT_EVENT } from "./PwaRegister";

/**
 * Gemeinsamer Stand „Als App installieren“ für den Hinweis auf der
 * Startseite (InstallHint), die Seite „Als App installieren“ (InstallApp,
 * /als-app) und den Menüeintrag (NavBar). Das Angebot des Browsers
 * (`beforeinstallprompt`) fängt `PwaRegister` im Root-Layout ab und legt es
 * in `window.__stammbaumInstallPrompt`.
 *
 * - `installed`: läuft als installierte App (eigenes Fenster).
 * - `prompt`: der Browser bietet die Installation an (Chrome, Edge, Android).
 * - `ios`, `android`, `desktop`: kein Angebot — Anleitung je Plattform.
 * - `unknown`: Server und erstes Rendern im Browser (vor der Hydration).
 */
export type InstallMode = "unknown" | "installed" | "prompt" | "ios" | "android" | "desktop";

/** Stand jetzt — nur im Browser aufrufen. */
export function currentInstallMode(): InstallMode {
  if (isStandalone()) return "installed";
  if (window.__stammbaumInstallPrompt) return "prompt";
  if (isIos()) return "ios";
  if (isAndroid()) return "android";
  return "desktop";
}

/**
 * Stand der Installation; folgt dem Angebot des Browsers, der Installation
 * und dem Anzeigemodus. Bis zur Hydration `unknown` — Server- und
 * Client-Ausgabe bleiben gleich.
 */
export function useInstallMode(): InstallMode {
  const [mode, setMode] = useState<InstallMode>("unknown");
  useEffect(() => {
    const update = () => setMode(currentInstallMode());
    update();
    const mq = window.matchMedia("(display-mode: standalone)");
    window.addEventListener(INSTALL_PROMPT_EVENT, update);
    mq.addEventListener?.("change", update);
    return () => {
      window.removeEventListener(INSTALL_PROMPT_EVENT, update);
      mq.removeEventListener?.("change", update);
    };
  }, []);
  return mode;
}

/**
 * Öffnet den Installationsdialog des Browsers. Das Angebot gilt nur einmal —
 * danach (angenommen oder nicht) ist es verbraucht; alle Anzeigen erfahren
 * das über `INSTALL_PROMPT_EVENT`. Ergebnis: `null`, wenn es kein Angebot gab.
 */
export async function promptInstall(): Promise<"accepted" | "dismissed" | null> {
  const p = window.__stammbaumInstallPrompt;
  if (!p) return null;
  await p.prompt();
  const choice = await p.userChoice.catch(() => null);
  window.__stammbaumInstallPrompt = null;
  window.dispatchEvent(new Event(INSTALL_PROMPT_EVENT));
  return choice?.outcome === "accepted" ? "accepted" : "dismissed";
}
