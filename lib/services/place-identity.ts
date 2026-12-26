import { prisma } from "../prisma";
import { placeKey } from "../places/normalize";
import type { PlaceRefOf } from "../import-equality";
import { gedcomPlaceResolver } from "./place-export";
import { placeRefOf } from "./place-pages";

/**
 * Ortskennungen für den Dublettenvergleich (lib/import-equality.ts): Welcher
 * Ort (Ortsseite, `g-<Verzeichnis-ID>` bzw. `c-<Koordinaten>`) steckt hinter
 * einem Ortstext? Eine Abfrage für alle Texte.
 *
 * 1. Der Text hat eine Zuordnung (Tabelle Place, über `placeKey`) → deren
 *    Kennung.
 * 2. Sonst, nur wenn `exportForms` gewünscht: Der Text ist genau die Form, die
 *    der eigene GEDCOM-Export für einen der zugeordneten Texte schreibt
 *    („Ort, Region, Land“, lib/services/place-export.ts). Rundreise App →
 *    fremdes Programm → App: Das fremde Programm verliert die Notiz
 *    „Originaltext: …“, zurück kommt die heutige Form — sie meint denselben
 *    Ort. Mehrdeutige Formen (zwei Kennungen) zählen nicht.
 * Sonst null (nicht zugeordnet).
 */
export async function placeRefsFor(
  texts: Iterable<string | null | undefined>,
  /** `db`: laufende Transaktion (sonst eine eigene Verbindung). */
  opts: { exportForms?: boolean; db?: Pick<typeof prisma, "place"> } = {},
): Promise<PlaceRefOf> {
  const byKey = new Map<string, string>();
  for (const t of texts) if (t?.trim()) byKey.set(placeKey(t), t);
  const refs = new Map<string, string>();
  const keys = [...byKey.keys()];
  for (let i = 0; i < keys.length; i += 2000) {
    const rows = await (opts.db ?? prisma).place.findMany({
      where: { key: { in: keys.slice(i, i + 2000) } },
      select: { key: true, gazetteerId: true, latitude: true, longitude: true, unresolvable: true },
    });
    for (const r of rows) {
      const ref = placeRefOf(r);
      if (ref) refs.set(r.key, ref);
    }
  }
  const forms = new Map<string, string | null>();
  if (opts.exportForms && refs.size) {
    const assigned = [...refs.keys()].map((k) => byKey.get(k)!);
    const resolve = await gedcomPlaceResolver(assigned, opts.db);
    for (const text of assigned) {
      const form = placeKey(resolve(text).name);
      const ref = refs.get(placeKey(text))!;
      if (forms.has(form) && forms.get(form) !== ref) forms.set(form, null);
      else forms.set(form, ref);
    }
  }
  return (text) => {
    if (!text?.trim()) return null;
    const k = placeKey(text);
    return refs.get(k) ?? forms.get(k) ?? null;
  };
}
