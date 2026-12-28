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

/** Wie viele Verbindungen dieser Datenbank warten gerade auf irgendeine Sperre (Zeile oder Advisory)? */
async function waitingCount(): Promise<number> {
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock'`;
  return n;
}

/**
 * Einen Import mitten im Schreiben anhalten: Er wartet auf die Zeile einer
 * Person, die er ändert (`personId`, hier gesperrt). Dann startet `call`; sobald
 * er fertig ist oder selbst wartet, geht es weiter. Zeigt, ob ein Aufruf aus
 * der App zwischen Regelprüfung und Ende des Imports etwas anlegen kann.
 */
export async function duringImport<I, C>(personId: string, runImport: () => Promise<I>, call: () => Promise<C>) {
  let results!: Promise<[PromiseSettledResult<I>, PromiseSettledResult<C>]>;
  await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Person" WHERE id = ${personId} FOR UPDATE`;
      const until = async (n: number, isDone: () => boolean) => {
        while (!isDone() && (await waitingCount()) < n) await new Promise((r) => setTimeout(r, 10));
      };
      const start = <T>(fn: () => Promise<T>) => {
        const state = { done: false };
        const settled = Promise.allSettled([fn()]).then(([r]) => {
          state.done = true;
          return r;
        });
        return { state, settled };
      };
      const importing = start(runImport);
      await until(1, () => importing.state.done);
      if (importing.state.done) throw new Error("Der Import wartet nicht auf die gesperrte Person.");
      const calling = start(call);
      await until(2, () => calling.state.done);
      results = Promise.all([importing.settled, calling.settled]);
    },
    { timeout: 60_000, maxWait: 15_000 },
  );
  return results;
}
