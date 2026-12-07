import { NextResponse } from "next/server";
import { z } from "zod";

import { route } from "@/lib/api";
import { parseOrThrow } from "@/lib/services";
import { applyDuplicateCleanup, previewDuplicateCleanup } from "@/lib/services/import-cleanup";

export const runtime = "nodejs";

/** Vorschau „Doppelte Einträge zusammenlegen“: Zahlen und Beispiele, schreibt nichts. Nur Admins. */
export const GET = route("data:import", async (ctx) => NextResponse.json(await previewDuplicateCleanup(ctx.scope)));

const body = z.object({
  events: z.boolean().optional(),
  sources: z.boolean().optional(),
  citations: z.boolean().optional(),
});

/** Zusammenlegen — nur die ausdrücklich angekreuzten Arten. Nur Admins. */
export const POST = route("data:import", async (ctx, req) => {
  const selection = parseOrThrow(body.safeParse(await req.json().catch(() => ({}))));
  return NextResponse.json(await applyDuplicateCleanup(ctx.scope, selection));
});
