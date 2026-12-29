/**
 * Änderungspakete: mehrere Schreibvorgänge im Changelog bündeln.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { beginMcpChangeSet, CHANGE_SET_TITLE_MAX } from "../../lib/change-sets";
import { type ToolContext, run } from "./shared";

export function registerChangeSetWriteTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "begin_change_set",
    {
      title: "Änderungspaket öffnen",
      description:
        "Open a change set: a titled bundle that groups the following writes in the app's change history (e.g. " +
        "'Taufbuch St. Marien 1850–1870 ausgewertet'). Pass the returned change_set_id to every write tool of this task. " +
        "Without change_set_id, writes of the same key within 30 minutes join the most recent change set (this one, once " +
        "opened), otherwise an automatic one. A change set accepts writes for 24 hours. Title in German, describing the task " +
        "and the record — never names of persons (the title is shown to users who may not see every person involved).",
      inputSchema: {
        title: z
          .string()
          .trim()
          .min(3)
          .max(CHANGE_SET_TITLE_MAX)
          .describe("Short German description of the task and record, without names of persons."),
      },
      outputSchema: { change_set_id: z.string(), title: z.string(), created_at: z.string() },
      annotations: {
        title: "Änderungspaket öffnen",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run(
      ctx,
      async (scope, a: { title: string }) => {
        const cs = await beginMcpChangeSet(scope, a.title);
        return { change_set_id: cs.id, title: cs.title, created_at: cs.createdAt.toISOString() };
      },
      "WRITE",
    ),
  );
}
