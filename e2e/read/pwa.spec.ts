import type { BrowserContext, CDPSession, Page } from "@playwright/test";

import {
  test,
  expect,
  authFile,
  devLogin,
  expectNoHorizontalOverflow,
  waitForHydration,
  waitForStartPage,
  waitForTree,
} from "../support/fixtures";
import { USERS } from "../support/mock";
import { openAdminMenu } from "../support/nav";

/**
 * Installierbare App (docs/komponenten/pwa.md): Manifest, Symbole, Service
 * Worker und Offline-Seite ohne Anmeldung erreichbar; der Worker steuert die
 * Seiten, liefert ohne Netz die Offline-Seite und speichert nie etwas
 * Persönliches — auch nicht nach dem Abmelden. Dazu der Hinweis
 * „Als App installieren“ und die Telefon-Ansicht im eigenen App-Fenster.
 * Nur lesend; die Abmeldung läuft über eine eigene, frische Sitzung.
 */

const ANON = { cookies: [], origins: [] };

/** Wartet, bis der Service Worker aktiv ist und diese Seite steuert. */
async function waitForWorker(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration("/");
        return Boolean(reg?.active && navigator.serviceWorker.controller);
      }),
    )
    .toBe(true);
}

/**
 * Ohne Netz meldet der Browser fehlgeschlagene Abrufe (Vorabladen der Links,
 * Daten der clientseitigen Navigation) in der Konsole — gewollt.
 */
function allowOffline(guard: { allow: (re: RegExp) => void }) {
  guard.allow(/net::ERR_INTERNET_DISCONNECTED/);
  guard.allow(/Failed to fetch RSC payload/);
}

/** Alles, was in den Caches des Browsers liegt: „cache-name pfad“. */
async function cacheContents(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const out: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) out.push(`${name} ${new URL(req.url).pathname}${new URL(req.url).search}`);
    }
    return out.sort();
  });
}

const ONLY_OFFLINE_PAGE = /^stammbaum-offline-[A-Za-z0-9_.-]+ \/offline\.html$/;

test.describe("ohne Anmeldung erreichbar", () => {
  test.use({ storageState: ANON });

  test("Manifest, Symbole, Service Worker und Offline-Seite", async ({ page }) => {
    const manifest = await page.request.get("/manifest.webmanifest");
    expect(manifest.status()).toBe(200);
    expect(manifest.headers()["content-type"]).toMatch(/application\/manifest\+json/);
    const m = await manifest.json();
    expect(m).toMatchObject({ name: "Stammbaum", display: "standalone", start_url: "/", scope: "/" });

    for (const icon of m.icons as Array<{ src: string }>) {
      const res = await page.request.get(icon.src);
      expect(res.status(), icon.src).toBe(200);
      expect(res.headers()["content-type"], icon.src).toBe("image/png");
    }
    const apple = await page.request.get("/apple-icon.png");
    expect(apple.status()).toBe(200);

    const sw = await page.request.get("/sw.js");
    expect(sw.status()).toBe(200);
    expect(sw.headers()["content-type"]).toMatch(/javascript/);
    expect(sw.headers()["cache-control"]).toMatch(/no-cache/);
    expect(await sw.text()).toContain("Stammbaum — Service Worker");

    const offline = await page.request.get("/offline.html");
    expect(offline.status()).toBe(200);
    expect(await offline.text()).toContain("Keine Verbindung");
    // Sicherheits-Kopfzeilen bleiben, auch die Seiten-CSP.
    expect(offline.headers()["x-frame-options"]).toBe("DENY");
    expect(offline.headers()["content-security-policy"]).toContain("worker-src 'self'");
  });

  test("Anmeldeseite: Manifest, Apple-Angaben und randloser Viewport", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    await expect(page.locator('link[rel="apple-touch-icon"]').first()).toHaveAttribute("href", /apple-icon\.png/);
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "Stammbaum");
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
  });
});

