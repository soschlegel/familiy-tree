import type { Prisma } from "@prisma/client";

/**
 * Zeitgrenzen für Transaktionen, die auf die Sperre warten müssen (Beziehung
 * anlegen/ändern, zusammenführen): etwas länger als der längste Import
 * (10 Minuten). Die Zeit läuft schon beim Warten; mit einer kürzeren Grenze
 * wartete der Aufruf bis zum Ende des Imports und scheiterte dann doch.
 */
export const GRAPH_TX_OPTIONS = { timeout: 11 * 60_000, maxWait: 15_000 };

/**
 * Eine Sperre für alles, was den Beziehungsgraphen nach Regeln ändert:
 * Beziehung anlegen bzw. ändern (relationships.ts), Personen zusammenführen
 * (merge.ts) und die Importe (import-apply.ts bzw. gedcom-import.ts,
 * exchange-import.ts). Hält bis zum Ende der Transaktion — bei einem großen
 * Import also, bis er geschrieben ist.
 *
 * Bewusst eine für den ganzen Graphen statt einer je Person: Ein Zyklus
 * entsteht auch aus zwei Kanten ohne gemeinsame Person (A→B, C→D vorhanden;
 * zugleich B→C und D→A). Mit nur einer Sperre gibt es zudem keine
 * Reihenfolge, die zwei Abläufe verschieden einhalten könnten. Zuerst in der
 * Transaktion nehmen, vor jeder Prüfung und jeder anderen Sperre.
 */
export async function lockFamilyGraph(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('family-graph'))`;
}
