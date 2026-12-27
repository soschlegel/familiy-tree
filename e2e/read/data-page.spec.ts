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
        { ...entry, id: "e2e-json", status: "COMPLETED", format: "JSON", fileName: "sicherung.zip", sourceTreeId: null, rawRecords: 0, supersededRawRecords: 0 },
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
          displayName: "Stammbaum Tante Erika",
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
      "H2 Aufräumen",
      "H3 Orte für die Karte",
      "H2 Für Fachleute",
      "H3 Aufbau der GEDCOM-Datei",
      "H3 Rohdaten der Importe",
      "H3 Doppelte Einträge zusammenlegen",
      "H3 Sicherung einspielen",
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
        importe.getByRole("link", { name: "Originaldatei" }).first(),
        importe.getByTestId("import-raw-link"),
        importe.getByTestId("import-reread"),
        page.getByTestId("import-source-rename"),
        page.getByTestId("data-places-link").getByRole("link", { name: "Orte zuordnen", exact: true }),
        page.getByTestId("data-places-link").getByTestId("help-link"),
      ];
      for (const el of open) await expect(el).toBeVisible();

      // Eingeklappt: zuerst verborgen, nach dem Öffnen da.
      const backup = page.getByTestId("backup-import");
      const cleanup = page.getByTestId("duplicate-cleanup");
      const raw = page.getByTestId("data-section-experts").getByTestId("import-raw");
      const previews = importe.locator("details").filter({ hasText: "nicht ausgeführte Vorschau" });
      const folded = [
        page.getByLabel("Exportdatei (JSON oder ZIP)"),
        button("Vorschau der JSON/ZIP-Datei"),
        button("Import ausführen"),
        cleanup.getByTestId("duplicate-cleanup-search"),
        cleanup.getByTestId("help-link"),
        raw.getByRole("button", { name: "Überholte Rohdaten entfernen" }),
        importe.getByRole("button", { name: "Verwerfen" }),
        page.getByText("GEDCOM 5.5.1 mit Ereignissen"),
      ];
      for (const el of folded) await expect(el).toBeHidden();
      await backup.locator("summary").focus();
      await page.keyboard.press("Enter");
      await expect(backup).toHaveAttribute("open", "");
      const format = page.getByTestId("gedcom-format");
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

test.describe("Rohdaten der Importe", () => {
  test.use({ storageState: authFile("admin") });

  test("je Import eine Zeile mit Namen; der Verweis im Verlauf öffnet die Karte; Entfernen fragt nach", async ({ page }) => {
    await fakeImports(page);
    const pruned: unknown[] = [];
    await page.route("**/api/import/batches/prune", (route) => {
      pruned.push(route.request().postDataJSON());
      return route.fulfill({ json: { count: 4 } });
    });
    const questions: string[] = [];
    page.on("dialog", (d) => {
      questions.push(d.message());
      void d.accept();
    });
    await page.goto("/admin/data");

    // Verweis nur bei Importen mit Rohdaten.
    const links = page.getByTestId("import-raw-link");
    await expect(page.getByTestId("import-entry")).toHaveCount(2);
    await expect(links).toHaveCount(1);
    await links.click();
    const card = page.getByTestId("import-raw");
    await expect(card).toHaveAttribute("open", "");
    await expect(card).toBeInViewport();

    const rows = card.getByTestId("import-raw-entry");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Stammbaum Tante Erika");
    await expect(rows.nth(0)).toContainText("Datei probe.ged");
    await expect(rows.nth(0)).toContainText("20 Rohdatensätze, davon 4 überholt");
    await expect(rows.nth(1)).toContainText("sicherung.zip");
    await expect(rows.nth(1).getByRole("button")).toHaveCount(0);

    await rows.nth(0).getByRole("button", { name: "Überholte Rohdaten entfernen" }).click();
    await expect(card.getByRole("status")).toHaveText("4 überholte Rohdatensätze entfernt.");
    expect(questions).toEqual(["4 überholte Rohdatensätze dieses Laufs endgültig entfernen? Die Originaldatei bleibt."]);
    expect(pruned).toEqual([{ batchId: "e2e-fertig" }]);
  });
});

