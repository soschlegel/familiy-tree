import type { Page } from "@playwright/test";

import {
  test,
  expect,
  authFile,
  expectNoA11yViolations,
  expectNoHorizontalOverflow,
  openPhoneTools,
  waitForHydration,
} from "../support/fixtures";
import { L } from "../support/mock";

/**
 * Karte im Vollbild, Abspielen und Jahr auf der Karte (components/MapExplorer.tsx,
 * components/LifePathMap.tsx, components/useTreeFullscreen.ts). Nur lesend.
 * Zeiten werden gemessen und nur nach unten bzw. gegeneinander geprüft —
 * unter Last darf das Abspielen langsamer sein, nie schneller.
 */

const shell = (page: Page) => page.getByTestId("map-explorer");
const button = (page: Page) => page.getByTestId("map-fullscreen");
const play = (page: Page) => page.getByTestId("map-play");
const yearOf = async (page: Page) => Number(await page.getByTestId("map-year").textContent());

async function open(page: Page, query = "mode=alle&jahr=1900") {
  await page.goto(`/map?${query}`);
  await waitForHydration(page, '[data-testid="map-fullscreen"]');
}

async function expectFills(page: Page, testId: string) {
  const view = page.viewportSize()!;
  await expect(async () => {
    const box = (await page.getByTestId(testId).boundingBox())!;
    expect(box.x).toBe(0);
    expect(box.y).toBe(0);
    expect(box.width).toBe(view.width);
    expect(box.height).toBe(view.height);
  }).toPass();
}

/** Abstände (ms) zwischen den nächsten `n` + 1 Jahreswechseln. */
function yearGaps(page: Page, n: number) {
  return page.evaluate(
    (count) =>
      new Promise<number[]>((resolve) => {
        const at: number[] = [];
        const mo = new MutationObserver(() => {
          at.push(performance.now());
          if (at.length <= count) return;
          mo.disconnect();
          resolve(at.slice(1).map((t, i) => t - at[i]));
        });
        mo.observe(document.querySelector('[data-testid="map-year"]')!, { characterData: true, childList: true, subtree: true });
      }),
    n,
  );
}

