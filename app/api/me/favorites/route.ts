import { NextResponse } from "next/server";
import { z } from "zod";

import { route, badRequest } from "@/lib/api";
import { setFavorite } from "@/lib/services";

// Nur Person und An/Aus; weitere Felder (etwa eine Benutzerkennung) lehnt
// `strict` ab — gespeichert wird immer für den angemeldeten Benutzer.
const input = z.object({ personId: z.string().min(1).max(64), favorite: z.boolean() }).strict();

/**
 * Favoriten: Person für den angemeldeten Benutzer als Favorit markieren
 * (`favorite: true`) bzw. die Markierung entfernen. Markieren nur sichtbarer
 * Personen, sonst 404 wie überall (lib/services/favorites.ts). Kein Eintrag
 * im Änderungsprotokoll — persönliche Einstellung, kein Stammbaum-Datenstand.
 */
export const PUT = route(null, async (ctx, req) => {
  const parsed = input.safeParse(await req.json());
  if (!parsed.success) return badRequest(parsed.error.issues);
  return NextResponse.json(await setFavorite(ctx.scope, parsed.data.personId, parsed.data.favorite));
});
