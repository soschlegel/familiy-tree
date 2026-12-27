"use client";

import { useSyncExternalStore } from "react";

import { APP_TIME_ZONE, formatTimestamp } from "@/lib/change-time";

const subscribe = () => () => {};

/**
 * Zeitpunkt in der Zeitzone des Betrachters. Server und Hydration zeigen
 * deutsche Zeit, gleich danach gilt die Zeitzone des Browsers — so weichen
 * Server- und Browser-Darstellung beim Laden nicht voneinander ab.
 */
export function LocalTime({ iso, dateOnly = false }: { iso: string; /** Nur der Tag, ohne Uhrzeit. */ dateOnly?: boolean }) {
  const text = useSyncExternalStore(
    subscribe,
    () => formatTimestamp(iso, { dateOnly }),
    () => formatTimestamp(iso, { dateOnly, timeZone: APP_TIME_ZONE }),
  );
  return <time dateTime={iso}>{text}</time>;
}
