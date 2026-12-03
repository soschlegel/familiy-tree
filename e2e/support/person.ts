import { expect, type Page } from "@playwright/test";

/**
 * Klappt auf der Personenseite den Block „Verwaltung“ auf (Beziehungen,
 * Familien, Löschen — components/PersonManage.tsx). Er ist anfangs
 * eingeklappt; ist er schon offen, passiert nichts.
 */
export async function openPersonManage(page: Page): Promise<void> {
  const manage = page.getByTestId("person-manage");
  await expect(async () => {
    if (!(await manage.evaluate((d) => (d as HTMLDetailsElement).open))) await manage.locator("summary").click();
    await expect(manage.getByTestId("relationship-editor")).toBeVisible({ timeout: 1_000 });
  }).toPass();
}
