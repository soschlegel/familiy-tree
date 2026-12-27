/** Zeitzone, in der der Server Zeitpunkte darstellt (seine eigene ist im Container UTC). */
export const APP_TIME_ZONE = "Europe/Berlin";

/**
 * Zeitpunkt als „24.12.2026, 18:05“ (mit `dateOnly` nur der Tag: „1.2.2026“). Ohne
 * `timeZone` gilt die des Rechners — nur im Browser sinnvoll, siehe
 * components/LocalTime.tsx.
 */
export const formatTimestamp = (iso: string, { dateOnly = false, timeZone }: { dateOnly?: boolean; timeZone?: string } = {}) =>
  dateOnly
    ? new Date(iso).toLocaleDateString("de-DE", { timeZone })
    : new Date(iso).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone });

/**
 * Zeitpunkt einer Änderung in deutscher Zeit. Fest auf Europe/Berlin, damit
 * Server (Übersicht) und Browser (nachgeladene Einträge) dasselbe zeigen.
 */
export const formatChangeTime = (iso: string) => formatTimestamp(iso, { timeZone: APP_TIME_ZONE });
