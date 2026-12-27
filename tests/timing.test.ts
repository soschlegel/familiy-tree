import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { expectTiming } from "./timing";
import { exemptLines } from "./timing-reporter";

const file = (moduleId: string, tests: { fullName: string; meta: object }[]) => ({
  moduleId: path.resolve(moduleId),
  children: { allTests: () => tests.map((t) => ({ fullName: t.fullName, meta: () => t.meta })) },
});

describe("Zeit-Erwartungen", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("gelten ohne Schalter", () => {
    vi.stubEnv("TEST_SKIP_TIMING", "");
    expectTiming("schnell", 5, 10);
    expect(() => expectTiming("langsam", 20, 10)).toThrow(/langsam/);
  });

  it("entfallen mit Schalter und werden am Test vermerkt", ({ task }) => {
    vi.stubEnv("TEST_SKIP_TIMING", "1");
    expectTiming("langsam", 20, 10);
    const meta = task.meta as { exemptTimings?: unknown };
    expect(meta.exemptTimings).toEqual([{ label: "langsam", value: 20, limit: 10, unit: "ms" }]);
    // Nur ein Probewert — im Bericht des Laufs soll er nicht stehen.
    delete meta.exemptTimings;
  });

  it("der Bericht nennt nur ausgenommene Tests, Überschreitungen deutlich", () => {
    const { tests, lines } = exemptLines([
      file("a.test.ts", [
        { fullName: "A > ohne", meta: {} },
        { fullName: "A > mit", meta: { exemptTimings: [{ label: "x", value: 1, limit: 10, unit: "ms" }, { label: "y", value: 20, limit: 10, unit: "ms" }] } },
      ]),
    ]);
    expect(tests).toBe(1);
    expect(lines).toEqual(["  a.test.ts > A > mit", "      x: 1.0 ms, Grenze 10", "      y: 20.0 ms, Grenze 10 — ÜBERSCHRITTEN"]);
  });
});
