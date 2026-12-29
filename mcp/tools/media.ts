/**
 * Bilder: aus einer Adresse oder als base64 hinzufügen, Upload-Adresse anfordern,
 * vorhandene Bilder verknüpfen.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  validationError,
  addMedia,
  decodeBase64Image,
  fetchImageFromUrl,
  linkMedia,
  resolveTargets,
  requestMediaUpload,
  MEDIA_UPLOAD_MAX_OPEN,
  MEDIA_UPLOAD_TTL_MINUTES,
  maxUploadBytes,
  unlinkMedia,
  MAX_MEDIA_TARGETS,
  type MediaTargets,
} from "../../lib/services";
import { type ToolContext, runWrite, changeSetIdInput, WRITE_NOTE } from "./shared";

export function registerMediaWriteTools(server: McpServer, ctx: ToolContext): void {
  const idList = (what: string) =>
    z.array(z.string().min(1).max(64)).max(MAX_MEDIA_TARGETS).optional().describe(what);
  const mediaTargetsInput = {
    person_ids: idList("Persons (picture of the person; the first picture becomes the portrait)."),
    relationship_ids: idList("Relationships (relationshipId from get_person), e.g. a wedding photo."),
    event_ids: idList("Life events (events[].id from get_person / list_events), e.g. the baptism record."),
    citation_ids: idList(
      "Citations (citations[].id from get_person / get_source): the scan of exactly the record entry that backs the fact. Preferred for record scans.",
    ),
    source_ids: idList(
      "Sources: a picture of the source as a whole (title page, gravestone …); shown on every fact citing the source unless it is also attached to one citation of that source.",
    ),
  };
  type TargetArgs = {
    person_ids?: string[];
    relationship_ids?: string[];
    event_ids?: string[];
    citation_ids?: string[];
    source_ids?: string[];
  };
  const targetsOf = (a: TargetArgs): MediaTargets => ({
    personIds: a.person_ids,
    relationshipIds: a.relationship_ids,
    eventIds: a.event_ids,
    citationIds: a.citation_ids,
    sourceIds: a.source_ids,
  });
  const maxBytes = maxUploadBytes();
  const maxMb = Math.round(maxBytes / 1024 / 1024);
  const mediaOut = z.object({ id: z.string() }).passthrough();

  server.registerTool(
    "add_media",
    {
      title: "Bild hinzufügen",
      description:
        "Store a new image and attach it to entries: persons, relationships, life events, citations and/or sources (at " +
        "least one; every target must be editable for the user). Give EXACTLY ONE of: `url` — an https address the " +
        "server downloads itself (public internet only, no internal addresses, max. " + maxMb + " MB, JPEG/PNG/WebP/GIF/AVIF/TIFF); " +
        "or `data_base64` — the file bytes as base64 (only for clients that can read the original file, e.g. Claude Code " +
        "reading a local file; a data: URL works too; if you can run shell commands, use request_media_upload instead). An image you merely SEE in the chat cannot be passed on — ask the " +
        "user for a link (url) or to upload it in the app, or attach an existing image with link_media. The type is checked " +
        "from the bytes; `mime_type` is only a cross-check. `caption` becomes the alt text: describe what the picture shows " +
        "in German (e.g. 'Taufeintrag Anna Becker, Kirchenbuch St. Marien 1850, S. 12'). " +
        WRITE_NOTE,
      inputSchema: {
        change_set_id: changeSetIdInput,
        url: z.string().max(2000).optional().describe("https address of the image file (not of a web page showing it)."),
        data_base64: z
          .string()
          .max(Math.ceil(maxBytes / 3) * 4 + 200)
          .optional()
          .describe(`Image file as base64 (max. ${maxMb} MB decoded).`),
        mime_type: z.string().max(100).optional().describe("Declared type, e.g. image/jpeg — must match the content."),
        file_name: z.string().max(200).optional().describe("Original file name, e.g. 'taufe_1850.jpg'."),
        caption: z.string().max(500).optional().describe("German description; used as alt text."),
        ...mediaTargetsInput,
      },
      outputSchema: { media: mediaOut, linked: z.record(z.array(z.string())) },
      annotations: {
        title: "Bild hinzufügen",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    runWrite(ctx, async (scope, a) => {
      if (Boolean(a.url) === Boolean(a.data_base64)) {
        throw validationError([{ path: "url", message: "Genau eines von url oder data_base64 angeben" }]);
      }
      const targets = targetsOf(a);
      // Ziele und Rechte VOR dem Abruf prüfen: sonst ließe jeder Schlüssel
      // mit Schreibstufe den Server beliebige Adressen abrufen, auch ohne
      // ein einziges Ziel bearbeiten zu dürfen.
      await resolveTargets(scope, targets);
      let bytes: Buffer;
      let fileName = a.file_name ?? null;
      let declaredMime = a.mime_type ?? null;
      if (a.url) {
        const res = await fetchImageFromUrl(a.url, ctx.mediaFetch);
        bytes = res.bytes;
        fileName ??= res.fileName;
        // Die Inhaltsart der Antwort ist nur eine Angabe — sharp entscheidet.
        if (!declaredMime && res.contentType.startsWith("image/")) declaredMime = res.contentType;
      } else {
        const decoded = decodeBase64Image(a.data_base64!, maxBytes);
        bytes = decoded.bytes;
        declaredMime ??= decoded.declaredMime;
      }
      const r = await addMedia(scope, {
        bytes,
        fileName,
        caption: a.caption ?? null,
        declaredMime,
        targets,
        requireTarget: true,
        via: a.url ? "url" : "data",
        url: a.url ?? null,
      });
      return { media: r.media, linked: r.linked };
    }),
  );

  server.registerTool(
    "request_media_upload",
    {
      title: "Bild-Upload anfordern",
      description:
        "Preferred way for a LOCAL image file when you can run shell commands: returns a one-time upload address and a " +
        "ready curl command (HTTP PUT) — the bytes go straight to the server, not through you. Same targets and rights as " +
        "add_media (at least one target; every target must be editable), checked now and again on upload. The address works " +
        "once, expires after " + MEDIA_UPLOAD_TTL_MINUTES + " minutes and is a secret: do not show or store it, use it at once. " +
        "One address per file, max. " + maxMb + " MB, JPEG/PNG/WebP/GIF/AVIF/TIFF; at most " + MEDIA_UPLOAD_MAX_OPEN + " open addresses. " +
        "The image exists only after the upload answered 201 (its JSON contains media.id); on any other answer nothing was " +
        "saved — request a new address. If no answer arrived, check the target (e.g. get_person) before retrying. Nothing is attached by this call itself. " +
        WRITE_NOTE,
      inputSchema: {
        change_set_id: changeSetIdInput,
        file_name: z.string().max(200).optional().describe("Original file name, e.g. 'taufe_1850.jpg'."),
        mime_type: z.string().max(100).optional().describe("Declared type, e.g. image/jpeg — must match the content."),
        caption: z.string().max(500).optional().describe("German description; used as alt text."),
        ...mediaTargetsInput,
      },
      outputSchema: {
        uploadUrl: z.string(),
        method: z.literal("PUT"),
        curl: z.string().describe("Replace DATEIPFAD by the path of the local file."),
        expiresAt: z.string(),
        maxBytes: z.number(),
        targets: z.record(z.array(z.string())),
      },
      annotations: {
        title: "Bild-Upload anfordern",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const r = await requestMediaUpload(scope, {
        targets: targetsOf(a),
        fileName: a.file_name,
        declaredMime: a.mime_type,
        caption: a.caption,
        changeSetId: a.change_set_id,
      });
      return {
        uploadUrl: r.url,
        method: "PUT",
        // Fester Platzhalter statt des Dateinamens: ein Name mit
        // Sonderzeichen soll nie als Shell-Text in einem Befehl landen.
        curl: `curl -sS -T "DATEIPFAD" "${r.url}"`,
        expiresAt: r.expiresAt.toISOString(),
        maxBytes: r.maxBytes,
        targets: r.targets,
      };
    }),
  );

  server.registerTool(
    "link_media",
    {
      title: "Bild verknüpfen",
      description:
        "Attach an EXISTING image (media_id from get_person `media`, `events[].media`, `citations[].media`, or get_source " +
        "`images`) to further entries, or detach it with action 'unlink'. The image must be visible to the user and every " +
        "target editable. Unlinking never deletes an image: removing its last attachment is refused. " +
        WRITE_NOTE,
      inputSchema: {
        change_set_id: changeSetIdInput,
        media_id: z.string().min(1).max(64),
        action: z.enum(["link", "unlink"]).optional().describe("Default link."),
        ...mediaTargetsInput,
      },
      outputSchema: {
        mediaId: z.string(),
        action: z.string(),
        targets: z.record(z.array(z.string())),
        changed: z.number(),
      },
      annotations: {
        title: "Bild verknüpfen",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const targets = targetsOf(a);
      if (a.action === "unlink") {
        const r = await unlinkMedia(scope, a.media_id, targets, { deleteOrphan: false });
        return { mediaId: a.media_id, action: "unlink", targets: r.unlinked, changed: Object.values(r.unlinked).flat().length };
      }
      const r = await linkMedia(scope, a.media_id, targets);
      return { mediaId: a.media_id, action: "link", targets: r.linked, changed: r.created };
    }),
  );
}
