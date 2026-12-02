import { test, expect, authFile } from "../support/fixtures";
import { apiAs, deletePerson, uniq } from "../support/api";

/**
 * Häkchen „verstorben“ ohne Sterbedaten: anhaken, speichern, Anzeige auf
 * der Personenseite; mit Sterbedatum bzw. -ort angehakt und nicht
 * abwählbar; ohne Sterbeangabe wieder abwählbar.
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: authFile("editor") });

const tag = uniq();
const given = `E2E Verstorben${tag}`;
let id: string;

test.afterAll(async () => {
  if (!id) return;
  const api = await apiAs("admin");
  await deletePerson(api, id);
  await api.dispose();
});

test("anhaken ohne Datum und Ort: Anzeige „1925 – ?“ und „verstorben“", async ({ page }) => {
  await page.goto("/people/new");
  const box = page.getByTestId("person-deceased");
  await expect(box).not.toBeChecked();
  await expect(box).toBeEnabled();
  await expect(page.locator("#person-deceased-hint")).toContainText("Datum und Ort können leer bleiben");

  await page.getByLabel("Vorname").fill(given);
  await page.getByLabel("Nachname").fill("Testfall");
  await page.getByLabel("Geburtsdatum").fill("1925");
  await box.check();
  await page.getByRole("button", { name: "Person anlegen" }).click();
  await expect(page).toHaveURL(/\/people\/(?!new)[\w-]+$/);
  id = page.url().split("/").pop()!;

  await expect(page.getByTestId("person-subtitle")).toHaveText("1925 – ? · verstorben");
  await expect(page.getByTestId("person-death")).toHaveText("Datum und Ort unbekannt");
});

test("mit Sterbeort angehakt und gesperrt; ohne Sterbeangabe wieder abwählbar", async ({ page }) => {
  await page.goto(`/people/${id}/edit`);
  const box = page.getByTestId("person-deceased");
  await expect(box).toBeChecked();
  await expect(box).toBeEnabled();

  // Sterbeort eingetragen: angehakt und nicht abwählbar.
  await page.getByLabel("Sterbeort").fill("Musterstadt");
  await expect(box).toBeChecked();
  await expect(box).toBeDisabled();
  await expect(page.locator("#person-deceased-hint")).toContainText("ohnehin als verstorben");
  // Ebenso mit Sterbedatum.
  await page.getByLabel("Sterbeort").fill("");
  await page.getByLabel("Sterbedatum").fill("1990");
  await expect(box).toBeDisabled();
  await expect(box).toBeChecked();

  // Wieder leer: abwählbar; abgewählt gespeichert gilt die Person nicht mehr als verstorben.
  await page.getByLabel("Sterbedatum").fill("");
  await expect(box).toBeEnabled();
  await expect(box).toBeChecked();
  await box.uncheck();
  await page.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page).toHaveURL(new RegExp(`/people/${id}$`));
  await expect(page.getByTestId("person-subtitle")).toHaveText("* 1925");
  await expect(page.getByTestId("person-death")).toHaveText("—");
});

test("mit Sterbedatum gespeichert: verstorben mit Datum, Häkchen gesperrt", async ({ page }) => {
  await page.goto(`/people/${id}/edit`);
  await page.getByLabel("Sterbedatum").fill("1990");
  await page.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page).toHaveURL(new RegExp(`/people/${id}$`));
  await expect(page.getByTestId("person-subtitle")).toHaveText("1925 – 1990 · verstorben");

  await page.goto(`/people/${id}/edit`);
  await expect(page.getByTestId("person-deceased")).toBeChecked();
  await expect(page.getByTestId("person-deceased")).toBeDisabled();
});
