/**
 * Läuft einmal beim Start des Next-Servers (nicht beim Build, nicht in der
 * Edge-Laufzeit): Suchindex der Freitexte im Hintergrund abgleichen und
 * danach auf Änderungen achten (lib/search/schedule.ts); Zeitplan der
 * Geburtstags-Erinnerungen per Push (lib/notifications/schedule.ts, außer
 * mit PUSH_NOTIFICATIONS=off oder NOTIFY_AUTO=off). Blockiert den Start nicht; Fehler landen nur im Log.
 */
export async function register() {
  // Die Importe müssen IM Block stehen: Der Entwicklungsserver übersetzt diese
  // Datei auch für die Edge-Laufzeit, und nur so lässt er die Node-Module
  // (web-push → http) dort weg. Ein früher Ausstieg davor genügt nicht.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startSearchIndexer } = await import("./lib/search/schedule");
    startSearchIndexer();
    const { startNotificationScheduler } = await import("./lib/notifications/schedule");
    startNotificationScheduler();
  }
}
