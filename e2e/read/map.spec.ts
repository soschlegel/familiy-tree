import {
  test,
  expect,
  authFile,
  expectNoA11yViolations,
  expectNoHorizontalOverflow,
  waitForHydration,
  waitForTree,
  openPhoneTools,
} from "../support/fixtures";
import { apiAs } from "../support/api";
import { L, fullName, mock, person, visibleFor } from "../support/mock";

/**
 * Karte „Wurzeln nach Jahr“ (docs/fachlich/karte-und-orte.md). Nur lesend; die
 * Ortszuordnung kommt aus dem Mock-Seed (automatisch aus dem Ortsverzeichnis).
 */

type MapApi = {
  mode: string;
  person: { id: string } | null;
  selected: number;
  payload: { persons: { id: string; n: string }[]; places: { label: string }[]; undated: number; yearMin: number; yearMax: number };
};

test.describe("Karte als Bearbeiter", () => {
  test.use({ storageState: authFile("editor") });

  test("zeigt seine Vorfahren mit Linien, Jahr wechselt ohne Neuladen", async ({ page }) => {
    await page.goto("/map");
    await expect(page.getByRole("heading", { level: 1, name: "Wurzeln nach Jahr" })).toBeVisible();
    await expect(page.getByTestId("reference-chip")).toHaveAttribute("data-source", "self");
    await expect(page.getByTestId("reference-chip-name")).toHaveText(fullName(L.selfEditor));
    await expect(page.getByTestId("map-mode-ancestors")).toHaveAttribute("aria-current", "true");
    await expect(page.getByTestId("map-countries").locator("path").first()).toBeAttached();
    await expect(page.getByTestId("map-circle").first()).toBeAttached();
    await expect(page.getByTestId("map-borders-note")).toHaveText("heutige Grenzen");
    await expect(page.getByTestId("map-attribution")).toContainText("GeoNames");
    // Legende: Linien mit Kurzzeichen, gesperrte Großeltern „nicht erfasst“.
    const legend = page.getByTestId("map-legend");
    await expect(legend.locator('[data-line="FF"]')).toContainText("VV");
    await expect(legend.locator('[data-line="MM"]')).toContainText("nicht erfasst");

    // Jahr per Tastatur am Regler; kein Neuladen (Marker bleibt erhalten).
    await page.evaluate(() => ((window as unknown as { __marker: number }).__marker = 1));
    const slider = page.getByTestId("map-year-slider");
    const year = Number(await page.getByTestId("map-year").textContent());
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("map-year")).toHaveText(String(year + 1));
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("map-year")).toHaveText(String(year - 1));
    expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1);
    await expect(page).toHaveURL(new RegExp(`jahr=${year - 1}`));

    // Abspielen und Anhalten.
    await page.getByTestId("map-play").click();
    await expect(page.getByTestId("map-play")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("map-year")).not.toHaveText(String(year - 1));
    await page.getByTestId("map-play").click();
    await expect(page.getByTestId("map-play")).toHaveAttribute("aria-pressed", "false");
  });

  test("Zeitreise: Regler per Tastatur und Eingabe, Jahr in der Adresse, Liste „Wer lebte“, In diesem Jahr", async ({ page }) => {
    await page.goto("/map?mode=alle&jahr=1900");
    await expect(page.getByTestId("map-year")).toHaveText("1900");
    const panel = page.getByTestId("map-panel");
    await expect(panel.getByRole("heading")).toHaveText("Wer lebte 1900?");
    const count1900 = await page.getByTestId("map-panel-count").textContent();
    // Liste und Zahl über der Karte stimmen überein.
    const alive = Number((await page.getByTestId("map-counts").textContent())!.match(/^\s*(\d+)/)![1]);
    expect(count1900).toContain(`${alive} ${alive === 1 ? "Person lebte" : "Personen lebten"} 1900`);
    await expect(page.getByTestId("map-lived-row")).toHaveCount(Math.min(alive, 100));
    await expect(page.getByTestId("map-lived-age").first()).toHaveText(/Jahre?$|unbekannt$/);

    // Bild-ab: zehn Jahre zurück; Ende: letztes Jahr.
    const slider = page.getByTestId("map-year-slider");
    await slider.focus();
    await page.keyboard.press("PageDown");
    await expect(page.getByTestId("map-year")).toHaveText("1890");
    await expect(page).toHaveURL(/jahr=1890/);
    await expect(panel.getByRole("heading")).toHaveText("Wer lebte 1890?");
    expect(await page.getByTestId("map-panel-count").textContent()).not.toBe(count1900);

    // Schritt-Knöpfe.
    await page.getByTestId("map-step-plus10").click();
    await page.getByTestId("map-step-plus1").click();
    await expect(page.getByTestId("map-year")).toHaveText("1901");
    await page.getByTestId("map-step-minus1").click();
    await expect(page.getByTestId("map-year")).toHaveText("1900");

    // Direkte Eingabe; außerhalb der Spanne wird begrenzt.
    const input = page.getByTestId("map-year-input");
    await input.fill("1875");
    await input.press("Enter");
    await expect(page.getByTestId("map-year")).toHaveText("1875");
    await expect(page).toHaveURL(/jahr=1875/);
    await input.fill("99999");
    await input.press("Enter");
    const max = await slider.getAttribute("max");
    await expect(page.getByTestId("map-year")).toHaveText(max!);

    // Geteilte Adresse öffnet dasselbe Jahr.
    await page.goto("/map?mode=alle&jahr=1875");
    await expect(page.getByTestId("map-year")).toHaveText("1875");

    // In diesem Jahr: Zahl, aufklappbare Namen mit Links.
    const events = page.getByTestId("map-year-events");
    await expect(page.getByTestId("map-year-events-summary")).toHaveText(/\d+ Geburte?n? · \d+ Hochzeite?n? · \d+ Todesf(a|ä)ll(e)?/);
    await events.locator("summary").click();
    await expect(page.getByTestId("map-year-births")).toBeVisible();

    // Sortieren nach Alter: ältester zuerst.
    await page.getByTestId("map-lived-sort").selectOption("age");
    const ages = await page.getByTestId("map-lived-age").allTextContents();
    const nums = ages.map((a) => Number(a.match(/(\d+)/)?.[1] ?? -1)).filter((n) => n >= 0);
    expect(nums.length).toBeGreaterThan(1);
    expect(nums).toEqual([...nums].sort((a, b) => b - a));

    // Kreis wählen filtert die Liste, „Alle Orte zeigen“ hebt es auf.
    const circle = page.getByTestId("map-circle").first();
    const n = Number(await circle.getAttribute("data-count"));
    await circle.click();
    await expect(page.getByTestId("map-lived-row")).toHaveCount(Math.min(n, 100));
    await page.getByTestId("map-panel-all").click();
    await expect(panel.getByRole("heading")).toHaveText("Wer lebte 1875?");
  });

  test("Abspielen: Pause und Weiter; auch bei „Bewegung reduzieren“ auf Knopfdruck", async ({ page, browser }) => {
    await page.goto("/map?mode=alle&jahr=1900");
    const play = page.getByTestId("map-play");
    await expect(play).toHaveText(/Abspielen/);
    await play.click();
    await expect(play).toHaveAttribute("aria-pressed", "true");
    await expect(play).toHaveText(/Pause/);
    await expect(page.getByTestId("map-year")).not.toHaveText("1900");
    await play.click();
    await expect(play).toHaveAttribute("aria-pressed", "false");
    await expect(play).toHaveText(/Weiter/);
    const paused = await page.getByTestId("map-year").textContent();
    await expect(page).toHaveURL(new RegExp(`jahr=${paused}`));

    const ctx = await browser.newContext({ storageState: authFile("editor"), reducedMotion: "reduce" });
    const calm = await ctx.newPage();
    await calm.goto("/map?mode=alle&jahr=1900");
    // Der Knopf ist da, aber nichts läuft von selbst an.
    const calmPlay = calm.getByTestId("map-play");
    await expect(calmPlay).toHaveAttribute("aria-pressed", "false");
    await calm.getByTestId("map-step-plus10").click();
    await expect(calm.getByTestId("map-year")).toHaveText("1910");
    await calmPlay.click();
    await expect(calmPlay).toHaveText(/Pause/);
    await expect(calm.getByTestId("map-year")).not.toHaveText("1910");
    await ctx.close();
  });

  test("Kreis anklicken zeigt die Personen mit Link, Ortsliste als Alternative", async ({ page }) => {
    await page.goto("/map");
    const circle = page.getByTestId("map-circle").last();
    await expect(circle).toBeAttached();
    const place = await circle.getAttribute("data-place");
    const count = Number(await circle.getAttribute("data-count"));
    await circle.click();
    await expect(page.getByTestId("map-panel").getByRole("heading")).toHaveText(place!);
    const links = page.getByTestId("map-panel-list").getByRole("link");
    await expect(links).toHaveCount(count);
    const href = await links.first().getAttribute("href");
    expect(href).toMatch(/^\/people\//);

    // Dieselben Orte in der Liste; Knopf wählt den Ort.
    const rows = page.getByTestId("map-place-row");
    expect(await rows.count()).toBe(await page.getByTestId("map-circle").count());
    await rows.first().getByRole("button").click();
    await expect(page.getByTestId("map-panel").getByRole("heading")).toBeFocused();
  });

  test("Ausschnitte, Zoom-Knöpfe und Barrierefreiheit", async ({ page }) => {
    await page.goto("/map");
    await expect(page.getByTestId("map-circle").first()).toBeAttached();
    const svg = page.getByTestId("map-svg");
    const before = await svg.getAttribute("viewBox");
    await page.getByTestId("map-view-world").click();
    await expect(page.getByTestId("map-view-world")).toHaveAttribute("aria-pressed", "true");
    const world = await svg.getAttribute("viewBox");
    expect(world).not.toBe(before);
    await page.getByRole("button", { name: "Hineinzoomen" }).click();
    expect(await svg.getAttribute("viewBox")).not.toBe(world);
    await page.getByTestId("map-view-europe").click();
    await expect(page.getByTestId("map-view-europe")).toHaveAttribute("aria-pressed", "true");
    await expectNoA11yViolations(page);
  });

  test("Daten: nur sichtbare Personen, gesperrte Ausgangsperson wird ignoriert", async () => {
    const api = await apiAs("editor");
    const visible = new Set(visibleFor(["A", "B"]).map((p) => p.id));
    for (const mode of ["ancestors", "all"]) {
      const res = await api.get(`/api/map?mode=${mode}`);
      expect(res.ok()).toBe(true);
      const view = (await res.json()) as MapApi;
      expect(view.payload.persons.length).toBeGreaterThan(0);
      for (const p of view.payload.persons) expect(visible.has(p.id), p.id).toBe(true);
      if (mode === "all") expect(view.selected).toBe(visible.size);
    }
    const dOnly = mock.persons.find((p) => p.familyKeys.length === 1 && p.familyKeys[0] === "D")!;
    const view = (await (await api.get(`/api/map?person=${dOnly.id}`)).json()) as MapApi;
    expect(view.person?.id).toBe(L.selfEditor);
    expect(JSON.stringify(view)).not.toContain(dOnly.givenName + " " + (dOnly.familyName ?? ""));
    await api.dispose();
  });

  test("„Andere Person …“ wechselt die Bezugsperson — auch für den Baum", async ({ page }) => {
    const target = person(L.founders.A);
    await page.goto("/map");
    await waitForHydration(page, '[data-testid="reference-choose"]');
    await page.getByTestId("reference-choose").click();
    await page.getByTestId("reference-choose-input").fill(`${target.givenName} ${target.familyName}`);
    await page.locator(`[data-testid="reference-choose-hit"][data-person-id="${L.founders.A}"]`).click();
    await expect(page.getByTestId("reference-chip-name")).toHaveText(fullName(L.founders.A));
    await expect(page.getByTestId("reference-chip")).toHaveAttribute("data-source", "cookie");
    // Keine eigene Ausgangsperson mehr in der Adresse — die Wahl ist gemerkt.
    expect(new URL(page.url()).searchParams.get("person")).toBeNull();
    await page.getByTestId("map-mode-all").click();
    await expect(page.getByTestId("map-mode-all")).toHaveAttribute("aria-current", "true");
    await expect(page).toHaveURL(/mode=alle/);
    await expect(page.getByTestId("reference-chip-name")).toHaveText(fullName(L.founders.A));

    // Der Baum öffnet bei ihr, der Fortschritt zählt von ihr aus.
    await page.goto("/tree");
    await waitForTree(page);
    await expect(page.getByTestId("family-tree")).toHaveAttribute("data-focus-id", L.founders.A);
    await expect(page.getByTestId("reference-chip-name")).toHaveText(fullName(L.founders.A));
    await page.goto("/progress");
    await expect(page.getByTestId("reference-chip-name")).toHaveText(fullName(L.founders.A));

    // „zurück zu mir“ setzt überall zurück.
    await page.getByTestId("reference-chip-reset").click();
    await expect(page.getByTestId("reference-chip")).toHaveAttribute("data-source", "self");
    await page.goto("/map");
    await expect(page.getByTestId("reference-chip-name")).toHaveText(fullName(L.selfEditor));
  });

  test("alte Lesezeichen mit ?person=: einmalige Ansicht, Bezugsperson bleibt", async ({ page }) => {
    await page.goto(`/map?person=${L.founders.A}&mode=vorfahren`);
    const oneOff = page.getByTestId("reference-oneoff");
    await expect(oneOff).toContainText("Nur hier:");
    await expect(page.getByTestId("reference-oneoff-name")).toHaveText(fullName(L.founders.A));
    // Die Betriebsart behält die einmalige Person.
    await expect(page.getByTestId("map-mode-all")).toHaveAttribute("href", `/map?person=${L.founders.A}&mode=alle`);
    await waitForHydration(page, '[data-testid="reference-oneoff-back"]');
    await page.getByTestId("reference-oneoff-back").click();
    await expect(page.getByTestId("reference-chip-name")).toHaveText(fullName(L.selfEditor));
    await expect(page.getByTestId("reference-oneoff")).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("person")).toBeNull();
  });
});

