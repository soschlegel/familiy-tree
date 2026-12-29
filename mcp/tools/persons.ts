/**
 * Personen: suchen, abrufen, anlegen, ändern, weitere Namen — und die Ressource
 * familytree://person/{id}.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { Scope } from "../../lib/scope";
import {
  createPersonName,
  createPerson,
  getPersonDetail,
  searchPersons,
  updatePerson,
  validationError,
} from "../../lib/services";
import { PERSON_NAME_TYPES } from "../../lib/events";
import { resolvePersonRedirect } from "../../lib/services/redirects";
import { getPersonOrigin } from "../../lib/services/origin";
import { appendResearchNote, ref } from "../format";
import {
  type ToolContext,
  type Data,
  run,
  runWrite,
  changeSetIdInput,
  placesOutput,
  placesOut,
  READ_ONLY,
  personId,
  dateInput,
  refSchema,
  GENDER,
  notFound,
  WRITE_NOTE,
} from "./shared";
import { nameOut, personDetailOut, summaryOut } from "./output";

export function registerPersonReadTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "search_persons",
    {
      title: "Personen suchen",
      description:
        "Search persons visible to the configured user. All filters are combined (AND). " +
        "`query`: every word must occur in given, family, birth name or nickname, or in one of the person's other names " +
        "(married name, spelling variant, alias …; case-insensitive substring). " +
        "Use this first to find person IDs. Results are paginated (default 20, max 100): `total` counts all matches, `persons` holds only this page. " +
        "If `hasMore` is true the list is incomplete — call again with `offset` increased by the number of persons returned " +
        "(or narrow the filters) before concluding that someone is missing or counting persons.",
      inputSchema: {
        query: z.string().optional().describe("Name words, e.g. 'Anna Becker'."),
        family_id: z.string().optional().describe("Only persons of this family (see list_families)."),
        born_from: z
          .number()
          .int()
          .optional()
          .describe("Birth year from (inclusive). Excludes persons without birth date. Uncertain dates count by their anchor year ('um 1850' = 1850, 'vor 1900' = 1900)."),
        born_to: z.number().int().optional().describe("Birth year to (inclusive)."),
        place: z
          .string()
          .optional()
          .describe(
            "Substring of any place of the person: birth or death place, place of one of their life events (baptism, " +
              "residence, burial …), or of one of their marriages/divorces and partnership events, e.g. 'Hannover'.",
          ),
        gender: z.enum(GENDER).optional(),
        deceased: z
          .boolean()
          .optional()
          .describe(
            "true = only persons recorded as deceased (death date, place, cause or the 'deceased' mark), false = only the others " +
              "(persons merely presumed dead by age count as not recorded).",
          ),
        sort: z.enum(["name", "birth_date", "birth_date_desc", "updated_at"]).optional().describe("Default: name."),
        limit: z.number().int().min(1).max(100).optional().describe("Default 20."),
        offset: z.number().int().min(0).optional().describe("Number of matches to skip (default 0) — for the next page: previous offset + persons returned."),
      },
      outputSchema: {
        total: z.number().describe("All matches, not only this page."),
        offset: z.number(),
        hasMore: z.boolean().describe("true = more matches after this page."),
        persons: z.array(refSchema),
      },
      annotations: { title: "Personen suchen", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const limit = a.limit ?? 20;
      const offset = a.offset ?? 0;
      const sortMap = {
        name: "name",
        birth_date: "birthDate",
        birth_date_desc: "birthDateDesc",
        updated_at: "updatedAt",
      } as const;
      const r = await searchPersons(scope, {
        q: a.query,
        familyId: a.family_id,
        bornFrom: a.born_from,
        bornTo: a.born_to,
        place: a.place,
        gender: a.gender,
        deceased: a.deceased,
        sort: a.sort ? sortMap[a.sort] : "name",
        limit,
        offset,
      });
      return {
        total: r.total,
        offset,
        hasMore: offset + r.items.length < r.total,
        persons: r.items.map((p) => ({
          ...ref(p),
          gender: p.gender,
          ...(p.birthPlace ? { birthPlace: p.birthPlace } : {}),
          ...(p.deathPlace ? { deathPlace: p.deathPlace } : {}),
          deceased: p.deceased,
          familyIds: p.familyIds,
          relationCount: p.relationCount,
          hasNotes: Boolean(p.notes),
        })),
      };
    }),
  );

  server.registerTool(
    "get_person",
    {
      title: "Person abrufen",
      description:
        "Full record of one person: all fields incl. research notes, families, and direct relatives grouped as " +
        "parents, partners (with marriage/divorce dates), children and siblings (full/half), plus image metadata and " +
        "`citations` (sources backing the person's facts and relationships: fact NAME/BIRTH/DEATH/PARTNERSHIP/PARENTAGE/OTHER, " +
        "detail = page/entry, confidence HIGH/MEDIUM/LOW). Dates carry `…Precision` (DAY/MONTH/YEAR), `…Qualifier` " +
        "(EXACT/ABOUT/BEFORE/AFTER/ESTIMATED/CALCULATED/BETWEEN/PERIOD/UNTIL), for ranges `…To`, a German `…Text`, and " +
        "the verbatim wording in `…Text` when the source date could not be structured. " +
        "`events`: stored life events (baptism, occupation, residence, burial …; `alternative: true` = a second, " +
        "contradicting record, NOT the main fact); partners carry their own `events` (engagement, banns …) and " +
        "`startPlace`/`endPlace` (marriage/divorce place). `otherNames`: married names, spelling variants, aliases. " +
        "Use list_events for all fields of the events. " +
        "Images: `media` = the person's own pictures (portrait first); `events[].media` = images attached to a life " +
        "event; `citations[].media` = images attached to that citation (the record entry); `citations[].sourceMedia` = " +
        "images of the cited source shown here as document image (not assigned to another citation of that source). " +
        "Each image has a `mediaId` usable with link_media. " +
        "Relatives the user may not see appear as {restricted: true} placeholders. " +
        "`subtype` on relatives: BIOLOGICAL/ADOPTIVE/STEP/FOSTER for parents/children, MARRIED/UNMARRIED/DIVORCED/PARTNER_UNKNOWN (marital status unknown) for partners. " +
        "`origin` (only if the user may edit the person): which imports delivered this record — `imports[]` with `letter` " +
        "(A, B, C … in order of first import), `name` (display name of the import), `firstImportedAt`/`lastImportedAt`, " +
        "`records` and `viaMerge`; `manual: true` = entered in the app, no import; `merged` = the person was merged " +
        "from `entries` records (`lastAt`). Origin is additional information only: the app is the truth, imports are " +
        "sources — there is no per-field origin for name, birth and death.",
      inputSchema: { person_id: personId },
      outputSchema: {
        person: refSchema,
        canEdit: z.boolean(),
        families: z.array(z.object({ id: z.string(), name: z.string() })),
        parents: z.array(refSchema),
        partners: z.array(refSchema),
        children: z.array(refSchema),
        siblings: z.array(refSchema),
        media: z.array(z.object({ mediaId: z.string() }).passthrough()),
        citations: z.array(z.object({ id: z.string(), sourceId: z.string(), fact: z.string() }).passthrough()),
        // Lebensereignisse (Taufe, Beruf, Beerdigung …) und weitere Namen — nur, wenn vorhanden.
        events: z.array(z.object({ id: z.string(), type: z.string(), title: z.string() }).passthrough()).optional(),
        otherNames: z.array(z.object({ id: z.string(), type: z.string(), name: z.string() }).passthrough()).optional(),
        places: placesOutput,
        // Herkunft (Importe, Zusammenführungen) — nur, wenn der Benutzer die Person bearbeiten darf.
        origin: z
          .object({
            manual: z.boolean(),
            imports: z.array(z.object({ letter: z.string(), name: z.string() }).passthrough()),
            merged: z.object({ entries: z.number(), firstAt: z.string().nullable(), lastAt: z.string().nullable() }).optional(),
          })
          .optional(),
      },
      annotations: { title: "Person abrufen", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const d = await getPersonDetail(scope, a.person_id);
      if (!d) throw notFound();
      const places = await placesOut([
        d.person.birthPlace,
        d.person.deathPlace,
        ...d.relations.flatMap((r) => (r.other.restricted ? [] : [r.startPlace, r.endPlace, ...r.events.map((e) => e.place)])),
        ...d.events.map((e) => e.place),
      ]);
      const origin = d.canEdit ? await getPersonOrigin(scope, a.person_id) : null;
      return {
        ...personDetailOut(d),
        ...(places ? { places } : {}),
        ...(origin
          ? {
              origin: {
                manual: origin.manual,
                imports: origin.imports.map((i) => ({
                  letter: i.letter,
                  name: i.name,
                  firstImportedAt: i.firstImportedAt,
                  lastImportedAt: i.lastImportedAt,
                  records: i.records,
                  viaMerge: i.viaMerge,
                })),
                ...(origin.merged ? { merged: origin.merged } : {}),
              },
            }
          : {}),
      };
    }),
  );
}

const personFieldsInput = {
  family_name: z.string().max(120).nullable().optional(),
  birth_name: z.string().max(120).nullable().optional().describe("Maiden/birth name if different from family name."),
  gender: z.enum(GENDER).optional(),
  birth_date: dateInput.nullable().optional(),
  birth_place: z.string().max(200).nullable().optional(),
  death_date: dateInput.nullable().optional(),
  death_place: z.string().max(200).nullable().optional(),
  death_cause: z.string().max(2000).nullable().optional(),
  deceased: z
    .boolean()
    .optional()
    .describe(
      "Mark as deceased when the person is known to be dead but date and place are unknown — never invent a death date. " +
        "Implied (always true) once a death date, place or cause is recorded; false only takes effect when none of them exists.",
    ),
  nickname: z.string().max(200).nullable().optional().describe("Call name / nickname (Rufname)."),
  name_prefix: z.string().max(200).nullable().optional().describe("Title or prefix before the name, e.g. 'Dr.', 'Freiherr'."),
  name_suffix: z.string().max(200).nullable().optional().describe("Suffix after the name, e.g. 'jun.', 'III.'."),
};

/** snake_case-Eingabe -> Felder der Dienstschicht (undefined = unverändert). */
function personFields(a: {
  given_name?: string;
  family_name?: string | null;
  birth_name?: string | null;
  gender?: (typeof GENDER)[number];
  birth_date?: string | null;
  birth_place?: string | null;
  death_date?: string | null;
  death_place?: string | null;
  death_cause?: string | null;
  deceased?: boolean;
  nickname?: string | null;
  name_prefix?: string | null;
  name_suffix?: string | null;
}) {
  const fields: Record<string, unknown> = {
    deathCause: a.death_cause,
    deceased: a.deceased,
    nickname: a.nickname,
    namePrefix: a.name_prefix,
    nameSuffix: a.name_suffix,
    givenName: a.given_name,
    familyName: a.family_name,
    birthName: a.birth_name,
    gender: a.gender,
    birthDate: a.birth_date,
    birthPlace: a.birth_place,
    deathDate: a.death_date,
    deathPlace: a.death_place,
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

export function registerPersonWriteTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "create_person",
    {
      title: "Person anlegen",
      description:
        "Create a new person. Search first (search_persons, find_possible_duplicates) to avoid duplicates. " +
        "`note` becomes a dated research note (with optional `source`). Without family_ids a non-admin's person goes " +
        `into the first family they can edit. Link relatives afterwards with create_relationship. ${WRITE_NOTE}`,
      inputSchema: {
        change_set_id: changeSetIdInput,
        given_name: z.string().min(1).max(120),
        ...personFieldsInput,
        family_ids: z.array(z.string()).max(50).optional(),
        note: z.string().max(5000).optional().describe("Research note (findings, uncertainties)."),
        source: z
          .string()
          .max(500)
          .optional()
          .describe(
            "Free-text source hint appended to the note only. To record a real, reusable source use create_source + cite_source instead.",
          ),
      },
      outputSchema: { person: refSchema },
      annotations: {
        title: "Person anlegen",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const p = await createPerson(scope, {
        ...personFields(a),
        familyIds: a.family_ids,
        notes: a.note ? appendResearchNote(null, a.note, { source: a.source }) : undefined,
      });
      return { person: summaryOut(p) };
    }),
  );

  server.registerTool(
    "update_person",
    {
      title: "Person ändern",
      description:
        "Correct or complete fields of a person. Omitted fields stay unchanged; null clears a field. " +
        "Notes are never overwritten: `append_note` adds a dated research note (with optional free-text `source`) below the " +
        "existing notes. When a finding comes from a document, ALSO record it as a citation (search_sources / create_source, " +
        `then cite_source) so it shows up in the person's sources. ${WRITE_NOTE}`,
      inputSchema: {
        change_set_id: changeSetIdInput,
        person_id: personId,
        given_name: z.string().min(1).max(120).optional(),
        ...personFieldsInput,
        append_note: z.string().max(5000).optional(),
        source: z.string().max(500).optional().describe("Free-text source hint for append_note (not a citation)."),
      },
      outputSchema: { person: refSchema, changed: z.array(z.string()) },
      annotations: {
        title: "Person ändern",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const patch: Record<string, unknown> = personFields(a);
      if (a.append_note) {
        const current = await getPersonDetail(scope, a.person_id);
        if (!current) throw notFound();
        patch.notes = appendResearchNote(current.person.notes, a.append_note, { source: a.source });
      }
      if (Object.keys(patch).length === 0) {
        throw validationError([{ path: "person_id", message: "Keine Änderung angegeben" }]);
      }
      const p = await updatePerson(scope, a.person_id, patch);
      return { person: summaryOut(p), changed: Object.keys(patch) };
    }),
  );
}

