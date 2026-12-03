import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { TEST_MESSAGE } from "@/lib/notifications/birthdays";
import { sendToUser } from "@/lib/notifications/push";
import { requirePushConfig } from "@/lib/notifications/status";

/**
 * Testmitteilung an alle eigenen Geräte. Antwort: wie viele erreicht,
 * fehlgeschlagen, als abgelaufen entfernt. docs/komponenten/benachrichtigungen.md.
 */
export const POST = route(null, async (ctx) => {
  const config = await requirePushConfig();
  return NextResponse.json(await sendToUser(ctx.userId, TEST_MESSAGE, config));
});
