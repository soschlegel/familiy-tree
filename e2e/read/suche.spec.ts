import { test, expect, authFile } from "../support/fixtures";
import { mock } from "../support/mock";

/**
 * Suche über die Freitexte (/suche) gegen den Produktions-Build mit dem
 * ECHTEN Modell (multilingual-e5-small, lokal unter data/models): Menüpunkt,
 * leerer Zustand, wörtlicher Treffer mit Hervorhebung und Link, sinngemäßer
 * Treffer ohne gemeinsames Wort, Filter, Wortfolge in Anführungszeichen,
 * Rechte dreier Rollen (auch über die sinngemäße Suche). Ändert keine Daten — stößt nur den Abgleich des
 * Suchindex an (abgeleitete Daten) und wartet, bis alle Abschnitte
 * eingebettet sind.
 */

const byNote = (part: string) => mock.persons.find((p) => p.notes?.includes(part));
const baker = mock.persons.find((p) => p.notes?.startsWith("Bäckermeister") && p.familyKeys.includes("A"));
const emigrant = byNote("nach Amerika aus");
const hidden = byNote("Jugendamt");

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ storageState: authFile("admin") });
  const api = context.request;
  const start = await api.post("/api/search-index", { data: {} });
  expect(start.status()).toBe(202);
  await expect
    .poll(
      async () => {
        const info = await (await api.get("/api/search-index")).json();
        return !info.indexer.running && info.chunks > 0 && info.embedded === info.chunks;
      },
      { timeout: 220_000, intervals: [1_000, 2_000, 5_000] },
    )
    .toBe(true);
  await context.close();
});

const q = (query: string, art?: string) => `/suche?${new URLSearchParams({ q: query, ...(art ? { art } : {}) })}`;
const hitFor = (page: import("@playwright/test").Page, personId: string) =>
  page.getByTestId("search-hit").filter({ has: page.locator(`a[href="/people/${personId}"]`) });

test.describe("als Betrachter (Familie A)", () => {
  test.use({ storageState: authFile("viewer") });

  test("Menüpunkt und leerer Zustand", async ({ page }) => {
    await page.goto("/people");
    await page.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("link", { name: "Suche", exact: true }).click();
    await expect(page).toHaveURL(/\/suche$/);
    await expect(page.getByRole("heading", { level: 1, name: "Suche" })).toBeVisible();
    await expect(page.getByTestId("search-empty")).toContainText("Gib ein Wort oder eine Frage ein.");
    await expect(page.getByLabel("Wonach suchst du?")).toBeFocused();
    await expect(page.getByTestId("search-phrase-tip")).toContainText("Mit Anführungszeichen suchst du eine genaue Wortfolge");
    await expect(page.getByRole("link", { name: "Wie funktioniert die Suche?" })).toHaveAttribute("href", "/hilfe/suche");
  });

  test("wörtlich: Treffer mit Hervorhebung, Link führt zur Person", async ({ page }) => {
    expect(baker, "Mock-Daten: Bäckermeister in Familie A").toBeTruthy();
    await page.goto(q("bäckermeister"));
    // Notiz und Beruf derselben Person sind zwei Einträge — hier die Notiz.
    const hit = hitFor(page, baker!.id).filter({ hasText: "Notiz zur Person" });
    await expect(hit).toHaveCount(1);
    await expect(hit.locator("mark")).toHaveText("Bäckermeister");
    await expect(page.getByTestId("search-semantic-note")).toHaveCount(0);
    await hit.locator(`a[href="/people/${baker!.id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/people/${baker!.id}$`));
  });

  test("Filter „Quellen“: Abschrift einer Quelle, Link zur Quelle", async ({ page }) => {
    await page.goto(q("Inschrift", "quellen"));
    await expect(page.getByLabel("Wo", { exact: true })).toHaveValue("quellen");
    const hits = page.getByTestId("search-hit");
    await expect(hits.first()).toContainText("Quelle: Abschrift/Notiz");
    await expect(hits.first().locator("mark").first()).toHaveText("Inschrift");
    await expect(hits.first().locator("a").first()).toHaveAttribute("href", /^\/sources\//);
  });

  test("Rechte: Notizen anderer Familien erscheinen weder wörtlich noch sinngemäß", async ({ page }) => {
    await page.goto(q("Jugendamt"));
    await expect(page.locator(`a[href="/people/${hidden!.id}"]`)).toHaveCount(0);
    await page.goto(q("Wer ist ausgewandert?"));
    await expect(page.getByTestId("search-count")).toBeVisible();
    await expect(page.locator(`a[href="/people/${emigrant!.id}"]`)).toHaveCount(0);
  });
});

