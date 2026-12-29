import JSZip from "jszip";
import type { APIRequestContext, Page } from "@playwright/test";

import { test, expect, authFile } from "../support/fixtures";
import { acceptConfirm } from "../support/confirm";
import { apiAs, createPerson, deletePerson, deleteSource, IMPORT_TIMEOUT, tinyPng, uniq, type CreatedPerson } from "../support/api";
import { openFold } from "../support/data-page";
import { mock } from "../support/mock";
import { openPersonManage } from "../support/person";

/**
 * Import als Admin: Vorschau und Ausführung eines geänderten Exports (JSON
 * und ZIP mit Bild), und eine Datei im alten Format (Version 1, ohne
 * Genauigkeit, Quellen und Belege).
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: authFile("admin") });

type Exchange = {
  version: number;
  persons: Record<string, unknown>[];
  relationships: Record<string, unknown>[];
  media: Record<string, unknown>[];
  sources: Record<string, unknown>[];
  citations: Record<string, unknown>[];
  events: Record<string, unknown>[];
  personNames: Record<string, unknown>[];
  externalIds?: Record<string, unknown>[];
  rawRecords?: Record<string, unknown>[];
};

const tag = uniq();
let target: CreatedPerson;
const sourceId = `e2e-import-s-${tag}`;
const citationId = `e2e-import-c-${tag}`;
const mediaId = `e2e-import-m-${tag}`;
const v1Person = `e2e-import-p-${tag}`;
const v1Relationship = `e2e-import-r-${tag}`;
const eventId = `e2e-import-e-${tag}`;
const phraseEventId = `e2e-import-e2-${tag}`;
const eventCitationId = `e2e-import-ce-${tag}`;
const nameId = `e2e-import-n-${tag}`;

test.beforeAll(async () => {
  const api = await apiAs("admin");
  target = await createPerson(api, {
    givenName: `E2E Import${tag}`,
    familyName: "Testfall",
    birthDate: "12.05.1900",
    familyIds: ["mock-family-a"],
  });
  await api.dispose();
});

test.afterAll(async () => {
  const api = await apiAs("admin");
  await deleteSource(api, sourceId);
  for (const id of [v1Person, target?.id]) if (id) await deletePerson(api, id);
  await api.dispose();
});

/**
 * Export holen und auf Mock-Daten plus die eigene Testperson beschränken —
 * Datensätze anderer, gleichzeitig laufender Tests würden sonst durch den
 * Import (der nie löscht) wieder angelegt.
 */
async function exportFor(api: APIRequestContext): Promise<Exchange> {
  const data = (await (await api.get("/api/export?format=json")).json()) as Exchange;
  const keep = new Set(
    data.persons.map((p) => p.id as string).filter((id) => id.startsWith("mock-") || id === target.id),
  );
  data.persons = data.persons.filter((p) => keep.has(p.id as string));
  data.relationships = data.relationships.filter(
    (r) => keep.has(r.fromPersonId as string) && keep.has(r.toPersonId as string),
  );
  const rels = new Set(data.relationships.map((r) => r.id as string));
  data.citations = data.citations.filter((c) => (c.personId ? keep.has(c.personId as string) : rels.has(c.relationshipId as string)));
  data.events = data.events.filter((e) => (e.personId ? keep.has(e.personId as string) : rels.has(e.relationshipId as string)));
  const events = new Set(data.events.map((e) => e.id as string));
  data.citations = data.citations.filter((c) => !c.eventId || events.has(c.eventId as string));
  data.personNames = data.personNames.filter((n) => keep.has(n.personId as string));
  // Fremdkennungen und Rohdaten gehören zu Importläufen anderer Tests — nicht nötig.
  data.externalIds = [];
  data.rawRecords = [];
  data.sources = data.sources.filter((s) => (s.id as string).startsWith("mock-"));
  const sources = new Set(data.sources.map((s) => s.id as string));
  data.citations = data.citations.filter((c) => sources.has(c.sourceId as string));
  const used = new Set([
    ...data.persons.flatMap((p) => (p.media as { mediaId: string }[]).map((m) => m.mediaId)),
    ...data.relationships.flatMap((r) => (r.media as { mediaId: string }[]).map((m) => m.mediaId)),
    ...data.sources.map((s) => s.mediaId as string | null).filter(Boolean),
  ]);
  data.media = data.media.filter((m) => used.has(m.id as string));
  return data;
}

