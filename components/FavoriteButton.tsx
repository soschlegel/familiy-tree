"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiFetch, jsonBody } from "./api-client";

/** Stern: gefüllt = Favorit, Umriss = keiner. */
export function StarIcon({ filled, className = "h-4 w-4" }: { filled: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={className} fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M10 2.2l2.35 4.9 5.35.72-3.9 3.73.96 5.3L10 14.3l-4.76 2.55.96-5.3-3.9-3.73 5.35-.72z" />
    </svg>
  );
}

/**
 * Stern zum An- und Abwählen eines Favoriten (lib/services/favorites.ts,
 * PUT /api/me/favorites). Ein Umschalter mit `aria-pressed`; der zugängliche
 * Name bleibt gleich („Favorit“ bzw. „Favorit: Name“), der Zustand steckt in
 * `aria-pressed`. Der Stern wechselt sofort; schlägt das Speichern fehl,
 * springt er zurück und eine Meldung erscheint.
 *
 * - `variant="button"`: Knopf mit Text (Personenseite).
 * - `variant="icon"`: nur der Stern, ≥ 44 px Tippfläche auf dem Telefon
 *   (Personenliste).
 */
export function FavoriteButton({
  personId,
  personName,
  initial,
  variant = "button",
  className = "",
}: {
  personId: string;
  personName: string;
  initial: boolean;
  variant?: "button" | "icon";
  className?: string;
}) {
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    const next = !on;
    setOn(next);
    setBusy(true);
    setError(null);
    const res = await apiFetch("/api/me/favorites", jsonBody("PUT", { personId, favorite: next }));
    setBusy(false);
    if (!res.ok) {
      setOn(!next);
      setError(res.message);
      return;
    }
    // Startseite, Filter „Nur Favoriten“ und Baum lesen den Stand beim Server.
    router.refresh();
  }

  const title = on ? "Favorit — anklicken zum Entfernen" : "Als Favorit markieren";
  const error_ = error && (
    <p role="alert" className={variant === "icon" ? "sr-only" : "basis-full text-sm text-red-700 dark:text-red-400"}>
      {error}
    </p>
  );

  if (variant === "icon") {
    return (
      <>
        <button
          type="button"
          aria-pressed={on}
          aria-label={`Favorit: ${personName}`}
          title={error ?? title}
          disabled={busy}
          data-testid="favorite-toggle"
          data-favorite={on ? "true" : "false"}
          onClick={() => void toggle()}
          className={`flex h-8 w-8 items-center justify-center rounded-full transition max-md:h-11 max-md:w-11 ${
            on
              ? "text-brass-600 hover:bg-brass-100 dark:text-brass-300 dark:hover:bg-brass-700/30"
              : "text-stone-400 hover:bg-stone-100 hover:text-brass-600 dark:text-stone-500 dark:hover:bg-stone-800 dark:hover:text-brass-300"
          } ${error ? "ring-2 ring-red-400" : ""} ${className}`}
        >
          <StarIcon filled={on} className="h-5 w-5" />
        </button>
        {error_}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        aria-pressed={on}
        title={title}
        disabled={busy}
        data-testid="favorite-toggle"
        data-favorite={on ? "true" : "false"}
        onClick={() => void toggle()}
        className={`btn-secondary inline-flex items-center justify-center gap-1.5 ${className}`}
      >
        <StarIcon filled={on} className={`h-4 w-4 ${on ? "text-brass-600 dark:text-brass-300" : ""}`} />
        Favorit
      </button>
      {error_}
    </>
  );
}
