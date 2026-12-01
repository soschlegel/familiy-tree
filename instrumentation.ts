/**
 * Läuft einmal beim Start des Next-Servers (nicht beim Build, nicht in der
 * Edge-Laufzeit): Suchindex der Freitexte im Hintergrund abgleichen und
 * danach auf Änderungen achten (lib/search/schedule.ts). Blockiert den Start
 * nicht; Fehler landen nur im Log.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startSearchIndexer } = await import("./lib/search/schedule");
  startSearchIndexer();
}
