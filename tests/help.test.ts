import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { getHelpTopic, listHelpTopics } from "@/lib/help/content";
import { HELP_LINKS } from "@/lib/help/links";
import { collectLinks, headingIds, parseHelpMarkdown, parseInline, resolveHref, slugify } from "@/lib/help/markdown";
import { helpPageHref, helpSection, parseHelpHref } from "@/lib/help/section";
import { renderHelpBlocks } from "@/components/help-render";

const html = (md: string) => renderToStaticMarkup(createElement("div", null, renderHelpBlocks(parseHelpMarkdown(md).blocks)));

describe("Anwender-Hilfe: Markdown-Leser", () => {
  it("liest Titel, Kurzbeschreibung und Blöcke", () => {
    const doc = parseHelpMarkdown("# Karte\n\nErster Absatz\nzweite Zeile.\n\n## Wie wird gezählt?\n\n- eins\n  weiter\n- zwei\n\n1. a\n2. b\n");
    expect(doc.title).toBe("Karte");
    expect(doc.summary).toBe("Erster Absatz zweite Zeile.");
    expect(doc.blocks.map((b) => b.type)).toEqual(["paragraph", "heading", "list", "list"]);
    expect(headingIds(doc)).toEqual(["wie-wird-gezaehlt"]);
    const list = doc.blocks[2];
    expect(list.type === "list" && list.items.length).toBe(2);
  });

  it("Anker: Umlaute, Anführungszeichen, doppelte Überschriften", () => {
    expect(slugify("Was bedeuten „sicher“, „wahrscheinlich“ und „unklar“?")).toBe("was-bedeuten-sicher-wahrscheinlich-und-unklar");
    expect(slugify("Größe & Straße")).toBe("groesse-strasse");
    expect(headingIds(parseHelpMarkdown("# T\n\n## Tipp\n\n## Tipp\n"))).toEqual(["tipp", "tipp-2"]);
  });

  it("Inline: fett, kursiv, Code, Links, Maskierung", () => {
    expect(parseInline("**fett** und *kursiv* mit `code`").map((n) => n.type)).toEqual(["strong", "text", "em", "text", "code"]);
    expect(parseInline("5 * 3 und \\*kein\\*")).toEqual([{ type: "text", text: "5 * 3 und *kein*" }]);
    expect(html("# T\n\nSiehe [Karte](05-karte.md#wie-wird-gezaehlt).")).toContain('href="/hilfe/karte#wie-wird-gezaehlt"');
  });

  it("Tabellen und Hinweiskästen", () => {
    const out = html("# T\n\n| a | b |\n|---|---|\n| 1 | **2** |\n\n> **Gut zu wissen:** x\n");
    expect(out).toContain("<th");
    expect(out).toContain("<strong");
    expect(out).toContain("<aside");
  });
});

describe("Anwender-Hilfe: sicher", () => {
  it("rohes HTML bleibt Text", () => {
    const out = html('# T\n\n<script>alert(1)</script> <img src=x onerror="alert(1)">\n\n<b>fett</b>');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<b>");
    expect(out).toContain("&lt;script&gt;");
  });

  it("gefährliche Linkziele werden kein Link", () => {
    for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "//boese.example/x", "/\\boese.example", "http://example.de", "vbscript:x", "05-karte.md#\"x", "mailto:a@b.de"]) {
      expect(resolveHref(bad), bad).toBeNull();
      const out = html(`# T\n\n[Klick](${bad})`);
      expect(out, bad).not.toContain("<a");
      expect(out, bad).toContain("Klick");
    }
  });

  it("erlaubte Linkziele", () => {
    expect(resolveHref("05-karte.md")).toEqual({ kind: "help", slug: "karte", hash: null });
    expect(resolveHref("/admin/places")).toEqual({ kind: "app", path: "/admin/places" });
    expect(resolveHref("#anker")).toEqual({ kind: "anchor", hash: "anker" });
    expect(resolveHref("https://www.geonames.org/")).toEqual({ kind: "external", url: "https://www.geonames.org/" });
    const out = html("# T\n\n[GeoNames](https://www.geonames.org/)");
    expect(out).toContain('rel="noopener noreferrer"');
  });
});

