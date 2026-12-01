"use client";

import { useEffect, useState } from "react";

import { HelpLink } from "@/components/HelpLink";
import { INSTALL_PROMPT_EVENT } from "./PwaRegister";

/** Merkt „Nicht mehr zeigen“ in diesem Browser (localStorage). */
export const INSTALL_HINT_KEY = "stammbaum-installieren-hinweis";

type Mode = "hidden" | "prompt" | "ios";

/** Läuft die Seite schon als installierte App (eigenes Fenster)? */
function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone/iPad (iPadOS meldet sich als Mac — mit Touch). */
function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function dismissed(): boolean {
  try {
    return localStorage.getItem(INSTALL_HINT_KEY) === "aus";
  } catch {
    return false;
  }
}

/**
 * Dezenter Hinweis „Als App installieren“ auf der Startseite: Wo der Browser
 * die Installation anbietet (Chrome/Edge, Android: `beforeinstallprompt`),
 * ein Knopf „Installieren“; auf iPhone/iPad (kein solches Ereignis) eine
 * kurze Anleitung „Teilen → Zum Home-Bildschirm“. „Nicht mehr zeigen“ merkt
 * sich der Browser; in der installierten App erscheint er nie. Sonst (z. B.
 * Firefox, Safari am Mac) bleibt er unsichtbar — die Hilfe erklärt den Weg.
 */
export function InstallHint() {
  const [mode, setMode] = useState<Mode>("hidden");

  useEffect(() => {
    const update = () => {
      if (isStandalone() || dismissed()) return setMode("hidden");
      if (window.__stammbaumInstallPrompt) return setMode("prompt");
      setMode(isIos() ? "ios" : "hidden");
    };
    update();
    window.addEventListener(INSTALL_PROMPT_EVENT, update);
    return () => window.removeEventListener(INSTALL_PROMPT_EVENT, update);
  }, []);

  if (mode === "hidden") return null;

  const dismiss = () => {
    try {
      localStorage.setItem(INSTALL_HINT_KEY, "aus");
    } catch {
      // Ohne Speicher nur für diesen Aufruf ausblenden.
    }
    setMode("hidden");
  };

  const install = async () => {
    const p = window.__stammbaumInstallPrompt;
    if (!p) return;
    await p.prompt();
    // Das Angebot gilt nur einmal — danach (angenommen oder nicht) ausblenden.
    await p.userChoice.catch(() => null);
    window.__stammbaumInstallPrompt = null;
    setMode("hidden");
  };

  return (
    <aside
      aria-label="Als App installieren"
      className="card flex flex-wrap items-center gap-3 p-4 text-sm"
      data-testid="install-hint"
      data-mode={mode}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- statisches Symbol */}
      <img src="/icons/icon-192.png" alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-lg" />
      {/* Mindestbreite: Auf dem Telefon rutschen die Knöpfe in die nächste
          Zeile, statt den Text auf ein Wort je Zeile zusammenzudrücken. */}
      <div className="min-w-[12rem] flex-1">
        <p>
          {mode === "prompt" ? (
            <>Den Stammbaum als App installieren — mit eigenem Symbol und eigenem Fenster, ohne Browserleiste.</>
          ) : (
            <>
              Als App auf den Home-Bildschirm: in Safari auf <span className="font-semibold">Teilen</span> tippen, dann auf{" "}
              <span className="font-semibold">„Zum Home-Bildschirm“</span>.
            </>
          )}
        </p>
        <HelpLink to="alsApp" className="mt-1 text-sm" />
      </div>
      <div className="flex flex-wrap gap-2 max-sm:w-full">
        {mode === "prompt" && (
          <button type="button" className="btn-primary max-md:min-h-11" onClick={() => void install()}>
            Installieren
          </button>
        )}
        <button type="button" className="btn-secondary max-md:min-h-11" onClick={dismiss}>
          Nicht mehr zeigen
        </button>
      </div>
    </aside>
  );
}
