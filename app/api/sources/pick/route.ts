import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { searchSourceOptions } from "@/lib/services";

/**
 * Trefferliste der Quellenauswahl beim Belegen (q): `{ items, more }`. Nur
 * sichtbare Quellen; Regeln: searchSourceOptions in lib/services/sources.ts.
 */
export const GET = route(null, async (ctx, req) =>
  NextResponse.json(await searchSourceOptions(ctx.scope, new URL(req.url).searchParams.get("q") ?? undefined)),
);