test.describe("Karte im Vollbild", () => {
  test.use({ storageState: authFile("editor"), viewport: { width: 1440, height: 900 } });

  test("an und aus: Knopf, Escape, Adresse, Verlauf; das Jahr bleibt", async ({ page }) => {
    await page.goto("/statistics");
    await open(page);
    await expect(button(page)).toHaveAccessibleName("Vollbild");

    // Per Tastatur einschalten; der Fokus bleibt auf dem Knopf.
    await button(page).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/[?&]vollbild=1/);
    await expect(shell(page)).toHaveAttribute("data-fullscreen", "true");
    await expect(button(page)).toHaveAccessibleName("Vollbild beenden");
    await expect(button(page)).toHaveAttribute("aria-pressed", "true");
    await expect(button(page)).toBeFocused();
    await expectFills(page, "map-explorer");

    // Erreichbar: Zeitstrahl, Abspielen, Ausschnitte, Zoom, Jahr; der Rest der Seite ruht.
    for (const id of ["map-year-slider", "map-play", "map-view-world", "map-year-overlay"]) {
      await expect(page.getByTestId(id), id).toBeInViewport({ ratio: 1 });
    }
    await expect(page.getByRole("button", { name: "Hineinzoomen" })).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("map-counts")).toBeHidden();
    await expect(page.getByTestId("map-panel")).toBeHidden();
    expect(await page.locator("header").first().evaluate((el) => el.closest("[inert]") !== null)).toBe(true);

    // Jahr im Vollbild wechseln; Escape beendet, das neue Jahr steht in der Adresse.
    await page.getByTestId("map-year-slider").focus();
    await page.keyboard.press("PageDown");
    await expect(page).toHaveURL(/jahr=1890/);
    await expect(page.getByTestId("map-announce")).toHaveText(/^1890: \d+ Personen? lebten?$/);
    await page.keyboard.press("Escape");
    await expect(shell(page)).not.toHaveAttribute("data-fullscreen", "true");
    await expect(page).not.toHaveURL(/vollbild=/);
    await expect(page).toHaveURL(/jahr=1890/);
    await expect(page.getByTestId("map-year")).toHaveText("1890");
    await expect(page.getByTestId("map-counts")).toBeVisible();

    // Kein überzähliger Verlaufseintrag: ein Schritt zurück verlässt die Karte.
    await page.goBack();
    await expect(page).toHaveURL(/\/statistics/);
  });

  test("Zurück beendet das Vollbild; geteilte Adresse öffnet darin", async ({ page }) => {
    await open(page);
    await button(page).click();
    await expect(shell(page)).toHaveAttribute("data-fullscreen", "true");
    await page.goBack();
    await expect(shell(page)).not.toHaveAttribute("data-fullscreen", "true");
    await expect(page).toHaveURL(/\/map\?/);

    await open(page, "mode=alle&jahr=1900&vollbild=1");
    await expect(shell(page)).toHaveAttribute("data-fullscreen", "true");
    await button(page).click();
    await expect(shell(page)).not.toHaveAttribute("data-fullscreen", "true");
    await expect(page).toHaveURL(/mode=alle&jahr=1900$/);
  });

  test("Liste: zunächst zu, Kreis und Knopf öffnen sie; Ausschnitt nach dem Umschalten unverändert", async ({ page }) => {
    await open(page);
    // Selbst gewählter Ausschnitt: an und aus stellt ihn wieder her.
    await page.getByRole("button", { name: "Hineinzoomen" }).click();
    const svg = page.getByTestId("map-svg");
    const before = (await svg.getAttribute("viewBox"))!.split(" ").map(Number);
    await button(page).click();
    await expectFills(page, "map-explorer");
    await button(page).click();
    await expect(async () => {
      const after = (await svg.getAttribute("viewBox"))!.split(" ").map(Number);
      after.forEach((v, i) => expect(Math.abs(v - before[i])).toBeLessThan(0.2));
    }).toPass();

    await button(page).click();
    const panel = page.getByTestId("map-panel");
    const toggle = page.getByTestId("map-list-toggle");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("heading")).toHaveText("Wer lebte 1900?");
    await page.getByTestId("map-list-close").click();
    await expect(panel).toBeHidden();
    await expect(svg).toBeFocused();

    await page.getByTestId("map-view-data").click();
    const circle = page.getByTestId("map-circle").last();
    const place = await circle.getAttribute("data-place");
    await circle.click();
    await expect(panel.getByRole("heading")).toHaveText(place!);
    await expect(panel.getByRole("heading")).toBeFocused();
    // Hilfe über dem Vollbild: Escape schließt nur das Hilfefenster.
    await panel.getByTestId("help-link").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(shell(page)).toHaveAttribute("data-fullscreen", "true");
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`Barrierefreiheit im Vollbild (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await open(page, "mode=alle&jahr=1900&vollbild=1");
      await page.getByTestId("map-list-toggle").click();
      await expectNoA11yViolations(page);
    });
  }

  test("Lebensweg: Vollbild mit Liste der Stationen, ohne Abspielen und Jahr", async ({ page }) => {
    await open(page, `person=${L.founders.A}&mode=lebensweg`);
    await expect(play(page)).toHaveCount(0);
    await expect(page.getByTestId("map-year-overlay")).toHaveCount(0);
    await button(page).click();
    await expect(page).toHaveURL(/vollbild=1/);
    await expectFills(page, "lifepath");
    await expect(page.getByTestId("lifepath-list")).toBeHidden();
    await page.getByTestId("lifepath-point").first().locator("rect").click();
    await expect(page.locator('[data-testid="lifepath-station"][data-active="true"]')).toBeInViewport();
    await page.getByTestId("lifepath-list-toggle").click();
    await expect(page.getByTestId("lifepath-list")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("lifepath")).not.toHaveAttribute("data-fullscreen", "true");
    await expect(page.getByTestId("lifepath-list")).toBeVisible();
  });
});

test.describe("Karte: Abspielen", () => {
  test.use({ storageState: authFile("editor") });

  test("hält am letzten Jahr, beginnt von dort vorn; Ansage erst beim Anhalten", async ({ page }) => {
    await open(page);
    const slider = page.getByTestId("map-year-slider");
    const [min, max] = [Number(await slider.getAttribute("min")), Number(await slider.getAttribute("max"))];
    await open(page, `mode=alle&jahr=${max - 3}`);
    const overlay = page.getByTestId("map-year-overlay");
    const announce = page.getByTestId("map-announce");
    await expect(overlay).toHaveText(String(max - 3));
    await page.getByTestId("map-speed").selectOption({ label: "schnell" });
    await play(page).click();
    await expect(play(page)).toHaveAttribute("aria-pressed", "false");
    await expect(play(page)).toHaveText(/Abspielen/);
    await expect(overlay).toHaveText(String(max));
    await expect(announce).toHaveText(new RegExp(`^${max}: `));
    await expect(page).toHaveURL(new RegExp(`jahr=${max}`));

    // Am Ende gestartet: von vorn, ohne Ansage im Lauf.
    await play(page).click();
    await expect(play(page)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => yearOf(page)).toBeLessThan(max);
    expect(await yearOf(page)).toBeGreaterThanOrEqual(min);
    await expect(announce).toHaveText("");
    await expect(page.getByTestId("map-counts")).toHaveAttribute("aria-live", "off");
    await play(page).click();
    const stopped = await yearOf(page);
    await expect(overlay).toHaveText(String(stopped));
    await expect(announce).toHaveText(new RegExp(`^${stopped}: `));
  });

  test("Tempo: langsam höchstens ein Jahr je Sekunde, schnell deutlich flotter; keine Anfragen, kein Verlauf je Jahr", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("map-countries").locator("path").first()).toBeAttached();
    await page.getByTestId("map-speed").selectOption({ label: "langsam" });
    const history = await page.evaluate(() => window.history.length);
    const requests: string[] = [];
    page.on("request", (r) => {
      if (/\/api\/map|\/map\?/.test(r.url())) requests.push(r.url());
    });
    await play(page).click();
    const slow = await yearGaps(page, 2);
    for (const gap of slow) expect(gap).toBeGreaterThan(900);
    await page.getByTestId("map-speed").selectOption({ label: "schnell" });
    const fast = await yearGaps(page, 5);
    expect(Math.min(...fast)).toBeGreaterThan(150);
    expect(Math.min(...fast)).toBeLessThan(Math.min(...slow) / 2);
    await expect(play(page)).toHaveAttribute("aria-pressed", "true");
    expect(requests).toEqual([]);
    expect(await page.evaluate(() => window.history.length)).toBe(history);
    await expect(page).toHaveURL(/jahr=1900/);
  });

  test("Regler, Eingabe und Hintergrund-Tab halten an", async ({ page }) => {
    await open(page);
    const running = async () => {
      const from = await yearOf(page);
      await play(page).click();
      await expect(play(page)).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => yearOf(page)).not.toBe(from);
    };

    // Ziehen am Regler (Maus).
    await running();
    const box = (await page.getByTestId("map-year-slider").boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect(play(page)).toHaveAttribute("aria-pressed", "false");

    // Jahr eintippen: hält schon beim Tippen an, die Eingabe geht nicht verloren.
    await running();
    const input = page.getByTestId("map-year-input");
    await input.fill("1875");
    await expect(play(page)).toHaveAttribute("aria-pressed", "false");
    await expect(input).toHaveValue("1875");
    await input.press("Enter");
    await expect(page.getByTestId("map-year")).toHaveText("1875");

    // Tab im Hintergrund.
    await running();
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(play(page)).toHaveAttribute("aria-pressed", "false");
    await expect(play(page)).toHaveText(/Weiter/);
  });

  test("„Bewegung reduzieren“: Abspielen möglich, Kreise ohne Übergang", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: authFile("editor"), reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await open(page);
    await play(page).click();
    await expect.poll(() => yearOf(page)).toBeGreaterThan(1900);
    // Ruhende Karte: beim Lauf wechseln die Kreise.
    await play(page).click();
    const moving = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="map-svg"] *')].filter((el) => {
        const s = getComputedStyle(el);
        return s.animationName !== "none" || s.transitionDuration.split(",").some((d) => parseFloat(d) > 0.001);
      }).length,
    );
    expect(moving).toBe(0);
    await ctx.close();
  });
});

test.describe("Karte im Vollbild auf dem Telefon", () => {
  test.use({ storageState: authFile("editor"), viewport: { width: 390, height: 844 }, hasTouch: true });

  test("Tippflächen, Abspielen, Liste, kein Querscrollen, axe", async ({ page }) => {
    await open(page);
    // Vor dem Vollbild: Knopf und Ausschnitt-Leiste nebeneinander.
    const overlap = async () => {
      const left = (await page.getByTestId("map-view-world").boundingBox())!;
      const right = (await button(page).boundingBox())!;
      expect(left.x + left.width).toBeLessThanOrEqual(right.x);
    };
    await overlap();
    await button(page).tap();
    await expect(shell(page)).toHaveAttribute("data-fullscreen", "true");
    await expect(button(page)).toHaveAccessibleName("Vollbild beenden");
    await expectFills(page, "map-explorer");
    await overlap();
    await expectNoHorizontalOverflow(page);
    // Die Karte bekommt den Großteil des Bildschirms.
    expect((await page.getByTestId("map-svg").boundingBox())!.height).toBeGreaterThan(844 * 0.7);

    await play(page).tap();
    await expect.poll(() => yearOf(page)).toBeGreaterThan(1900);
    await expect(page.getByTestId("map-year-overlay")).toBeInViewport({ ratio: 1 });
    await play(page).tap();
    await expect(page.getByTestId("map-year-overlay")).toContainText(/\d+ Personen? lebten?/);

    await openPhoneTools(page, "map-tools-toggle");
    await page.getByTestId("map-list-toggle").tap();
    await expect(page.getByTestId("map-panel")).toBeInViewport();
    for (const id of ["map-fullscreen", "map-play", "map-speed", "map-list-toggle", "map-list-close", "map-view-data", "map-view-world", "map-year-slider", "map-step-plus1"]) {
      expect(Math.round((await page.getByTestId(id).boundingBox())!.height), id).toBeGreaterThanOrEqual(44);
    }
    await expectNoHorizontalOverflow(page);
    await expectNoA11yViolations(page);
  });
});