test.describe("Service Worker", () => {
  test.use({ storageState: authFile("viewer") });

  test("steuert die Seiten und speichert nur die Offline-Seite", async ({ page }) => {
    await page.goto("/");
    await waitForWorker(page);
    const reg = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.getRegistration("/");
      return { scope: r!.scope, script: r!.active!.scriptURL };
    });
    expect(new URL(reg.scope).pathname).toBe("/");
    expect(new URL(reg.script).pathname).toBe("/sw.js");

    // Jetzt gesteuert: Seiten, Personen, Baum, Bilder, Daten …
    for (const url of ["/people", "/tree", "/sources", "/hilfe"]) {
      await page.goto(url);
      if (url === "/tree") await waitForTree(page);
    }
    await page.request.get("/api/health");
    expect(await cacheContents(page)).toEqual([expect.stringMatching(ONLY_OFFLINE_PAGE)]);
  });

  test("ohne Netz: Offline-Seite, danach wieder die echte Seite", async ({ page, context, consoleGuard }) => {
    allowOffline(consoleGuard);
    await page.goto("/");
    await waitForWorker(page);
    await context.setOffline(true);
    try {
      await page.goto("/people");
      await expect(page.getByRole("heading", { level: 1, name: "Keine Verbindung" })).toBeVisible();
      // Keine Daten der Seite, nur der Hinweis.
      await expect(page.getByRole("navigation", { name: "Hauptnavigation" })).toHaveCount(0);
    } finally {
      await context.setOffline(false);
    }
    await page.getByRole("link", { name: "Erneut versuchen" }).click();
    await expect(page).toHaveURL(/\/people$/);
    await expect(page.getByRole("heading", { level: 1, name: "Personen" })).toBeVisible();
  });
});

test.describe("Abmelden", () => {
  test.use({ storageState: ANON });

  test("nach dem Abmelden liegt nichts Persönliches im Cache, offline nur die Offline-Seite", async ({ page, context, consoleGuard }) => {
    allowOffline(consoleGuard);
    // Eigene Sitzung — die gespeicherten Anmeldungen der anderen Tests bleiben gültig.
    await devLogin(page, USERS.viewer);
    await waitForStartPage(page);
    await waitForWorker(page);
    await page.goto("/people");
    await expect(page.getByRole("heading", { level: 1, name: "Personen" })).toBeVisible();

    await page.getByRole("button", { name: "Abmelden" }).click();
    await expect(page).toHaveURL(/\/login/);
    expect(await cacheContents(page)).toEqual([expect.stringMatching(ONLY_OFFLINE_PAGE)]);

    // Ohne Netz kommt auch für eben besuchte Seiten nichts aus einem Cache.
    await context.setOffline(true);
    try {
      await page.goto("/people");
      await expect(page.getByRole("heading", { level: 1, name: "Keine Verbindung" })).toBeVisible();
      await expect(page.getByText("Vera Viewer")).toHaveCount(0);
    } finally {
      await context.setOffline(false);
    }
  });
});

/**
 * Ein Ereignis wie `beforeinstallprompt` von Chrome/Edge nachstellen —
 * wiederholt, bis die Anzeige (`testId`) es angenommen hat (erst nach der
 * Hydration hört sie zu). `outcome`: Antwort im Dialog des Browsers.
 */
async function fakeInstallPrompt(
  page: Page,
  { testId = "install-hint", outcome = "accepted" }: { testId?: string; outcome?: "accepted" | "dismissed" } = {},
) {
  await expect(async () => {
    await page.evaluate((outcome) => {
      const w = window as unknown as { __prompted?: number };
      const e = new Event("beforeinstallprompt", { cancelable: true }) as Event & Record<string, unknown>;
      e.prompt = async () => void (w.__prompted = (w.__prompted ?? 0) + 1);
      e.userChoice = Promise.resolve({ outcome });
      window.dispatchEvent(e);
    }, outcome);
    await expect(page.getByTestId(testId)).toHaveAttribute("data-mode", "prompt", { timeout: 1_000 });
  }).toPass();
}