test.describe("Aufgeklapptes merkt sich das Gerät", () => {
  test.use({ storageState: authFile("admin") });
  const open = (page: Page) =>
    page.locator("main details[open]").evaluateAll((all) => all.map((d) => (d as HTMLElement).dataset.testid ?? "vorschauen"));

  test("nach Neuladen und Wiederkommen offen, Zugeklapptes wieder zu; schon die Antwort des Servers stimmt", async ({ page }) => {
    await fakeImports(page);
    await page.goto("/admin/data");
    await expect(page.getByTestId("import-entry")).toHaveCount(2);
    expect(await open(page)).toEqual([]);
    const previews = page.locator("#importe details");
    for (const d of [previews, page.getByTestId("import-raw"), page.getByTestId("backup-import")]) await openFold(d);

    await expect.poll(async () => (await page.context().cookies()).find((c) => c.name === "daten-offen")?.value ?? "").toMatch(/^[A-Za-z0-9_-]+~import-raw\.backup-import\.import-previews$/);
    const html = await (await page.request.get("/admin/data")).text();
    expect(html).toMatch(/<details[^>]*data-testid="backup-import"[^>]* open=""|<details[^>]* open=""[^>]*data-testid="backup-import"/);
    expect(html).not.toMatch(/<details[^>]*data-testid="duplicate-cleanup"[^>]* open=""|<details[^>]* open=""[^>]*data-testid="duplicate-cleanup"/);

    await page.reload();
    await expect(previews).toBeVisible();
    expect(await open(page)).toEqual(["vorschauen", "import-raw", "backup-import"]);
    // Offen erschienen: die Zeilen werden auch ohne Klick geladen.
    await expect(page.getByTestId("import-raw-entry")).toHaveCount(2);

    // Zuklappen, innerhalb der App weggehen und mit „Zurück“ wiederkommen.
    await page.getByTestId("backup-import").locator("summary").click();
    await expect(page.getByTestId("backup-import")).not.toHaveAttribute("open", "");
    await page.getByTestId("data-places-link").getByRole("link", { name: "Orte zuordnen", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/places/);
    await page.goBack();
    await expect(previews).toBeVisible();
    expect(await open(page)).toEqual(["vorschauen", "import-raw"]);
  });

  for (const [name, broken] of [
    ["wirft Fehler", true],
    ["verwirft alles", false],
  ] as const) {
    test(`Speicher ${name}: Aufklappen geht, nach Neuladen ist alles zu`, async ({ page }) => {
      await page.addInitScript((broken) => {
        const fail = () => {
          if (broken) throw new DOMException("gesperrt", "SecurityError");
          return "";
        };
        Object.defineProperty(document, "cookie", { configurable: true, get: fail, set: fail });
      }, broken);
      await fakeImports(page);
      await page.goto("/admin/data");
      await expect(page.getByTestId("import-entry")).toHaveCount(2);
      await openFold(page.getByTestId("import-raw"));
      await expect(page.getByTestId("import-raw-entry")).toHaveCount(2);
      await page.reload();
      await expect(page.getByTestId("import-entry")).toHaveCount(2);
      expect(await open(page)).toEqual([]);
    });
  }
});

for (const role of ["editor", "viewer"] as const) {
  test(`Seite „Daten“ als ${role}: Herunterladen und Aufbau der Datei, Hinweis statt Import, kein Aufräumen`, async ({ loginAs }, info) => {
    const { page } = await loginAs(role);
    await page.goto("/admin/data");
    await expect(page.getByRole("link", { name: "ZIP mit Bildern" })).toBeVisible();
    await expect(page.getByTestId("data-section-import")).toContainText("Nur Administratoren können Daten einspielen.");
    await expect(page.getByTestId("data-section-cleanup")).toHaveCount(0);
    const experts = page.getByTestId("data-section-experts");
    await expect(experts.locator("details")).toHaveCount(1);
    await openFold(experts.getByTestId("gedcom-format"));
    await expect(experts).toContainText("GEDCOM 5.5.1");
    for (const id of ["backup-import", "duplicate-cleanup", "import-raw",]) await expect(page.getByTestId(id)).toHaveCount(0);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
      await page.screenshot({ path: info.outputPath(`daten-${role}-${width}.png`), fullPage: true });
    }
  });
}
