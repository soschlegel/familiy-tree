import type { Locator, Page } from "@playwright/test";

import {
  test,
  expect,
  authFile,
  expectNoA11yViolations,
  expectNoHorizontalOverflow,
  httpError,
  waitForHydration,
  waitForTree,
} from "../support/fixtures";
import { L } from "../support/mock";

/**
 * Kontexthilfe im Fenster (components/HelpWindow.tsx): Die Hilfe-Links der
 * App zeigen ihren Abschnitt über der Seite; die Seite dahinter bleibt, wie
 * sie ist. Nur lesend.
 */
test.use({ storageState: authFile("admin") });

const box = (page: Page) => page.getByTestId("help-window");
const title = (page: Page) => box(page).getByRole("heading", { level: 2 }).first();
const closeButton = (page: Page) => box(page).getByRole("button", { name: "Schließen" });

/** Feld „Titel“ im Formular „Eigenen Eintrag anlegen“ der Zeitgeschichte. */
const historyTitle = (page: Page) => page.locator("form", { has: page.getByTestId("history-areas") }).getByRole("textbox", { name: "Titel" });

/** Sichtbarer Text ohne Leerraum-Unterschiede und ohne „(neuer Tab)“ der Verweise. */
const plain = (s: string) => s.replace(/\(neuer Tab\)/g, "").replace(/\s+/g, "");

/** Text des Abschnitts auf der Hilfeseite: ab der Überschrift bis zur nächsten gleicher oder höherer Ebene. */
async function sectionOnPage(page: Page, href: string): Promise<{ title: string; text: string }> {
  const other = await page.context().newPage();
  await other.goto(href);
  const hash = href.split("#")[1] ?? null;
  const result = await other.getByTestId("help-content").evaluate((root, id) => {
    const all = Array.from(root.children);
    if (!id) return { title: document.querySelector("h1")!.textContent!, text: all.map((e) => e.textContent).join("") };
    const start = all.findIndex((e) => e.id === id);
    const level = Number(all[start].tagName[1]);
    const rest = all.slice(start + 1);
    const end = rest.findIndex((e) => /^H[1-6]$/.test(e.tagName) && Number(e.tagName[1]) <= level);
    return { title: all[start].textContent!, text: (end < 0 ? rest : rest.slice(0, end)).map((e) => e.textContent).join("") };
  }, hash);
  await other.close();
  return result;
}

/** Link anklicken; das Fenster zeigt genau den Abschnitt der Hilfeseite, die Adresse bleibt. */
async function expectWindow(page: Page, link: Locator) {
  const href = (await link.getAttribute("href"))!;
  const url = page.url();
  await link.click();
  await expect(box(page).getByTestId("help-content")).toBeVisible();
  const expected = await sectionOnPage(page, href);
  await expect(title(page)).toHaveText(expected.title);
  expect(plain((await box(page).getByTestId("help-content").textContent())!)).toBe(plain(expected.text));
  await expect(box(page).getByTestId("help-window-page")).toHaveAttribute("href", href);
  expect(page.url()).toBe(url);
}

test("Inhalt wie auf der Hilfeseite — von Karte, KI-Zugang, Personenseite, Dubletten und Daten aus", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/map");
  // Die Karte schreibt das Jahr kurz nach dem Laden in die Adresse — erst
  // danach vergleichen, sonst ändert sie sich mitten im Test.
  await expect(page).toHaveURL(/jahr=\d+/);
  await page.getByTestId("map-rules").locator("summary").click();
  await expectWindow(page, page.getByTestId("map-rules").getByTestId("help-link"));
  await closeButton(page).click();
  await expect(box(page)).toHaveCount(0);
  // Aufgeklapptes bleibt aufgeklappt.
  await expect(page.getByTestId("map-rules")).toHaveAttribute("open", "");

  for (const [url, area] of [
    ["/ai-access", null],
    [`/people/${L.founders.A}`, "person-reference"],
    [`/people/${L.duplicates[0][0]}`, "duplicate-banner"],
    ["/research/duplicates", null],
    ["/admin/data", "data-places-link"],
  ] as const) {
    await page.goto(url);
    await waitForHydration(page, '[data-testid="help-link"]');
    await expectWindow(page, (area ? page.getByTestId(area) : page).getByTestId("help-link").first());
  }
});

