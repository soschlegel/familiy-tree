import type { Block, HelpDoc } from "./markdown";

/**
 * Ein Abschnitt der Anwender-Hilfe für das Hilfe-Fenster
 * (components/HelpWindow.tsx). Rein, ohne Dateizugriff.
 */

/** Stelle in der Hilfe: Thema und Anker der Überschrift (null = ganzes Thema). */
export type HelpTarget = { slug: string; hash: string | null };

export type HelpSection = {
  /** Überschrift des Abschnitts bzw. Titel des Themas. */
  title: string;
  /** Ebene dieser Überschrift (1 = ganzes Thema). */
  level: number;
  /** Inhalt ohne die Überschrift selbst. */
  blocks: Block[];
};

/** Antwort von `GET /api/help/[topic]`. */
export type HelpSectionDto = HelpSection & { topicTitle: string };

/** `/hilfe/karte#lebensweg` → Thema und Anker; null, wenn es keine Hilfeadresse ist. */
export function parseHelpHref(href: string): HelpTarget | null {
  const m = /^\/hilfe\/([a-z0-9-]+)(?:#([a-z0-9-]+))?$/.exec(href);
  return m ? { slug: m[1], hash: m[2] ?? null } : null;
}

export const helpPageHref = (t: HelpTarget) => `/hilfe/${t.slug}${t.hash ? `#${t.hash}` : ""}`;

function find(blocks: Block[], hash: string): HelpSection | null {
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === "note") {
      const inside = find(b.children, hash);
      if (inside) return inside;
    }
    if (b.type !== "heading" || b.id !== hash) continue;
    const rest = blocks.slice(i + 1);
    const end = rest.findIndex((n) => n.type === "heading" && n.level <= b.level);
    return { title: b.text, level: b.level, blocks: end < 0 ? rest : rest.slice(0, end) };
  }
  return null;
}

/**
 * Abschnitt eines Themas: von der Überschrift mit diesem Anker bis zur
 * nächsten Überschrift gleicher oder höherer Ebene. Ohne Anker das ganze
 * Thema; unbekannter Anker → null.
 */
export function helpSection(doc: HelpDoc, hash: string | null): HelpSection | null {
  return hash === null ? { title: doc.title, level: 1, blocks: doc.blocks } : find(doc.blocks, hash);
}
