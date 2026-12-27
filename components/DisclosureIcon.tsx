/**
 * Aufklapp-Pfeil für `<summary>` und für Knöpfe mit `aria-expanded` (als
 * direktes Kind): zeigt zugeklappt nach rechts und dreht sich
 * beim Öffnen nach unten. Größe, Farbe und Drehung stehen bei
 * `.disclosure-icon` in app/globals.css (hängt am offenen `<details>` direkt
 * darüber, nicht an `group` — so dreht ein äußerer Bereich keine inneren
 * Pfeile mit). Das `<summary>` trägt die Klasse `.disclosure`.
 *
 * Ohne `<details>` geht auch ein `<button aria-expanded>` mit dem Pfeil als
 * direktem Kind — er dreht sich dann mit `aria-expanded` (Legende im Baum,
 * components/PhoneDisclosure.tsx).
 *
 * Reiner Schmuck: Den Zustand „auf/zu“ sagt der Browser selbst an.
 */
export function DisclosureIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden
      className={`disclosure-icon ${className}`.trim()}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m7.5 4.5 5.5 5.5-5.5 5.5" />
    </svg>
  );
}
