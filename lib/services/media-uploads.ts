import { createHash, randomBytes } from "node:crypto";

import { prisma } from "../prisma";
import { mcpChangeSet } from "../change-sets";
import { publicBaseUrl } from "../email-login";
import { IMAGE_MIME_FORMAT } from "../media-processing";
import type { Scope } from "../scope";
import { authorizeAiKeyId } from "./ai-access";
import { conflictError, forbiddenError, ServiceError, validationError } from "./errors";
import { addMedia, maxUploadBytes, resolveTargets, targetCount, targetSummary, type MediaBrief, type MediaTargets } from "./media-links";
import { resolvePersonRedirects } from "./redirects";

/**
 * Einmalige Upload-Adressen für Bilder (MCP-Werkzeug request_media_upload):
 * Ein Assistent mit Shell schickt eine lokale Datei per HTTP PUT direkt an
 * den Server, ohne dass die Bytes durch das Modell gehen.
 *
 * - Token: 32 Zufallsbytes (base64url). In der Datenbank steht nur der
 *   SHA-256-Hash; bei 256 Bit Zufall genügt ein schneller Hash.
 * - Anfordern: nur mit Schlüssel der Schreibstufe; Ziele und Rechte werden
 *   sofort geprüft wie bei add_media.
 * - Einlösen: Das Token ist die einzige Berechtigung. Die Adresse wird ZUERST
 *   atomar als benutzt markiert (genau eine von mehreren gleichzeitigen
 *   Anfragen gewinnt) und bleibt verbraucht, auch wenn danach etwas
 *   scheitert. Schlüssel, Benutzer und Ziele werden neu geprüft — vor dem
 *   Lesen der Datei und noch einmal danach (ein langsamer Upload dauert
 *   Minuten). Gespeichert wird über addMedia.
 * - Protokoll: erst das gespeicherte Bild (Kanal MCP, Schlüssel) — das
 *   Anfordern ändert keine Stammbaumdaten.
 */

export const MEDIA_UPLOAD_TTL_MINUTES = 15;
/** Höchstzahl offener (unbenutzter, nicht abgelaufener) Adressen je Benutzer. */
export const MEDIA_UPLOAD_MAX_OPEN = 20;
export const MEDIA_UPLOAD_PATH = "/api/media-upload/";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

/**
 * Unbekannt, abgelaufen, benutzt oder Zugang des Schlüssels erloschen —
 * bewusst ein Fehler ohne Grund; nach außen immer dieselbe 404.
 */
export class MediaUploadUnavailableError extends Error {
  constructor() {
    super("Diese Upload-Adresse ist unbekannt, abgelaufen oder schon benutzt.");
    this.name = "MediaUploadUnavailableError";
  }
}

export type MediaUploadRequest = {
  targets: MediaTargets;
  fileName?: string | null;
  declaredMime?: string | null;
  caption?: string | null;
  /** Schon geprüftes Changelog-Paket (mcp/tools.ts, runWrite). */
  changeSetId?: string | null;
};

export type IssuedMediaUpload = {
  /** Vollständige Adresse samt Token — nur in diesem Ergebnis. */
  url: string;
  expiresAt: Date;
  maxBytes: number;
  targets: Record<string, string[]>;
};

/** Abgelaufene Adressen (benutzt oder nicht) entfernen. */
export async function purgeMediaUploads(now = new Date()): Promise<number> {
  return (await prisma.mediaUploadTicket.deleteMany({ where: { expiresAt: { lte: now } } })).count;
}

