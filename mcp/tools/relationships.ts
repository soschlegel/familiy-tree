/**
 * Beziehungen und Verwandtschaft: Vorfahren, Nachkommen, Verwandtschaftsgrad,
 * Familien; Beziehungen und Familienzugehörigkeit pflegen.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  createRelationship,
  deleteRelationship,
  getAncestors,
  getDescendants,
  getKinship,
  listFamilies,
  setPersonFamilies,
  updateRelationship,
  validationError,
  type LineageResult,
} from "../../lib/services";
import { ref } from "../format";
import {
  type ToolContext,
  type Data,
  run,
  runWrite,
  changeSetIdInput,
  READ_ONLY,
  personId,
  dateInput,
  refSchema,
  notFound,
  WRITE_NOTE,
} from "./shared";
import { relationshipOut } from "./output";

function generationLabel(n: number, direction: "up" | "down"): string {
  const base = direction === "up" ? ["Eltern", "Großeltern"] : ["Kinder", "Enkel"];
  if (n <= 2) return base[n - 1];
  if (n > 6) return `${n}. Generation`;
  return "Ur" + "ur".repeat(n - 3) + (direction === "up" ? "großeltern" : "enkel");
}

function lineageOut(r: LineageResult, direction: "up" | "down", limit: number): Data {
  const entries = r.entries.slice(0, limit);
  const groups = new Map<number, unknown[]>();
  for (const e of entries) {
    const list = groups.get(e.generation) ?? [];
    list.push({
      ...ref(e.person),
      viaPersonId: e.viaPersonId,
      ...(e.subtype !== "BIOLOGICAL" ? { subtype: e.subtype } : {}),
    });
    groups.set(e.generation, list);
  }
  return {
    root: ref(r.root),
    generationsRequested: r.generations,
    total: r.entries.length,
    truncated: entries.length < r.entries.length,
    generations: [...groups.entries()].map(([generation, persons]) => ({
      generation,
      label: generationLabel(generation, direction),
      persons,
    })),
  };
}

export function registerRelationshipReadTools(server: McpServer, ctx: ToolContext): void {
  const lineageInput = {
    person_id: personId,
    generations: z.number().int().min(1).max(12).optional().describe("Depth, default 4, max 12."),
    limit: z.number().int().min(1).max(500).optional().describe("Max. entries, default 200."),
  };
  const lineageOutput = {
    root: refSchema,
    generationsRequested: z.number(),
    total: z.number(),
    truncated: z.boolean(),
    generations: z.array(
      z.object({ generation: z.number(), label: z.string(), persons: z.array(refSchema) }),
    ),
  };

  server.registerTool(
    "get_ancestors",
    {
      title: "Vorfahren",
      description:
        "Ancestors of a person, grouped by generation (1 = parents, 2 = grandparents, …). " +
        "Each entry has `viaPersonId` (the child through whom it was reached) so lines can be reconstructed; " +
        "`subtype` is only present for non-biological links (ADOPTIVE, STEP, FOSTER).",
      inputSchema: lineageInput,
      outputSchema: lineageOutput,
      annotations: { title: "Vorfahren", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const r = await getAncestors(scope, a.person_id, a.generations ?? 4);
      if (!r) throw notFound();
      return lineageOut(r, "up", a.limit ?? 200);
    }),
  );

  server.registerTool(
    "get_descendants",
    {
      title: "Nachfahren",
      description:
        "Descendants of a person, grouped by generation (1 = children, 2 = grandchildren, …). " +
        "`viaPersonId` is the parent through whom the entry was reached.",
      inputSchema: lineageInput,
      outputSchema: lineageOutput,
      annotations: { title: "Nachfahren", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const r = await getDescendants(scope, a.person_id, a.generations ?? 4);
      if (!r) throw notFound();
      return lineageOut(r, "down", a.limit ?? 200);
    }),
  );

  server.registerTool(
    "get_kinship",
    {
      title: "Verwandtschaft bestimmen",
      description:
        "How `other_person_id` is related to `person_id`, with a German kinship term describing what the OTHER " +
        "person is for the first one (e.g. 'Großmutter väterlicherseits', 'Cousin 1. Grades', 'Schwager'). " +
        "`blood` = consanguinity via nearest common ancestors (biological or adoptive lines), " +
        "`path` = shortest connection over parent/partner links with a term where one applies and a step chain " +
        "('Mutter → Bruder → Ehefrau'). `summary` prefers the blood term.",
      inputSchema: {
        person_id: personId.describe("Reference person (the term is from this person's point of view)."),
        other_person_id: personId.describe("The person whose relationship is described."),
      },
      outputSchema: {
        from: refSchema,
        to: refSchema,
        summary: z.string().nullable(),
        blood: z
          .object({ term: z.string(), commonAncestors: z.array(refSchema) })
          .passthrough()
          .nullable(),
        path: z
          .object({
            found: z.boolean(),
            length: z.number(),
            term: z.string().nullable(),
            chain: z.string(),
            steps: z.array(z.object({ person: refSchema }).passthrough()),
          })
          .passthrough(),
      },
      annotations: { title: "Verwandtschaft bestimmen", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const k = await getKinship(scope, a.person_id, a.other_person_id);
      if (!k) throw notFound();
      return {
        from: ref(k.from),
        to: ref(k.to),
        summary: k.summary ?? (k.path.found ? null : "keine Verbindung im Stammbaum gefunden"),
        blood: k.blood
          ? {
              term: k.blood.term,
              generationsUp: k.blood.generationsUp,
              generationsDown: k.blood.generationsDown,
              half: k.blood.half,
              adoptive: k.blood.adoptive,
              side: k.blood.side,
              commonAncestors: k.blood.commonAncestors.map(ref),
            }
          : null,
        path: {
          found: k.path.found,
          length: k.path.length,
          term: k.path.term,
          chain: k.path.chain,
          steps: k.path.steps.map((s) => ({
            person: ref(s.person),
            ...(s.edge ? { relation: s.edge.relation, subtype: s.edge.subtype, relationshipId: s.edge.relationshipId } : {}),
          })),
        },
      };
    }),
  );

  server.registerTool(
    "list_families",
    {
      title: "Familien",
      description:
        "Families (permission groups / family branches) the user can see, with person counts and the user's role. " +
        "Use the IDs for search_persons(family_id), get_timeline(family_id) and write tools.",
      inputSchema: {},
      outputSchema: {
        families: z.array(z.object({ id: z.string(), name: z.string() }).passthrough()),
      },
      annotations: { title: "Familien", ...READ_ONLY },
    },
    run(ctx, async (scope) => ({ families: await listFamilies(scope) })),
  );
}

export function registerRelationshipWriteTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "create_relationship",
    {
      title: "Beziehung anlegen",
      description:
        "Link two persons. PARENT_OF: from_person_id is the PARENT, to_person_id the CHILD; subtype BIOLOGICAL (default), " +
        "ADOPTIVE, STEP or FOSTER (max. 2 biological parents). PARTNER_OF: undirected; subtype MARRIED (default), UNMARRIED " +
        "DIVORCED or PARTNER_UNKNOWN (partners, marital status not known); start_date/start_place = wedding (or start), " +
        "end_date/end_place = divorce (or end). Engagement, banns etc. are events of the relationship (add_event). " +
        "Cycles and duplicates are rejected. " +
        WRITE_NOTE,
      inputSchema: {
        change_set_id: changeSetIdInput,
        type: z.enum(["PARENT_OF", "PARTNER_OF"]),
        from_person_id: z.string().min(1),
        to_person_id: z.string().min(1),
        subtype: z.enum(["BIOLOGICAL", "ADOPTIVE", "STEP", "FOSTER", "MARRIED", "UNMARRIED", "DIVORCED", "PARTNER_UNKNOWN"]).optional(),
        start_date: dateInput.optional(),
        start_place: z.string().max(2000).optional().describe("Marriage place (partners)."),
        end_date: dateInput.optional(),
        end_place: z.string().max(2000).optional().describe("Divorce place (partners)."),
        notes: z.string().max(2000).optional().describe("Free-text remark. Back the link with cite_source (fact PARTNERSHIP / PARENTAGE)."),
      },
      outputSchema: { relationship: z.object({ id: z.string() }).passthrough() },
      annotations: {
        title: "Beziehung anlegen",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const r = await createRelationship(scope, {
        type: a.type,
        subtype: a.subtype,
        fromPersonId: a.from_person_id,
        toPersonId: a.to_person_id,
        startDate: a.start_date,
        startPlace: a.start_place,
        endDate: a.end_date,
        endPlace: a.end_place,
        notes: a.notes,
      });
      return { relationship: relationshipOut(r) };
    }),
  );

  server.registerTool(
    "update_relationship",
    {
      title: "Beziehung ändern",
      description:
        "Correct subtype, dates, places (start_place = marriage place, end_place = divorce place) or notes of a " +
        "relationship (relationshipId from get_person). PARTNER_UNKNOWN = partners whose marital status is unknown; set " +
        "MARRIED/UNMARRIED once a source settles it. The linked persons cannot be " +
        "changed — to fix a wrong link, delete it (delete_relationship) and create the correct one. null clears a field; " +
        `notes replace the relationship's notes. ${WRITE_NOTE}`,
      inputSchema: {
        change_set_id: changeSetIdInput,
        relationship_id: z.string().min(1),
        subtype: z.enum(["BIOLOGICAL", "ADOPTIVE", "STEP", "FOSTER", "MARRIED", "UNMARRIED", "DIVORCED", "PARTNER_UNKNOWN"]).optional(),
        start_date: dateInput.nullable().optional(),
        start_place: z.string().max(2000).nullable().optional(),
        end_date: dateInput.nullable().optional(),
        end_place: z.string().max(2000).nullable().optional(),
        notes: z.string().max(2000).nullable().optional(),
      },
      outputSchema: { relationship: z.object({ id: z.string() }).passthrough() },
      annotations: {
        title: "Beziehung ändern",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const patch = Object.fromEntries(
        Object.entries({
          subtype: a.subtype,
          startDate: a.start_date,
          startPlace: a.start_place,
          endDate: a.end_date,
          endPlace: a.end_place,
          notes: a.notes,
        }).filter(([, v]) => v !== undefined),
      );
      if (Object.keys(patch).length === 0) {
        throw validationError([{ path: "relationship_id", message: "Keine Änderung angegeben" }]);
      }
      const r = await updateRelationship(scope, a.relationship_id, patch);
      return { relationship: relationshipOut(r) };
    }),
  );

  server.registerTool(
    "delete_relationship",
    {
      title: "Beziehung löschen",
      description:
        "Remove ONE wrong link between two persons (e.g. a child attached to the wrong parent). Persons themselves are " +
        "never deleted by this server. Only use for correcting clear mistakes; the deleted link is kept in the audit log. " +
        WRITE_NOTE,
      inputSchema: { relationship_id: z.string().min(1), change_set_id: changeSetIdInput },
      outputSchema: { deleted: z.boolean(), relationshipId: z.string() },
      annotations: {
        title: "Beziehung löschen",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      await deleteRelationship(scope, a.relationship_id);
      return { deleted: true, relationshipId: a.relationship_id };
    }),
  );

  server.registerTool(
    "set_person_families",
    {
      title: "Familien zuordnen",
      description:
        "Set the families (permission groups) a person belongs to — the full list, not a delta. Families the user does not " +
        "know are kept automatically; non-admins can only add/remove families they edit. Note: removing a family hides the " +
        `person from users of that family. ${WRITE_NOTE}`,
      inputSchema: {
        change_set_id: changeSetIdInput,
        person_id: personId,
        family_ids: z.array(z.string().min(1)).max(50),
      },
      outputSchema: { personId: z.string(), familyIds: z.array(z.string()) },
      annotations: {
        title: "Familien zuordnen",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const r = await setPersonFamilies(scope, a.person_id, a.family_ids);
      return { personId: a.person_id, familyIds: r.familyIds };
    }),
  );
}
