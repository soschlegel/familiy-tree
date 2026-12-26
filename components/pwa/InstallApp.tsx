"use client";

import { useState } from "react";

import { promptInstall, useInstallMode } from "./install-state";
import { DisclosureIcon } from "../DisclosureIcon";

type Guide = "ios" | "android" | "desktop";

/** Anleitungen ohne Angebot des Browsers — Wortlaut wie docs/anwender/16-als-app.md. */
const GUIDES: Record<Guide, { title: string; steps: string[] }> = {
  ios: {
    title: "iPhone und iPad (Safari)",
    steps: [
      "Den Stammbaum in Safari öffnen.",
      "Auf „Teilen“ tippen (das Quadrat mit dem Pfeil nach oben).",
      "„Zum Home-Bildschirm“ wählen und „Hinzufügen“ tippen.",
    ],
  },
  android: {
    title: "Android (Chrome)",
    steps: [
      "Oben rechts auf die drei Punkte ⋮ tippen.",
      "„App installieren“ bzw. „Zum Startbildschirm hinzufügen“ wählen.",
      "Mit „Installieren“ bestätigen — das Symbol liegt dann auf dem Startbildschirm.",
    ],
  },
  desktop: {
    title: "Rechner (Windows, Mac, Linux)",
    steps: [
      "Chrome und Edge: rechts in der Adressleiste auf das Symbol zum Installieren klicken (ein Bildschirm mit Pfeil).",
      "Safari am Mac: Menü „Ablage“ → „Zum Dock hinzufügen“.",
      "Firefox kann Seiten nicht als App installieren — lege dir dort ein Lesezeichen an.",
    ],
  },
};

function Steps({ which }: { which: Guide }) {
  const g = GUIDES[which];
  return (
    <div data-testid={`install-guide-${which}`}>
      <p className="font-semibold">{g.title}</p>
      <ol className="mt-1 list-decimal space-y-0.5 pl-5">
        {g.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Seite „Als App installieren“ (/als-app): die Installation jederzeit von
 * Hand anstoßen — auch wenn der Hinweis auf der Startseite weggeklickt ist.
 * Bietet der Browser die Installation an (`beforeinstallprompt`), öffnet
 * „Installieren“ seinen Dialog; sonst steht die Anleitung für dieses Gerät
 * da, die übrigen zum Aufklappen. In der installierten App nur „Bereits
 * installiert“. Stand aus install-state (gemeinsam mit InstallHint).
 */
export function InstallApp() {
  const mode = useInstallMode();
  const [result, setResult] = useState<"accepted" | "dismissed" | null>(null);

  if (mode === "unknown") {
    return <div data-testid="install-app" data-mode={mode} className="min-h-24" />;
  }

  if (mode === "installed") {
    return (
      <div data-testid="install-app" data-mode={mode} className="text-sm">
        <p>
          <span className="font-semibold">Bereits installiert.</span> Du nutzt den Stammbaum gerade als App.
        </p>
      </div>
    );
  }

  // Ohne Angebot: die Anleitung für dieses Gerät, die anderen zum Aufklappen.
  const guide: Guide = mode === "ios" || mode === "android" ? mode : "desktop";
  const others = (["android", "ios", "desktop"] as const).filter((g) => g !== guide);

  return (
    <div data-testid="install-app" data-mode={mode} className="space-y-4 text-sm">
      {mode === "prompt" ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn-primary max-md:min-h-11 max-sm:w-full"
            onClick={() => void promptInstall().then(setResult)}
          >
            Installieren
          </button>
          <span className="muted">Dein Browser bietet die Installation direkt an.</span>
        </div>
      ) : (
        <div aria-live="polite" className="space-y-1">
          {result === "accepted" ? (
            <p className="alert-success" data-testid="install-app-result">
              Installiert. Öffne den Stammbaum ab jetzt über sein Symbol.
            </p>
          ) : result === "dismissed" ? (
            <p className="alert-info" data-testid="install-app-result">
              Nicht installiert. Mit der Anleitung unten geht es jederzeit auch von Hand.
            </p>
          ) : (
            <p className="muted">
              {mode === "ios"
                ? "Auf dem iPhone und iPad installierst du den Stammbaum über Safari:"
                : "Dein Browser bietet die Installation hier nicht direkt an — so geht es von Hand:"}
            </p>
          )}
        </div>
      )}

      {mode !== "prompt" && <Steps which={guide} />}
      {(mode === "android" || mode === "desktop") && (
        <p className="muted">
          Ist der Stammbaum auf diesem Gerät schon installiert, bietet der Browser das nicht noch einmal an — öffne ihn
          dann über sein Symbol.
        </p>
      )}

      <details>
        <summary className="disclosure font-semibold text-accent-700 max-md:py-3 dark:text-accent-300">
          <DisclosureIcon />
          {mode === "prompt" ? "Anleitung zum Installieren von Hand" : "Andere Geräte"}
        </summary>
        <div className="mt-2 space-y-3">
          {(mode === "prompt" ? (["android", "ios", "desktop"] as const) : others).map((g) => (
            <Steps key={g} which={g} />
          ))}
        </div>
      </details>
    </div>
  );
}
