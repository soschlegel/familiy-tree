import { handleMediaUpload, mediaUploadMethodNotAllowed } from "@/mcp/media-upload";

/**
 * Einmalige Upload-Adresse für ein Bild (MCP-Werkzeug request_media_upload):
 * ohne Sitzung und ohne Schlüssel, das Token im Pfad ist die Berechtigung.
 * Einzelheiten in mcp/media-upload.ts. Bewusst nicht über `route()`
 * (lib/api.ts), das eine Anmeldung verlangt.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function PUT(req: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  return handleMediaUpload(req, (await params).token);
}

// Ausdrücklich beantwortet, damit auch OPTIONS kein automatisches 204 liefert.
export function GET(): Response {
  return mediaUploadMethodNotAllowed();
}
export const HEAD = GET;
export const POST = GET;
export const DELETE = GET;
export const PATCH = GET;
export const OPTIONS = GET;
