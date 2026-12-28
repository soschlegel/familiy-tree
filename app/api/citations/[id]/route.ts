import { NextResponse } from "next/server";

import { route, readPatch } from "@/lib/api";
import { deleteCitation, updateCitation } from "@/lib/services";

type Params = { id: string };

/** Angabe, Fundstelle und Verlässlichkeit ändern — Quelle und Bezug bleiben fest. */
export const PATCH = route<Params>(null, async (ctx, req, { id }) => {
  const { patch, base } = await readPatch(req);
  return NextResponse.json(await updateCitation(ctx.scope, id, patch, { base }));
});

export const DELETE = route<Params>(null, async (ctx, _req, { id }) => {
  return NextResponse.json(await deleteCitation(ctx.scope, id));
});
