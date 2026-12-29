/**
 * Vertrag des KI-Zugangs nach außen: Namen, Reihenfolge, Titel,
 * Beschreibungen, Ein- und Ausgabeschemata und Hinweise (annotations) aller
 * MCP-Werkzeuge, wie ein Client sie über tools/list sieht — je Werkzeug als
 * Prüfwert. Ein reiner Umbau des Codes darf hier nichts ändern.
 *
 * Ist eine Änderung gewollt: `npx vitest run tests/mcp-tools-contract.test.ts -u`
 * und die geänderten Zeilen im Diff ansehen — nur die erwarteten Werkzeuge
 * dürfen darin stehen.
 *
 * Ohne Datenbank (es wird kein Werkzeug aufgerufen).
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createMcpServer } from "../mcp/register";

/** „name prüfwert“ je Werkzeug, in der Reihenfolge der Registrierung. */
async function contract(allowWrite: boolean): Promise<string[]> {
  const server = createMcpServer({
    label: "vertrag",
    allowWrite,
    authorize: async () => {
      throw new Error("Der Vertragstest ruft kein Werkzeug auf.");
    },
  });
  const client = new Client({ name: "vitest", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    const { tools } = await client.listTools();
    return tools.map((t) => `${t.name} ${createHash("sha256").update(JSON.stringify(t)).digest("hex").slice(0, 16)}`);
  } finally {
    await client.close();
  }
}

describe("MCP-Werkzeuge: Vertrag nach außen", () => {
  // Die Größengrenze für Bilder steht in Beschreibungen.
  beforeEach(() => void vi.stubEnv("MAX_UPLOAD_BYTES", "10485760"));
  afterEach(() => void vi.unstubAllEnvs());

  it("nur lesen: unverändert", async () => {
    expect(await contract(false)).toMatchInlineSnapshot(`
      [
        "search_persons c945138bfbbccae0",
        "get_person 04cbd5e5d3e75304",
        "get_ancestors acd64a092abcff19",
        "get_descendants ef6a691ede4e4cc7",
        "get_kinship 7f939d20c6eb30b7",
        "list_families 67d98f5cd057b0cc",
        "get_statistics 799d7e5ae9ef39dc",
        "find_data_gaps 812c9ee61a310857",
        "find_possible_duplicates 953b2a9b57459262",
        "check_consistency 3bb90cbfd4d6403e",
        "get_timeline c39daf79dc640473",
        "list_events 8e0df0308e8affe8",
        "search_sources dea54363ee37988a",
        "search_notes 9fb1404d084b2949",
        "get_source 0b1b0cc372f5f56e",
        "get_place 60c7e0d448319cd7",
        "suggest_place 7aa9411d32179bc9",
        "list_places 596d5c555d1bc920",
        "list_duplicate_candidates 286b9a5eaa1f6db3",
        "preview_person_merge 5f1e2f5c640dcdab",
        "list_history_events 9e4f83f856a34f26",
        "list_history_areas 6db801924b710c67",
      ]
    `);
  });

  it("lesen und schreiben: unverändert", async () => {
    expect(await contract(true)).toMatchInlineSnapshot(`
      [
        "search_persons c945138bfbbccae0",
        "get_person 04cbd5e5d3e75304",
        "get_ancestors acd64a092abcff19",
        "get_descendants ef6a691ede4e4cc7",
        "get_kinship 7f939d20c6eb30b7",
        "list_families 67d98f5cd057b0cc",
        "get_statistics 799d7e5ae9ef39dc",
        "find_data_gaps 812c9ee61a310857",
        "find_possible_duplicates 953b2a9b57459262",
        "check_consistency 3bb90cbfd4d6403e",
        "get_timeline c39daf79dc640473",
        "list_events 8e0df0308e8affe8",
        "search_sources dea54363ee37988a",
        "search_notes 9fb1404d084b2949",
        "get_source 0b1b0cc372f5f56e",
        "get_place 60c7e0d448319cd7",
        "suggest_place 7aa9411d32179bc9",
        "list_places 596d5c555d1bc920",
        "list_duplicate_candidates 286b9a5eaa1f6db3",
        "preview_person_merge 5f1e2f5c640dcdab",
        "list_history_events 9e4f83f856a34f26",
        "list_history_areas 6db801924b710c67",
        "begin_change_set 54c908d076576618",
        "create_person 7ee416955410cec9",
        "update_person 29028d12b7c098d2",
        "create_relationship b892867c81815f9a",
        "update_relationship f6cba10ea1d78d38",
        "delete_relationship 7d29d034a277fcff",
        "set_person_families 94c763463a0294ee",
        "create_source d21f162f72c262af",
        "cite_source a85b526f4135995e",
        "add_event 22f6d7c913a8468b",
        "update_event 918b2134bb66337a",
        "delete_event 8cd42d28ca4cb3a2",
        "add_name_variant 797ec5d6e8f8d019",
        "add_media fc108e8e5b077a9c",
        "request_media_upload 41e84f3fe8d14a9f",
        "link_media 02dd0f564a7f82e0",
        "assign_place ac909a9000e7e8d3",
        "review_duplicate ac0133172cd5a783",
        "add_history_event b0667be773e8b118",
        "update_history_event cc30f7303e896b64",
        "delete_history_event 954938948042e572",
        "set_builtin_history_event_hidden 864c798c43f5fcbb",
      ]
    `);
  });
});
