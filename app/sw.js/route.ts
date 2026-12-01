import { buildInfo } from "@/lib/build-info";
import { serviceWorkerSource, swVersion } from "@/lib/pwa/service-worker";

/**
 * Service Worker unter /sw.js (Geltungsbereich „/“, docs/komponenten/pwa.md).
 * Die Build-Kennung macht jede Version zu einem neuen Worker mit eigenem
 * Cache. `no-cache`: Der Browser fragt bei jeder Prüfung beim Server nach,
 * damit ein Release sofort ankommt. Ohne Anmeldung erreichbar — er enthält
 * keine Daten, und Updates müssen auch nach dem Abmelden ankommen.
 */
// Dynamisch: eine statische Route bekäme von Next.js eine lange Cache-Dauer.
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(serviceWorkerSource(swVersion(buildInfo(), process.env.APP_BUILD_ID)), {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache, max-age=0",
    },
  });
}
