/**
 * Quellen und Belege; dazu die Suche über die Freitexte (search_notes), die auch
 * Abschriften und Belege durchsucht.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { createCitation, createSource, getSource, listSources, validationError } from "../../lib/services";
import { CITATION_FACT_LABEL } from "../../lib/source-labels";
import { CITATION_CONFIDENCES, CITATION_FACTS, SOURCE_KINDS } from "../../lib/validation";
import { searchNotes, SEARCH_FILTERS } from "../../lib/services/search";
import {
  type ToolContext,
  run,
  runWrite,
  changeSetIdInput,
  READ_ONLY,
  dateInput,
  notFound,
  WRITE_NOTE,
} from "./shared";
import { imageOut, sourceOut, citationTargetOut } from "./output";

export function registerSourceReadTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "search_sources",
    {
      title: "Quellen suchen",
      description:
        "Sources (church books, civil registry records, census lists, gravestones, family documents, oral tradition, " +
        "websites/databases) visible to the user. `query`: every word must occur in title, author, repository or call number. " +
        "`citationCount` counts only citations the user can see. Use get_source for transcription notes and what a source is cited for.",
      inputSchema: {
        query: z.string().optional(),
        kind: z.enum(SOURCE_KINDS).optional(),
        limit: z.number().int().min(1).max(100).optional().describe("Default 20."),
        offset: z.number().int().min(0).optional(),
      },
      outputSchema: {
        total: z.number(),
        offset: z.number(),
        hasMore: z.boolean(),
        sources: z.array(z.object({ id: z.string(), title: z.string(), kind: z.string() }).passthrough()),
      },
      annotations: { title: "Quellen suchen", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const limit = a.limit ?? 20;
      const offset = a.offset ?? 0;
      const r = await listSources(scope, { q: a.query, kind: a.kind, limit, offset });
      return {
        total: r.total,
        offset,
        hasMore: offset + r.items.length < r.total,
        sources: r.items.map((x) => ({ ...sourceOut(x), citationCount: x.citationCount })),
      };
    }),
  );

  server.registerTool(
    "search_notes",
    {
      title: "Notizen und Abschriften durchsuchen",
      description:
        "Search all free texts the user may see: research notes on persons, notes on further names, life events " +
        "(value such as occupation or religion, cause, agency, notes), relationship notes, source transcriptions/notes " +
        "and citations (page/entry and transcription). Hybrid: full-text (German umlauts folded, prefix match from 4 letters, " +
        "words OR-combined) plus semantic similarity (multilingual embedding model, only matches above a similarity " +
        "threshold), merged by reciprocal rank fusion. Natural-language questions work (\"who emigrated to America?\"). " +
        "Words in double quotes are an exact phrase (consecutive, in this order, no prefix match): every quoted phrase is " +
        "required and no hit lacks it (no semantic-only hits then); the other words only affect the ranking. " +
        "One hit per entry with a short snippet; `match` says whether it matched literally (text), by meaning (sinn) or both. " +
        "`semantic`: aktiv = semantic search ran; aus = model unavailable (full-text only); leer = no embeddings yet. " +
        "Use get_person / get_source with the returned IDs for the full record. Hidden persons and everything attached " +
        "to them never appear.",
      inputSchema: {
        query: z.string().min(1).max(200).describe("Words or a question in German; \"…\" for an exact phrase."),
        kind: z
          .enum(SEARCH_FILTERS)
          .optional()
          .describe("Restrict to: personen (person and name notes), ereignisse, beziehungen, quellen, belege."),
        limit: z.number().int().min(1).max(50).optional().describe("Default 20."),
      },
      outputSchema: {
        semantic: z.string(),
        hits: z.array(
          z
            .object({
              kind: z.string(),
              label: z.string(),
              title: z.string(),
              snippet: z.string(),
              match: z.string(),
            })
            .passthrough(),
        ),
      },
      annotations: { title: "Notizen durchsuchen", ...READ_ONLY },
    },
    run(ctx, async (scope, a: { query: string; kind?: (typeof SEARCH_FILTERS)[number]; limit?: number }) => {
      const r = await searchNotes(scope, { q: a.query, filter: a.kind ?? null, limit: a.limit ?? 20 });
      return {
        semantic: r.semantic,
        hits: r.hits.map((h) => ({
          kind: h.kind,
          label: h.kindLabel,
          title: h.title,
          ...(h.personId ? { personId: h.personId } : {}),
          ...(h.source ? { sourceId: h.source.id, sourceTitle: h.source.title } : {}),
          snippet: h.snippet.text,
          match: h.match,
          ...(h.similarity !== null ? { similarity: Math.round(h.similarity * 1000) / 1000 } : {}),
        })),
      };
    }),
  );

  server.registerTool(
    "get_source",
    {
      title: "Quelle abrufen",
      description:
        "One source with all details (incl. transcription/notes) and every fact it is cited for: persons " +
        "(fact NAME/BIRTH/DEATH/OTHER), relationships (PARTNERSHIP, PARENTAGE) and life events (fact EVENT with " +
        "`eventId` and `event` title). Citations attached to persons the user " +
        "may not see are not listed — only counted in `hiddenCitationCount`. `images`: pictures of the source " +
        "(isMainScan = main scan); `citations[].media`: pictures attached to one citation.",
      inputSchema: { source_id: z.string().min(1).describe("Source ID (from search_sources or get_person citations).") },
      outputSchema: {
        source: z.object({ id: z.string(), title: z.string() }).passthrough(),
        canEdit: z.boolean(),
        citations: z.array(z.object({ id: z.string(), fact: z.string() }).passthrough()),
        hiddenCitationCount: z.number(),
        images: z.array(z.object({ mediaId: z.string() }).passthrough()),
      },
      annotations: { title: "Quelle abrufen", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const d = await getSource(scope, a.source_id);
      if (!d) throw notFound("Quelle");
      return {
        source: { ...sourceOut(d.source), ...(d.source.notes ? { notes: d.source.notes } : {}) },
        canEdit: d.canEdit,
        citations: d.citations.map((c) => ({
          id: c.id,
          fact: c.fact,
          factLabel: CITATION_FACT_LABEL[c.fact],
          ...(c.detail ? { detail: c.detail } : {}),
          ...(c.url ? { url: c.url } : {}),
          ...(c.confidence ? { confidence: c.confidence } : {}),
          ...(c.eventId ? { eventId: c.eventId, ...(c.eventTitle ? { event: c.eventTitle } : {}) } : {}),
          ...citationTargetOut(c.target),
          ...(c.media.length ? { media: c.media.map(imageOut) } : {}),
        })),
        hiddenCitationCount: d.hiddenCitationCount,
        images: d.images.map(imageOut),
      };
    }),
  );
}

export function registerSourceWriteTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "create_source",
    {
      title: "Quelle anlegen",
      description:
        "Record a source document once, then cite it for any number of facts with cite_source. Search first " +
        "(search_sources) — one church book volume or one census list is ONE source, the page/entry goes into the citation. " +
        "kind: CHURCH_BOOK, CIVIL_REGISTRY, CENSUS, GRAVESTONE, FAMILY_DOCUMENT, ORAL, WEBSITE, OTHER. Until it is cited, " +
        `only the configured user and admins can see it. ${WRITE_NOTE}`,
      inputSchema: {
        change_set_id: changeSetIdInput,
        title: z.string().min(1).max(300).describe("E.g. 'Kirchenbuch St. Marien Celle, Taufen 1850–1870'."),
        kind: z.enum(SOURCE_KINDS).optional().describe("Default OTHER."),
        author: z.string().max(2000).optional().describe("Author or origin (e.g. parish priest, informant)."),
        repository: z.string().max(2000).optional().describe("Archive / where it is kept."),
        call_number: z.string().max(2000).optional().describe("Call number / shelf mark."),
        url: z.string().max(2000).optional().describe("Full http(s) URL for online sources."),
        date: dateInput.optional().describe("Date of the source itself (same formats as person dates)."),
        notes: z.string().max(50000).optional().describe("Transcription or notes."),
      },
      outputSchema: { source: z.object({ id: z.string(), title: z.string() }).passthrough() },
      annotations: {
        title: "Quelle anlegen",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const s = await createSource(scope, {
        title: a.title,
        kind: a.kind,
        author: a.author,
        repository: a.repository,
        callNumber: a.call_number,
        url: a.url,
        date: a.date,
        notes: a.notes,
      });
      return { source: sourceOut(s) };
    }),
  );

  server.registerTool(
    "cite_source",
    {
      title: "Quelle zitieren",
      description:
        "Attach a source to ONE fact of ONE person (person_id; fact NAME, BIRTH, DEATH or OTHER) or of ONE relationship " +
        "(relationship_id from get_person; fact PARTNERSHIP for partners, PARENTAGE for parent–child, or OTHER) or of ONE " +
        "life event (event_id from get_person/list_events; fact EVENT, may be omitted). Give exactly one of the three IDs. " +
        "`detail` = exact place in the source (page, entry number). confidence: HIGH (original record), MEDIUM (derived/" +
        `index), LOW (hearsay, unclear reading). Requires edit rights on the person/relationship. ${WRITE_NOTE}`,
      inputSchema: {
        change_set_id: changeSetIdInput,
        source_id: z.string().min(1),
        person_id: z.string().min(1).optional(),
        relationship_id: z.string().min(1).optional(),
        event_id: z.string().min(1).optional().describe("Cite a life event (baptism, burial, occupation …)."),
        fact: z.enum(CITATION_FACTS).optional().describe("Required for persons/relationships; EVENT for events."),
        detail: z.string().max(2000).optional().describe("E.g. 'Taufen 1858, Nr. 12, S. 34'."),
        confidence: z.enum(CITATION_CONFIDENCES).optional(),
      },
      outputSchema: {
        citation: z.object({ id: z.string(), sourceId: z.string(), fact: z.string() }).passthrough(),
      },
      annotations: {
        title: "Quelle zitieren",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      if (!a.fact && !a.event_id) {
        throw validationError([{ path: "fact", message: "Bitte angeben, welche Angabe belegt wird (fact)" }]);
      }
      const c = await createCitation(scope, {
        sourceId: a.source_id,
        personId: a.person_id,
        relationshipId: a.relationship_id,
        eventId: a.event_id,
        fact: a.fact ?? (a.event_id ? "EVENT" : undefined),
        detail: a.detail,
        confidence: a.confidence,
      });
      return {
        citation: {
          id: c.id,
          sourceId: c.sourceId,
          ...(c.personId ? { personId: c.personId } : {}),
          ...(c.relationshipId ? { relationshipId: c.relationshipId } : {}),
          ...(c.eventId ? { eventId: c.eventId } : {}),
          fact: c.fact,
          ...(c.detail ? { detail: c.detail } : {}),
          ...(c.confidence ? { confidence: c.confidence } : {}),
        },
      };
    }),
  );
}