async function chooseFile(page: Page, name: string, mimeType: string, buffer: Buffer) {
  await page.goto("/admin/data");
  await openFold(page.getByTestId("backup-import"));
  await page.getByLabel("Exportdatei (JSON oder ZIP)").setInputFiles({ name, mimeType, buffer });
  await expect(page.getByRole("button", { name: "Import ausführen", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Vorschau der JSON/ZIP-Datei" }).click();
  return page.getByRole("status").filter({ hasText: "Personen:" });
}

test("geänderter JSON-Export: Vorschau, dann Import", async ({ page }) => {
  const api = await apiAs("admin");
  const data = await exportFor(api);
  await api.dispose();
  expect(data.version).toBe(6);
  const persons = data.persons.length;
  const relationships = data.relationships.length;
  const sources = data.sources.length;
  const citations = data.citations.length;
  const events = data.events.length;
  const names = data.personNames.length;
  expect(persons).toBe(mock.persons.length + 1);

  // Änderung: Notiz und ungenaues Geburtsdatum der Testperson, dazu eine
  // neue Quelle mit Beleg für ihre Geburt.
  const p = data.persons.find((x) => x.id === target.id)!;
  expect(p).toMatchObject({ birthDatePrecision: "DAY", birthDateQualifier: "EXACT" });
  p.notes = `Per Import geändert ${tag}`;
  p.birthDate = "1901-01-01T00:00:00.000Z";
  p.birthDatePrecision = "YEAR";
  p.birthDateQualifier = "ABOUT";
  data.sources.push({
    id: sourceId,
    title: `E2E Importquelle ${tag}`,
    kind: "CIVIL_REGISTRY",
    author: null,
    repository: "Standesamt Import",
    callNumber: null,
    url: null,
    date: "1901-03-01T00:00:00.000Z",
    datePrecision: "MONTH",
    dateQualifier: "EXACT",
    notes: null,
    mediaId: null,
  });
  data.citations.push({ id: citationId, sourceId, personId: target.id, relationshipId: null, fact: "BIRTH", detail: "Nr. 4711", confidence: "MEDIUM" });

  // Version 3: Lebensereignisse (Bereich, Wortlaut), Beleg am Ereignis,
  // weiterer Name, Rufname und Todesursache.
  p.nickname = "Imp";
  p.deathCause = "Altersschwäche";
  const eventBase = {
    relationshipId: null,
    label: null,
    isAlternative: false,
    dateTo: null,
    dateToPrecision: "DAY",
    datePhrase: null,
    address: null,
    value: null,
    cause: null,
    age: null,
    agency: null,
    notes: null,
    sortOrder: 0,
  };
  data.events.push(
    {
      ...eventBase,
      id: eventId,
      personId: target.id,
      type: "RESIDENCE",
      value: "Hauptstraße 1",
      place: "Celle",
      date: "1920-01-01T00:00:00.000Z",
      datePrecision: "YEAR",
      dateQualifier: "PERIOD",
      dateTo: "1925-01-01T00:00:00.000Z",
      dateToPrecision: "YEAR",
    },
    {
      ...eventBase,
      id: phraseEventId,
      personId: target.id,
      type: "CUSTOM",
      label: "Goldene Konfirmation",
      place: null,
      date: null,
      datePrecision: "DAY",
      dateQualifier: "EXACT",
      datePhrase: "Pfingsten, Jahr unbekannt",
    },
  );
  data.citations.push({ id: eventCitationId, sourceId, personId: target.id, relationshipId: null, eventId, fact: "EVENT", detail: "Adressbuch S. 3", confidence: null });
  data.personNames.push({
    id: nameId,
    personId: target.id,
    type: "MARRIED",
    givenName: null,
    familyName: `Importname${tag}`,
    prefix: null,
    suffix: null,
    nickname: null,
    label: null,
    notes: null,
    sortOrder: 0,
  });

  const status = await chooseFile(page, "export.json", "application/json", Buffer.from(JSON.stringify(data)));
  await expect(status).toContainText("Vorschau — noch nichts geändert");
  await expect(status).toContainText(`Personen: 0 neu, ${persons} aktualisiert`);
  await expect(status).toContainText(`Beziehungen: 0 neu, ${relationships} aktualisiert`);
  await expect(status).toContainText(`Quellen: 1 neu, ${sources} aktualisiert`);
  // Zwei neue Belege: Geburt und Wohnort-Ereignis; zwei neue Ereignisse, ein weiterer Name.
  await expect(status).toContainText(`Belege: 2 neu, ${citations} aktualisiert`);
  await expect(status).toContainText(`Lebensereignisse: 2 neu, ${events} aktualisiert`);
  await expect(status).toContainText(`Weitere Namen: 1 neu, ${names} aktualisiert`);
  await expect(status).toContainText(`Bilder: 0 neu, ${data.media.length} bereits vorhanden`);
  // Noch nichts geändert.
  const before = await page.request.get(`/api/persons/${target.id}`);
  expect((await before.json()).person.notes).toBeNull();

  await page.getByRole("button", { name: "Import ausführen", exact: true }).click();
  await acceptConfirm(page, "Import ausführen", "was dort fehlt oder leer ist, bleibt");
  await expect(page.getByRole("status").filter({ hasText: "Import abgeschlossen" })).toBeVisible({ timeout: IMPORT_TIMEOUT });
  await expect(page.getByRole("button", { name: "Import ausführen", exact: true })).toBeDisabled();

  await page.goto(`/people/${target.id}`);
  await expect(page.getByRole("region", { name: "Notizen" })).toContainText(`Per Import geändert ${tag}`);
  await expect(page.getByTestId("person-birth")).toHaveText("um 1901");
  await expect(page.getByTestId("person-subtitle")).toContainText("genannt „Imp“");
  await expect(page.getByTestId("person-death-cause")).toHaveText("Ursache: Altersschwäche");
  const residence = page.getByTestId("event-row").filter({ hasText: "Wohnort" });
  await expect(residence.getByTestId("event-date")).toHaveText("von 1920 bis 1925");
  await expect(residence).toContainText("Hauptstraße 1");
  await expect(residence.getByTestId("event-citations")).toContainText(`E2E Importquelle ${tag}`);
  await expect(page.getByTestId("event-row").filter({ hasText: "Goldene Konfirmation" }).getByTestId("event-date")).toHaveText(
    "Pfingsten, Jahr unbekannt",
  );
  await expect(page.getByTestId("person-names")).toContainText(`Importname${tag}`);
  const birth = page.getByTestId("citations-birth");
  await expect(birth).toContainText(`E2E Importquelle ${tag}`);
  await expect(birth).toContainText("Nr. 4711");
  await expect(birth).toContainText("wahrscheinlich");
  await birth.getByRole("link", { name: `E2E Importquelle ${tag}` }).click();
  await expect(page.locator("dl")).toContainText("März 1901");
  await expect(page.locator("dl")).toContainText("Standesamt Import");

  // Mock-Daten unverändert durchgereicht (Genauigkeit, Orte, Ereignisse bleiben erhalten).
  const otto = await (await page.request.get("/api/persons/mock-p-001")).json();
  expect(otto.person).toMatchObject({ birthDatePrecision: "YEAR", birthDateQualifier: "ABOUT" });
  expect(otto.events.length).toBeGreaterThan(0);
  expect(otto.partners.find((r: { startPlace: string | null }) => r.startPlace)).toBeTruthy();
});

test("ZIP-Export mit neuem Bild", async ({ page }) => {
  const api = await apiAs("admin");
  const zipRes = await api.get("/api/export?format=zip");
  expect(zipRes.headers()["content-type"]).toBe("application/zip");
  const zip = await JSZip.loadAsync(await zipRes.body());
  await api.dispose();
  const full = JSON.parse(await zip.file("stammbaum.json")!.async("string")) as Exchange;
  // Wie oben auf Mock-Daten und Testperson beschränken.
  const keep = new Set(full.persons.map((p) => p.id as string).filter((id) => id.startsWith("mock-") || id === target.id));
  full.persons = full.persons.filter((p) => keep.has(p.id as string));
  full.relationships = full.relationships.filter((r) => keep.has(r.fromPersonId as string) && keep.has(r.toPersonId as string));
  full.sources = [];
  full.citations = [];
  // Ereignisse, Namen, Fremdkennungen und Rohdaten paralleler Tests (z.B. des
  // GEDCOM-Imports) nicht auf einen älteren Stand zurückschreiben.
  const rels = new Set(full.relationships.map((r) => r.id as string));
  full.events = full.events.filter((e) => (e.personId ? keep.has(e.personId as string) : rels.has(e.relationshipId as string)));
  full.personNames = full.personNames.filter((n) => keep.has(n.personId as string));
  full.externalIds = [];
  full.rawRecords = [];
  // Nur Bilder der behaltenen Datensätze — Bilder paralleler Tests können
  // zwischen Export und Import schon wieder gelöscht sein.
  const used = new Set([
    ...full.persons.flatMap((x) => (x.media as { mediaId: string }[]).map((m) => m.mediaId)),
    ...full.relationships.flatMap((r) => (r.media as { mediaId: string }[]).map((m) => m.mediaId)),
  ]);
  full.media = full.media.filter((m) => used.has(m.id as string));

  const p = full.persons.find((x) => x.id === target.id)!;
  p.media = [{ mediaId, isPrimary: true }];
  full.media.push({ id: mediaId, fileName: `e2e_${tag}.png`, caption: "Per Import", mimeType: "image/png", width: 32, height: 32 });
  zip.file(`media/e2e_${tag}.png`, tinyPng([30, 140, 90], 32));
  zip.file("stammbaum.json", JSON.stringify(full));
  const buffer = await zip.generateAsync({ type: "nodebuffer" });

  const status = await chooseFile(page, "export.zip", "application/zip", buffer);
  await expect(status).toContainText("Bilder: 1 neu");
  await page.getByRole("button", { name: "Import ausführen", exact: true }).click();
  await acceptConfirm(page, "Import ausführen", "was dort fehlt oder leer ist, bleibt");
  await expect(page.getByRole("status").filter({ hasText: "Import abgeschlossen" })).toBeVisible({ timeout: IMPORT_TIMEOUT });

  await page.goto(`/people/${target.id}`);
  const gallery = page.getByTestId("gallery-person");
  await expect(gallery.getByRole("heading")).toHaveText("Bilder (1)");
  const img = gallery.getByRole("img", { name: "Per Import" });
  await expect(img).toHaveAttribute("src", `/api/media/${mediaId}?variant=thumb`);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
  await expect(gallery.getByText("Porträt", { exact: true })).toBeVisible();
});

test("Datei im alten Format (Version 1) ohne neue Felder", async ({ page }) => {
  const v1 = {
    version: 1,
    exportedAt: "2025-01-01T00:00:00.000Z",
    persons: [
      {
        id: v1Person,
        givenName: `E2E Alt${tag}`,
        familyName: "Version1",
        birthName: null,
        gender: "MALE",
        birthDate: "1925-05-17T00:00:00.000Z",
        birthPlace: "Celle",
        deathDate: null,
        deathPlace: null,
        notes: null,
        media: [],
      },
    ],
    relationships: [
      {
        id: v1Relationship,
        type: "PARENT_OF",
        subtype: "BIOLOGICAL",
        fromPersonId: target.id,
        toPersonId: v1Person,
        startDate: null,
        endDate: null,
        notes: null,
        media: [],
      },
    ],
    media: [],
  };
  const status = await chooseFile(page, "alt.json", "application/json", Buffer.from(JSON.stringify(v1)));
  await expect(status).toContainText("Personen: 1 neu, 0 aktualisiert");
  await expect(status).toContainText("Beziehungen: 1 neu, 0 aktualisiert");
  await page.getByRole("button", { name: "Import ausführen", exact: true }).click();
  await acceptConfirm(page, "Import ausführen", "was dort fehlt oder leer ist, bleibt");
  await expect(page.getByRole("status").filter({ hasText: "Import abgeschlossen" })).toBeVisible({ timeout: IMPORT_TIMEOUT });

  await page.goto(`/people/${v1Person}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`E2E Alt${tag} Version1`);
  // Ohne Genauigkeit: tagesgenau.
  await expect(page.getByTestId("person-birth")).toHaveText(/^17\.05\.1925 in Celle(, Niedersachsen, Deutschland)?$/);
  await expect(page.getByTestId("relatives-parents")).toContainText(`${target.givenName} ${target.familyName}`);
  // Ohne Familie nur für Admins sichtbar.
  await openPersonManage(page);
  await expect(page.getByRole("region", { name: "Familien" })).toContainText(
    "keiner Familie zugeordnet",
  );
});

test("alte Sicherung nach dem Zusammenführen: Vorschau nennt die Person, niemand kommt zurück", async ({ page }) => {
  const api = await apiAs("admin");
  const make = (extra: Record<string, unknown>) =>
    createPerson(api, { givenName: `E2E Doppelt${tag}`, familyName: "Testfall", birthDate: "12.05.1900", familyIds: ["mock-family-a"], ...extra });
  const keep = await make({});
  const gone = await make({ birthPlace: "Celle" });
  try {
    const all = (await (await api.get("/api/export?format=json")).json()) as Exchange;
    const ids = [keep.id, gone.id];
    const backup = { version: all.version, persons: all.persons.filter((p) => ids.includes(p.id as string)), relationships: [] };
    expect(backup.persons).toHaveLength(2);
    const merge = await api.post("/api/persons/merge", { data: { keepId: keep.id, mergeId: gone.id } });
    expect(merge.ok(), await merge.text()).toBe(true);

    const status = await chooseFile(page, "alt.json", "application/json", Buffer.from(JSON.stringify(backup)));
    await expect(status).toContainText("Personen: 0 neu, 1 aktualisiert");
    await expect(status.getByTestId("import-merged")).toContainText("1 Person der Datei ist inzwischen zusammengeführt");
    await expect(status.getByTestId("import-merged")).toContainText(`„E2E Doppelt${tag} Testfall“`);
    await page.getByRole("button", { name: "Import ausführen", exact: true }).click();
    await acceptConfirm(page, "Import ausführen", "was dort fehlt oder leer ist, bleibt");
    await expect(page.getByRole("status").filter({ hasText: "Import abgeschlossen" })).toBeVisible({ timeout: IMPORT_TIMEOUT });

    const after = (await (await api.get("/api/export?format=json")).json()) as Exchange;
    expect(after.persons.filter((p) => ids.includes(p.id as string))).toMatchObject([{ id: keep.id, birthPlace: "Celle" }]);
  } finally {
    for (const id of [gone.id, keep.id]) await deletePerson(api, id);
    await api.dispose();
  }
});

test("kaputte Datei wird mit Meldung abgelehnt", async ({ page, consoleGuard }) => {
  consoleGuard.allow(/status of 400/);
  await page.goto("/admin/data");
  await openFold(page.getByTestId("backup-import"));
  await page.getByLabel("Exportdatei (JSON oder ZIP)").setInputFiles({
    name: "kaputt.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 2, persons: [{ id: "x" }], relationships: [] })),
  });
  await page.getByRole("button", { name: "Vorschau der JSON/ZIP-Datei" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Datei entspricht nicht dem Austauschformat" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Import ausführen", exact: true })).toBeDisabled();
});

test("große Datei geht in Stücken hoch, einmal für Vorschau und Import; Fehlversuche werden wiederholt", async ({ page, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED|ERR_CONNECTION/);
  const id = `e2e-gross-${tag}`;
  // Leerraum macht die Datei groß (zwei Stücke zu 16 MB), ohne viele Einträge.
  const buffer = Buffer.from(`{"version":6,${" ".repeat(20 * 1024 * 1024)}"persons":[{"id":"${id}","givenName":"Groß ${tag}"}],"relationships":[]}`);
  const pieces: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().includes("/api/import/upload/")) pieces.push(new URL(r.url()).searchParams.get("offset")!);
  });
  // Das erste Stück geht einmal verloren.
  await page.route("**/api/import/upload/*?offset=0", (route) => route.abort("connectionfailed"), { times: 1 });
  try {
    const status = await chooseFile(page, "gross.json", "application/json", buffer);
    await expect(status).toContainText("Personen: 1 neu, 0 aktualisiert", { timeout: IMPORT_TIMEOUT });
    expect(pieces).toEqual(["0", "0", String(16 * 1024 * 1024)]);
    await page.getByRole("button", { name: "Import ausführen", exact: true }).click();
    await acceptConfirm(page, "Import ausführen", "was dort fehlt oder leer ist, bleibt");
    await expect(page.getByRole("status").filter({ hasText: "Import abgeschlossen" })).toBeVisible({ timeout: IMPORT_TIMEOUT });
    expect(pieces).toHaveLength(3);

    // Andere Datei gewählt: Die hochgeladene wird verworfen.
    await chooseFile(page, "klein.json", "application/json", Buffer.from(JSON.stringify({ version: 6, persons: [{ id, givenName: "Groß" }], relationships: [] })));
    await expect(page.getByRole("status").filter({ hasText: "Personen: 0 neu, 1 aktualisiert" })).toBeVisible();
    const discarded = page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes("/api/import/upload/"));
    await page.getByLabel("Exportdatei (JSON oder ZIP)").setInputFiles({ name: "andere.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    expect((await discarded).status()).toBe(204);
  } finally {
    const api = await apiAs("admin");
    await deletePerson(api, id);
    await api.dispose();
  }
});