test("Tastatur: Fokus auf der Überschrift, bleibt im Fenster, kehrt auf jedem Weg zum Link zurück", async ({ page }) => {
  await page.goto("/statistics");
  await waitForHydration(page, '[data-testid="help-link"]');
  const link = page.getByTestId("help-link").first();
  await link.scrollIntoViewIfNeeded();

  await link.focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await expect(page.getByRole("dialog", { name: (await title(page).textContent())! })).toBeVisible();
  // Pfeiltasten rollen das Fenster.
  await page.keyboard.press("PageDown");
  await expect.poll(() => box(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press(i % 5 === 4 ? "Shift+Tab" : "Tab");
    // <body>: Der Fokus liegt gerade in der Browserleiste.
    expect(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest('[data-testid="help-window"]')))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveCount(0);
  await expect(link).toBeFocused();

  await link.click();
  await expect(title(page)).toBeFocused();
  await closeButton(page).click();
  await expect(box(page)).toHaveCount(0);
  await expect(link).toBeFocused();

  await link.click();
  await expect(title(page)).toBeFocused();
  await page.mouse.click(5, 300);
  await expect(box(page)).toHaveCount(0);
  await expect(link).toBeFocused();

  // Markieren, das außerhalb endet, schließt nicht.
  await link.click();
  await expect(title(page)).toBeFocused();
  const t = (await title(page).boundingBox())!;
  await page.mouse.move(t.x + 20, t.y + 10);
  await page.mouse.down();
  await page.mouse.move(5, 300, { steps: 4 });
  await page.mouse.up();
  await expect(box(page)).toBeVisible();
});

test("„Zurück“ bei der ersten Erklärung schließt nur das Fenster; danach und nach „Schließen“ führt der nächste Schritt zur vorigen Seite", async ({ page }) => {
  await page.goto("/people");
  await page.goto("/statistics");
  await waitForHydration(page, '[data-testid="help-link"]');
  const link = page.getByTestId("help-link").first();
  // Rollposition der Seite bleibt.
  await page.evaluate(() => window.scrollTo(0, 40));
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBe(40);

  await link.click();
  await expect(title(page)).toBeFocused();
  await page.goBack();
  await expect(box(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/statistics$/);
  await expect(link).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(y);

  // Schließen und sofort wieder öffnen, dann Zurück.
  await link.click();
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await page.goBack();
  await expect(box(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/statistics$/);

  await link.click();
  await expect(title(page)).toBeFocused();
  await closeButton(page).click();
  await expect(box(page)).toHaveCount(0);
  await expect(link).toBeFocused();
  // history.back() des Fensters läuft nach.
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/statistics$/);
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  await page.goBack();
  await expect(page).toHaveURL(/\/people$/);
});

test("Eingaben im Formular bleiben; Verweise blättern im Fenster, hinaus geht es in einem neuen Tab", async ({ page, context }) => {
  await page.goto("/admin/history");
  await waitForHydration(page, '[data-testid="history-areas-some"]');
  const name = historyTitle(page);
  await name.fill("Noch nicht gespeichert");
  await page.getByTestId("history-areas-some").check();

  await page.getByTestId("history-areas").getByTestId("help-link").click();
  await expect(title(page)).toHaveText("Geltungsbereich");
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveCount(0);
  await expect(name).toHaveValue("Noch nicht gespeichert");
  await expect(page.getByTestId("history-areas-some")).toBeChecked();

  // Weiterblättern: Verweis auf eine andere Hilfestelle.
  await page.getByRole("link", { name: "Wie funktioniert die Zeitgeschichte?" }).click();
  await expect(title(page)).toHaveText("Zeitgeschichte");
  const inner = box(page).getByTestId("help-content").locator('a[href^="/hilfe/"]').first();
  const href = (await inner.getAttribute("href"))!;
  const expected = await sectionOnPage(page, href);
  await inner.click();
  await expect(title(page)).toHaveText(expected.title);
  await expect(title(page)).toBeFocused();
  await expect(box(page).getByTestId("help-window-page")).toHaveAttribute("href", href);
  await box(page).getByTestId("help-window-back").click();
  await expect(title(page)).toHaveText("Zeitgeschichte");
  await expect(box(page).getByTestId("help-window-back")).toHaveCount(0);

  // Kein Weg aus dem Fenster ersetzt die Seite dahinter.
  for (const a of await box(page).locator("a:not([href^='/hilfe/'])").all()) await expect(a).toHaveAttribute("target", "_blank");
  const [tab] = await Promise.all([context.waitForEvent("page"), box(page).getByTestId("help-window-page").click()]);
  await expect(tab).toHaveURL(/\/hilfe\/einstellungen#zeitgeschichte$/);
  await expect(tab.locator("#zeitgeschichte")).toBeInViewport();
  await tab.close();
  await page.goBack();
  await expect(box(page)).toHaveCount(0);
  await expect(name).toHaveValue("Noch nicht gespeichert");
});

/** Hilfe zur Zeitgeschichte in `/admin/history` mit einer Eingabe im Formular dahinter; davor im Verlauf: `/people`. */
async function openHistoryHelp(page: Page) {
  await page.goto("/people");
  await page.goto("/admin/history");
  await waitForHydration(page, '[data-testid="history-areas-some"]');
  await historyTitle(page).fill("Noch nicht gespeichert");
  await page.getByTestId("history-areas-some").check();
  await page.evaluate(() => ((window as { stillHere?: boolean }).stillHere = true));
  await page.getByRole("link", { name: "Wie funktioniert die Zeitgeschichte?" }).click();
  await expect(title(page)).toHaveText("Zeitgeschichte");
}

/** Im Fenster einem Verweis folgen. */
async function follow(page: Page, href: string, heading: string) {
  await box(page).getByTestId("help-content").locator(`a[href="${href}"]`).first().click();
  await expect(title(page)).toHaveText(heading);
  await expect(title(page)).toBeFocused();
}
const toAi = (page: Page) => follow(page, "/hilfe/ki-zugang#zeitgeschichte-ergaenzen-lassen", "Zeitgeschichte ergänzen lassen");
const toHistory = (page: Page) => follow(page, "/hilfe/einstellungen#zeitgeschichte", "Zeitgeschichte");
const toAreas = (page: Page) => follow(page, "/hilfe/einstellungen#geltungsbereich", "Geltungsbereich");

/** Fenster zu; die Seite dahinter wurde weder verlassen noch neu geladen. */
async function expectFormKept(page: Page) {
  await expect(box(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/history$/);
  await expect(historyTitle(page)).toHaveValue("Noch nicht gespeichert");
  await expect(page.getByTestId("history-areas-some")).toBeChecked();
  expect(await page.evaluate(() => (window as { stillHere?: boolean }).stillHere)).toBe(true);
}

/** Kein überzähliger Eintrag: Der nächste Schritt zurück führt zur Seite davor. */
async function expectBackLeavesPage(page: Page) {
  // history.go() des Fensters läuft nach.
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/admin\/history$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/people$/);
  await expect(box(page)).toHaveCount(0);
}

for (const [device, size] of [["Rechner", { width: 1280, height: 800 }], ["Telefon", { width: 390, height: 844 }]] as const) {
  test(`„Zurück“ im Browser geht im Fenster schrittweise zurück, „Vor“ wieder vor (${device})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openHistoryHelp(page);
    const pageScroll = await page.evaluate(() => window.scrollY);
    const back = box(page).getByTestId("help-window-back");

    // Zweimal weiter, zweimal zurück, mit der verlassenen Rollposition.
    await box(page).evaluate((el) => (el.scrollTop = 120));
    const scrolled = await box(page).evaluate((el) => el.scrollTop);
    expect(scrolled).toBeGreaterThan(0);
    // Klick ohne das Rollen, das Playwright davor auslösen kann.
    await box(page).locator('a[href="/hilfe/ki-zugang#zeitgeschichte-ergaenzen-lassen"]').first().evaluate((a: HTMLElement) => a.click());
    await expect(title(page)).toHaveText("Zeitgeschichte ergänzen lassen");
    expect(await box(page).evaluate((el) => el.scrollTop)).toBe(0);
    await toAreas(page);
    await expect(back).toHaveText("← Zurück zu „Zeitgeschichte ergänzen lassen“");
    await page.goBack();
    await expect(title(page)).toHaveText("Zeitgeschichte ergänzen lassen");
    await expect(title(page)).toBeFocused();
    await expect(back).toHaveText("← Zurück zu „Zeitgeschichte“");
    await page.goBack();
    await expect(title(page)).toHaveText("Zeitgeschichte");
    await expect(back).toHaveCount(0);
    expect(await box(page).evaluate((el) => el.scrollTop)).toBe(scrolled);

    // „Vor“ zeigt die nächste Erklärung wieder.
    await page.goForward();
    await expect(title(page)).toHaveText("Zeitgeschichte ergänzen lassen");
    await expect(back).toHaveText("← Zurück zu „Zeitgeschichte“");

    // Insgesamt dreimal weiter (dieselbe Erklärung darf zweimal vorkommen), dann bis zum Schließen.
    await toHistory(page);
    await toAreas(page);
    for (const heading of ["Zeitgeschichte", "Zeitgeschichte ergänzen lassen", "Zeitgeschichte"]) {
      await page.goBack();
      await expect(title(page)).toHaveText(heading);
    }
    await expect(back).toHaveCount(0);
    await page.goBack();
    await expectFormKept(page);
    expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);

    // „Vor“ nach dem Schließen öffnet die Erklärung wieder; „Zurück“ schließt sie.
    await page.goForward();
    await expect(title(page)).toHaveText("Zeitgeschichte");
    await expect(title(page)).toBeFocused();
    await page.goBack();
    await expectFormKept(page);
    await expectBackLeavesPage(page);
  });
}

test("Link „← Zurück zu …“ und „Zurück“ im Browser bleiben im Gleichschritt", async ({ page }) => {
  await openHistoryHelp(page);
  const back = box(page).getByTestId("help-window-back");
  await toAi(page);
  await toHistory(page);
  await toAreas(page);
  await back.click();
  await expect(title(page)).toHaveText("Zeitgeschichte");
  await page.goBack();
  await expect(title(page)).toHaveText("Zeitgeschichte ergänzen lassen");
  await back.click();
  await expect(title(page)).toHaveText("Zeitgeschichte");
  await expect(back).toHaveCount(0);

  // Nach einem Schritt zurück woanders hin: „Vor“ hat nichts mehr, „Zurück“ stimmt.
  await toAreas(page);
  await page.waitForTimeout(300);
  await page.goForward();
  await expect(title(page)).toHaveText("Geltungsbereich");
  await page.goBack();
  await expect(title(page)).toHaveText("Zeitgeschichte");

  // Ohne Pause: weiter, zurück und schließen, bevor der Browser den Schritt gemacht hat.
  await toAi(page);
  await toHistory(page);
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="help-window"]')!;
    (el.querySelector('[data-testid="help-window-back"]') as HTMLElement).click();
    Array.from(el.querySelectorAll("button")).find((b) => b.textContent === "Schließen")!.click();
  });
  await expectFormKept(page);
  await expectBackLeavesPage(page);
});

test("Schließen nach dem Blättern räumt alle Schritte auf — Knopf, Escape, Tipp daneben", async ({ page }) => {
  for (const close of [
    () => closeButton(page).click(),
    () => page.keyboard.press("Escape"),
    () => page.mouse.click(5, 300),
  ]) {
    await openHistoryHelp(page);
    await toAi(page);
    await toAreas(page);
    await close();
    await expectFormKept(page);
    await expect(page.getByRole("link", { name: "Wie funktioniert die Zeitgeschichte?" })).toBeFocused();
    await expectBackLeavesPage(page);
  }
});

test("Neuladen und Seitenwechsel bei offenem Fenster hinterlassen kein totes „Zurück“", async ({ page }) => {
  await openHistoryHelp(page);
  await toAi(page);
  await page.reload();
  await expect(title(page)).toHaveText("Zeitgeschichte ergänzen lassen");
  await expect(box(page).getByTestId("help-window-back")).toHaveText("← Zurück zu „Zeitgeschichte“");
  await page.goBack();
  await expect(title(page)).toHaveText("Zeitgeschichte");
  await toAi(page);
  await page.reload();
  await expect(title(page)).toHaveText("Zeitgeschichte ergänzen lassen");
  await closeButton(page).click();
  await expect(box(page)).toHaveCount(0);
  await expectBackLeavesPage(page);

  // Die App wechselt die Seite, während das Fenster offen ist: Es schließt;
  // „Zurück“ führt zu der Erklärung, die dort offen war.
  await openHistoryHelp(page);
  await toAi(page);
  await page.evaluate(() => (window as unknown as { next: { router: { push: (url: string) => void } } }).next.router.push("/statistics"));
  await expect(page).toHaveURL(/\/statistics$/);
  await expect(box(page)).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/history$/);
  await expect(title(page)).toHaveText("Zeitgeschichte ergänzen lassen");
  await closeButton(page).click();
  await expect(box(page)).toHaveCount(0);
  await expectBackLeavesPage(page);
});

test("Strg-Klick und mittlerer Klick öffnen die Hilfeseite in einem neuen Tab; ohne JavaScript bleibt es ein Link", async ({ page, context, browser }) => {
  await page.goto("/statistics");
  await waitForHydration(page, '[data-testid="help-link"]');
  const link = page.getByTestId("help-link").first();
  for (const options of [{ modifiers: ["ControlOrMeta" as const] }, { button: "middle" as const }]) {
    const [tab] = await Promise.all([context.waitForEvent("page"), link.click(options)]);
    await expect(tab).toHaveURL(/\/hilfe\/statistik$/);
    await tab.close();
    await expect(box(page)).toHaveCount(0);
  }

  const plainContext = await browser.newContext({ storageState: authFile("viewer"), javaScriptEnabled: false });
  const noJs = await plainContext.newPage();
  await noJs.goto("/statistics");
  await noJs.getByTestId("help-link").first().click();
  await expect(noJs).toHaveURL(/\/hilfe\/statistik$/);
  await plainContext.close();
});

test("lädt erst beim Klick; Ladeanzeige, Fehler mit Weg zur Hilfeseite", async ({ page, consoleGuard }) => {
  consoleGuard.allow(httpError(500));
  const requests: string[] = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith("/api/help") || path.startsWith("/hilfe/")) requests.push(path);
  });
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/help/**", async (route) => {
    await gate;
    await route.fulfill({ status: 500, json: { error: "kaputt" } });
  });
  await page.goto("/statistics");
  await waitForHydration(page, '[data-testid="help-link"]');
  await page.waitForLoadState("networkidle");
  expect(requests).toEqual([]);

  await page.getByTestId("help-link").first().click();
  await expect(box(page).getByRole("status")).toHaveText("Die Hilfe wird geladen …");
  await expect(closeButton(page)).toBeFocused();
  release();
  await expect(box(page).getByRole("alert")).toContainText("lässt sich hier gerade nicht laden");
  await expect(box(page).getByTestId("help-window-page")).toHaveAttribute("href", "/hilfe/statistik");
  await expect(box(page)).not.toContainText("kaputt");
});

test("über einem anderen Fenster und im Vollbild des Baums: Escape schließt nur die Hilfe", async ({ page }) => {
  await page.goto(`/people/${L.duplicates[0][0]}`);
  await waitForHydration(page, '[data-testid="help-link"]');
  const merge = page.getByTestId("merge-open");
  await merge.click();
  await page.getByTestId("merge-help-link").click();
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveCount(0);
  await expect(page.getByTestId("merge-dialog")).toBeVisible();
  await expect(page.getByTestId("merge-help-link")).toBeFocused();

  await page.goto("/tree");
  await waitForTree(page);
  await page.getByTestId("tree-fullscreen").click();
  await expect(page).toHaveURL(/vollbild=1/);
  if (!(await page.locator("#tree-legend").isVisible())) await page.getByRole("button", { name: "Legende" }).click();
  await page.getByTestId("legend-favorite").getByTestId("help-link").click();
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/vollbild=1/);
});

test("Telefon und Rechner, hell und dunkel: Größe, Überlauf, Tippflächen, axe", async ({ page }, info) => {
  test.setTimeout(180_000);
  const cases: [string, string, () => Locator][] = [
    ["kurz", `/people/${L.duplicates[0][0]}`, () => page.getByTestId("duplicate-banner").getByTestId("help-link")],
    ["lang", "/research/duplicates", () => page.getByTestId("help-link").first()],
    ["formular", "/admin/history", () => page.getByTestId("history-areas").getByTestId("help-link")],
  ];
  for (const [name, url, link] of cases) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(url);
      await waitForHydration(page, '[data-testid="help-link"]');
      if (name === "formular") {
        await historyTitle(page).fill("Beispiel-Eintrag");
        await page.getByTestId("history-areas-some").check();
      }
      await link().click();
      await expect(title(page)).toBeFocused();
      const b = (await box(page).boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
      expect(await box(page).evaluate((el) => el.scrollWidth - el.clientWidth), `${name} ${width}`).toBeLessThanOrEqual(0);
      await expect(closeButton(page)).toBeInViewport({ ratio: 1 });
      if (width === 390) {
        expect(b.width).toBeGreaterThan(370);
        expect(b.height).toBeGreaterThan(800);
        expect((await closeButton(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect((await box(page).getByTestId("help-window-page").boundingBox())!.height).toBeGreaterThanOrEqual(44);
      } else expect(b.width).toBeLessThanOrEqual(736);
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(300);
        await expectNoHorizontalOverflow(page);
        await expectNoA11yViolations(page);
        await page.screenshot({ path: info.outputPath(`${name}-${width}-${scheme}.png`) });
      }
      await page.emulateMedia({ colorScheme: "light" });
      // Dieselbe Adresse erneut aufrufen gilt als Neuladen: Die Hilfe bliebe offen.
      await closeButton(page).click();
      await expect(box(page)).toHaveCount(0);
      await page.waitForTimeout(300);
    }
  }
});
