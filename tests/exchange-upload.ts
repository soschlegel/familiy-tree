import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Inhalt einer Sicherung als Datei auf der Platte (so lesen sie die Dienste), danach wieder weg. */
export async function withExchangeFile<T>(content: string | Uint8Array, run: (file: string) => Promise<T>): Promise<T> {
  const file = path.join(os.tmpdir(), `sicherung-test-${randomUUID()}`);
  await writeFile(file, content);
  try {
    return await run(file);
  } finally {
    await rm(file, { force: true });
  }
}
