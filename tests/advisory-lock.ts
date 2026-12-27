/**
 * Echte Nebenläufigkeit in Datenbanktests: eine Transaktionssperre auf einer
 * eigenen Verbindung halten, bis eine zweite Verbindung darauf wartet — ohne
 * feste Wartezeiten.
 */
import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

/** Wartet, bis in dieser Datenbank jemand auf eine Advisory-Sperre wartet. */
async function untilBlocked(isDone: () => boolean): Promise<void> {
  for (;;) {
    const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_locks
      WHERE locktype = 'advisory' AND NOT granted
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    if (n > 0) return;
    if (isDone()) throw new Error("Der Aufruf wartet nicht auf die Sperre.");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/**
 * `lock` nehmen, `blocked` starten, warten, bis es an der Sperre steht, dann
 * `meanwhile` ausführen (in der sperrenden Transaktion oder daneben) und
 * freigeben. Ergebnis: das von `blocked`.
 */
export async function whileBlocked<T>(
  lock: (tx: Prisma.TransactionClient) => Promise<unknown>,
  blocked: () => Promise<T>,
  meanwhile: (tx: Prisma.TransactionClient) => Promise<unknown>,
): Promise<PromiseSettledResult<T>> {
  let settled!: Promise<PromiseSettledResult<T>>;
  await prisma.$transaction(
    async (tx) => {
      await lock(tx);
      let done = false;
      settled = Promise.allSettled([blocked()]).then(([r]) => {
        done = true;
        return r;
      });
      await untilBlocked(() => done);
      await meanwhile(tx);
    },
    { timeout: 60_000, maxWait: 15_000 },
  );
  return settled;
}
