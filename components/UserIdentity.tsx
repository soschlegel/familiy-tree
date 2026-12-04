import type { ReactNode } from "react";

/**
 * Wie ein Benutzer in der Verwaltung heißt — auf „Benutzer“ und „Familien und
 * Zugriffe“ gleich: Anzeigename fett, die E-Mail-Adresse klein darunter. Ohne
 * Namen steht die Adresse selbst fett da. Lange Adressen brechen um, statt
 * die Karte auf dem Telefon zu verbreitern.
 */
export function UserIdentity({
  name,
  email,
  self = false,
  children,
}: {
  name: string | null;
  email: string;
  /** Eigener Zugang: Zusatz „(du)“. */
  self?: boolean;
  /** Abzeichen hinter dem Namen (Status, Admin). */
  children?: ReactNode;
}) {
  const title = name?.trim() || email;
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="break-words font-medium" data-testid="user-name">
          {title}
        </span>
        {self && <span className="text-xs muted">(du)</span>}
        {children}
      </p>
      {title !== email && (
        <p className="break-all text-xs muted" data-testid="user-email">
          {email}
        </p>
      )}
    </div>
  );
}