test.describe("Karte: Startausschnitt", () => {
  test.use({ storageState: authFile("admin") });

  test("öffnet auf der Hauptregion, „Orte“ zeigt alles; das Jahr ändert den Ausschnitt nicht", async ({ page }) => {
    await page.goto("/map?mode=alle");
    await expect(page.getByTestId("map-circle").first()).toBeAttached();
    const svg = page.getByTestId("map-svg");
    const width = async () => Number((await svg.getAttribute("viewBox"))!.split(" ")[2]);
    for (const v of ["data", "europe", "world"]) {
      await expect(page.getByTestId(`map-view-${v}`)).toHaveAttribute("aria-pressed", "false");
    }
    // Mindestens vier von fünf Personen auf der Karte sind im Bild.
    const share = await page.evaluate(() => {
      const frame = document.querySelector('[data-testid="map-svg"]')!.getBoundingClientRect();
      let all = 0;
      let seen = 0;
      for (const c of document.querySelectorAll<SVGGElement>('[data-testid="map-circle"]')) {
        const n = Number(c.dataset.count);
        const r = c.getBoundingClientRect();
        const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
        all += n;
        if (x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom) seen += n;
      }
      return seen / all;
    });
    expect(share).toBeGreaterThanOrEqual(0.8);

    const start = await svg.getAttribute("viewBox");
    await waitForHydration(page, '[data-testid="map-step-minus10"]');
    const year = Number(await page.getByTestId("map-year").textContent());
    await page.getByTestId("map-step-minus10").click();
    await expect(page.getByTestId("map-year")).toHaveText(String(year - 10));
    expect(await svg.getAttribute("viewBox")).toBe(start);

    const before = await width();
    await page.getByTestId("map-view-data").click();
    await expect(page.getByTestId("map-view-data")).toHaveAttribute("aria-pressed", "true");
    expect(await width()).toBeGreaterThan(before * 1.5);
  });
});

