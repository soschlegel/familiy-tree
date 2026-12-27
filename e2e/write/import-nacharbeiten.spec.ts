import { test, expect, authFile, expectNoA11yViolations, expectNoHorizontalOverflow } from "../support/fixtures";
import { acceptConfirm } from "../support/confirm";

/**
 * Importverlauf: Ein nach dem Schreiben der Daten unterbrochener Import lässt
 * sich fortsetzen. Einen Neustart mitten im Import kann der Test nicht
 * auslösen — die Antworten des Servers sind deshalb nachgestellt; den Ablauf
 * dahinter prüft tests/import-nacharbeiten.db.test.ts.
 */
test.use({ storageState: authFile("admin") });

test("unterbrochener Import: offene Nacharbeiten sichtbar, fortsetzen, Ergebnis mit Zahlen", async ({ page }, info) => {
  let done = false;
  let posted: unknown = null;
  let polls = 0;
  await page.route("**/api/import/batches?*", (route) =>
    route.fulfill({
      json: [
        {
          id: "e2e-unterbrochen",
          createdAt: "2026-03-12T10:00:00.000Z",
          finishedAt: null,
          status: "COMPLETED",
          format: "GEDCOM",
          fileName: "stammbaum-probe.ged",
          fileSizeBytes: 1000,
          hasFile: true,
          userName: "Admin",
          sourceTreeId: "E2E",
          sourceSystemName: "Probeprogramm",
          summary: { created: 12, updated: 3, unchanged: 40, skippedEdited: 0, invalid: 0 },
          rawRecords: 20,
          supersededRawRecords: 0,
          followUp: done ? null : { deletions: 3, photos: 5, running: false },
        },
      ],
    }),
  );
  await page.route("**/api/import/gedcom/e2e-unterbrochen/apply", async (route) => {
    if (route.request().method() === "POST") {
      posted = route.request().postDataJSON();
      return route.fulfill({ status: 202, json: { state: "running", startedAt: "2026-03-12T10:05:00.000Z" } });
    }
    if (++polls < 2) return route.fulfill({ json: { state: "running" } });
    done = true;
    return route.fulfill({
      json: { state: "done", result: { deleted: [{ kind: "persons", count: 2 }, { kind: "events", count: 1 }], deleteErrors: [], photos: { stored: 4, skipped: 0, failed: [{}] } } },
    });
  });

  await page.goto("/admin/data");
  const entry = page.getByTestId("import-entry");
  await expect(entry.getByTestId("import-follow-up")).toHaveText("Daten übernommen, aber danach unterbrochen. Noch offen: 3 Löschungen und 5 Fotos.");
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
    await page.locator("#importe").screenshot({ path: info.outputPath(`verlauf-${width}.png`) });
  }
  await expectNoA11yViolations(page);

  await entry.getByTestId("import-resume").click();
  await acceptConfirm(page, "Fortsetzen", "Nacharbeiten von „stammbaum-probe.ged“ fortsetzen?", "Noch offen: 3 Löschungen und 5 Fotos.", "endgültig gelöscht");
  await expect(page.locator("#importe")).toContainText("Nacharbeiten abgeschlossen: 3 Einträge gelöscht, 4 Fotos gespeichert, 0 schon vorhanden, 1 fehlgeschlagen.");
  expect(posted).toEqual({});
  await expect(entry.getByTestId("import-follow-up")).toHaveCount(0);
  await expect(entry.getByTestId("import-resume")).toHaveCount(0);
});
