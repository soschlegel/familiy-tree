import type { Page } from "@playwright/test";

import { test, expect, authFile } from "../support/fixtures";
import { acceptConfirm } from "../support/confirm";

/**
 * Benachrichtigungen einschalten, Gerät in der Liste, Testmitteilung,
 * Entfernen (docs/komponenten/benachrichtigungen.md). Headless-Chromium hat
 * keinen Push-Dienst — `pushManager.subscribe` wird deshalb im Browser durch
 * ein Abo mit einer Adresse unter example.test ersetzt. Der Server speichert
 * es wie ein echtes; die Testmitteilung erreicht es nicht (kein Push-Dienst
 * unter dieser Adresse) — genau das zeigt die Seite dann an. Echte Zustellung
 * auf ein Gerät ist nicht automatisch prüfbar.
 */

// Die schlanke Headless-Shell von Chromium kennt keine Mitteilungen
// (Erlaubnis immer „denied“) — diese Datei läuft im vollen Chromium.
test.use({ storageState: authFile("editor"), channel: "chromium" });

/** Push-Abo im Browser nachbilden (Erlaubnis echt erteilt, Abo erfunden). */
async function fakePushManager(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __fakeSub: unknown };
    const make = () => {
      const endpoint = `https://push.example.test/e2e-${Math.random().toString(36).slice(2)}`;
      const sub = {
        endpoint,
        toJSON: () => ({
          endpoint,
          expirationTime: null,
          keys: {
            p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
            auth: "tBHItJI5svbpez7KI4CCXg",
          },
        }),
        unsubscribe: async () => {
          localStorage.removeItem("e2e-fake-sub");
          return true;
        },
      };
      return sub;
    };
    PushManager.prototype.getSubscription = async function () {
      const ep = localStorage.getItem("e2e-fake-sub");
      if (!ep) return null;
      const s = make();
      Object.assign(s, { endpoint: ep });
      w.__fakeSub = s;
      return s as unknown as PushSubscription;
    };
    PushManager.prototype.subscribe = async function () {
      const s = make();
      localStorage.setItem("e2e-fake-sub", s.endpoint);
      w.__fakeSub = s;
      return s as unknown as PushSubscription;
    };
  });
}

/** Alle Geräte des Benutzers entfernen (Aufräumen). */
async function removeAllDevices(page: Page) {
  const res = await page.request.get("/api/push");
  if (!res.ok()) return;
  for (const d of (await res.json()).devices as { id: string }[]) {
    await page.request.delete(`/api/push/subscriptions/${d.id}`, { headers: { Origin: new URL(page.url()).origin } });
  }
}

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(["notifications"]);
  await fakePushManager(page);
  await page.goto("/");
  await removeAllDevices(page);
});

test.afterEach(async ({ page }) => {
  await removeAllDevices(page);
});

test("einschalten, Gerät in der Liste, Testmitteilung, ausschalten", async ({ page }) => {
  await page.goto("/benachrichtigungen");
  const device = page.getByTestId("push-device");
  await expect(device).toHaveAttribute("data-state", "off");

  await page.getByTestId("push-toggle").click();
  await expect(device).toHaveAttribute("data-state", "on");
  await expect(page.getByTestId("push-notice")).toHaveText("Geburtstags-Benachrichtigungen sind auf diesem Gerät eingeschaltet.");
  const rows = page.getByTestId("push-device-row");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("(dieses Gerät)");

  // Nach dem Neuladen bleibt der Schalter an.
  await page.reload();
  await expect(device).toHaveAttribute("data-state", "on");
  await expect(page.getByTestId("push-toggle")).toBeChecked();

  // Testmitteilung: Die erfundene Adresse ist nicht erreichbar — die Seite sagt das.
  await page.getByTestId("push-test").click();
  await expect(page.getByTestId("push-error")).toContainText("An 0 Geräte gesendet. 1 Gerät nicht erreicht");
  await expect(rows.first()).toContainText("1× nicht erreicht");

  await page.getByTestId("push-toggle").click();
  await expect(device).toHaveAttribute("data-state", "off");
  await expect(page.getByTestId("push-devices-empty")).toBeVisible();
});

test("Gerät aus der Liste entfernen schaltet dieses Gerät aus", async ({ page }) => {
  await page.goto("/benachrichtigungen");
  await page.getByTestId("push-toggle").click();
  await expect(page.getByTestId("push-device-row")).toHaveCount(1);
  await page.getByTestId("push-device-row").getByRole("button", { name: "Entfernen" }).click();
  await acceptConfirm(page, "Entfernen", "keine Mitteilungen mehr");
  await expect(page.getByTestId("push-notice")).toContainText("entfernt");
  await expect(page.getByTestId("push-devices-empty")).toBeVisible();
  await expect(page.getByTestId("push-device")).toHaveAttribute("data-state", "off");
});

test("Abo zu einem alten Server-Schlüssel: Hinweis, neu einschalten meldet sauber an", async ({ page, consoleGuard }) => {
  // Die alte Push-Adresse kennt der Server nicht mehr — ihr Austragen antwortet 404.
  consoleGuard.allow(/status of 404/);
  // Das Browser-Abo gehört zu einem anderen öffentlichen Schlüssel (der Server
  // hat inzwischen ein neues Paar) — der Browser verrät ihn über `options`.
  await page.addInitScript(() => {
    const fake = PushManager.prototype.getSubscription;
    PushManager.prototype.getSubscription = async function () {
      const s = (await fake.call(this)) as (PushSubscription & { unsubscribe: () => Promise<boolean> }) | null;
      if (!s || localStorage.getItem("e2e-fake-foreign") !== "1") return s;
      const foreign = new Uint8Array(65).fill(7);
      foreign[0] = 4;
      const unsubscribe = s.unsubscribe;
      return Object.assign(s, {
        options: { applicationServerKey: foreign.buffer, userVisibleOnly: true },
        unsubscribe: async () => {
          localStorage.removeItem("e2e-fake-foreign");
          return unsubscribe();
        },
      });
    };
  });
  await page.goto("/benachrichtigungen");
  await page.evaluate(() => {
    localStorage.setItem("e2e-fake-sub", "https://push.example.test/e2e-alter-schluessel");
    localStorage.setItem("e2e-fake-foreign", "1");
  });
  await page.reload();
  const device = page.getByTestId("push-device");
  await expect(device).toHaveAttribute("data-state", "renew");
  await expect(page.getByTestId("push-renew")).toContainText("neu eingeschaltet werden");
  await expect(page.getByTestId("push-toggle")).not.toBeChecked();

  await page.getByTestId("push-toggle").click();
  await expect(device).toHaveAttribute("data-state", "on");
  await expect(page.getByTestId("push-device-row")).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem("e2e-fake-sub"))).not.toBe("https://push.example.test/e2e-alter-schluessel");

  await page.reload();
  await expect(device).toHaveAttribute("data-state", "on");
});
