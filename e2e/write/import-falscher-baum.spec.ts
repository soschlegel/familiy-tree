import type { Page } from "@playwright/test";

import { test, expect, authFile, expectNoA11yViolations, expectNoHorizontalOverflow } from "../support/fixtures";
import { apiAs, deletePerson, IMPORT_TIMEOUT, uniq } from "../support/api";

/**
 * GEDCOM-Import mit falsch gewähltem Baum: Dateien ohne _UID und RIN, deren
 * laufende Nummern auf ganz andere Personen zeigen. Die Vorschau warnt und
 * sperrt das Ausführen bis zur Bestätigung. Nur erfundene Namen; importierte
 * Personen werden am Ende gelöscht, offene Vorschauen verworfen.
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: authFile("admin") });

const tag = uniq();
const A = `E2E Recht${tag}`;
const B = `E2E Falsch${tag}`;
const batches: string[] = [];

const gedcom = (surname: string, persons: [string, "M" | "F", number][]) =>
  [
    "0 HEAD",
    "1 GEDC",
    "2 VERS 5.5.1",
    "1 CHAR UTF-8",
    "1 SOUR E2EPROGRAMM",
    ...persons.flatMap(([given, sex, year], i) => [`0 @I${i + 1}@ INDI`, `1 NAME ${given} /${surname}/`, `1 SEX ${sex}`, "1 BIRT", `2 DATE ${year}`]),
    "0 TRLR",
    "",
  ].join("\n");

const FILE_A = gedcom(A, [["Hans", "M", 1850], ["Maria", "F", 1855], ["Otto", "M", 1880], ["Lena", "F", 1882]]);
const FILE_B = gedcom(B, [["Emil", "M", 1901], ["Klara", "F", 1904], ["Ruth", "F", 1930], ["Uwe", "M", 1933]]);
const upload = (name: string, content: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(content, "utf8") });

async function preview(page: Page, name: string, content: string) {
  await page.goto("/admin/data");
  await page.getByLabel("GEDCOM-Datei").setInputFiles(upload(name, content));
  const response = page.waitForResponse((r) => r.url().endsWith("/api/import/gedcom") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Vorschau der GEDCOM-Datei" }).click();
  const id = (await (await response).json()).batchId as string;
  batches.push(id);
  await expect(page.getByTestId("gedcom-preview")).toBeVisible();
  return id;
}

test.afterAll(async () => {
  const api = await apiAs("admin");
  for (const id of batches) await api.delete(`/api/import/gedcom/${id}`);
  for (const name of [A, B]) {
    const res = await api.get(`/api/persons?q=${encodeURIComponent(name)}&limit=50`);
    for (const p of (await res.json()) as { id: string; familyName: string | null }[]) if (p.familyName === name) await deletePerson(api, p.id);
  }
  await api.dispose();
});

test("falscher Baum: Warnung mit Beispielen, gesperrt bis zur Bestätigung, niemand überschrieben", async ({ page }, info) => {
  page.on("dialog", (d) => void d.accept());
  await preview(page, `recht-${tag}.ged`, FILE_A);
  await page.getByRole("button", { name: "GEDCOM-Import ausführen" }).click();
  await expect(page.getByTestId("gedcom-result")).toBeVisible({ timeout: IMPORT_TIMEOUT });

  const batchId = await preview(page, `falsch-${tag}.ged`, FILE_B);
  await expect(page.getByTestId("gedcom-mismatch")).toHaveCount(0);
  const select = page.getByLabel("Baum wählen");
  const value = await select.locator("option", { hasText: `recht-${tag}.ged` }).getAttribute("value");
  await select.selectOption(value!);

  const warning = page.getByTestId("gedcom-mismatch");
  await expect(warning).toContainText("Diese Datei passt vermutlich nicht zum gewählten Baum");
  await expect(warning).toContainText("4 von 4 Personen");
  await expect(page.getByTestId("gedcom-mismatch-examples")).toContainText(`in der Datei „Emil ${B} (*1901)“, in der App „Hans ${A} (*1850)“`);
  await expect(page.getByTestId("gedcom-tile-changed")).toContainText("0");
  const run = page.getByRole("button", { name: "GEDCOM-Import ausführen" });
  await expect(run).toBeDisabled();
  await expect(page.getByTestId("gedcom-blocked")).toBeVisible();

  // Auch der Server lehnt ohne Bestätigung ab.
  const api = await apiAs("admin");
  const direct = await api.post(`/api/import/gedcom/${batchId}/apply`, { data: {} });
  expect(direct.status()).toBe(409);
  await api.dispose();

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
    await warning.scrollIntoViewIfNeeded();
    await page.getByTestId("gedcom-preview").screenshot({ path: info.outputPath(`warnung-${width}.png`) });
  }
  await expectNoA11yViolations(page);

  // Anderer Baum: Warnung und Sperre sind weg; zurück: Bestätigung ist wieder nötig.
  const box = page.getByLabel("Ich habe den gewählten Baum geprüft und möchte trotzdem importieren.");
  await box.check();
  await expect(run).toBeEnabled();
  await select.selectOption("new");
  await expect(warning).toHaveCount(0);
  await expect(run).toBeEnabled();
  await select.selectOption(value!);
  await expect(warning).toBeVisible();
  await expect(box).not.toBeChecked();
  await expect(run).toBeDisabled();

  await box.check();
  await run.click();
  await expect(page.getByTestId("gedcom-result")).toContainText("Personen: 4 neu, 0 aktualisiert", { timeout: IMPORT_TIMEOUT });
});
