import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { startExchangeUpload } from "@/lib/services/exchange-upload";

export const runtime = "nodejs";

/** Hochladen einer Sicherung beginnen (`{ size }`); die Stücke folgen per PUT. */
export const POST = route("data:import", async (ctx, req) => {
  const { size } = (await req.json()) as { size?: unknown };
  return NextResponse.json(await startExchangeUpload(ctx.scope, size), { status: 201 });
});
