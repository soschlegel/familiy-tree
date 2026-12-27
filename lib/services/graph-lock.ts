import type { Prisma } from "@prisma/client";

/**
 * Eine Sperre für alles, was den Beziehungsgraphen nach Regeln ändert:
 * Beziehung anlegen bzw. ändern (relationships.ts) und Personen
 * zusammenführen (merge.ts). Hält bis zum Ende der Transaktion.
 *
 * Bewusst eine für den ganzen Graphen statt einer je Person: Ein Zyklus
 * entsteht auch aus zwei Kanten ohne gemeinsame Person (A→B, C→D vorhanden;
 * zugleich B→C und D→A). Mit nur einer Sperre gibt es zudem keine
 * Reihenfolge, die zwei Abläufe verschieden einhalten könnten. Zuerst in der
 * Transaktion nehmen, vor jeder Prüfung.
 */
export async function lockFamilyGraph(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('family-graph'))`;
}
