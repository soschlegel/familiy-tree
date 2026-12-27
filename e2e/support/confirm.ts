import type { Page, TestInfo } from "@playwright/test";

import { expect, expectNoA11yViolations, expectNoHorizontalOverflow } from "./fixtures";

/** Der eigene Dialog für Rückfragen (components/ConfirmDialog.tsx). */
export const confirmBox = (page: Page) => page.getByTestId("confirm-dialog");

async function answer(page: Page, button: string, contains: (string | RegExp)[]) {
  const box = confirmBox(page);
  await expect(box).toBeVisible();
  for (const text of contains) await expect(box).toContainText(text);
  // Auf genau dieses Fenster warten: Eine zweite Rückfrage kann gleich folgen.
  const opened = await box.elementHandle();
  await box.getByRole("button", { name: button, exact: true }).click();
  await opened!.waitForElementState("hidden");
}

/**
 * Offene Rückfrage mit dem benannten Knopf bestätigen; `contains` prüft
 * vorher Überschrift und Text.
 */
export const acceptConfirm = (page: Page, button: string, ...contains: (string | RegExp)[]) => answer(page, button, contains);

/** Offene Rückfrage mit „Abbrechen“ schließen; `contains` wie oben. */
export const cancelConfirm = (page: Page, ...contains: (string | RegExp)[]) => answer(page, "Abbrechen", contains);

/**
 * Offene Rückfrage auf Telefon und Rechner, hell und dunkel: kein seitlicher
 * Überlauf, auf dem Telefon Knöpfe ab 44 px, axe ohne Befund, je ein Bild
 * `<name>-<breite>-<farbschema>.png` im Ausgabeordner des Tests.
 */
export async function shootConfirm(page: Page, info: TestInfo, name: string) {
  const before = page.viewportSize()!;
  const box = confirmBox(page);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const b = (await box.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(width);
    expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth), `${name}: Überlauf im Fenster bei ${width}`).toBeLessThanOrEqual(0);
    if (width === 390) {
      for (const button of await box.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      // Farbübergänge abwarten, sonst misst axe Zwischenfarben — mit Frist,
      // denn auf manchen Seiten läuft eine Animation ohne Ende.
      await page.evaluate(() =>
        Promise.race([
          Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
          new Promise((resolve) => setTimeout(resolve, 1000)),
        ]),
      );
      await expectNoHorizontalOverflow(page);
      await expectNoA11yViolations(page);
      await page.screenshot({ path: info.outputPath(`${name}-${width}-${scheme}.png`) });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(before);
}
