import { NextResponse } from "next/server";
import { z } from "zod";

import { badRequest, route } from "@/lib/api";
import { requirePushConfig } from "@/lib/notifications/status";
import { subscribe, unsubscribe } from "@/lib/notifications/subscriptions";

/**
 * Dieses Gerät für Push anmelden (Körper: `PushSubscription.toJSON()` des
 * Browsers) bzw. abmelden (Körper `{ endpoint }`). Immer für den
 * angemeldeten Benutzer selbst. docs/komponenten/benachrichtigungen.md.
 */
export const POST = route(null, async (ctx, req) => {
  await requirePushConfig();
  const device = await subscribe(ctx.userId, await req.json(), req.headers.get("user-agent"));
  return NextResponse.json(device, { status: 201 });
});

const removeInput = z.object({ endpoint: z.string().min(1).max(2048) }).strict();

export const DELETE = route(null, async (ctx, req) => {
  const parsed = removeInput.safeParse(await req.json());
  if (!parsed.success) return badRequest(parsed.error.issues);
  await unsubscribe(ctx.userId, { endpoint: parsed.data.endpoint });
  return new NextResponse(null, { status: 204 });
});
