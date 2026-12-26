/**
 * Einmalige Upload-Adressen für Bilder: MCP-Werkzeug request_media_upload und
 * Route PUT /api/media-upload/<token>, beide wie von Next.js aufgerufen, gegen
 * die Mock-Datenbank. Geprüft: Erfolg je Zuordnungsart samt Protokoll,
 * Einmaligkeit (auch gleichzeitig), Ablauf, einheitliche 404, Größengrenze
 * (mit und ohne Content-Length), Typprüfung, erneute Rechteprüfung beim
 * Hochladen, Weiterleitung zusammengeführter Personen, Grenzen, Aufräumen und
 * dass das Token weder in der Datenbank noch im Log steht.
 *
 * Eigener Benutzer mit eigenem Schlüssel, eigene Personen und Bilder; räumt
 * alles wieder ab.
 */
import { createHash } from "node:crypto";

import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as mcpRoute from "@/app/api/mcp/route";
import * as uploadRoute from "@/app/api/media-upload/[token]/route";
import { generateToken } from "@/lib/ai-tokens";
import { prisma } from "@/lib/prisma";
import { MEDIA_UPLOAD_RULE, resetApiRateLimit } from "@/lib/rate-limit";
import type { Scope } from "@/lib/scope";
import {
  createCitation,
  createEvent,
  createPerson,
  createRelationship,
  createSource,
  deleteEvent,
  MEDIA_UPLOAD_MAX_OPEN,
  mergePersons,
  purgeMediaUploads,
  requestMediaUpload,
  scopeForEmail,
} from "@/lib/services";
import { removeOrphanedMedia } from "@/lib/services/media";
import { resetMcpRateLimit } from "@/mcp/http";
import { mockDbSkipReason } from "./db-ready";
import { mockData } from "./helpers";

const dbReady = !(await mockDbSkipReason());
if (!dbReady) console.warn("\n[tests] Upload-Adressen-Tests übersprungen: Mock-Datenbank nicht erreichbar.\n");

const BASE = "https://stammbaum.example";
const tag = `upload-${Date.now().toString(36)}`;
const famId = (key: string) => mockData().families.find((f) => f.key === key)!.id;
const png = (r: number) =>
  sharp({ create: { width: 12, height: 9, channels: 3, background: { r, g: 90, b: 160 } } }).png().toBuffer();

type ToolResult = { isError: boolean; text: string; data: Record<string, unknown> };

