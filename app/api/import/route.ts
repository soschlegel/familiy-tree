import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { applyExchangeImport, previewExchangeImport, readExchangeUpload, type ExchangeUpload } from "@/lib/services/exchange-import";

export const runtime = "nodejs";

/**
 * Austauschformat (JSON/ZIP) einspielen: ohne `apply=true` nur die Vorschau.
 * Auswertung und Ausführung: lib/services/exchange-import.ts.
 */
export const POST = route("data:import", async (ctx, req) => {
  const apply = new URL(req.url).searchParams.get("apply") === "true";

  const file = (await req.formData()).get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Keine Datei übermittelt" }, { status: 400 });
  }

  let upload: ExchangeUpload;
  try {
    upload = await readExchangeUpload(Buffer.from(await file.arrayBuffer()));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Datei nicht lesbar" }, { status: 400 });
  }

  const plan = apply ? await applyExchangeImport(ctx.scope, upload, file.name) : await previewExchangeImport(ctx.scope, upload);
  return NextResponse.json({ preview: !apply, plan });
});
