import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { TEST_MESSAGE } from "@/lib/notifications/birthdays";
import { pushConfig, sendToUser } from "@/lib/notifications/push";
import { conflictError } from "@/lib/services/errors";

/**
 * Testmitteilung an alle eigenen Geräte. Antwort: wie viele erreicht,
 * fehlgeschlagen, als abgelaufen entfernt. docs/komponenten/benachrichtigungen.md.
 */
export const POST = route(null, async (ctx) => {
  const config = pushConfig();
  if (!config) throw conflictError("Mitteilungen sind auf dem Server nicht eingerichtet.");
  return NextResponse.json(await sendToUser(ctx.userId, TEST_MESSAGE, config));
});
