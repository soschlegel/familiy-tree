import { NextResponse } from "next/server";

import { notFound, route } from "@/lib/api";
import { getHelpTopic } from "@/lib/help/content";
import { helpSection, type HelpSectionDto } from "@/lib/help/section";

type Params = { topic: string };

/**
 * Ein Abschnitt der Anwender-Hilfe als Syntaxbaum für das Hilfe-Fenster
 * (components/HelpWindow.tsx); `?section=` nennt den Anker, ohne ihn kommt
 * das ganze Thema. Für alle Angemeldeten, wie die Hilfeseite.
 *
 * Thema und Anker werden nur mit den eingelesenen Themen verglichen — nichts
 * aus der Anfrage wird zu einem Dateipfad.
 */
export const GET = route<Params>(null, async (_ctx, req, { topic }) => {
  const found = getHelpTopic(topic);
  const section = found && helpSection(found.doc, new URL(req.url).searchParams.get("section"));
  if (!section) return notFound();
  return NextResponse.json({ ...section, topicTitle: found.doc.title } satisfies HelpSectionDto);
});
