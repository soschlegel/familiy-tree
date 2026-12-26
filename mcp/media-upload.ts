/**
 * Einlösen einer Upload-Adresse: `PUT /api/media-upload/<token>`
 * (app/api/media-upload/[token]/route.ts), Gegenstück zum Werkzeug
 * request_media_upload. Fachlich: lib/services/media-uploads.ts.
 *
 * Der einzige Eingang der App, der OHNE Sitzung und OHNE Schlüssel schreibt —
 * das Token in der Adresse ist die Berechtigung. Deshalb eng:
 * - nur PUT, Rumpf = Dateiinhalt (kein Formular); Cookies und
 *   Authorization werden nicht gelesen, Anfragen fremder Webseiten abgelehnt,
 *   keine CORS-Kopfzeilen;
 * - Anfragegrenze je Absender vor allem anderen (lib/rate-limit.ts);
 * - unbekannt, abgelaufen, benutzt, Schlüssel oder Benutzer gesperrt: immer
 *   dieselbe 404;
 * - Größe: Content-Length vorab (verbraucht die Adresse nicht), sonst Abbruch
 *   beim Lesen;
 * - nie das Token in Protokoll oder Antwort, Fehler ohne interne Einzelheiten.
 *
 * Bewusst ohne next/* — Tests rufen den Handler direkt auf.
 */
import { clientAddressFromHeaders } from "../lib/email-login";
import { checkMediaUploadRate } from "../lib/rate-limit";
import { isCrossSiteWrite, readBodyLimited } from "../lib/request-guard";
import {
  isTargetGone,
  maxUploadBytes,
  mediaError,
  mediaErrorReason,
  MediaUploadUnavailableError,
  redeemMediaUpload,
  tooLargeMessage,
} from "../lib/services";

const HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...HEADERS, ...extra } });
}

const NEW_ADDRESS = "Mit dieser Anfrage wurde nichts gespeichert; für einen neuen Versuch eine neue Upload-Adresse anfordern.";

export function mediaUploadMethodNotAllowed(): Response {
  return json(405, { error: 'Nur PUT mit dem Dateiinhalt als Rumpf, z.B. curl -T bild.jpg "<Adresse>".' }, { Allow: "PUT" });
}

export async function handleMediaUpload(req: Request, token: string): Promise<Response> {
  if (isCrossSiteWrite(req)) return json(403, { error: "Anfrage von fremder Herkunft abgelehnt." });

  const rate = checkMediaUploadRate(clientAddressFromHeaders(req.headers));
  if (!rate.ok) return json(429, { error: "Zu viele Anfragen — bitte kurz warten." }, { "Retry-After": String(rate.retryAfter) });

  const max = maxUploadBytes();
  if (Number(req.headers.get("content-length")) > max) return json(413, { error: `${tooLargeMessage(max)}.` });

  try {
    const result = await redeemMediaUpload(
      token,
      async () => {
        const bytes = await readBodyLimited(req.body, max);
        if (!bytes) throw mediaError("TOO_LARGE", tooLargeMessage(max));
        return bytes;
      },
      { contentType: req.headers.get("content-type") },
    );
    return json(201, result);
  } catch (err) {
    if (err instanceof MediaUploadUnavailableError) return json(404, { error: `${err.message} ${NEW_ADDRESS}` });
    if (isTargetGone(err)) {
      return json(409, { error: `Ein Ziel dieses Bildes gibt es nicht mehr, oder es darf nicht mehr bearbeitet werden. ${NEW_ADDRESS}` });
    }
    const reason = mediaErrorReason(err);
    if (reason) {
      const status = reason === "TOO_LARGE" ? 413 : reason === "FORMAT" || reason === "TYPE_MISMATCH" ? 415 : 400;
      return json(status, { error: `${(err as Error).message}. ${NEW_ADDRESS}` });
    }
    console.error("[media-upload] Fehler:", err);
    return json(500, { error: `Interner Fehler. ${NEW_ADDRESS}` });
  }
}
