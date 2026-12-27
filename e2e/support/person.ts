import { expect, type Locator, type Page } from "@playwright/test";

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

/** Quelle im Auswahlfeld des Formulars „Beleg hinzufügen“ suchen und wählen. */
export async function pickSource(form: Locator, title: string): Promise<void> {
  // Vom vorigen Beleg noch gewählt? Dann erst aufheben.
  const clear = form.getByRole("button", { name: /Auswahl .* aufheben/ });
  if (await clear.isVisible()) await clear.click();
  await form.getByRole("combobox", { name: "Quelle", exact: true }).fill(title);
  await form.getByRole("option", { name: title }).click();
  await expect(form.getByRole("group", { name: "Quelle", exact: true })).toContainText(title);
}
