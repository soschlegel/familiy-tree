/**
 * Auswertungen: Kennzahlen, Datenlücken, mögliche Dubletten, Widersprüche.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  findDataGaps,
  findInconsistencies,
  findPossibleDuplicates,
  getStatistics,
  type DataGapKind,
  type RelationshipGapKind,
} from "../../lib/services";
import { CONSISTENCY_KINDS, type ConsistencyKind } from "../../lib/consistency";
import { ref } from "../format";
import { type ToolContext, type Data, run, READ_ONLY, refSchema } from "./shared";

const GAP_KINDS = [
  "missingBirthDate",
  "missingBirthPlace",
  "missingParents",
  "missingGender",
  "probablyDeceasedWithoutDeathDate",
  "deceasedWithoutDeathDate",
  "deathPlaceWithoutDeathDate",
  "implausibleParentAge",
  "isolated",
  "withoutFamily",
  "unsourced",
] as const satisfies readonly DataGapKind[];

const REL_GAP_KINDS = ["marriageWithoutPlace", "partnershipUnknownStatus"] as const satisfies readonly RelationshipGapKind[];

export function registerEvaluationReadTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "get_statistics",
    {
      title: "Statistik",
      description:
        "Overview of the visible tree: person counts (living/deceased, by gender), relationship counts by subtype, " +
        "`deceased` includes `presumedDeceased` (no death recorded, but born over 100 years ago) — the same numbers as in the app; " +
        "persons per family, number of images, counts of missing data, earliest/latest birth year. Good first call.",
      inputSchema: {},
      outputSchema: {
        persons: z.object({ total: z.number() }).passthrough(),
        relationships: z.object({}).passthrough(),
        families: z.array(z.object({ id: z.string(), name: z.string() }).passthrough()),
        media: z.object({ personImages: z.number() }),
        missing: z.object({}).passthrough(),
        birthYears: z.object({}).passthrough(),
      },
      annotations: { title: "Statistik", ...READ_ONLY },
    },
    run(ctx, async (scope) => (await getStatistics(scope)) as unknown as Data),
  );

  server.registerTool(
    "find_data_gaps",
    {
      title: "Datenlücken",
      description:
        "Research starting points: persons with missing or implausible data. Kinds: missingBirthDate, missingBirthPlace, " +
        "missingParents, missingGender, probablyDeceasedWithoutDeathDate (born > 100 years ago, not recorded as deceased), " +
        "deceasedWithoutDeathDate (recorded as deceased, but neither death date nor place; a date known only in words is in `detail`), deathPlaceWithoutDeathDate, " +
        "implausibleParentAge (biological parent < 14 or > 70 by birth year), isolated (no relations), withoutFamily (admins only), " +
        "unsourced (birth or death recorded but no citation for that fact — good targets for cite_source). " +
        "Partnership gaps (in `relationshipGaps`, items are pairs with relationshipId): marriageWithoutPlace (married/" +
        "divorced without marriage place), partnershipUnknownStatus (partnership whose marital status is unknown — " +
        "fix with update_relationship subtype MARRIED/UNMARRIED once known). " +
        "`counts` always covers all kinds; `items` lists up to `limit` persons per requested kind.",
      inputSchema: {
        kinds: z
          .array(z.enum([...GAP_KINDS, ...REL_GAP_KINDS]))
          .optional()
          .describe("Restrict to these kinds; default all."),
        limit: z.number().int().min(1).max(200).optional().describe("Persons per kind, default 15."),
      },
      outputSchema: {
        counts: z.record(z.number()),
        items: z.record(z.array(refSchema)),
        relationshipGaps: z.object({
          counts: z.record(z.number()),
          items: z.record(
            z.array(z.object({ relationshipId: z.string(), persons: z.array(refSchema) }).passthrough()),
          ),
        }),
      },
      annotations: { title: "Datenlücken", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const gaps = await findDataGaps(scope, { limit: a.limit ?? 15 });
      const requested: readonly string[] = a.kinds?.length ? a.kinds : [...GAP_KINDS, ...REL_GAP_KINDS];
      const kinds = GAP_KINDS.filter((k) => requested.includes(k));
      const relKinds = REL_GAP_KINDS.filter((k) => requested.includes(k));
      return {
        counts: gaps.counts,
        items: Object.fromEntries(
          kinds.map((k) => [
            k,
            gaps.items[k].map((i) => ({ ...ref(i.person), ...(i.detail ? { detail: i.detail } : {}) })),
          ]),
        ),
        relationshipGaps: {
          counts: gaps.relationshipGaps.counts,
          items: Object.fromEntries(
            relKinds.map((k) => [
              k,
              gaps.relationshipGaps.items[k].map((i) => ({
                relationshipId: i.relationshipId,
                persons: i.persons.map(ref),
                ...(i.detail ? { detail: i.detail } : {}),
              })),
            ]),
          ),
        },
      };
    }),
  );

  server.registerTool(
    "find_possible_duplicates",
    {
      title: "Mögliche Dubletten",
      description:
        "Pairs of persons that are probably recorded twice (normalized names incl. spelling variants such as ph/f, th/t, " +
        "umlauts; married vs. birth surname and other recorded names; birth/death dates incl. imprecise ones; places; " +
        "same or same-named parents/partners; persons imported from different source trees). Directly linked persons and " +
        "pairs a user marked as 'kein Duplikat' are never reported. Score 0..1, higher = more likely; confidence " +
        "high ('sicher': same full name, same exact birth and death date or same parents, no contradiction) / medium / low; " +
        "`reasons` and `conflicts` explain it (German). Verify with get_person before treating as duplicate. " +
        "Merging is only possible in the web app, not via this server.",
      inputSchema: {
        min_score: z.number().min(0).max(1).optional().describe("Default 0.5."),
        max_year_diff: z.number().int().min(0).max(10).optional().describe("Max. birth year difference, default 2."),
        limit: z.number().int().min(1).max(100).optional().describe("Default 20."),
      },
      outputSchema: {
        total: z.number(),
        candidates: z.array(z.object({ a: refSchema, b: refSchema, score: z.number() }).passthrough()),
      },
      annotations: { title: "Mögliche Dubletten", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const minScore = a.min_score ?? 0.5;
      const all = (await findPossibleDuplicates(scope, { maxYearDiff: a.max_year_diff, limit: 500 })).filter(
        (d) => d.score >= minScore,
      );
      const side = (p: (typeof all)[number]["a"]) => ({
        ...ref(p),
        ...(p.birthPlace ? { birthPlace: p.birthPlace } : {}),
      });
      return {
        total: all.length,
        candidates: all.slice(0, a.limit ?? 20).map((d) => ({
          a: side(d.a),
          b: side(d.b),
          score: d.score,
          confidence: d.confidence,
          reasons: d.reasons,
          ...(d.conflicts.length ? { conflicts: d.conflicts } : {}),
          ...(d.crossTree ? { crossTree: true } : {}),
        })),
      };
    }),
  );

  server.registerTool(
    "check_consistency",
    {
      title: "Plausibilitätsprüfung",
      description:
        "Contradictions between recorded dates (complements find_data_gaps, which reports missing data): " +
        "deathBeforeBirth, parentTooYoung (< 12 at child's birth), parentTooOld (father > 70, mother > 50), " +
        "bornAfterParentDeath (mother died before birth, father > ~10 months before), lifespanOver110, " +
        "partnershipTooYoung (< 14 at start), partnershipAfterDeath, overlappingMarriages, burialBeforeDeath, " +
        "eventBeforeBirth / eventAfterDeath (stored life events outside the lifetime; burial, cremation and probate may " +
        "follow death; alternative records are ignored — affected events in `eventIds`). Errors first, then warnings. " +
        "Only biological parent links are checked for age limits. Uncertain dates (year only, 'um', 'vor', 'nach') are " +
        "compared by the whole range they cover; only contradictions that hold for every reading are reported.",
      inputSchema: {
        kinds: z.array(z.enum(CONSISTENCY_KINDS as [ConsistencyKind, ...ConsistencyKind[]])).optional(),
        person_id: z.string().optional().describe("Only issues involving this person."),
        limit: z.number().int().min(1).max(200).optional().describe("Default 30."),
      },
      outputSchema: {
        total: z.number(),
        counts: z.record(z.number()),
        items: z.array(
          z.object({ kind: z.string(), severity: z.string(), message: z.string(), persons: z.array(refSchema) }).passthrough(),
        ),
      },
      annotations: { title: "Plausibilitätsprüfung", ...READ_ONLY },
    },
    run(ctx, async (scope, a) => {
      const r = await findInconsistencies(scope, {
        kinds: a.kinds,
        personId: a.person_id,
        limit: a.limit ?? 30,
      });
      return {
        total: r.total,
        counts: r.counts,
        items: r.items.map((i) => ({
          kind: i.kind,
          severity: i.severity,
          message: i.message,
          persons: i.persons.map(ref),
          relationshipIds: i.relationshipIds,
          ...(i.eventIds.length ? { eventIds: i.eventIds } : {}),
        })),
      };
    }),
  );
}
