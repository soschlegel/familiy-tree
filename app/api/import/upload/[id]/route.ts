import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { discardExchangeUpload, writeExchangePiece } from "@/lib/services/exchange-upload";

export const runtime = "nodejs";
type Params = { id: string };

/** Ein Stück der Datei ab `offset`; der Rumpf ist der reine Inhalt und geht als Strom auf die Platte. */
export const PUT = route<Params>("data:import", async (ctx, req, { id }) => {
  const offset = Number(new URL(req.url).searchParams.get("offset") ?? NaN);
  return NextResponse.json(await writeExchangePiece(ctx.scope, id, offset, req.body as unknown as AsyncIterable<Uint8Array> | null));
});

/** Hochgeladene Datei verwerfen. */
export const DELETE = route<Params>("data:import", async (ctx, _req, { id }) => {
  await discardExchangeUpload(ctx.scope, id);
  return new NextResponse(null, { status: 204 });
});
