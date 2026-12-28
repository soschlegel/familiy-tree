import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/** Rückfragen des Browsers in einem Quelltext: Zeilennummern der Fundstellen. */
function browserConfirms(source: string): number[] {
  const usesHook = /const confirm = useConfirm\(\)/.test(source);
  const hits: number[] = [];
  source.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    const viaWindow = /\b(window|globalThis|self)\s*\??\.\s*confirm\b/.test(line);
    // Der eigene Dialog heißt auch `confirm`, kommt aber aus useConfirm() und wird erwartet (await).
    const bare = [...line.matchAll(/(^|[^.\w])confirm\s*\(/g)].some((m) => !usesHook || !/await\s*$/.test(line.slice(0, m.index + m[1].length)));
    if (viaWindow || bare) hits.push(i + 1);
  });
  return hits;
}

/** Meldungen des Browsers (`alert`): In der installierten App können sie ausbleiben. */
function browserAlerts(source: string): number[] {
  return source.split("\n").flatMap((line, i) => (!/^\s*(\/\/|\*|\/\*)/.test(line) && (/\b(window|globalThis|self)\s*\??\.\s*alert\b/.test(line) || /(^|[^.\w])alert\s*\(/.test(line)) ? [i + 1] : []));
}

/** Fundstellen in app/ und components/. */
function findings(check: (source: string) => number[]): string[] {
  const root = path.join(__dirname, "..");
  const hits: string[] = [];
  for (const dir of ["app", "components"]) {
    for (const file of readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file)) continue;
      for (const line of check(readFileSync(path.join(root, dir, file), "utf8"))) hits.push(`${dir}/${file}:${line}`);
    }
  }
  return hits;
}

describe("Rückfragen", () => {
  it("erkennt Rückfragen des Browsers und lässt den eigenen Dialog durch", () => {
    expect(browserConfirms('if (!confirm("Löschen?")) return;')).toEqual([1]);
    expect(browserConfirms('if (!window.confirm("Löschen?")) return;')).toEqual([1]);
    expect(browserConfirms('if (!(await confirm("Löschen?"))) return;')).toEqual([1]);
    expect(browserConfirms("const confirm = useConfirm();\nif (!(await confirm(q))) return;")).toEqual([]);
    expect(browserConfirms("const confirm = useConfirm();\nif (!confirm(q)) return;")).toEqual([2]);
    expect(browserConfirms("await prisma.x.confirm(id);\n// früher confirm()")).toEqual([]);
  });

  it("app/ und components/ fragen nur über den eigenen Dialog (useConfirm)", () => {
    expect(findings(browserConfirms)).toEqual([]);
  });

  it("app/ und components/ zeigen Meldungen selbst, nie über alert()", () => {
    expect(browserAlerts('window.alert("Gespeichert.");\nalert("x");\nglobalThis.alert?.("x")')).toEqual([1, 2, 3]);
    expect(browserAlerts('<p role="alert" className="alert-error">\n// früher alert()\nfoo.alert(1)')).toEqual([]);
    expect(findings(browserAlerts)).toEqual([]);
  });
});