test.describe("Karte: weitere Rollen", () => {
  for (const role of ["admin", "editor", "viewer"] as const) {
    test(`Rechenzeit in der Fußzeile als ${role}: ${role === "admin" ? "sichtbar" : "nicht vorhanden"}`, async ({ loginAs }) => {
      const { page } = await loginAs(role);
      for (const url of ["/map?mode=alle", `/map?person=${L.founders.A}&mode=lebensweg`]) {
        await page.goto(url);
        const foot = page.getByTestId("map-attribution");
        await expect(foot).toContainText("GeoNames");
        if (role === "admin") await expect(foot).toContainText(/ · berechnet in \d+ ms$/);
        else await expect(foot).not.toContainText("berechnet");
      }
    });
  }

  test("Betrachter ohne eigene Person: alle sichtbaren, ohne Linien", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: authFile("viewer") });
    const page = await ctx.newPage();
    await page.goto("/map");
    await expect(page.getByTestId("map-mode-all")).toHaveAttribute("aria-current", "true");
    await expect(page.getByTestId("map-legend").locator("[data-line]")).toHaveCount(0);
    await expect(page.getByTestId("map-admin-hint")).toHaveCount(0);
    await ctx.close();
  });

  test("ohne Familie: keine Personen, keine Zahlen", async () => {
    const api = await apiAs("nofamily");
    const view = (await (await api.get("/api/map?mode=all")).json()) as MapApi;
    expect(view.selected).toBe(0);
    expect(view.payload.persons).toEqual([]);
    expect(view.payload.undated).toBe(0);
    await api.dispose();
  });

  test("Ortszuordnung nur für Admins", async () => {
    const editor = await apiAs("editor");
    expect((await editor.get("/api/places")).status()).toBe(403);
    expect((await editor.get("/api/places/search?q=Kiel")).status()).toBe(403);
    expect((await editor.post("/api/places/auto")).status()).toBe(403);
    expect((await editor.put("/api/places", { data: { action: "reset", text: "Kiel" } })).status()).toBe(403);
    await editor.dispose();
    const admin = await apiAs("admin");
    const list = await (await admin.get("/api/places?q=breslau")).json();
    expect(list.rows[0]).toMatchObject({ text: "Breslau, Schlesien, Preußen", status: "auto" });
    expect(list.rows[0].assignment.label).toBe("Wrocław (Breslau), Polen");
    await admin.dispose();
  });
});