export function registerNameWriteTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "add_name_variant",
    {
      title: "Weiteren Namen hinzufügen",
      description:
        "Add another name of a person: BIRTH (birth name record), MARRIED (married name), ALIAS (also known as), " +
        "RELIGIOUS (religious/baptismal name), IMMIGRANT (name after immigration), VARIANT (spelling variant found in a " +
        "source), OTHER (with label). At least one of given_name, family_name, nickname. The main name stays on the " +
        `person (update_person). ${WRITE_NOTE}`,
      inputSchema: {
        change_set_id: changeSetIdInput,
        person_id: personId,
        type: z.enum(PERSON_NAME_TYPES),
        given_name: z.string().max(200).optional(),
        family_name: z.string().max(200).optional(),
        prefix: z.string().max(200).optional(),
        suffix: z.string().max(200).optional(),
        nickname: z.string().max(200).optional(),
        label: z.string().max(200).optional().describe("Own label for type OTHER."),
        notes: z.string().max(2000).optional().describe("E.g. where this spelling occurs."),
      },
      outputSchema: { name: z.object({ id: z.string(), type: z.string(), name: z.string() }).passthrough() },
      annotations: {
        title: "Weiteren Namen hinzufügen",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    runWrite(ctx, async (scope, a) => {
      const n = await createPersonName(scope, {
        personId: a.person_id,
        type: a.type,
        givenName: a.given_name,
        familyName: a.family_name,
        prefix: a.prefix,
        suffix: a.suffix,
        nickname: a.nickname,
        label: a.label,
        notes: a.notes,
      });
      return { name: nameOut(n) };
    }),
  );
}

/** Für die Ressource familytree://person/{id}. */
export async function personResource(scope: Scope, id: string): Promise<Data | null> {
  const d = await getPersonDetail(scope, id);
  if (d) return personDetailOut(d);
  // Alte Kennung einer aufgegangenen Person: die bleibende liefern und es sagen.
  const to = await resolvePersonRedirect(scope, id);
  const merged = to ? await getPersonDetail(scope, to) : null;
  return merged ? { ...personDetailOut(merged), resolvedFrom: { [id]: to } } : null;
}
