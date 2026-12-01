import { NextResponse } from "next/server";
import { z } from "zod";

import { route, badRequest } from "@/lib/api";
import { searchIndexInfo, startSearchIndexRun } from "@/lib/services";

/**
 * Suchindex der Freitexte (nur Administratoren): Stand abfragen (GET) und
 * einen Abgleich anstoßen (POST `{ rebuild?: boolean }`) — der Lauf geht im
 * Hintergrund weiter; den Fortschritt liefert GET.
 */
const input = z.object({ rebuild: z.boolean().optional() });

export const GET = route("setting:manage", async (ctx) => {
  return NextResponse.json(await searchIndexInfo(ctx.scope));
});

export const POST = route("setting:manage", async (ctx, req) => {
  const parsed = input.safeParse(await req.json());
  if (!parsed.success) return badRequest(parsed.error.issues);
  return NextResponse.json(await startSearchIndexRun(ctx.scope, { rebuild: parsed.data.rebuild }), { status: 202 });
});