const prompted = (page: Page) => page.evaluate(() => (window as unknown as { __prompted?: number }).__prompted ?? 0);

test.describe("Hinweis „Als App installieren“", () => {
  test.use({ storageState: authFile("viewer") });

  test("Chrome/Edge: Knopf „Installieren“ ruft die Installation des Browsers auf", async ({ page }) => {
    await page.goto("/");
    await waitForStartPage(page);
    await fakeInstallPrompt(page);
    const hint = page.getByTestId("install-hint");
    await expect(hint.getByRole("link", { name: "Wie funktioniert das?" })).toHaveAttribute("href", "/hilfe/als-app");
    await hint.getByRole("button", { name: "Installieren" }).click();
    await expect(hint).toHaveCount(0);
    expect(await prompted(page)).toBe(1);
  });

  test("„Nicht mehr zeigen“ wird gemerkt", async ({ page }) => {
    await page.goto("/");
    await waitForStartPage(page);
    await fakeInstallPrompt(page);
    await page.getByTestId("install-hint").getByRole("button", { name: "Nicht mehr zeigen" }).click();
    await expect(page.getByTestId("install-hint")).toHaveCount(0);
    await page.reload();
    await waitForStartPage(page);
    await waitForHydration(page, '[data-testid="today-prev"]');
    await page.evaluate(() => window.dispatchEvent(new Event("beforeinstallprompt", { cancelable: true })));
    await page.waitForTimeout(300);
    await expect(page.getByTestId("install-hint")).toHaveCount(0);
  });
});

