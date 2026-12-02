import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { pushStatus } from "@/lib/notifications/status";

/**
 * Stand der Push-Benachrichtigungen für den angemeldeten Benutzer: ob der
 * Server eingerichtet ist, öffentlicher VAPID-Schlüssel (zum Anmelden eines
 * Geräts im Browser), eigene Geräte. docs/komponenten/benachrichtigungen.md.
 */
export const GET = route(null, async (ctx) => NextResponse.json(await pushStatus(ctx.userId)));
