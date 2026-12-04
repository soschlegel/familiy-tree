/**
 * Suchindex zurückhalten, solange ein Import läuft (Vorschau oder
 * Übernehmen). Der Index darf später fertig werden; der Import soll Kerne,
 * Arbeitsspeicher und Datenbank nicht mit Abgleich und Einbetten teilen.
 *
 * Zwei Zeichen, eins genügt:
 *  - im Prozess: `withSearchHold(fn)` zählt laufende Importe (verschachtelt
 *    erlaubt, Freigabe immer im `finally` — auch bei Fehler/Abbruch). Beim
 *    letzten Freigeben melden sich die Beobachter (`onSearchHoldReleased`;
 *    der Zeitplan holt den Abgleich dann von selbst nach).
 *  - prozessübergreifend: `markImportInTx(tx)` nimmt in der
 *    Import-Transaktion eine geteilte Transaktions-Sperre
 *    (`pg_advisory_xact_lock_shared`). Postgres gibt sie beim Commit,
 *    Rollback oder Verbindungsabbruch selbst frei; `importLockHeld()` sieht
 *    in `pg_locks` nach (nur die eigene Datenbank). So hält auch ein Import
 *    aus einem anderen Prozess (MCP über stdio, Skript) den Abgleich der App
 *    zurück. Geteilt, damit sich zwei Importe nicht gegenseitig sperren.
 */
import type { Prisma } from "@prisma/client";

import { prisma } from "../prisma";

/** Feste Kennung „Import läuft“ (neben 74_210_301 „Suchindex schreiben“, sync.ts). */
export const IMPORT_LOCK_KEY = 74_210_302;

type HoldState = { count: number; since: number | null; listeners: Set<() => void> };

const g = globalThis as unknown as { __searchHold?: HoldState };

function s(): HoldState {
  g.__searchHold ??= { count: 0, since: null, listeners: new Set() };
  return g.__searchHold;
}

/** Läuft in diesem Prozess gerade ein Import (seit wann)? */
export function localHold(): { held: boolean; since: number | null } {
  const st = s();
  return { held: st.count > 0, since: st.since };
}

/**
 * `fn` ausführen, während der Suchindex zurückgehalten wird. Gibt in jedem
 * Fall wieder frei (auch bei Fehler oder Abbruch) und benachrichtigt nach der
 * letzten Freigabe die Beobachter.
 */
export async function withSearchHold<T>(fn: () => Promise<T>): Promise<T> {
  const st = s();
  st.count++;
  st.since ??= Date.now();
  try {
    return await fn();
  } finally {
    st.count = Math.max(0, st.count - 1);
    if (st.count === 0) {
      st.since = null;
      for (const l of st.listeners) {
        try {
          l();
        } catch {
          // Beobachter dürfen den Import nie scheitern lassen.
        }
      }
    }
  }
}

/** Beobachter für „letzter Import freigegeben“; liefert die Abmeldung. */
export function onSearchHoldReleased(listener: () => void): () => void {
  s().listeners.add(listener);
  return () => s().listeners.delete(listener);
}

/** In einer Import-Transaktion: prozessübergreifendes Zeichen „Import läuft“. */
export async function markImportInTx(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${IMPORT_LOCK_KEY}::bigint)`;
}

/** Hält irgendeine Verbindung zu dieser Datenbank gerade das Zeichen „Import läuft“? */
export async function importLockHeld(): Promise<boolean> {
  // Sperre mit einer bigint-Kennung: classid = obere, objid = untere 32 Bit, objsubid = 1.
  const rows = await prisma.$queryRaw<{ held: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM pg_locks
      WHERE locktype = 'advisory' AND granted AND objsubid = 1
        AND classid = 0::oid AND objid = ${IMPORT_LOCK_KEY}::int8::oid
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
    ) AS held`;
  return Boolean(rows[0]?.held);
}

/** Wird der Suchindex gerade zurückgehalten (dieser Prozess oder ein Import anderswo)? */
export async function searchHeld(): Promise<boolean> {
  if (localHold().held) return true;
  try {
    return await importLockHeld();
  } catch {
    // Ohne Antwort nicht blockieren — der Abgleich scheitert dann ohnehin.
    return false;
  }
}
