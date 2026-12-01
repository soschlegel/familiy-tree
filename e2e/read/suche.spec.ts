import { test, expect, authFile } from "../support/fixtures";
import { mock } from "../support/mock";

/**
 * Suche über die Freitexte (/suche) gegen den Produktions-Build mit dem
 * ECHTEN Modell (multilingual-e5-small): Menüpunkt, leerer Zustand,
 * wörtlicher Treffer mit Hervorhebung und Link, sinngemäßer Treffer ohne
 * gemeinsames Wort, Filter, keine Treffer, Rechte zweier Rollen. Nur lesend.
 *
 * Den Index baut der Server nach dem Start selbst (instrumentation.ts,
 * lib/search/schedule.ts) — die Tests warten darauf, statt ihn anzustoßen.
 */

const sailor = mock.persons.find((p) => p.notes === "Diente als Matrose auf der Ostsee." && p.familyKeys.includes("A"));
const hidden = mock.persons.find((p) => p.notes?.includes("Jugendamt"));

/** Wartet, bis der Index die Anfrage beantwortet (erster Abgleich nach dem Start). */
async function searchUntil(page: import("@playwright/test").Page, url: string, ready: () => Promise<boolean>) {
  await expect
    .poll(
      async () => {
        await page.goto(url);
        return ready();
      },
      { timeout: 120_000, intervals: [1_000, 2_000, 5_000] },
    )
    .toBe(true);
}

test.describe("Suche als Betrachter (Familie A)", () => {
  test.use({ storageState: authFile("viewer") });

  test("Menüpunkt und leerer Zustand", async ({ page }) => {
    await page.goto("/people");
    await page.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("link", { name: "Suche", exact: true }).click();
    await expect(page).toHaveURL(/\/suche$/);
    await expect(page.getByRole("heading", { level: 1, name: "Suche" })).toBeVisible();
    await expect(page.getByTestId("search-empty")).toContainText("Gib ein Wort oder eine Frage ein.");
    await expect(page.getByLabel("Wonach suchst du?")).toBeFocused();
    await expect(page.getByRole("link", { name: "Wie funktioniert die Suche?" })).toHaveAttribute("href", "/hilfe/suche");
  });

  test("wörtlich: Treffer mit Hervorhebung, Link führt zur Person", async ({ page }) => {
    test.skip(!sailor, "Mock-Daten ohne passende Notiz in Familie A");
    await searchUntil(page, "/suche?q=Matrose", async () => (await page.getByTestId("search-hit").count()) > 0);
    const hit = page.getByTestId("search-hit").filter({ has: page.locator(`a[href="/people/${sailor!.id}"]`) });
    await expect(hit).toHaveCount(1);
    await expect(hit.locator("mark")).toHaveText("Matrose");
    await expect(hit).toContainText("Notiz zur Person");
    await hit.locator(`a[href="/people/${sailor!.id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/people/${sailor!.id}$`));
  });

  test("sinngemäß: „Seefahrer“ findet die Notiz über den Matrosen", async ({ page }) => {
    test.skip(!sailor, "Mock-Daten ohne passende Notiz in Familie A");
    const url = `/suche?${new URLSearchParams({ q: "Wer war Seefahrer?" })}`;
    // Wartet, bis auch die Vektoren berechnet sind.
    await searchUntil(page, url, async () => (await page.locator(`[data-testid="search-hit"] a[href="/people/${sailor!.id}"]`).count()) > 0);
    const hit = page.getByTestId("search-hit").filter({ has: page.locator(`a[href="/people/${sailor!.id}"]`) });
    await expect(hit).toContainText("ähnliche Bedeutung");
    await expect(page.getByTestId("search-semantic-note")).toHaveCount(0);
  });

  test("unpassende Anfrage: keine Treffer, Tipps und Link zur Personensuche", async ({ page }) => {
    await page.goto(`/suche?${new URLSearchParams({ q: "Quantencomputer Raumstation" })}`);
    await expect(page.getByTestId("search-count")).toHaveText("Keine Treffer");
    await expect(page.getByText("Nichts gefunden.")).toBeVisible();
    await expect(page.getByRole("link", { name: "„Quantencomputer Raumstation“ unter Personen suchen" })).toHaveAttribute(
      "href",
      "/people?q=Quantencomputer+Raumstation",
    );
  });

  test("Filter „Quellen“: Abschrift einer Quelle, Link zur Quelle", async ({ page }) => {
    await searchUntil(page, "/suche?q=Inschrift&art=quellen", async () => (await page.getByTestId("search-hit").count()) > 0);
    const hits = page.getByTestId("search-hit");
    await expect(hits.first()).toContainText("Quelle: Abschrift/Notiz");
    await expect(hits.first().locator("a").first()).toHaveAttribute("href", /^\/sources\//);
    await expect(page.getByLabel("Wo")).toHaveValue("quellen");
  });

  test("Rechte: Notiz einer Person ohne Familie bleibt verborgen", async ({ page }) => {
    test.skip(!hidden, "Mock-Daten ohne Person ohne Familie");
    // Erst sicherstellen, dass der Index steht (ein sichtbarer Treffer kommt) …
    await searchUntil(page, "/suche?q=Kirchenbuch", async () => (await page.getByTestId("search-hit").count()) > 0);
    // … dann: das Wort aus der verborgenen Notiz findet nichts.
    await page.goto("/suche?q=Jugendamt");
    await expect(page.getByTestId("search-count")).toHaveText("Keine Treffer");
    await expect(page.locator(`a[href="/people/${hidden!.id}"]`)).toHaveCount(0);
  });
});

test.describe("Suche als Admin", () => {
  test.use({ storageState: authFile("admin") });

  test("Rechte: der Admin findet die Notiz der Person ohne Familie", async ({ page }) => {
    test.skip(!hidden, "Mock-Daten ohne Person ohne Familie");
    await searchUntil(page, "/suche?q=Jugendamt", async () => (await page.locator(`a[href="/people/${hidden!.id}"]`).count()) > 0);
    await expect(page.getByTestId("search-hit").first().locator("mark")).toHaveText("Jugendamt");
  });

  test("Suchindex in den Einstellungen", async ({ page }) => {
    await page.goto("/admin/settings");
    const panel = page.getByTestId("search-index-admin");
    await expect(panel.getByRole("heading", { name: "Suchindex" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Jetzt abgleichen" })).toBeVisible();
    await expect(panel).toContainText("Suche nach Bedeutung: eingeschaltet");
  });
});
