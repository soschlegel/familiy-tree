/**
 * Kleine Abfragen zur Umgebung im Browser — nur clientseitig aufrufen
 * (install-state, PushSettings).
 */

/** Läuft die Seite schon als installierte App (eigenes Fenster)? */
export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone/iPad (iPadOS meldet sich als Mac — mit Touch). */
export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** Android — für die passende Anleitung, wenn der Browser nichts anbietet. */
export function isAndroid(): boolean {
  return /Android/i.test(navigator.userAgent);
}