describe.skipIf(!dbReady)("Upload-Adressen für Bilder", () => {
  let admin: Scope;
  let userId: string;
  let keyId: string;
  let secret: string;
  const persons: string[] = [];
  const media: string[] = [];
  const logged: string[] = [];
  const tokens: string[] = [];
  let pA: string, pB: string, rel: string, event: string, source: string, citation: string;
  const previous = { url: process.env.AUTH_URL, rate: process.env.RATE_LIMIT, max: process.env.MAX_UPLOAD_BYTES };

  async function tool(name: string, args: Record<string, unknown>, bearer = secret): Promise<ToolResult> {
    const res = await mcpRoute.POST(
      new Request(`${BASE}/api/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${bearer}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const body = (await res.json()) as {
      error?: { message: string };
      result?: { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
    };
    if (!body.result) return { isError: true, text: body.error?.message ?? "", data: {} };
    return { isError: Boolean(body.result.isError), text: body.result.content[0]?.text ?? "", data: body.result.structuredContent ?? {} };
  }

  /** Adresse anfordern; liefert das Token. */
  async function address(args: Record<string, unknown>): Promise<string> {
    const r = await tool("request_media_upload", args);
    expect(r.isError, r.text).toBe(false);
    const token = (r.data.uploadUrl as string).slice(`${BASE}/api/media-upload/`.length);
    tokens.push(token);
    return token;
  }

  async function put(token: string, body: BodyInit | null, headers: Record<string, string> = {}) {
    const req = new Request(`${BASE}/api/media-upload/${token}`, { method: "PUT", body, headers, duplex: "half" } as RequestInit);
    const res = await uploadRoute.PUT(req, { params: Promise.resolve({ token }) });
    const text = await res.text();
    const data = JSON.parse(text) as { error?: string; media?: { id: string; fileName: string; caption: string }; linked?: Record<string, string[]> };
    if (data.media) media.push(data.media.id);
    if (token) expect(text).not.toContain(token);
    return { status: res.status, headers: res.headers, data };
  }

  const bytes = async (r: number) => new Uint8Array(await png(r));
  const newPerson = async (given: string, fam = "A") => {
    const p = await createPerson(admin, { givenName: given, familyName: tag, familyIds: [famId(fam)] });
    persons.push(p.id);
    return p.id;
  };

  beforeAll(async () => {
    process.env.AUTH_URL = `${BASE}/`;
    admin = (await scopeForEmail("admin@example.test"))!;
    const user = await prisma.user.create({
      data: {
        email: `${tag}@example.test`,
        role: "EDITOR",
        status: "ACTIVE",
        aiAccess: "WRITE",
        families: { create: [{ familyId: famId("A"), role: "EDITOR" }, { familyId: famId("B"), role: "VIEWER" }] },
      },
    });
    userId = user.id;
    const g = generateToken();
    secret = g.secret;
    keyId = (
      await prisma.apiToken.create({ data: { userId, name: tag, prefix: g.prefix, secretHash: g.secretHash, level: "WRITE", kind: "PERSONAL" } })
    ).id;
    pA = await newPerson("Anna");
    pB = await newPerson("Bernd");
    rel = (await createRelationship(admin, { type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: pA, toPersonId: pB })).id;
    event = (await createEvent(admin, { personId: pA, type: "BAPTISM", date: "1850" })).id;
    source = (await createSource(admin, { title: `Kirchenbuch ${tag}`, kind: "CHURCH_BOOK" })).id;
    citation = (await createCitation(admin, { sourceId: source, personId: pA, fact: "BIRTH", detail: "S. 1" })).id;
  });

  beforeEach(async () => {
    process.env.AUTH_URL = `${BASE}/`;
    delete process.env.RATE_LIMIT;
    resetApiRateLimit();
    resetMcpRateLimit();
    await prisma.mediaUploadTicket.deleteMany({ where: { userId } });
    for (const level of ["log", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
    }
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    for (const [name, value] of [["AUTH_URL", previous.url], ["RATE_LIMIT", previous.rate], ["MAX_UPLOAD_BYTES", previous.max]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    resetApiRateLimit();
    resetMcpRateLimit();
    const logs = await prisma.auditLog.findMany({
      where: { OR: [{ userId }, { entityId: { in: [...persons, ...media, source] } }, { personIds: { hasSome: persons } }] },
      select: { id: true, changeSetId: true },
    });
    await prisma.auditLog.deleteMany({ where: { id: { in: logs.map((l) => l.id) } } });
    const sets = logs.map((l) => l.changeSetId).filter((x): x is string => Boolean(x));
    await prisma.changeSet.deleteMany({ where: { OR: [{ userId }, { id: { in: sets }, entries: { none: {} } }] } });
    await prisma.person.deleteMany({ where: { id: { in: persons } } });
    await prisma.source.deleteMany({ where: { id: source } });
    await removeOrphanedMedia(media);
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("jede Zuordnungsart: Bild hängt am Ziel, Protokoll mit Kanal, Schlüssel und Paket", async () => {
    const targets = [
      ["person_ids", "personIds", pA, (id: string) => prisma.personMedia.count({ where: { mediaId: id, personId: pA } })],
      ["relationship_ids", "relationshipIds", rel, (id: string) => prisma.relationshipMedia.count({ where: { mediaId: id, relationshipId: rel } })],
      ["event_ids", "eventIds", event, (id: string) => prisma.eventMedia.count({ where: { mediaId: id, eventId: event } })],
      ["citation_ids", "citationIds", citation, (id: string) => prisma.citationMedia.count({ where: { mediaId: id, citationId: citation } })],
      ["source_ids", "sourceIds", source, (id: string) => prisma.sourceMedia.count({ where: { mediaId: id, sourceId: source } })],
    ] as const;
    // Die Quelle darf der Benutzer bearbeiten, weil er ihre Belege bearbeiten darf.
    for (const [i, [arg, key, id, count]] of targets.entries()) {
      const token = await address({ [arg]: [id], file_name: `scan ${i}.png`, caption: `Bild ${i}` });
      const r = await put(token, await bytes(i + 1));
      expect(r.status, JSON.stringify(r.data)).toBe(201);
      expect(r.data.linked).toEqual({ [key]: [id] });
      expect(r.data.media).toMatchObject({ fileName: `scan ${i}.png`, caption: `Bild ${i}` });
      expect(await count(r.data.media!.id), arg).toBe(1);
      const log = await prisma.auditLog.findFirst({ where: { entityType: "MediaAsset", entityId: r.data.media!.id, action: "CREATE" } });
      expect(log).toMatchObject({ userId, channel: "MCP", apiTokenId: keyId });
      expect(log?.changeSetId).toBeTruthy();
      expect(log?.personIds).toContain(pA);
      expect(log?.diff).toMatchObject({ via: "upload_link" });
    }
  });

  it("Antwort des Werkzeugs; gewähltes Änderungspaket und mehrere Ziele auf einmal", async () => {
    const cs = await tool("begin_change_set", { title: "Fotos nachgetragen" });
    const changeSetId = cs.data.changeSetId ?? cs.data.change_set_id ?? cs.data.id;
    expect(changeSetId, cs.text).toBeTruthy();
    const r = await tool("request_media_upload", { person_ids: [pA, pB], event_ids: [event], change_set_id: changeSetId, file_name: '$(rm -rf /)".png' });
    expect(r.isError, r.text).toBe(false);
    const url = r.data.uploadUrl as string;
    const token = url.split("/").pop()!;
    tokens.push(token);
    expect(url).toMatch(/^https:\/\/stammbaum\.example\/api\/media-upload\/[A-Za-z0-9_-]{43}$/);
    // Der Dateiname landet nie im Befehl.
    expect(r.data.curl).toBe(`curl -sS -T "DATEIPFAD" "${url}"`);
    expect(r.data.method).toBe("PUT");
    const minutes = (new Date(r.data.expiresAt as string).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
    const up = await put(token, await bytes(20));
    expect(up.status).toBe(201);
    expect(up.data.linked).toEqual({ personIds: [pA, pB], eventIds: [event] });
    const log = await prisma.auditLog.findFirst({ where: { entityId: up.data.media!.id } });
    expect(log?.changeSetId).toBe(changeSetId);
  });

  it("nur einmal verwendbar — auch bei gleichzeitigen Anfragen", async () => {
    const token = await address({ person_ids: [pA] });
    const body = await bytes(30);
    const before = await prisma.personMedia.count({ where: { personId: pA } });
    const results = await Promise.all(Array.from({ length: 6 }, () => put(token, body)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 404, 404, 404, 404, 404]);
    expect((await put(token, body)).status).toBe(404);
    expect(await prisma.personMedia.count({ where: { personId: pA } })).toBe(before + 1);
  });

  it("unbekannt, unförmig, abgelaufen, benutzt, Schlüssel ungültig: dieselbe 404", async () => {
    const body = await bytes(31);
    const answers: { status: number; data: unknown }[] = [];
    const collect = async (token: string) => {
      const r = await put(token, body);
      answers.push({ status: r.status, data: r.data });
      expect(r.headers.get("Cache-Control")).toBe("no-store");
    };
    await collect("A".repeat(43));
    await collect("kurz");
    const expired = await address({ person_ids: [pA] });
    await prisma.mediaUploadTicket.updateMany({ where: { userId }, data: { expiresAt: new Date(Date.now() - 1) } });
    await collect(expired);
    const used = await address({ person_ids: [pA] });
    expect((await put(used, body)).status).toBe(201);
    await collect(used);

    const count = await prisma.mediaAsset.count();
    const denied = async (change: () => Promise<unknown>, undo: () => Promise<unknown>) => {
      const token = await address({ person_ids: [pA] });
      await change();
      try {
        await collect(token);
      } finally {
        await undo();
      }
    };
    const key = (data: object) => () => prisma.apiToken.update({ where: { id: keyId }, data });
    const user = (data: object) => () => prisma.user.update({ where: { id: userId }, data });
    await denied(key({ revokedAt: new Date() }), key({ revokedAt: null }));
    await denied(key({ expiresAt: new Date(Date.now() - 1000) }), key({ expiresAt: null }));
    await denied(key({ level: "READ" }), key({ level: "WRITE" }));
    await denied(user({ status: "BLOCKED" }), user({ status: "ACTIVE" }));
    await denied(user({ aiAccess: "READ" }), user({ aiAccess: "WRITE" }));
    await denied(user({ aiAccess: "NONE" }), user({ aiAccess: "WRITE" }));
    expect(await prisma.mediaAsset.count()).toBe(count);
    expect(answers).toHaveLength(10);
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0].status).toBe(404);
  });

  it("Größengrenze: Content-Length vorab (Adresse bleibt), sonst Abbruch beim Lesen", async () => {
    process.env.MAX_UPLOAD_BYTES = "1000000";
    try {
      const token = await address({ person_ids: [pA] });
      const early = await put(token, await bytes(32), { "content-length": "1000001" });
      expect(early.status).toBe(413);
      expect((await put(token, await bytes(32))).status).toBe(201);

      const streamed = await address({ person_ids: [pA] });
      let pulled = 0;
      let cancelled = false;
      const endless = new ReadableStream<Uint8Array>({
        pull(c) {
          pulled += 100_000;
          c.enqueue(new Uint8Array(100_000));
        },
        cancel() {
          cancelled = true;
        },
      });
      expect((await put(streamed, endless)).status).toBe(413);
      expect(cancelled).toBe(true);
      expect(pulled).toBeLessThanOrEqual(1_300_000);
      expect((await put(streamed, await bytes(32))).status).toBe(404);
    } finally {
      if (previous.max === undefined) delete process.env.MAX_UPLOAD_BYTES;
      else process.env.MAX_UPLOAD_BYTES = previous.max;
    }
  });

  it("Inhalt: kein Bild, SVG, leer, falscher Typ abgelehnt; Formulartyp von curl stört nicht", async () => {
    const t = { person_ids: [pA] };
    expect((await put(await address(t), "kein Bild")).status).toBe(415);
    expect((await put(await address(t), '<svg xmlns="http://www.w3.org/2000/svg"/>', { "content-type": "image/png" })).status).toBe(415);
    expect((await put(await address(t), null)).status).toBe(400);
    expect((await put(await address({ ...t, mime_type: "image/gif" }), await bytes(33))).status).toBe(415);
    expect((await put(await address(t), await bytes(33), { "content-type": "image/jpeg" })).status).toBe(415);
    expect((await put(await address(t), await bytes(33), { "content-type": "application/x-www-form-urlencoded" })).status).toBe(201);
  });

  it("Rechte beim Anfordern wie add_media", async () => {
    const readOnly = await newPerson("Berta", "B");
    const hidden = await newPerson("Clara", "C");
    expect((await tool("request_media_upload", { person_ids: [readOnly] })).text).toContain("FORBIDDEN");
    expect((await tool("request_media_upload", { person_ids: [hidden] })).text).toContain("NOT_FOUND");
    expect((await tool("request_media_upload", { person_ids: [pA, readOnly] })).text).toContain("FORBIDDEN");
    expect((await tool("request_media_upload", {})).text).toContain("VALIDATION");
    expect((await tool("request_media_upload", { person_ids: [pA], mime_type: "application/pdf" })).text).toContain("VALIDATION");
    expect((await tool("request_media_upload", { person_ids: [pA], change_set_id: "fremd" })).text).toContain("VALIDATION");
    // Leseschlüssel: Werkzeug gibt es nicht.
    await prisma.apiToken.update({ where: { id: keyId }, data: { level: "READ" } });
    try {
      expect((await tool("request_media_upload", { person_ids: [pA] })).isError).toBe(true);
    } finally {
      await prisma.apiToken.update({ where: { id: keyId }, data: { level: "WRITE" } });
    }
    // Ohne Schlüssel (App-Sitzung, stdio-Modus) gibt es keine Adresse.
    await expect(requestMediaUpload(admin, { targets: { personIds: [pA] } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await prisma.mediaUploadTicket.count({ where: { userId } })).toBe(0);
  });

  it("Rechte und Ziele werden beim Hochladen neu geprüft", async () => {
    const membership = { userId_familyId: { userId, familyId: famId("A") } };
    const token = await address({ person_ids: [pA] });
    await prisma.userFamily.update({ where: membership, data: { role: "VIEWER" } });
    try {
      const r = await put(token, await bytes(34));
      expect(r.status).toBe(409);
      expect(r.data.error).not.toContain(pA);
    } finally {
      await prisma.userFamily.update({ where: membership, data: { role: "EDITOR" } });
    }

    // Recht entfällt, während die Datei übertragen wird.
    const slow = await address({ person_ids: [pA] });
    const image = await bytes(35);
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          await prisma.userFamily.update({ where: membership, data: { role: "VIEWER" } });
          c.enqueue(image);
          c.close();
        },
      },
      { highWaterMark: 0 },
    );
    try {
      expect((await put(slow, body)).status).toBe(409);
    } finally {
      await prisma.userFamily.update({ where: membership, data: { role: "EDITOR" } });
    }

    // Eines von zwei Zielen gelöscht: nichts wird gespeichert.
    const gone = (await createEvent(admin, { personId: pA, type: "BURIAL", date: "1901" })).id;
    const both = await address({ person_ids: [pA], event_ids: [gone] });
    await deleteEvent(admin, gone);
    const before = await prisma.personMedia.count({ where: { personId: pA } });
    expect((await put(both, await bytes(36))).status).toBe(409);
    expect(await prisma.personMedia.count({ where: { personId: pA } })).toBe(before);
  });

  it("zusammengeführte Person: Bild landet an der bleibenden", async () => {
    const keep = await newPerson("Dora");
    const merge = await newPerson("Dora");
    const token = await address({ person_ids: [merge, keep] });
    await mergePersons(admin, { keepId: keep, mergeId: merge });
    const r = await put(token, await bytes(37));
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    expect(r.data.linked).toEqual({ personIds: [keep] });
  });

  it("höchstens MEDIA_UPLOAD_MAX_OPEN offene Adressen, auch gleichzeitig; Abgelaufenes wird aufgeräumt", async () => {
    const results = await Promise.all(Array.from({ length: MEDIA_UPLOAD_MAX_OPEN + 3 }, () => tool("request_media_upload", { person_ids: [pA] })));
    expect(results.filter((r) => !r.isError)).toHaveLength(MEDIA_UPLOAD_MAX_OPEN);
    expect(results.find((r) => r.isError)!.text).toContain("CONFLICT");
    // Benutzte zählen nicht als offen.
    await prisma.mediaUploadTicket.updateMany({ where: { userId }, data: { usedAt: new Date() } });
    await address({ person_ids: [pA] });
    await prisma.mediaUploadTicket.updateMany({ where: { userId }, data: { expiresAt: new Date(Date.now() - 1) } });
    await address({ person_ids: [pA] });
    expect(await prisma.mediaUploadTicket.count({ where: { userId } })).toBe(1);
    await purgeMediaUploads(new Date(Date.now() + 16 * 60_000));
    expect(await prisma.mediaUploadTicket.count({ where: { userId } })).toBe(0);
  });

  it("Schlüssel gelöscht: seine Adressen verschwinden mit", async () => {
    const g = generateToken();
    const other = await prisma.apiToken.create({ data: { userId, name: `${tag}-2`, prefix: g.prefix, secretHash: g.secretHash, level: "WRITE", kind: "PERSONAL" } });
    expect((await tool("request_media_upload", { person_ids: [pA] }, g.secret)).isError).toBe(false);
    await prisma.apiToken.delete({ where: { id: other.id } });
    expect(await prisma.mediaUploadTicket.count({ where: { userId } })).toBe(0);
  });

  it("nur PUT, keine fremde Webseite, Anfragegrenze je Absender", async () => {
    for (const m of ["GET", "HEAD", "POST", "DELETE", "PATCH", "OPTIONS"] as const) {
      const res = uploadRoute[m]();
      expect(res.status, m).toBe(405);
      expect(res.headers.get("Allow")).toBe("PUT");
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
    const token = await address({ person_ids: [pA] });
    expect((await put(token, await bytes(38), { origin: "https://boese.example" })).status).toBe(403);
    expect((await put(token, await bytes(38))).status).toBe(201);

    resetApiRateLimit();
    const from = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < MEDIA_UPLOAD_RULE.limit; i++) expect((await put("x", null, from)).status).toBe(404);
    const limited = await put("x", null, from);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await put("x", null, { "x-forwarded-for": "203.0.113.8" })).status).toBe(404);
  });

  it("ohne AUTH_URL keine Adresse", async () => {
    delete process.env.AUTH_URL;
    const r = await tool("request_media_upload", { person_ids: [pA] });
    expect(r.text).toContain("AUTH_URL");
    expect(r.text).toContain("CONFLICT");
  });

  it("Token steht weder in der Datenbank noch im Log, nur sein Hash", async () => {
    const token = await address({ person_ids: [pA] });
    const row = await prisma.mediaUploadTicket.findFirstOrThrow({ where: { userId } });
    expect(row.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(token);
    const audits = JSON.stringify(await prisma.auditLog.findMany({ where: { userId } }));
    const all = logged.join("\n");
    expect(all).toContain("[media-upload] abgelehnt: REVOKED");
    expect(tokens.length).toBeGreaterThan(20);
    for (const t of tokens) {
      expect(all).not.toContain(t);
      expect(audits).not.toContain(t);
    }
  });
});
