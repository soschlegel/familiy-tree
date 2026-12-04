"use client";

import { useEffect, useState } from "react";

import { HelpLink } from "@/components/HelpLink";
import { promptInstall, useInstallMode } from "./install-state";

/** Merkt „Nicht mehr zeigen“ in diesem Browser (localStorage). */
export const INSTALL_HINT_KEY = "stammbaum-installieren-hinweis";

function hintDismissed(): boolean {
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
 * Firefox, Safari am Mac) bleibt er unsichtbar. Dauerhaft erreichbar bleibt
 * die Installation auf der Seite „Als App installieren“ (InstallApp).
 */
export function InstallHint() {
  const mode = useInstallMode();
  // Bis zum Lesen des Speichers ausgeblendet — kein Aufblitzen.
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => setDismissed(hintDismissed()), []);

  if ((mode !== "prompt" && mode !== "ios") || dismissed) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(INSTALL_HINT_KEY, "aus");
    } catch {
      // Ohne Speicher nur für diesen Aufruf ausblenden.
    }
    setDismissed(true);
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
        {/* Das Angebot gilt nur einmal — danach verschwindet der Hinweis von selbst. */}
        {mode === "prompt" && (
          <button type="button" className="btn-primary max-md:min-h-11" onClick={() => void promptInstall()}>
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
