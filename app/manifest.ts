import type { MetadataRoute } from "next";

/** Farben der App: Papier (--paper in app/globals.css, helle Fassung). */
const MANIFEST_BACKGROUND = "#f6f2ea";

/**
 * Web-App-Manifest (/manifest.webmanifest): macht die App installierbar
 * (Home-Bildschirm, Startmenü/Dock). Ohne Anmeldung erreichbar — der Browser
 * lädt es ohne Cookies; es enthält nichts Persönliches.
 * Beschreibung: docs/komponenten/pwa.md.
 */
export default function manifest(): MetadataRoute.Manifest {
  const shortcutIcon = [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }];
  return {
    id: "/",
    name: "Stammbaum",
    short_name: "Stammbaum",
    description: "Familienstammbaum mit Bildarchiv",
    lang: "de",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    // Startbildschirm und Fensterleiste in der Papierfarbe; im dunklen Modus
    // setzt das <meta name="theme-color"> des Layouts die dunkle Farbe.
    background_color: MANIFEST_BACKGROUND,
    theme_color: MANIFEST_BACKGROUND,
    categories: ["lifestyle", "education"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Langes Drücken auf das Symbol (Android, Windows): direkt in einen Bereich.
    shortcuts: [
      { name: "Stammbaum", short_name: "Baum", url: "/tree", icons: shortcutIcon },
      { name: "Personen", url: "/people", icons: shortcutIcon },
      { name: "Karte", url: "/map", icons: shortcutIcon },
    ],
  };
}
