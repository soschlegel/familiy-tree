import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { searchPickablePersons } from "@/lib/services";

/**
 * Trefferliste der Personenauswahl (q, exclude): `{ items, more }`. Nur
 * sichtbare Personen; Regeln: searchPickablePersons in lib/services/persons.ts.
 */
export const GET = route(null, async (ctx, req) => {
  const params = new URL(req.url).searchParams;
  return NextResponse.json(
    await searchPickablePersons(ctx.scope, {
      q: params.get("q") ?? undefined,
      excludeId: params.get("exclude") ?? undefined,
    }),
  );
});
