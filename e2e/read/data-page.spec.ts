import type { Page } from "@playwright/test";

import { test, expect, authFile, expectNoA11yViolations, expectNoHorizontalOverflow } from "../support/fixtures";
import { openFold } from "../support/data-page";

/**
 * Seite „Daten“ (/admin/data): Gliederung nach dem, was man vorhat, selten
 * Gebrauchtes eingeklappt — und alles bleibt erreichbar. Der Importverlauf
 * ist vorgetäuscht, damit auch seine Bedienelemente da sind.
 */
const headings = (page: Page) =>
  page.locator("main").evaluate((main) => Array.from(main.querySelectorAll("h1,h2,h3,h4")).map((h) => `${h.tagName} ${h.textContent!.trim()}`));

async function fakeImports(page: Page) {
  const entry = {
    createdAt: "2026-03-12T10:00:00.000Z",
    finishedAt: null,
    format: "GEDCOM",
    fileSizeBytes: 1000,
    hasFile: true,
    userName: "Admin",
    sourceTreeId: "E2E",
    sourceSystemName: "Probeprogramm",
    summary: { created: 12, updated: 3, unchanged: 40, skippedEdited: 0, invalid: 0 },
    rawRecords: 20,
    followUp: null,
  };
  await page.route("**/api/import/batches?*", (route) =>
    route.fulfill({
      json: [
        { ...entry, id: "e2e-offen", status: "PENDING", fileName: "probe-offen.ged", supersededRawRecords: 0 },
        { ...entry, id: "e2e-fertig", status: "COMPLETED", fileName: "probe.ged", supersededRawRecords: 4 },
      ],
    }),
  );
  await page.route("**/api/import/sources", (route) =>
    route.fulfill({
      json: [
        {
          sourceTreeId: "E2E",
          letter: "A",
          color: 0,
          displayName: null,
          defaultName: "Import vom 12.03.2026",
          fileName: "probe.ged",
          persons: 12,
          batches: 1,
          firstImportAt: entry.createdAt,
          lastImportAt: entry.createdAt,
        },
      ],
    }),
  );
}

test.describe("Seite „Daten“ als Administrator", () => {
  test.use({ storageState: authFile("admin") });

  test("Abschnitte in Anwendersprache, eine h1, Überschriften ohne Sprung", async ({ page }) => {
    await fakeImports(page);
    await page.goto("/admin/data");
    await expect(page.getByTestId("import-sources")).toBeVisible();
    expect(await headings(page)).toEqual([
      "H1 Sichern und einspielen",
      "H2 Sichern und weitergeben",
      "H3 Sicherung herunterladen",
      "H3 Für andere Stammbaumprogramme",
      "H2 GEDCOM exportieren",
      "H2 Daten einspielen",
      "H3 GEDCOM importieren",
      "H3 Importe",
      "H4 Namen der Importe",
      "H3 Sicherung einspielen",
      "H2 Aufräumen",
      "H3 Orte für die Karte",
      "H3 Doppelte Einträge zusammenlegen",
    ]);
  });

  for (const width of [390, 1440]) {
    test(`${width} px: alle Bedienelemente erreichbar, Eingeklapptes per Tastatur zu öffnen`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await fakeImports(page);
      await page.goto("/admin/data");
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const link = (name: string) => page.getByRole("link", { name, exact: true });
      const importe = page.locator("#importe");

      // Ohne Aufklappen da.
      const open = [
        link("ZIP mit Bildern"),
        link("Nur JSON"),
        button("GEDCOM"),
        button("GEDCOM mit Bildern (ZIP)"),
        page.getByLabel("GEDCOM-Datei"),
        button("Vorschau der GEDCOM-Datei"),
        importe.getByRole("link", { name: "Originaldatei" }),
        importe.getByTestId("import-reread"),
        page.getByTestId("import-source-rename"),
        page.getByTestId("data-places-link").getByRole("link", { name: "Orte zuordnen", exact: true }),
        page.getByTestId("data-places-link").getByTestId("help-link"),
      ];
      for (const el of open) await expect(el).toBeVisible();

      // Eingeklappt: zuerst verborgen, nach dem Öffnen da.
      const backup = page.getByTestId("backup-import");
      const cleanup = page.getByTestId("duplicate-cleanup");
      const raw = importe.getByTestId("import-raw");
      const previews = importe.locator("details").filter({ hasText: "nicht ausgeführte Vorschau" });
      const folded = [
        page.getByLabel("Exportdatei (JSON oder ZIP)"),
        button("Vorschau der JSON/ZIP-Datei"),
        button("Import ausführen"),
        cleanup.getByTestId("duplicate-cleanup-search"),
        cleanup.getByTestId("help-link"),
        importe.getByRole("button", { name: "Überholte Rohdaten entfernen" }),
        importe.getByRole("button", { name: "Verwerfen" }),
        page.getByText("GEDCOM 5.5.1 mit Ereignissen"),
      ];
      for (const el of folded) await expect(el).toBeHidden();
      await backup.locator("summary").focus();
      await page.keyboard.press("Enter");
      await expect(backup).toHaveAttribute("open", "");
      const format = page.locator("details").filter({ hasText: "Was steht in der Datei?" });
      for (const d of [backup, cleanup, raw, previews, format]) await openFold(d);
      for (const el of folded) await expect(el).toBeVisible();

      if (width === 390) {
        for (const el of [...open, ...folded.slice(0, -1), ...[backup, cleanup, raw, previews, format].map((d) => d.locator("summary"))]) {
          const height = (await el.boundingBox())!.height;
          expect(Math.round(height), `Höhe von ${el}`).toBeGreaterThanOrEqual(44);
        }
      }
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        // Farbübergänge abwarten, sonst misst axe Zwischenfarben.
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
        await expectNoHorizontalOverflow(page);
        await expectNoA11yViolations(page);
        await page.screenshot({ path: info.outputPath(`daten-offen-${width}-${scheme}.png`), fullPage: true });
      }
    });
  }
});

for (const role of ["editor", "viewer"] as const) {
  test(`Seite „Daten“ als ${role}: nur Herunterladen, Hinweis statt Import, kein Aufräumen`, async ({ loginAs }, info) => {
    const { page } = await loginAs(role);
    await page.goto("/admin/data");
    await expect(page.getByRole("link", { name: "ZIP mit Bildern" })).toBeVisible();
    await expect(page.getByTestId("data-section-import")).toContainText("Nur Administratoren können Daten einspielen.");
    await expect(page.getByTestId("data-section-cleanup")).toHaveCount(0);
    await expect(page.getByTestId("backup-import")).toHaveCount(0);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
      await page.screenshot({ path: info.outputPath(`daten-${role}-${width}.png`), fullPage: true });
    }
  });
}
