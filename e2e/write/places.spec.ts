import type { APIRequestContext } from "@playwright/test";

import { test, expect, authFile, expectNoA11yViolations, expectNoHorizontalOverflow } from "../support/fixtures";
import { apiAs, deletePerson, uniq } from "../support/api";
import { mock } from "../support/mock";

/**
 * Orte zuordnen (nur Admins): nicht zuordenbar, zurücksetzen, automatisch
 * zuordnen, Ort aus dem Verzeichnis wählen, Koordinaten von Hand, Protokoll.
 * Dazu der Vorschlag am Ortsfeld (ohne zu speichern) und eine Zuordnung
 * über den KI-Zugang („von KI“, bestätigen).
 * Arbeitet an „Lüneburg“ und „Hannover (Amtsgericht)“ und stellt zum Schluss
 * die automatische Zuordnung wieder her.
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: authFile("admin") });

const LUENEBURG = "Lüneburg";
const COURT = "Hannover (Amtsgericht)";

test.afterAll(async () => {
  const admin = await apiAs("admin");
  for (const text of [LUENEBURG, COURT]) await admin.put("/api/places", { data: { action: "reset", text } });
  await admin.post("/api/places/auto");
  await admin.dispose();
});

const row = (page: import("@playwright/test").Page, key: string) => page.locator(`[data-testid="place-row"][data-key="${key}"]`);

test("nicht zuordenbar, zurücksetzen, automatisch zuordnen", async ({ page }) => {
  await page.goto("/admin/places?q=l%C3%BCneburg");
  await expect(page.getByRole("heading", { level: 1, name: "Orte zuordnen" })).toBeVisible();
  const r = row(page, "lüneburg");
  await expect(r).toHaveAttribute("data-status", "auto");
  await expect(r.getByTestId("place-assignment")).toContainText("Lüneburg, Niedersachsen, Deutschland");

  await r.getByRole("button", { name: "Nicht zuordenbar" }).click();
  await expect(r).toHaveAttribute("data-status", "unresolvable");
  // Die automatische Zuordnung lässt von Hand Entschiedenes stehen.
  await page.getByTestId("places-auto").click();
  await expect(page.getByTestId("places-auto-result")).toContainText("von Hand bestätigt");
  // Erst weiter, wenn die Seite neu geladen ist (Knopf wieder frei).
  await expect(page.getByTestId("places-auto")).toBeEnabled();
  await expect(r).toHaveAttribute("data-status", "unresolvable");

  await r.getByRole("button", { name: "Zurücksetzen" }).click();
  await expect(r).toHaveAttribute("data-status", "open");
  await expect(r.getByTestId("place-suggestion")).toContainText("Lüneburg, Niedersachsen");
  await page.getByTestId("places-auto").click();
  await expect(page.getByTestId("places-auto-result")).toContainText(/[1-9]\d* neu/);
  await expect(page.getByTestId("places-auto")).toBeEnabled();
  await expect(r).toHaveAttribute("data-status", "auto");
  await r.getByRole("button", { name: "Bestätigen" }).click();
  await expect(r).toHaveAttribute("data-status", "manual");
});

test("Ort im Verzeichnis suchen (alter Name) und Koordinaten von Hand", async ({ page }) => {
  await page.goto("/admin/places?q=amtsgericht");
  const r = row(page, "hannover (amtsgericht)");
  await r.getByRole("button", { name: "Anderen Ort wählen …" }).click();
  const editor = r.getByTestId("place-editor");
  await editor.getByLabel(/Im Ortsverzeichnis suchen/).fill("Breslau");
  await editor.getByTestId("place-search-results").getByRole("button", { name: /^Wrocław/ }).first().click();
  await expect(r).toHaveAttribute("data-status", "manual");
  await expect(r.getByTestId("place-assignment")).toContainText("Wrocław");

  await r.getByRole("button", { name: "Anderen Ort wählen …" }).click();
  await r.getByLabel(/^Breite/).fill("52,37");
  await r.getByLabel(/^Länge/).fill("9,74");
  await r.getByLabel("Bezeichnung (optional)").fill("Amtsgericht Hannover");
  await r.getByRole("button", { name: "Koordinaten speichern" }).click();
  await expect(r.getByTestId("place-assignment")).toContainText("Amtsgericht Hannover");
  await expect(r.getByTestId("place-assignment")).toContainText("52.37, 9.74");

  // Ungültige Eingabe: Meldung, nichts gespeichert.
  await r.getByRole("button", { name: "Anderen Ort wählen …" }).click();
  await r.getByLabel(/^Breite/).fill("123");
  await r.getByLabel(/^Länge/).fill("9");
  await r.getByRole("button", { name: "Koordinaten speichern" }).click();
  await expect(r.getByRole("alert")).toContainText("Breite");
});

test("Änderungen stehen im Protokoll", async ({ page }) => {
  await page.goto("/admin/changes");
  await expect(page.getByText(/Orte automatisch zugeordnet|Ort zugeordnet/).first()).toBeVisible();
});

test("Karte übernimmt die Zuordnung", async () => {
  const admin = await apiAs("admin");
  const view = await (await admin.get("/api/map?mode=all")).json();
  expect(view.payload.places.some((p: { label: string }) => p.label === "Amtsgericht Hannover")).toBe(true);
  await admin.dispose();
});

const secretOf = (key: string) => mock.apiTokens.find((t) => t.id === `mock-token-${key}`)!.secret;
async function mcpCall(request: APIRequestContext, key: string, name: string, args: Record<string, unknown>) {
  const res = await request.post("/api/mcp", {
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${secretOf(key)}`,
    },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  expect(res.status()).toBe(200);
  return (await res.json()).result as { isError?: boolean; structuredContent?: Record<string, unknown> };
}

test.describe("Vorschlag am Ortsfeld", () => {
  test.use({ storageState: authFile("editor") });
  test("zeigt beim Tippen den erkannten Ort, ohne den Text zu ändern", async ({ page }) => {
    await page.goto("/people/new");
    const field = page.getByLabel("Geburtsort");
    await field.fill("Breslau, Schlesien");
    const hint = page.getByTestId("place-hint").first();
    await expect(hint).toContainText("Wrocław (Breslau), Polen");
    await expect(hint).toContainText("früherer bzw. deutscher Name: Breslau");
    await expect(field).toHaveValue("Breslau, Schlesien");
    await page.getByLabel("Sterbeort").fill("Qxzvwy Nirgendwo");
    await expect(page.getByTestId("place-hint").nth(1)).toContainText("Ort nicht gefunden");
  });
});

test.describe("Ort auswählen, Personenseite, Ortsseite", () => {
  test.use({ storageState: authFile("editor") });
  test("Auswahl im Ortsfeld wird gespeichert; Freitext bleibt, Link zur Ortsseite", async ({ page }) => {
    const surname = `Ortswahl${uniq().replace(/[^a-z]/g, "")}`;
    await page.goto("/people/new");
    await page.getByLabel("Vorname").fill("E2E Ida");
    await page.getByLabel("Nachname").fill(surname);
    await page.getByLabel("Geburtsort").fill("Danzig");
    const hint = page.getByTestId("place-hint").first();
    await expect(hint).toContainText("Gdańsk (Danzig)");
    await hint.getByTestId("place-choose").click();
    await hint.getByTestId("place-candidates").getByRole("button", { name: /^Gdańsk/ }).first().click();
    await expect(hint).toHaveAttribute("data-status", "chosen");
    await page.getByRole("button", { name: "Person anlegen" }).click();
    await expect(page).toHaveURL(/\/people\/[^/]+$/);
    const id = page.url().split("/").pop()!;
    try {
      const birth = page.getByTestId("person-birth");
      // Anzeige: der systematische Ort als Verweis; der eingegebene Text steht
      // im Titel (und nur daneben, wenn er mehr sagt als der Ortsname).
      await expect(birth.getByTestId("place-link")).toHaveText("Gdańsk (Danzig), Polen");
      await expect(birth.getByTestId("place-link")).toHaveAttribute("title", "Eingegeben: Danzig");
      await expect(birth.getByTestId("place-original")).toHaveCount(0);
      await birth.getByTestId("place-link").click();
      await expect(page.getByTestId("place-title")).toHaveText("Gdańsk (Danzig), Polen");
      await expect(page.getByTestId("place-entries")).toContainText(surname);
      await expect(page.getByTestId("place-texts")).toContainText("Danzig");
      await expect(page.getByTestId("place-sources")).toContainText("von Hand");
    } finally {
      const api = await apiAs("admin");
      await deletePerson(api, id);
      await api.put("/api/places", { data: { action: "reset", text: "Danzig" } });
      await api.dispose();
    }
  });
});

test.describe("Ortswahl nicht übernommen", () => {
  test.use({ storageState: authFile("editor") });
  test("die Personenseite sagt es nach dem Speichern, mit Grund, ohne Meldung des Browsers", async ({ page, consoleGuard }, info) => {
    consoleGuard.allow(/409|500|Failed to load resource/);
    const dialogs: string[] = [];
    page.on("dialog", (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    const text = `Probeort ${uniq()}`;
    const api = await apiAs("admin");
    const put = await api.put("/api/places", { data: { action: "coordinates", text, latitude: 52.5, longitude: 10.5, label: "Erfundener Hof", precision: "PLACE" } });
    expect(put.status(), await put.text()).toBe(200);
    let id = "";
    try {
      await page.goto("/people/new");
      await page.getByLabel("Vorname").fill("E2E Ida");
      await page.getByLabel("Nachname").fill(`Ortswahl${uniq().replace(/[^a-z]/g, "")}`);
      // Die Auswahl kommt für beide Felder aus dem Verzeichnis (Antwort hier nachgebildet).
      await page.route("**/api/places/suggest?*candidates=1*", (route) =>
        route.fulfill({ json: { candidates: [{ label: "Anderer Hof", gazetteerId: null, latitude: 50, longitude: 9, precision: "PLACE", kind: "own", population: null, own: true, recommended: false }] } }),
      );
      // Beim Sterbeort scheitert das Speichern der Auswahl am Server.
      await page.route("**/api/places/choose", (route) =>
        route.request().postDataJSON().text === "Danzig" ? route.fulfill({ status: 500, json: { error: "Interner Fehler." } }) : route.continue(),
      );
      for (const [i, [field, value]] of [["Geburtsort", text], ["Sterbeort", "Danzig"]].entries()) {
        await page.getByLabel(field).fill(value);
        const hint = page.getByTestId("place-hint").nth(i);
        await hint.getByTestId("place-choose").click();
        await hint.getByTestId("place-candidates").getByRole("button", { name: /^Anderer Hof/ }).click();
        await expect(hint).toHaveAttribute("data-status", "chosen");
      }
      await page.getByRole("button", { name: "Person anlegen" }).click();
      await expect(page).toHaveURL(/\/people\/[^/]+\?ortswahl=birthPlace,deathPlace$/);
      id = new URL(page.url()).pathname.split("/").pop()!;
      const notice = page.getByTestId("place-choice-notice");
      await expect(notice).toContainText("Die Person ist gespeichert, aber nicht jede Ortsauswahl.");
      await expect(notice).toContainText(`Geburtsort „${text}“: Dieser Ort ist schon von Hand zugeordnet („Erfundener Hof“). Das ändert nur ein Administrator.`);
      await expect(notice).toContainText("Sterbeort „Danzig“: Die Auswahl wurde nicht übernommen. Versuche es über „Bearbeiten“ noch einmal.");
      expect(dialogs).toEqual([]);
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => window.scrollTo(0, 0));
        await expectNoHorizontalOverflow(page);
        await expectNoA11yViolations(page);
        await page.screenshot({ path: info.outputPath(`ortswahl-${width}.png`) });
      }
    } finally {
      if (id) await deletePerson(api, id);
      await api.put("/api/places", { data: { action: "reset", text } });
      await api.put("/api/places", { data: { action: "reset", text: "Danzig" } });
      await api.dispose();
    }
  });
});