test.describe("Seite „Als App installieren“", () => {
  test.use({ storageState: authFile("viewer") });

  test("über das Menü erreichbar, auch nach „Nicht mehr zeigen“: Anleitung ohne toten Knopf", async ({ page }) => {
    await page.goto("/");
    await waitForStartPage(page);
    // Hinweis auf der Startseite weggeklickt — der Weg über das Menü bleibt.
    await page.evaluate(() => localStorage.setItem("stammbaum-installieren-hinweis", "aus"));
    await page.goto("/people");
    await openAdminMenu(page);
    await page.locator("#admin-menu").getByRole("link", { name: "App installieren" }).click();
    await expect(page).toHaveURL(/\/als-app$/);
    await expect(page.getByRole("heading", { level: 1, name: "Als App installieren" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Wie funktioniert das?" })).toHaveAttribute(
      "href",
      "/hilfe/als-app#jederzeit-ueber-das-menue",
    );

    // Headless-Chromium bietet nichts an → Anleitung für den Rechner.
    const box = page.getByTestId("install-app");
    await expect(box).toHaveAttribute("data-mode", "desktop");
    await expect(box.getByTestId("install-guide-desktop")).toContainText("Adressleiste");
    await expect(box.getByTestId("install-guide-desktop")).toContainText("Firefox");
    await expect(box).toContainText("schon installiert");
    await expect(box.getByRole("button")).toHaveCount(0);
    // Die anderen Geräte zum Aufklappen.
    await expect(box.getByTestId("install-guide-ios")).toBeHidden();
    await box.getByText("Andere Geräte").click();
    await expect(box.getByTestId("install-guide-ios")).toContainText("Zum Home-Bildschirm");
    await expect(box.getByTestId("install-guide-android")).toBeVisible();
  });

  test("mit Angebot des Browsers: „Installieren“ öffnet den Dialog, Ablehnen führt zur Anleitung", async ({ page }) => {
    await page.goto("/als-app");
    await expect(page.getByTestId("install-app")).toHaveAttribute("data-mode", "desktop");
    await fakeInstallPrompt(page, { testId: "install-app", outcome: "dismissed" });
    const box = page.getByTestId("install-app");
    await expect(box).toContainText("bietet die Installation direkt an");
    await box.getByRole("button", { name: "Installieren" }).click();
    // Angebot verbraucht: kein Knopf mehr, ehrliche Rückmeldung und Anleitung.
    await expect(box).toHaveAttribute("data-mode", "desktop");
    await expect(box.getByTestId("install-app-result")).toHaveText(/^Nicht installiert\./);
    await expect(box.getByRole("button")).toHaveCount(0);
    await expect(box.getByTestId("install-guide-desktop")).toBeVisible();
    expect(await prompted(page)).toBe(1);
  });

  test("angenommen: Rückmeldung „Installiert“", async ({ page }) => {
    await page.goto("/als-app");
    await fakeInstallPrompt(page, { testId: "install-app", outcome: "accepted" });
    await page.getByTestId("install-app").getByRole("button", { name: "Installieren" }).click();
    await expect(page.getByTestId("install-app-result")).toHaveText(/^Installiert\./);
    expect(await prompted(page)).toBe(1);
  });
});

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

test.describe("Telefon", () => {
  test.use({ storageState: authFile("viewer"), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("iPhone im Browser: Anleitung „Zum Home-Bildschirm“, passt in die Breite", async ({ browser }) => {
    const context = await browser.newContext({
      storageState: authFile("viewer"),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: IPHONE_UA,
    });
    try {
      const page = await context.newPage();
      await page.goto("/");
      await waitForStartPage(page);
      const hint = page.getByTestId("install-hint");
      await expect(hint).toHaveAttribute("data-mode", "ios");
      await expect(hint).toContainText("Zum Home-Bildschirm");
      await expect(hint.getByRole("button", { name: "Installieren" })).toHaveCount(0);
      const box = (await hint.getByRole("button", { name: "Nicht mehr zeigen" }).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalOverflow(page);
    } finally {
      await context.close();
    }
  });

  test("iPhone: Seite „Als App installieren“ über das Menü, Anleitung für Safari, 44-px-Tippflächen", async ({ browser }) => {
    const context = await browser.newContext({
      storageState: authFile("viewer"),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: IPHONE_UA,
    });
    try {
      const page = await context.newPage();
      await page.goto("/people");
      const menu = page.getByRole("button", { name: "Menü" });
      await expect(async () => {
        if ((await menu.getAttribute("aria-expanded")) !== "true") await menu.click();
        await expect(page.locator("#mobile-menu")).toBeVisible({ timeout: 1_000 });
      }).toPass();
      const entry = page.locator("#mobile-menu").getByRole("link", { name: "App installieren" });
      expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await entry.click();
      await expect(page).toHaveURL(/\/als-app$/);
      const box = page.getByTestId("install-app");
      await expect(box).toHaveAttribute("data-mode", "ios");
      await expect(box.getByTestId("install-guide-ios")).toContainText("Zum Home-Bildschirm");
      await expect(box.getByRole("button")).toHaveCount(0);
      const others = box.getByText("Andere Geräte");
      expect((await others.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalOverflow(page);
    } finally {
      await context.close();
    }
  });

  test("Telefon mit Angebot des Browsers: Knopf „Installieren“ 44 px hoch, passt in die Breite", async ({ page }) => {
    await page.goto("/als-app");
    await fakeInstallPrompt(page, { testId: "install-app" });
    const button = page.getByTestId("install-app").getByRole("button", { name: "Installieren" });
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expectNoHorizontalOverflow(page);
  });

  /**
   * Installierte App: eigenes Fenster (display-mode: standalone) mit
   * sicheren Bereichen oben (Statusleiste/Kerbe) und unten (Home-Leiste) —
   * nachgestellt über das DevTools-Protokoll von Chromium.
   */
  async function standalone(context: BrowserContext, page: Page): Promise<CDPSession> {
    // `display-mode` lässt sich über das Protokoll nicht nachstellen — die
    // Abfrage per Skript (InstallHint) wird deshalb beantwortet wie im App-Fenster.
    await page.addInitScript(() => {
      const original = window.matchMedia.bind(window);
      window.matchMedia = (q: string) => {
        const m = /\(display-mode:\s*(\w+)\)/.exec(q);
        if (!m) return original(q);
        const noop = () => undefined;
        return {
          matches: m[1] === "standalone",
          media: q,
          onchange: null,
          addEventListener: noop,
          removeEventListener: noop,
          addListener: noop,
          removeListener: noop,
          dispatchEvent: () => false,
        } as MediaQueryList;
      };
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
    return cdp;
  }

  test("installierte App: kein Hinweis, Kopf- und Fußzeile halten die sicheren Bereiche frei", async ({ page, context }) => {
    await standalone(context, page);
    await page.goto("/");
    await waitForStartPage(page);
    expect(await page.evaluate(() => matchMedia("(display-mode: standalone)").matches)).toBe(true);
    // Selbst mit Installationsangebot des Browsers kein Hinweis.
    await waitForHydration(page, '[data-testid="today-prev"]');
    await page.evaluate(() => window.dispatchEvent(new Event("beforeinstallprompt", { cancelable: true })));
    await page.waitForTimeout(300);
    await expect(page.getByTestId("install-hint")).toHaveCount(0);

    const header = page.locator("header").first();
    expect(await header.evaluate((el) => getComputedStyle(el).paddingTop)).toBe("47px");
    const menu = page.getByRole("button", { name: "Menü" });
    const menuBox = (await menu.boundingBox())!;
    expect(menuBox.y, "Menü-Knopf unter der Statusleiste").toBeGreaterThanOrEqual(47);
    const footer = page.locator("footer");
    expect(await footer.evaluate((el) => getComputedStyle(el).paddingBottom)).toBe("34px");
    await expectNoHorizontalOverflow(page);

    // Menü geht auf und liegt unter der Kopfzeile im Bild.
    await expect(async () => {
      if ((await menu.getAttribute("aria-expanded")) !== "true") await menu.click();
      await expect(page.locator("#mobile-menu")).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await expect(page.locator("#mobile-menu").getByRole("link", { name: "Personen", exact: true })).toBeInViewport();
  });

  test("installierte App: „Bereits installiert“, kein Menüeintrag „App installieren“", async ({ page, context }) => {
    await standalone(context, page);
    await page.goto("/als-app");
    const box = page.getByTestId("install-app");
    await expect(box).toHaveAttribute("data-mode", "installed");
    await expect(box).toContainText("Bereits installiert.");
    await expect(box.getByRole("button")).toHaveCount(0);
    const menu = page.getByRole("button", { name: "Menü" });
    await expect(async () => {
      if ((await menu.getAttribute("aria-expanded")) !== "true") await menu.click();
      await expect(page.locator("#mobile-menu")).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await expect(page.locator("#mobile-menu").getByRole("link", { name: "Benachrichtigungen" })).toBeVisible();
    await expect(page.locator("#mobile-menu").getByRole("link", { name: "App installieren" })).toHaveCount(0);
  });

  test("installierte App: Baum füllt genau den Bildschirm zwischen den sicheren Bereichen", async ({ page, context }) => {
    await standalone(context, page);
    await page.goto("/tree");
    await waitForTree(page);
    const doc = await page.evaluate(() => ({ scroll: document.documentElement.scrollHeight, view: window.innerHeight }));
    expect(doc.scroll, "Seite nicht höher als der Bildschirm").toBeLessThanOrEqual(doc.view + 1);
    const footer = (await page.locator("footer").boundingBox())!;
    expect(Math.round(footer.y + footer.height)).toBeLessThanOrEqual(doc.view);
    await expectNoHorizontalOverflow(page);
  });
});
