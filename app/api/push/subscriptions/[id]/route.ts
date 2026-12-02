import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { unsubscribe } from "@/lib/notifications/subscriptions";

/** Eigenes Gerät aus der Liste „Deine Geräte“ entfernen; fremde → 404. */
export const DELETE = route<{ id: string }>(null, async (ctx, _req, { id }) => {
  await unsubscribe(ctx.userId, { id });
  return new NextResponse(null, { status: 204 });
});
