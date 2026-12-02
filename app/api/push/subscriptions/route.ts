import { NextResponse } from "next/server";
import { z } from "zod";

import { badRequest, route } from "@/lib/api";
import { pushConfig } from "@/lib/notifications/push";
import { subscribe, unsubscribe } from "@/lib/notifications/subscriptions";
import { conflictError } from "@/lib/services/errors";

/**
 * Dieses Gerät für Push anmelden (Körper: `PushSubscription.toJSON()` des
 * Browsers) bzw. abmelden (Körper `{ endpoint }`). Immer für den
 * angemeldeten Benutzer selbst. docs/komponenten/benachrichtigungen.md.
 */
export const POST = route(null, async (ctx, req) => {
  if (!pushConfig()) throw conflictError("Mitteilungen sind auf dem Server nicht eingerichtet.");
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
