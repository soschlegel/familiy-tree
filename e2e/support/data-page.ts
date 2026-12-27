import { expect, type Locator } from "@playwright/test";

/**
 * Seite „Daten“ (/admin/data): eingeklappten Bereich öffnen, z. B.
 * `backup-import`, `duplicate-cleanup` oder `import-raw` je Import. Ist er
 * schon offen, passiert nichts.
 */
export async function openFold(details: Locator): Promise<void> {
  await expect(details).toBeVisible();
  if ((await details.getAttribute("open")) === null) await details.locator("summary").first().click();
  await expect(details).toHaveAttribute("open", "");
}
