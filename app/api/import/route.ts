import { NextResponse } from "next/server";
import { z } from "zod";

import { route, type Ctx } from "@/lib/api";
import { parseOrThrow } from "@/lib/services/errors";
import { exchangeImportResult, startExchangeImport } from "@/lib/services/exchange-upload";

export const runtime = "nodejs";

const body = z.object({ upload: z.string(), size: z.number(), name: z.string().max(500).default(""), apply: z.boolean().default(false) });

/** Fertig: 200 mit dem Plan; läuft noch: 202 — dann per GET weiter fragen. */
async function answer(ctx: Ctx, upload: string) {
  const done = await exchangeImportResult(ctx.scope, upload);
  return done ? NextResponse.json({ preview: !done.apply, plan: done.plan }) : NextResponse.json({ running: true }, { status: 202 });
}

/**
 * Hochgeladene Sicherung (JSON/ZIP, app/api/import/upload) einspielen: ohne
 * `apply` nur die Vorschau. Regeln: lib/services/exchange-import.ts.
 */
export const POST = route("data:import", async (ctx, req) => {
  const input = parseOrThrow(body.safeParse(await req.json()));
  await startExchangeImport(ctx.scope, input);
  return answer(ctx, input.upload);
});

export const GET = route("data:import", async (ctx, req) => answer(ctx, new URL(req.url).searchParams.get("upload") ?? ""));