test("Zuordnung über den KI-Zugang: „von KI“ mit Begründung, Admin bestätigt", async ({ page, request }) => {
  const r0 = await mcpCall(request, "admin-write", "assign_place", {
    text: LUENEBURG,
    latitude: 53.25,
    longitude: 10.41,
    label: "Lüneburg (Altstadt), Niedersachsen, Deutschland",
    uncertain: true,
    note: "Lage der Altstadt",
  });
  expect(r0.isError, JSON.stringify(r0)).toBeFalsy();
  // Von Hand bestätigt (erster Test) — die KI ändert das nicht.
  expect((r0.structuredContent as { failed: number }).failed).toBe(1);
  const admin = await apiAs("admin");
  await admin.put("/api/places", { data: { action: "reset", text: LUENEBURG } });
  await admin.dispose();
  const r = await mcpCall(request, "admin-write", "assign_place", {
    text: LUENEBURG,
    latitude: 53.25,
    longitude: 10.41,
    label: "Lüneburg (Altstadt), Niedersachsen, Deutschland",
    uncertain: true,
    note: "Lage der Altstadt",
  });
  expect((r.structuredContent as { assigned: number }).assigned).toBe(1);

  await page.goto("/admin/places?status=ai&q=l%C3%BCneburg");
  const rr = row(page, "lüneburg");
  await expect(rr).toHaveAttribute("data-status", "ai");
  await expect(rr.getByTestId("place-status")).toHaveText("von KI");
  await expect(rr.getByTestId("place-uncertain")).toBeVisible();
  await expect(rr.getByTestId("place-note")).toContainText("Begründung der KI: Lage der Altstadt");
  await rr.getByTestId("place-confirm").click();
  // Bestätigt: verschwindet aus dem Filter „von KI“.
  await expect(rr).toHaveCount(0);
  await page.goto("/admin/places?q=l%C3%BCneburg");
  await expect(rr).toHaveAttribute("data-status", "manual");
  await expect(rr.getByTestId("place-assignment")).toContainText("Lüneburg (Altstadt)");
});
