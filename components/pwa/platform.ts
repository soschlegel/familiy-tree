/**
 * Kleine Abfragen zur Umgebung im Browser — nur clientseitig aufrufen
 * (InstallHint, PushSettings).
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
