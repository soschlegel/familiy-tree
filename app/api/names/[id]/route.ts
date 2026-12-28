import { NextResponse } from "next/server";

import { route, readPatch } from "@/lib/api";
import { deletePersonName, updatePersonName } from "@/lib/services";

type Params = { id: string };

/** Teil-Update eines weiteren Namens; die Person bleibt fest. */
export const PATCH = route<Params>(null, async (ctx, req, { id }) => {
  const { patch, base } = await readPatch(req);
  return NextResponse.json(await updatePersonName(ctx.scope, id, patch, { base }));
});

export const DELETE = route<Params>(null, async (ctx, _req, { id }) => {
  return NextResponse.json(await deletePersonName(ctx.scope, id));
});