describe("Anwender-Hilfe: Inhalte in docs/anwender/", () => {
  const topics = listHelpTopics();

  it("Themen in fester Reihenfolge, jedes mit Titel und Kurzbeschreibung", () => {
    expect(topics.map((t) => t.slug)).toEqual([
      "erste-schritte",
      "personen",
      "quellen-und-belege",
      "stammbaum",
      "karte",
      "orte-zuordnen",
      "dubletten",
      "import-und-export",
      "aenderungen",
      "ki-zugang",
      "datenschutz",
      "einstellungen",
      "statistik",
      "startseite",
      "verwandtschaft",
      "als-app",
      "suche",
      "favoriten",
      "benachrichtigungen",
      "benutzer-und-zugriffe",
    ]);
    for (const t of topics) {
      expect(t.title, t.file).not.toBe("Hilfe");
      expect(t.summary.length, t.file).toBeGreaterThan(20);
    }
  });

  it("jeder Querverweis zeigt auf ein vorhandenes Thema und einen vorhandenen Anker", () => {
    for (const t of topics) {
      const { doc } = getHelpTopic(t.slug)!;
      for (const href of collectLinks(doc)) {
        if (href.kind === "help") {
          const target = getHelpTopic(href.slug);
          expect(target, `${t.file} → ${href.slug}`).not.toBeNull();
          if (href.hash) expect(headingIds(target!.doc), `${t.file} → ${href.slug}#${href.hash}`).toContain(href.hash);
        }
        if (href.kind === "anchor") expect(headingIds(doc), `${t.file} → #${href.hash}`).toContain(href.hash);
      }
    }
  });

  it("jede Kontexthilfe der App zeigt auf ein vorhandenes Thema und einen vorhandenen Anker", () => {
    for (const [key, url] of Object.entries(HELP_LINKS)) {
      const m = /^\/hilfe\/([a-z0-9-]+)(?:#([a-z0-9-]+))?$/.exec(url);
      expect(m, key).not.toBeNull();
      const found = getHelpTopic(m![1]);
      expect(found, key).not.toBeNull();
      if (m![2]) expect(headingIds(found!.doc), key).toContain(m![2]);
    }
  });

  it("nur Dateien NN-thema.md zählen (README und anderes nicht)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hilfe-"));
    writeFileSync(path.join(dir, "README.md"), "# Pflege\n\nNicht anzeigen.");
    writeFileSync(path.join(dir, "02-zwei.md"), "# Zwei\n\nZweites Thema.");
    writeFileSync(path.join(dir, "01-eins.md"), "# Eins\n\nErstes Thema.");
    writeFileSync(path.join(dir, "notiz.md"), "# Notiz");
    expect(listHelpTopics(dir).map((t) => t.slug)).toEqual(["eins", "zwei"]);
    expect(getHelpTopic("readme", dir)).toBeNull();
  });
});

describe("Anwender-Hilfe: Abschnitt für das Hilfe-Fenster", () => {
  const doc = parseHelpMarkdown(
    [
      "# Thema", "Einleitung.",
      "## Eins", "Text eins.", "### Eins a", "Text eins a.", "#### Tief", "Text tief.", "### Eins b", "Text eins b.",
      "## Zwei", "Text zwei.", "> ### Im Kasten\n>\n> Text im Kasten.",
      "## Drei", "Text drei.", "### Drei a", "Letzter Text.",
      "## Leer",
    ].join("\n\n"),
  );
  const text = (hash: string | null) => {
    const s = helpSection(doc, hash);
    return s && renderToStaticMarkup(createElement("div", null, renderHelpBlocks(s.blocks))).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
  };

  it("reicht bis zur nächsten Überschrift gleicher oder höherer Ebene", () => {
    expect(helpSection(doc, "eins")).toMatchObject({ title: "Eins", level: 2 });
    expect(text("eins")).toBe("|Text eins.|Eins a|Text eins a.|Tief|Text tief.|Eins b|Text eins b.|");
    expect(text("eins-a")).toBe("|Text eins a.|Tief|Text tief.|");
    expect(text("tief")).toBe("|Text tief.|");
    expect(text("eins-b")).toBe("|Text eins b.|");
  });

  it("letzte Überschriften laufen bis zum Ende; eine leere bleibt leer", () => {
    expect(text("drei")).toBe("|Text drei.|Drei a|Letzter Text.|");
    expect(text("drei-a")).toBe("|Letzter Text.|");
    expect(helpSection(doc, "leer")?.blocks).toEqual([]);
  });

  it("Überschrift in einem Hinweiskasten: nur dessen Inhalt", () => {
    expect(text("im-kasten")).toBe("|Text im Kasten.|");
  });

  it("ohne Anker das ganze Thema, unbekannter Anker null", () => {
    expect(helpSection(doc, null)).toEqual({ title: "Thema", level: 1, blocks: doc.blocks });
    expect(helpSection(doc, "gibt-es-nicht")).toBeNull();
    expect(helpSection(doc, "")).toBeNull();
  });

  it("jede Kontexthilfe der App liefert einen nicht leeren Abschnitt", () => {
    for (const [key, url] of Object.entries(HELP_LINKS)) {
      const target = parseHelpHref(url)!;
      expect(helpPageHref(target), key).toBe(url);
      const section = helpSection(getHelpTopic(target.slug)!.doc, target.hash);
      expect(section?.title, key).toBeTruthy();
      expect(section!.blocks.some((b) => b.type !== "heading"), key).toBe(true);
    }
  });

  it("im Fenster: Unterüberschriften schließen an <h2> an, ohne Anker; Verweise wie vorgegeben", () => {
    const md = parseHelpMarkdown("# T\n\n## A\n\n### B\n\nSiehe [**Karte**](05-karte.md#lebensweg).\n");
    const render = (level: number, blocks = md.blocks) =>
      renderToStaticMarkup(
        createElement(
          "div",
          null,
          renderHelpBlocks(blocks, { baseLevel: level, link: (href, children, key) => createElement("i", { key, title: href.kind }, ...children) }),
        ),
      );
    expect(render(1)).toMatch(/<h3 class=[^>]*>A<\/h3><h4 class=[^>]*>B<\/h4>/);
    expect(render(2, helpSection(md, "a")!.blocks)).toMatch(/<h3 class=[^>]*>B<\/h3>/);
    expect(render(1)).toContain('<i title="help"><strong');
    expect(render(1)).not.toMatch(/ id=|<a /);
  });
});
