import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { mockPort } from "../scripts/mock-port.mjs";

const root = mkdtempSync(path.join(tmpdir(), "mock-port-"));
const withoutEnv = path.join(root, "ohne");
mkdirSync(withoutEnv);
writeFileSync(path.join(root, ".env"), 'DATABASE_URL="postgresql://h/db"\nMOCK_PORT="3140"\n');
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("mockPort", () => {
  it("nimmt zuerst die Shell, dann die .env, dann 3100", () => {
    expect(mockPort(root, { MOCK_PORT: "3150" })).toBe("3150");
    expect(mockPort(root, {})).toBe("3140");
    expect(mockPort(root, { MOCK_PORT: "" })).toBe("3140");
    expect(mockPort(withoutEnv, {})).toBe("3100");
  });

  it("lehnt Unsinn ab, statt still auf den Standard zu gehen", () => {
    expect(() => mockPort(root, { MOCK_PORT: "abc" })).toThrow(/MOCK_PORT/);
    expect(() => mockPort(root, { MOCK_PORT: "70000" })).toThrow(/MOCK_PORT/);
  });
});
