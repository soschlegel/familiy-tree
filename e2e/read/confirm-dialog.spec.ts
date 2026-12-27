import type { Page } from "@playwright/test";

import { test, expect, authFile } from "../support/fixtures";
import { cancelConfirm, confirmBox, shootConfirm } from "../support/confirm";
import { openPersonManage } from "../support/person";

/**
 * Der Dialog für alle Rückfragen (components/ConfirmDialog.tsx): Tastatur,
 * Fokus, Abbrechen auf allen Wegen, Telefon und Rechner, hell und dunkel.
 * Bestätigt wird hier nie; ändernde Anfragen sind zusätzlich gesperrt.
 */
test.use({ storageState: authFile("admin") });

const PERSON = "/people/mock-p-001";

/** Ändernde Anfragen abfangen und zählen. */
async function blockWrites(page: Page): Promise<string[]> {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const method = route.request().method();
    if (method === "GET") return route.fallback();
    writes.push(`${method} ${new URL(route.request().url()).pathname}`);
    return route.abort();
  });
  return writes;
}

const focusInside = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    // <body>: Der Fokus liegt gerade in der Browserleiste — nicht auf der Seite dahinter.
    return el === document.body || Boolean(el?.closest('[data-testid="confirm-dialog"]'));
  });

test("Fokus auf „Abbrechen“, bleibt im Fenster; Enter, Escape, Hintergrund und Knopf brechen ab, Fokus zurück", async ({ page }) => {
  const writes = await blockWrites(page);
  await page.goto(PERSON);
  await openPersonManage(page);
  const trigger = page.getByRole("button", { name: "Person löschen" });
  const box = confirmBox(page);
  const cancel = box.getByRole("button", { name: "Abbrechen" });

  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(cancel).toBeFocused();
  // Überschrift und Text sind als Name und Beschreibung verbunden.
  const dialog = page.getByRole("dialog", { name: /wirklich löschen\?$/ });
  await expect(dialog).toHaveAccessibleDescription("Das lässt sich nicht rückgängig machen.");
  await expect(dialog).toHaveAttribute("data-danger", "true");
  await expect(box.getByRole("button")).toHaveText(["Abbrechen", "Löschen"]);
  for (const key of ["Tab", "Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    expect(await focusInside(page), key).toBe(true);
  }
  await cancel.focus();
  await page.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(box).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(box).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await cancelConfirm(page);
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(PERSON);
  expect(writes).toEqual([]);
});

test("Zurück im Browser bricht die offene Rückfrage ab", async ({ page }) => {
  const writes = await blockWrites(page);
  await page.goto("/people?q=a");
  await page.getByTestId("people-list").getByRole("link").first().click();
  await page.waitForURL(/\/people\/[\w-]+$/);
  await openPersonManage(page);
  await page.getByRole("button", { name: "Person löschen" }).click();
  await expect(confirmBox(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/people\?q=a/);
  await expect(confirmBox(page)).toHaveCount(0);
  // Die Seite ist wieder bedienbar.
  await page.getByTestId("people-list").getByRole("link").first().click();
  await page.waitForURL(/\/people\/[\w-]+$/);
  expect(writes).toEqual([]);
});

test("Telefon und Rechner, hell und dunkel: Überlauf, Tippflächen, axe", async ({ page }, info) => {
  test.setTimeout(120_000);
  const writes = await blockWrites(page);
  await page.route("**/api/import/batches?*", (route) =>
    route.fulfill({
      json: [
        {
          id: "e2e-unterbrochen",
          createdAt: "2026-03-12T10:00:00.000Z",
          finishedAt: null,
          status: "COMPLETED",
          format: "GEDCOM",
          // Lang und ohne Trennstelle: muss umbrechen.
          fileName: "stammbaum_probe_mit_einem_sehr_langen_dateinamen_ohne_leerzeichen_2026.ged",
          fileSizeBytes: 1000,
          hasFile: true,
          userName: "Admin",
          sourceTreeId: "E2E",
          sourceSystemName: "Probeprogramm",
          summary: { created: 12, updated: 3, unchanged: 40, skippedEdited: 0, invalid: 0 },
          rawRecords: 20,
          supersededRawRecords: 0,
          followUp: { deletions: 3, photos: 5, running: false },
        },
      ],
    }),
  );

  await page.goto(PERSON);
  await openPersonManage(page);
  await page.getByRole("button", { name: "Person löschen" }).click();
  await shootConfirm(page, info, "person-loeschen");
  await cancelConfirm(page);

  await page.goto("/admin/data");
  await page.getByTestId("import-resume").click();
  await shootConfirm(page, info, "nacharbeiten");
  await cancelConfirm(page);

  await page.goto("/admin/users");
  const user = page.getByTestId("user-row").filter({ hasText: "viewer@example.test" });
  await user.getByRole("button", { name: "viewer@example.test löschen" }).click();
  await shootConfirm(page, info, "benutzer-loeschen");
  await cancelConfirm(page);
  await user.getByTestId("user-block").click();
  await expect(confirmBox(page)).not.toHaveAttribute("data-danger");
  await shootConfirm(page, info, "benutzer-sperren");
  await cancelConfirm(page);

  await page.goto("/admin/settings");
  await page.getByTestId("search-index-admin").getByRole("button", { name: "Neu aufbauen" }).click();
  await shootConfirm(page, info, "suchindex");
  // Niedriges Fenster (Telefon quer): Die Knöpfe bleiben sichtbar.
  await cancelConfirm(page);
  await page.setViewportSize({ width: 740, height: 340 });
  await page.goto("/admin/users");
  await user.getByRole("button", { name: "viewer@example.test löschen" }).click();
  await expect(confirmBox(page).getByRole("heading")).toBeInViewport();
  await expect(confirmBox(page).getByRole("button", { name: "Endgültig löschen" })).toBeInViewport({ ratio: 1 });
  await cancelConfirm(page);
  expect(writes).toEqual([]);
});
