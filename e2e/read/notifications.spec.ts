import type { Page } from "@playwright/test";

import { test, expect, authFile } from "../support/fixtures";

/**
 * Seite „Benachrichtigungen“ (docs/komponenten/benachrichtigungen.md) — nur
 * lesend: Erreichbarkeit über das Menü, Kontexthilfe, die Zustände auf
 * diesem Gerät (Schalter, iPhone ohne installierte App, blockiert, nicht
 * unterstützt) und der Push-Handler des Service Workers mit einer über das
 * DevTools-Protokoll von Chromium zugestellten Push-Nachricht. Anmelden
 * eines Geräts und Testmitteilung: e2e/write/notifications.spec.ts.
 *
 * Die Mock-Umgebung setzt eigene VAPID-Schlüssel (scripts/mock.mjs) — die
 * Funktion ist dort also eingerichtet.
 */

// Die schlanke Headless-Shell von Chromium kennt keine Mitteilungen
// (Erlaubnis immer „denied“) — diese Datei läuft im vollen Chromium.
test.use({ storageState: authFile("viewer"), channel: "chromium" });

/** Merker im Service Worker: Stand der Anzeige der zugestellten Mitteilung. */
type PushProbe = { pushProbe: string };
type Show = (this: unknown, ...args: unknown[]) => Promise<void>;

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

test("über das Menü erreichbar, mit Kontexthilfe und Schalter", async ({ page, context }) => {
  // Headless-Chromium meldet ohne Erteilung „denied“.
  await context.grantPermissions(["notifications"]);
  await page.goto("/people");
  // Im Menü „Verwaltung“ für jeden Angemeldeten.
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await nav.getByRole("button", { name: "Verwaltung" }).click();
  await nav.getByRole("list", { name: "Verwaltung" }).getByRole("link", { name: "Benachrichtigungen" }).click();
  await expect(page).toHaveURL(/\/benachrichtigungen$/);
  await expect(page.getByRole("heading", { level: 1, name: "Benachrichtigungen" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Wie funktionieren die Benachrichtigungen?" })).toHaveAttribute(
    "href",
    "/hilfe/benachrichtigungen",
  );
  const device = page.getByTestId("push-device");
  await expect(device).toHaveAttribute("data-state", "off");
  await expect(page.getByTestId("push-toggle")).not.toBeChecked();
  await expect(page.getByTestId("push-devices-empty")).toBeVisible();
  await expect(page.getByTestId("push-test")).toBeDisabled();
});

test.describe("iPhone im Browser", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });

  test("erst nach „Zum Home-Bildschirm“ — mit Verweis auf die Hilfe", async ({ page }) => {
    await page.goto("/benachrichtigungen");
    await expect(page.getByTestId("push-device")).toHaveAttribute("data-state", "ios-install");
    await expect(page.getByTestId("push-ios-install").getByRole("link", { name: "Wie installiere ich die App?" })).toHaveAttribute(
      "href",
      "/hilfe/als-app",
    );
    await expect(page.getByTestId("push-toggle")).toHaveCount(0);
  });
});

test("blockiert: Hinweis statt Schalter", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "denied" });
  });
  await page.goto("/benachrichtigungen");
  await expect(page.getByTestId("push-device")).toHaveAttribute("data-state", "denied");
  await expect(page.getByTestId("push-denied")).toBeVisible();
  await expect(page.getByTestId("push-toggle")).toHaveCount(0);
});

test("Browser ohne Web-Push: Hinweis", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).PushManager;
  });
  await page.goto("/benachrichtigungen");
  await expect(page.getByTestId("push-device")).toHaveAttribute("data-state", "unsupported");
  await expect(page.getByTestId("push-unsupported")).toBeVisible();
});

test("Service Worker zeigt eine zugestellte Push-Nachricht als Mitteilung", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Zustellung über das DevTools-Protokoll gibt es nur in Chromium.");
  await context.grantPermissions(["notifications"]);
  await page.goto("/benachrichtigungen");
  await waitForWorker(page);

  const src = await (await page.request.get("/sw.js")).text();
  for (const ev of ["push", "notificationclick", "pushsubscriptionchange"]) expect(src).toContain(`addEventListener("${ev}"`);

  // Im Worker mitschreiben, wann die Mitteilung angezeigt ist; der Handler
  // selbst läuft unverändert. Vorher nicht mit getNotifications() nachsehen:
  // Eine Abfrage, während Chromium die Mitteilung gerade anzeigt, lässt sie
  // dauerhaft verschwinden (gemessen: bei ununterbrochenem Abfragen in 54 von
  // 100 Läufen, bei Abfrage erst nach der Anzeige in 0 von 100).
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => {
    const scope = globalThis as unknown as PushProbe & { ServiceWorkerRegistration: { prototype: { showNotification: Show } } };
    const proto = scope.ServiceWorkerRegistration.prototype;
    const show = proto.showNotification;
    scope.pushProbe = "wartet";
    proto.showNotification = function (...args) {
      const shown = show.apply(this, args);
      shown.then(
        () => (scope.pushProbe = "angezeigt"),
        (e) => (scope.pushProbe = `Fehler: ${String(e)}`),
      );
      return shown;
    };
  });

  const cdp = await context.newCDPSession(page);
  const registrationId = new Promise<string>((resolve) => {
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => {
      const r = e.registrations.find((x) => new URL(x.scopeURL).pathname === "/" && !x.isDeleted);
      if (r) resolve(r.registrationId);
    });
  });
  await cdp.send("ServiceWorker.enable");
  const origin = new URL(page.url()).origin;
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin,
    registrationId: await registrationId,
    data: JSON.stringify({ title: "Heute Geburtstag", body: "Erika Beispiel wird heute 50", url: "/people", tag: "e2e-push" }),
  });

  await expect.poll(() => worker.evaluate(() => (globalThis as unknown as PushProbe).pushProbe)).toBe("angezeigt");
  const shown = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const list = (await reg?.getNotifications({ tag: "e2e-push" })) ?? [];
    return list.map((n) => ({ title: n.title, body: n.body, url: (n.data as { url?: string })?.url }));
  });
  expect(shown).toEqual([{ title: "Heute Geburtstag", body: "Erika Beispiel wird heute 50", url: `${origin}/people` }]);

  // Aufräumen: Mitteilung schließen.
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration("/");
    for (const n of (await reg?.getNotifications({ tag: "e2e-push" })) ?? []) n.close();
  });
  await cdp.detach();
});