export async function requestMediaUpload(scope: Scope, input: MediaUploadRequest, now = new Date()): Promise<IssuedMediaUpload> {
  const apiTokenId = scope.via?.tokenId;
  if (!apiTokenId || scope.via?.level !== "WRITE") throw forbiddenError("Upload-Adressen (nur mit persönlichem KI-Schlüssel der Stufe „lesen und schreiben“)");
  if (targetCount(input.targets) === 0) {
    throw validationError([{ path: ["targets"], message: "Mindestens ein Ziel angeben (Person, Beziehung, Ereignis, Beleg oder Quelle)" }]);
  }
  const resolved = await resolveTargets(scope, input.targets);
  const mimeType = input.declaredMime?.split(";")[0].trim().toLowerCase() || null;
  if (mimeType && !IMAGE_MIME_FORMAT[mimeType]) {
    throw validationError([{ path: "mime_type", message: `Bildtyp nicht erlaubt: ${mimeType}` }]);
  }
  const base = publicBaseUrl();
  if (!base) throw conflictError("Die öffentliche Adresse der App (AUTH_URL) ist nicht eingerichtet — Upload-Adressen sind nicht möglich.");

  await purgeMediaUploads(now);

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + MEDIA_UPLOAD_TTL_MINUTES * 60_000);
  await prisma.$transaction(async (tx) => {
    // Benutzerzeile sperren: gleichzeitige Anforderungen zählen nacheinander.
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${scope.userId} FOR NO KEY UPDATE`;
    const open = await tx.mediaUploadTicket.count({ where: { userId: scope.userId, usedAt: null, expiresAt: { gt: now } } });
    if (open >= MEDIA_UPLOAD_MAX_OPEN) {
      throw conflictError(
        `Höchstens ${MEDIA_UPLOAD_MAX_OPEN} offene Upload-Adressen — bitte zuerst die vorhandenen benutzen oder warten, bis sie ablaufen (${MEDIA_UPLOAD_TTL_MINUTES} Minuten).`,
      );
    }
    await tx.mediaUploadTicket.create({
      data: {
        tokenHash: hashToken(token),
        userId: scope.userId,
        apiTokenId,
        personIds: resolved.persons,
        relationshipIds: resolved.relationships,
        eventIds: resolved.events,
        citationIds: resolved.citations,
        sourceIds: resolved.sources,
        fileName: input.fileName?.trim().slice(0, 200) || null,
        mimeType,
        caption: input.caption?.trim().slice(0, 500) || null,
        changeSetId: input.changeSetId ?? null,
        createdAt: now,
        expiresAt,
      },
    });
  });
  return {
    url: new URL(`${MEDIA_UPLOAD_PATH}${token}`, base).href,
    expiresAt,
    maxBytes: maxUploadBytes(),
    targets: targetSummary(resolved),
  };
}

/**
 * Löst eine Upload-Adresse ein. `readBytes` liest die Datei erst, wenn Token,
 * Zugang und Ziele geprüft sind. Wirft MediaUploadUnavailableError oder die
 * Fehler von resolveTargets/addMedia.
 */
export async function redeemMediaUpload(
  token: string,
  readBytes: () => Promise<Buffer>,
  opts: { contentType?: string | null; now?: Date } = {},
): Promise<{ media: MediaBrief; linked: Record<string, string[]> }> {
  if (!TOKEN_RE.test(token)) throw new MediaUploadUnavailableError();
  const now = opts.now ?? new Date();
  const tokenHash = hashToken(token);
  // Atomar: Nur wer die Zeile von „unbenutzt“ auf „benutzt“ setzt, darf weiter.
  const claimed = await prisma.mediaUploadTicket.updateMany({
    where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) throw new MediaUploadUnavailableError();
  const ticket = await prisma.mediaUploadTicket.findUnique({ where: { tokenHash } });
  if (!ticket) throw new MediaUploadUnavailableError();

  /** Zugang und Ziele nach heutigem Stand; aufgegangenen Personen wird gefolgt. */
  const current = async (): Promise<{ scope: Scope; targets: MediaTargets }> => {
    const auth = await authorizeAiKeyId(ticket.apiTokenId, "WRITE");
    if (!auth.ok || auth.user.id !== ticket.userId) {
      console.warn(`[media-upload] abgelehnt: ${auth.ok ? "anderer Benutzer" : auth.reason} (Adresse ${ticket.id})`);
      throw new MediaUploadUnavailableError();
    }
    const redirects = await resolvePersonRedirects(auth.scope, ticket.personIds);
    const targets: MediaTargets = {
      personIds: ticket.personIds.map((id) => redirects.get(id) ?? id),
      relationshipIds: ticket.relationshipIds,
      eventIds: ticket.eventIds,
      citationIds: ticket.citationIds,
      sourceIds: ticket.sourceIds,
    };
    return { scope: auth.scope, targets };
  };

  const before = await current();
  await resolveTargets(before.scope, before.targets);
  const bytes = await readBytes();

  const { scope, targets } = await current();
  const requested = await mcpChangeSet(scope, ticket.changeSetId);
  // Paket inzwischen zu alt: automatisch bündeln statt das Bild zu verwerfen.
  const changeSet = requested.ok ? requested : await mcpChangeSet(scope, null);
  // Kopfzeile nur beachten, wenn sie ein Bild nennt (curl schickt je nach
  // Aufruf einen Formulartyp mit) — entscheidend sind ohnehin die Bytes.
  const header = opts.contentType?.toLowerCase().startsWith("image/") ? opts.contentType : null;
  return addMedia(changeSet.ok ? { ...scope, changeSet: changeSet.handle } : scope, {
    bytes,
    fileName: ticket.fileName,
    caption: ticket.caption,
    declaredMime: ticket.mimeType ?? header,
    targets,
    requireTarget: true,
    via: "upload_link",
  });
}

/** Ziel verschwunden oder nicht mehr bearbeitbar? */
export function isTargetGone(err: unknown): boolean {
  return err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN");
}