test.describe("ohne Familie", () => {
  test.use({ storageState: authFile("nofamily") });

  test("keine Treffer, Tipps und Link zur Personensuche", async ({ page }) => {
    await page.goto(q("Bäckermeister"));
    await expect(page.getByTestId("search-count")).toHaveText("Keine Treffer");
    await expect(page.getByText("Nichts gefunden.")).toBeVisible();
    await expect(page.getByRole("link", { name: "„Bäckermeister“ unter Personen suchen" })).toHaveAttribute(
      "href",
      "/people?q=B%C3%A4ckermeister",
    );
    // Ohne Anführungszeichen kein Hinweis darauf.
    await expect(page.getByText("Ohne sie findest du auch Texte")).toHaveCount(0);
  });

  test("keine Treffer mit Anführungszeichen: Hinweis, sie wegzulassen", async ({ page }) => {
    await page.goto(q('"Bäckermeister übernahm"'));
    await expect(page.getByTestId("search-count")).toHaveText("Keine Treffer");
    await expect(page.getByText("Ohne sie findest du auch Texte")).toBeVisible();
  });
});

test.describe("als Admin", () => {
  test.use({ storageState: authFile("admin") });

  test("sinngemäß: „Wer ist ausgewandert?“ findet „Wanderte … nach Amerika aus“", async ({ page }) => {
    expect(emigrant, "Mock-Daten: Notiz zur Auswanderung").toBeTruthy();
    await page.goto(q("Wer ist ausgewandert?"));
    const hit = hitFor(page, emigrant!.id);
    await expect(hit).toHaveCount(1);
    await expect(hit).toContainText("ähnliche Bedeutung");
    await expect(hit.locator("mark")).toHaveCount(0);
    await expect(page.getByTestId("search-semantic-note")).toHaveCount(0);
  });

  test("Wortfolge in Anführungszeichen: nur Texte mit den Wörtern direkt hintereinander, keine sinngemäßen", async ({
    page,
  }) => {
    expect(baker, "Mock-Daten: Bäckermeister in Familie A").toBeTruthy();
    // Ohne Anführungszeichen: Wörter in beliebiger Reihenfolge.
    await page.goto(q("Betrieb elterlichen"));
    await expect(hitFor(page, baker!.id).filter({ hasText: "Notiz zur Person" })).toHaveCount(1);
    // Mit Anführungszeichen ist die Reihenfolge Pflicht …
    await page.goto(q('"Betrieb elterlichen"'));
    await expect(page.getByTestId("search-count")).toHaveText("Keine Treffer");
    // … und jeder Treffer enthält die Wortfolge, keiner nur sinngemäß.
    for (const query of ['"elterlichen Betrieb"', "„Elterlichen betrieb“"]) {
      await page.goto(q(query));
      await expect(hitFor(page, baker!.id).filter({ hasText: "Notiz zur Person" }).locator("mark")).toHaveText([
        "elterlichen Betrieb",
      ]);
      const hits = page.getByTestId("search-hit");
      const n = await hits.count();
      for (let i = 0; i < n; i++) {
        await expect(hits.nth(i).locator("mark")).toHaveText(["elterlichen Betrieb"]);
        await expect(hits.nth(i)).not.toContainText("ähnliche Bedeutung");
      }
    }
  });

  test("Telefon: Lebensdaten im Titel brechen nicht in sich um, „(* 1942)“ bleibt zusammen", async ({ page }) => {
    await page.goto(q("Hochzeit", "beziehungen"));
    const titles = page.getByTestId("search-hit").locator("a").filter({ hasText: /\(\* \d{4}\)/ });
    await expect(titles.first()).toBeVisible();
    for (const width of [360, 375, 390, 412]) {
      await page.setViewportSize({ width, height: 844 });
      for (const span of await titles.locator(".keep-together").all()) {
        await expect(span).toHaveText(/^\(.+\)$/);
        // Eine Zeile: nicht höher als die Zeilenhöhe.
        const lines = await span.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
        expect(Math.round(lines), `${await span.textContent()} bei ${width} px`).toBe(1);
      }
    }
  });

  test("Rechte: der Admin findet die Notiz der Person ohne Familie", async ({ page }) => {
    await page.goto(q("Jugendamt"));
    await expect(hitFor(page, hidden!.id).locator("mark")).toHaveText("Jugendamt");
  });

  test("Suchindex in den Einstellungen", async ({ page }) => {
    await page.goto("/admin/settings");
    const panel = page.getByTestId("search-index-admin");
    await expect(panel.getByRole("heading", { name: "Suchindex" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Jetzt abgleichen" })).toBeEnabled();
    await expect(panel).toContainText("Suche nach Bedeutung: eingeschaltet");
  });
});