test.describe("Karte auf dem Telefon", () => {
  test.use({ storageState: authFile("editor"), viewport: { width: 390, height: 844 }, hasTouch: true });

  test("beim Öffnen ist die Karte im Bild, die Auswahl eingeklappt", async ({ page }) => {
    for (const [url, map] of [
      ["/map", "map-svg"],
      ["/map?mode=lebensweg", "lifepath-svg"],
    ] as const) {
      await page.goto(url);
      const box = (await page.getByTestId(map).boundingBox())!;
      expect(box.y, `${url}: Oberkante der Karte`).toBeLessThan(844 / 2);
      expect(Math.min(box.y + box.height, 844) - box.y, `${url}: sichtbare Höhe`).toBeGreaterThan(844 * 0.45);
    }
    // Die Zeile nennt Auswahl und Bezugsperson; aufgeklappt lässt sich wechseln.
    await page.goto("/map");
    const toggle = page.getByTestId("map-controls-toggle");
    await expect(toggle).toHaveText(`Vorfahren · Bezugsperson: ${fullName(L.selfEditor)}`);
    await expect(page.getByTestId("map-mode-all")).toBeHidden();
    await openPhoneTools(page, "map-controls-toggle");
    await expectNoHorizontalOverflow(page);
    await expectNoA11yViolations(page);
    await page.getByTestId("map-mode-all").tap();
    // Nach der Wahl klappt sie wieder zu.
    await expect(toggle).toHaveText(/^Alle sichtbaren Personen/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  test("Vorfahren ohne Bezugsperson: die Auswahl steht offen", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: authFile("viewer"), viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto("/map?mode=vorfahren");
    await expect(page.getByTestId("map-empty")).toBeVisible();
    await expect(page.getByTestId("reference-choose")).toBeVisible();
    await ctx.close();
  });

  test("kein waagerechtes Scrollen, Kreis antippen", async ({ page }) => {
    await page.goto("/map");
    await expect(page.getByTestId("map-circle").first()).toBeAttached();
    await expectNoHorizontalOverflow(page);
    await page.getByTestId("map-circle").last().tap();
    await expect(page.getByTestId("map-panel-list").getByRole("link").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("Zeitreise: Regler und Knöpfe groß genug, Liste ohne waagerechtes Scrollen", async ({ page }) => {
    await page.goto("/map?mode=alle&jahr=1900");
    await expect(page.getByTestId("map-lived-row").first()).toBeVisible();
    await expect(page.getByTestId("map-step-plus1")).toBeHidden();
    await openPhoneTools(page, "map-tools-toggle");
    await expectNoHorizontalOverflow(page);
    for (const id of ["map-year-slider", "map-step-minus10", "map-step-minus1", "map-step-plus1", "map-step-plus10", "map-play", "map-year-input"]) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, id).not.toBeNull();
      expect(box!.height, id).toBeGreaterThanOrEqual(44);
      if (id.startsWith("map-step")) expect(box!.width, id).toBeGreaterThanOrEqual(44);
    }
    await page.getByTestId("map-step-plus10").tap();
    await expect(page.getByTestId("map-year")).toHaveText("1910");
    await page.getByTestId("map-year-events").locator("summary").tap();
    await expectNoHorizontalOverflow(page);
  });
});
