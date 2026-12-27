import type { Page } from "@playwright/test";

import { test, expect, authFile, expectNoA11yViolations, expectNoHorizontalOverflow } from "../support/fixtures";
import { acceptConfirm } from "../support/confirm";
import { apiAs, deletePerson, IMPORT_TIMEOUT, uniq } from "../support/api";

/**
 * GEDCOM-Import mit falsch gewähltem Baum: Dateien ohne _UID und RIN, deren
 * laufende Nummern auf ganz andere Personen zeigen. Die Vorschau warnt und
 * sperrt das Ausführen, bis der Baum bestätigt und jede Person entschieden
 * ist („dieselbe“ oder „andere Person“). Nur erfundene Namen; importierte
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
const C = `E2E Zweifel${tag}`;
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
  for (const name of [A, B, C]) {
    const res = await api.get(`/api/persons?q=${encodeURIComponent(name)}&limit=200`);
    for (const p of (await res.json()) as { id: string; familyName: string | null }[]) if (p.familyName === name) await deletePerson(api, p.id);
  }
  await api.dispose();
});

test("falscher Baum: Warnung mit Beispielen, gesperrt bis zur Bestätigung, niemand überschrieben", async ({ page }, info) => {
  await preview(page, `recht-${tag}.ged`, FILE_A);
  await page.getByRole("button", { name: "GEDCOM-Import ausführen" }).click();
  await acceptConfirm(page, "Import ausführen", "Import jetzt ausführen?");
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
  // Bestätigt, aber nichts entschieden: ebenso, mit der Zahl der offenen Fälle.
  const undecided = await api.post(`/api/import/gedcom/${batchId}/apply`, { data: { confirmTreeMismatch: true } });
  expect(undecided.status()).toBe(409);
  expect(await undecided.json()).toMatchObject({ undecided: 4 });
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
  const doubtful = page.getByTestId("gedcom-doubtful");
  const status = page.getByTestId("gedcom-doubtful-status");
  await box.check();
  await expect(run).toBeDisabled(); // das Kästchen entscheidet über niemanden
  await expect(status).toHaveText("0 von 4 entschieden, noch 4 offen.");
  await doubtful.getByRole("button", { name: "Alle als andere Person" }).click();
  await expect(status).toHaveText("Alles entschieden.");
  await expect(run).toBeEnabled();
  await select.selectOption("new");
  await expect(warning).toHaveCount(0);
  await expect(doubtful).toHaveCount(0);
  await expect(run).toBeEnabled();
  await select.selectOption(value!);
  await expect(warning).toBeVisible();
  await expect(box).not.toBeChecked();
  await expect(status).toHaveText("0 von 4 entschieden, noch 4 offen.");
  await doubtful.getByRole("button", { name: "Alle als andere Person" }).click();
  await expect(run).toBeDisabled(); // … und die Entscheidungen bestätigen nicht den Baum

  await box.check();
  await run.click();
  await acceptConfirm(page, "Import ausführen", "Zweifelsfälle: ");
  await expect(page.getByTestId("gedcom-result")).toContainText("Personen: 4 neu, 0 aktualisiert", { timeout: IMPORT_TIMEOUT });
});

test("Zweifelsfälle: gesperrt, bis jeder einzeln entschieden ist; dieselbe wird aktualisiert, andere neu angelegt", async ({ page }, info) => {
  const letters = [..."abcdefghijkl"];
  const base: [string, "M" | "F", number][] = letters.map((l, i) => [`Person${l}`, "M", 1700 + i * 10]);
  await preview(page, `zweifel-${tag}.ged`, gedcom(C, base));
  await page.getByRole("button", { name: "GEDCOM-Import ausführen" }).click();
  await acceptConfirm(page, "Import ausführen", "Import jetzt ausführen?");
  await expect(page.getByTestId("gedcom-result")).toBeVisible({ timeout: IMPORT_TIMEOUT });

  // Zwei von zwölf passen nicht: unter der Schwelle der Baum-Warnung.
  const changed = base.map((p, i): typeof p => (i === 2 ? ["Bertold", "M", 1911] : i === 3 ? ["Emma", "F", 1920] : p));
  await preview(page, `zweifel2-${tag}.ged`, gedcom(C, changed));
  const select = page.getByLabel("Baum wählen");
  await select.selectOption((await select.locator("option", { hasText: `zweifel-${tag}.ged` }).getAttribute("value"))!);

  const doubtful = page.getByTestId("gedcom-doubtful");
  await expect(doubtful).toContainText("Bitte entscheiden: 2 Personen");
  await expect(page.getByTestId("gedcom-mismatch")).toHaveCount(0);
  await expect(doubtful.getByTestId("help-link")).toHaveAttribute("href", "/hilfe/import-und-export#zweifelsfaelle-entscheiden");
  const row = (name: string) => doubtful.getByTestId("gedcom-doubtful-row").filter({ hasText: name });
  const bertold = row("Bertold");
  const emma = row("Emma");
  await expect(bertold).toContainText("Personc");
  await expect(bertold).toContainText("* 1720");
  await expect(emma).toContainText("weiblich");
  await expect(emma).toContainText("männlich");
  // Nichts vorausgewählt.
  await expect(doubtful.getByRole("radio", { checked: true })).toHaveCount(0);
  const run = page.getByRole("button", { name: "GEDCOM-Import ausführen" });
  await expect(run).toBeDisabled();
  await expect(page.getByTestId("gedcom-blocked")).toContainText("Bei 2 Personen ist noch nicht entschieden");

  const photos = async (state: string) => {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
      await doubtful.screenshot({ path: info.outputPath(`entscheiden-${state}-${width}.png`) });
    }
  };
  await photos("offen");
  await expectNoA11yViolations(page);

  // Sprung vom gesperrten Knopf zur ersten offenen Person; Wahl per Tastatur.
  const jump = page.getByRole("button", { name: "Zur nächsten offenen Entscheidung" });
  await jump.click();
  await expect(bertold.getByRole("radio", { name: "Dieselbe Person — aktualisieren" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(bertold.getByRole("radio", { name: "Dieselbe Person — aktualisieren" })).toBeChecked();
  await expect(bertold).toContainText("entschieden");
  await expect(page.getByTestId("gedcom-doubtful-status")).toHaveText("1 von 2 entschieden, noch 1 offen.");
  await expect(run).toBeDisabled();
  await jump.click();
  await expect(emma.getByRole("radio").first()).toBeFocused();

  // „Alle als andere Person“ lässt schon Entschiedenes stehen.
  await doubtful.getByTestId("gedcom-doubtful-all-new").click();
  await expect(bertold.getByRole("radio", { name: "Dieselbe Person — aktualisieren" })).toBeChecked();
  await expect(emma.getByRole("radio", { name: "Andere Person — neu anlegen" })).toBeChecked();
  await expect(page.getByTestId("gedcom-what-doubtful")).toContainText("1 als dieselbe Person aktualisiert, 1 als andere Person neu angelegt");
  await photos("entschieden");
  await expectNoA11yViolations(page);

  await run.click();
  await acceptConfirm(page, "Import ausführen", "Zweifelsfälle: ");
  await expect(page.getByTestId("gedcom-result")).toContainText("Personen: 1 neu", { timeout: IMPORT_TIMEOUT });
  await expect(page.getByTestId("gedcom-result")).toContainText("1 mit vorhandenen Personen verknüpft");
  const api = await apiAs("admin");
  const found = (await (await api.get(`/api/persons?q=${encodeURIComponent(C)}&limit=50`)).json()) as { givenName: string; familyName: string | null }[];
  const names = found.filter((p) => p.familyName === C).map((p) => p.givenName);
  expect(names).toHaveLength(13);
  expect(names).toEqual(expect.arrayContaining(["Personc", "Persond", "Emma"]));
  expect(names).not.toContain("Bertold");
  await api.dispose();
});

test("viele Zweifelsfälle: Liste scrollt in sich, spätere Seiten werden für den Sprung nachgeladen", async ({ page }, info) => {
  const many = (given: string, year: number, sex: "M" | "F"): [string, "M" | "F", number][] =>
    Array.from({ length: 60 }, (_, i) => [`${given}${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`, sex, year]);
  await preview(page, `viele-${tag}.ged`, gedcom(A, many("Alt", 1700, "M")));
  await page.getByRole("button", { name: "GEDCOM-Import ausführen" }).click();
  await acceptConfirm(page, "Import ausführen", "Import jetzt ausführen?");
  await expect(page.getByTestId("gedcom-result")).toBeVisible({ timeout: IMPORT_TIMEOUT });
  await preview(page, `viele2-${tag}.ged`, gedcom(B, many("Neu", 1900, "F")));
  const select = page.getByLabel("Baum wählen");
  await select.selectOption((await select.locator("option", { hasText: `viele-${tag}.ged` }).getAttribute("value"))!);
  const doubtful = page.getByTestId("gedcom-doubtful");
  const rows = doubtful.getByTestId("gedcom-doubtful-row");
  await expect(rows).toHaveCount(50);
  await expect(doubtful.getByTestId("gedcom-doubtful-scroll")).toBeVisible();
  for (let i = 0; i < 50; i++) await rows.nth(i).getByRole("radio", { name: "Andere Person — neu anlegen" }).check();
  await page.getByRole("button", { name: "Zur nächsten offenen Entscheidung" }).click();
  await expect(rows).toHaveCount(60);
  await expect(rows.nth(50).getByRole("radio").first()).toBeFocused();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
    await doubtful.screenshot({ path: info.outputPath(`viele-${width}.png`) });
  }
});
