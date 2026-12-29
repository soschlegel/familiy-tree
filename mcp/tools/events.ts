/**
 * Lebensereignisse: Zeitleiste, Ereignisse lesen, anlegen, ändern, löschen.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  createEvent,
  deleteEvent,
  listPersonEvents,
  listRelationshipEvents,
  updateEvent,
  getFamilyTimeline,
  getPersonTimeline,
  validationError,
  type TimelineEvent,
} from "../../lib/services";
import { ALTERNATIVE_ONLY_TYPES, EVENT_TYPES } from "../../lib/events";
import { ref } from "../format";
import {
  type ToolContext,
  run,
  runWrite,
  changeSetIdInput,
  placesOutput,
  placesOut,
  READ_ONLY,
  dateInput,
  notFound,
  WRITE_NOTE,
} from "./shared";
import { storedEventOut, eventOut } from "./output";

export function registerEventReadTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "get_timeline",
    {
      title: "Zeitleiste",
      description:
        "Chronological events (birth, death, marriage, partnership, divorce, partnershipEnd, adoption, fostering, stepParent, event = stored life event such as baptism/burial/occupation) " +
        "for ONE person (own life events plus births/deaths of children, deaths of parents/partners/siblings, with `role` and " +
        "the person's `age`; `missing` lists dates needed for a complete timeline) or for ONE family (all visible members). " +
        "Give exactly one of person_id / family_id.",
      inputSchema: {
        person_id: z.string().optional(),
        family_id: z.string().optional(),
        from_year: z.number().int().optional(),
        to_year: z.number().int().optional(),
        limit: z.number().int().min(1).max(500).optional().describe("Default 100."),
        offset: z.number().int().min(0).optional(),
      },
      outputSchema: {
        subject: z.object({ type: z.enum(["person", "family"]) }).passthrough(),
        total: z.number(),
        hasMore: z.boolean(),
        events: z.array(z.object({ date: z.string().nullable(), kind: z.string(), label: z.string() }).passthrough()),
        // ungenaue Daten: datePrecision/dateQualifier/dateText, Alter ggf. ageApproximate
        missing: z.array(z.string()).optional().describe("Person timeline only: dates still missing."),
      },
      annotations: { title: "Zeitleiste", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      if (Boolean(a.person_id) === Boolean(a.family_id)) {
        throw validationError([{ path: "person_id", message: "Genau eines von person_id und family_id angeben" }]);
      }
      const limit = a.limit ?? 100;
      const offset = a.offset ?? 0;
      const inRange = (e: TimelineEvent) => {
        // Nach Ankerjahr (wie bei der Suche).
        const y = Number(e.date.slice(0, 4));
        return (a.from_year === undefined || y >= a.from_year) && (a.to_year === undefined || y <= a.to_year);
      };

      if (a.person_id) {
        const t = await getPersonTimeline(scope, a.person_id);
        if (!t) throw notFound();
        const events = t.events.filter(inRange);
        return {
          subject: { type: "person", person: ref(t.person) },
          total: events.length,
          hasMore: offset + limit < events.length,
          events: events.slice(offset, offset + limit).map(eventOut),
          missing: t.missing,
        };
      }

      const t = await getFamilyTimeline(scope, a.family_id!, {
        fromYear: a.from_year,
        toYear: a.to_year,
        limit,
        offset,
      });
      if (!t) throw notFound("Familie");
      return {
        subject: { type: "family", ...t.family },
        total: t.total,
        hasMore: offset + t.events.length < t.total,
        events: t.events.map(eventOut),
      };
    }),
  );

  server.registerTool(
    "list_events",
    {
      title: "Lebensereignisse",
      description:
        "All stored life events of ONE person (person_id) or ONE relationship (relationship_id, e.g. engagement or banns " +
        "of a partnership) with every field: type, title (German), date (with …Precision/…Qualifier/…To/…Text; wording " +
        "that could not be structured is in dateText only), place, address, value (occupation, religion …), cause, age, " +
        "agency, notes, sortOrder, alternative (second, contradicting record — not the main fact) and canEdit. Chronological; " +
        "undated events last. Birth, death, marriage and divorce themselves are NOT events — they are fields of the person " +
        "/ relationship (get_person).",
      inputSchema: {
        person_id: z.string().optional(),
        relationship_id: z.string().optional(),
      },
      outputSchema: {
        events: z.array(z.object({ id: z.string(), type: z.string(), title: z.string() }).passthrough()),
        places: placesOutput,
      },
      annotations: { title: "Lebensereignisse", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      if (Boolean(a.person_id) === Boolean(a.relationship_id)) {
        throw validationError([{ path: "person_id", message: "Genau eines von person_id und relationship_id angeben" }]);
      }
      const list = a.person_id
        ? await listPersonEvents(scope, a.person_id)
        : await listRelationshipEvents(scope, a.relationship_id!);
      if (!list) throw notFound(a.person_id ? "Person" : "Beziehung");
      const places = await placesOut(list.map((e) => e.place));
      return {
        ...(places ? { places } : {}),
        events: list.map((e) => ({
          ...storedEventOut(e),
          ...(e.personId ? { personId: e.personId } : {}),
          ...(e.relationshipId ? { relationshipId: e.relationshipId } : {}),
          sortOrder: e.sortOrder,
          canEdit: e.canEdit,
        })),
      };
    }),
  );
}

export function registerEventWriteTools(server: McpServer, ctx: ToolContext): void {
  const eventFieldsInput = {
    label: z
      .string()
      .max(200)
      .nullable()
      .optional()
      .describe("Required for type CUSTOM (own event name, e.g. 'Goldene Hochzeit'); otherwise an optional precision."),
    date: dateInput.nullable().optional(),
    date_phrase: z
      .string()
      .max(500)
      .nullable()
      .optional()
      .describe(
        "Verbatim date wording from the source when it cannot be expressed as a date (e.g. 'Palmsonntag 1864'); may " +
          "accompany a date. Never put a parseable date here instead of `date`.",
      ),
    place: z.string().max(2000).nullable().optional(),
    address: z.string().max(2000).nullable().optional(),
    value: z
      .string()
      .max(2000)
      .nullable()
      .optional()
      .describe("The fact itself for value events: occupation (OCCUPATION), religion, title, education, residence description …"),
    cause: z.string().max(2000).nullable().optional().describe("Cause as stated, e.g. cause of death in a burial record, reason for emigration."),
    age: z.string().max(60).nullable().optional().describe("Age as stated in the source, e.g. '23' or '23 J. 4 M.'."),
    agency: z.string().max(2000).nullable().optional().describe("Responsible parish, office, regiment, school …"),
    notes: z.string().max(20000).nullable().optional(),
  };
  const eventFields = (a: {
    label?: string | null;
    date?: string | null;
    date_phrase?: string | null;
    place?: string | null;
    address?: string | null;
    value?: string | null;
    cause?: string | null;
    age?: string | null;
    agency?: string | null;
    notes?: string | null;
  }) =>
    Object.fromEntries(
      Object.entries({
        label: a.label,
        date: a.date,
        datePhrase: a.date_phrase,
        place: a.place,
        address: a.address,
        value: a.value,
        cause: a.cause,
        age: a.age,
        agency: a.agency,
        notes: a.notes,
      }).filter(([, v]) => v !== undefined),
    );
  const ALT_ONLY = ALTERNATIVE_ONLY_TYPES.join(", ");

  server.registerTool(
    "add_event",
    {
      title: "Ereignis hinzufügen",
      description:
        "Record a life event as structured data instead of writing it into notes: baptism (BAPTISM), confirmation, " +
        "occupation (OCCUPATION, value = job), residence (RESIDENCE), education, military service, emigration/immigration, " +
        "census, burial (BURIAL), probate … on a person (person_id), or engagement (ENGAGEMENT), banns (MARRIAGE_BANNS), " +
        "marriage contract … on a partnership (relationship_id). CUSTOM needs a `label`. " +
        `Birth, death, marriage and divorce are NOT events — set them on the person (update_person) or relationship ` +
        `(update_relationship). Types ${ALT_ONLY} are allowed ONLY with is_alternative=true, for a second record that ` +
        "contradicts the main fact (e.g. another birth year in a different source); never use them for the main fact. " +
        "Store dates exactly as precise as the evidence (see date). Then cite the source with cite_source(event_id). " +
        WRITE_NOTE,
      inputSchema: {
        change_set_id: changeSetIdInput,
        person_id: z.string().min(1).optional(),
        relationship_id: z.string().min(1).optional(),
        type: z.enum(EVENT_TYPES),
        is_alternative: z
          .boolean()
          .optional()
          .describe("true = second, contradicting record of a fact (default false)."),
        ...eventFieldsInput,
      },
      outputSchema: { event: z.object({ id: z.string(), type: z.string(), title: z.string() }).passthrough() },
      annotations: {
        title: "Ereignis hinzufügen",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const e = await createEvent(scope, {
        personId: a.person_id ?? null,
        relationshipId: a.relationship_id ?? null,
        type: a.type,
        isAlternative: a.is_alternative ?? false,
        ...eventFields(a),
      });
      return { event: { ...storedEventOut(e), personId: e.personId, relationshipId: e.relationshipId } };
    }),
  );

  server.registerTool(
    "update_event",
    {
      title: "Ereignis ändern",
      description:
        "Correct a stored life event (event_id from get_person or list_events). Omitted fields stay unchanged; null " +
        "clears a field. Changing the date without date_phrase drops an old wording that described the previous date. " +
        `The owner (person/relationship) cannot be changed. ${WRITE_NOTE}`,
      inputSchema: {
        change_set_id: changeSetIdInput,
        event_id: z.string().min(1),
        type: z.enum(EVENT_TYPES).optional(),
        is_alternative: z.boolean().optional(),
        ...eventFieldsInput,
      },
      outputSchema: { event: z.object({ id: z.string(), type: z.string(), title: z.string() }).passthrough() },
      annotations: {
        title: "Ereignis ändern",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const patch: Record<string, unknown> = {
        ...eventFields(a),
        ...(a.type !== undefined ? { type: a.type } : {}),
        ...(a.is_alternative !== undefined ? { isAlternative: a.is_alternative } : {}),
      };
      if (Object.keys(patch).length === 0) {
        throw validationError([{ path: "event_id", message: "Keine Änderung angegeben" }]);
      }
      const e = await updateEvent(scope, a.event_id, patch);
      return { event: { ...storedEventOut(e), personId: e.personId, relationshipId: e.relationshipId } };
    }),
  );

  server.registerTool(
    "delete_event",
    {
      title: "Ereignis löschen",
      description:
        "Remove ONE wrongly recorded life event together with its citations (the sources themselves stay). Only for " +
        `correcting clear mistakes; the deleted event is kept in the audit log. ${WRITE_NOTE}`,
      inputSchema: { event_id: z.string().min(1), change_set_id: changeSetIdInput },
      outputSchema: { deleted: z.boolean(), eventId: z.string() },
      annotations: {
        title: "Ereignis löschen",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      await deleteEvent(scope, a.event_id);
      return { deleted: true, eventId: a.event_id };
    }),
  );
}
