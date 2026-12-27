import { test, expect, authFile, expectNoA11yViolations } from "../support/fixtures";
import { mock } from "../support/mock";

/**
 * Linke Spalte der Personenseite (app/people/[id]/page.tsx, `person-aside`):
 * Die Familie ist auch bei niedrigem Fenster ohne Suchen auffindbar — die
 * Zeile „Familie“ haftet am unteren Rand der Spalte und springt hin.
 */
const ID = "mock-p-001";
const partners = mock.relationships.filter((r) => r.type === "PARTNER_OF" && [r.fromPersonId, r.toPersonId].includes(ID)).length;
const children = mock.relationships.filter((r) => r.type === "PARENT_OF" && r.fromPersonId === ID).length;

test.use({ storageState: authFile("admin") });

test.describe("Computer, niedriges Fenster (1440 × 800)", () => {
  test.use({ viewport: { width: 1440, height: 800 } });

  test("Zeile „Familie“ ist ohne Scrollen sichtbar und führt zu Partner und Kindern", async ({ page }) => {
    expect(partners, "Mock-Daten: Person mit Partner").toBeGreaterThan(0);
    expect(children, "Mock-Daten: Person mit mehreren Kindern").toBeGreaterThan(1);
    await page.goto(`/people/${ID}`);
    const aside = page.getByTestId("person-aside");
    // Ausgangslage: Die Kinder liegen unter der Kante.
    await expect(aside.getByTestId("relatives-children")).not.toBeInViewport();
    await expect(aside.getByRole("heading", { name: "Familie", exact: true })).toBeInViewport({ ratio: 1 });
    const jump = aside.getByRole("link", { name: /^Zur Familie: / });
    await expect(jump).toBeInViewport({ ratio: 1 });
    await expect(jump).toContainText(`${partners} Partner · ${children} Kinder`);

    // Per Tastatur: Enter holt die Gruppen ins Bild, die Überschrift bleibt.
    await jump.focus();
    await page.keyboard.press("Enter");
    await expect(aside.getByTestId("relatives-partners")).toBeInViewport({ ratio: 1 });
    await expect(aside.getByTestId("relatives-children")).toBeInViewport();
    await expect(aside.getByRole("heading", { name: "Familie", exact: true })).toBeInViewport({ ratio: 1 });
    await expectNoA11yViolations(page);
  });

  test("per Tab erreichte Knöpfe liegen nicht unter der haftenden Zeile", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 600 });
    await page.goto(`/people/${ID}`);
    const aside = page.getByTestId("person-aside");
    await aside.getByRole("link", { name: "Bearbeiten" }).focus();
    const merge = aside.getByTestId("merge-open");
    for (let i = 0; i < 6 && !(await merge.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(merge).toBeFocused();
    const [button, bar] = [(await merge.boundingBox())!, (await aside.getByTestId("person-family-bar").boundingBox())!];
    expect(button.y + button.height).toBeLessThanOrEqual(bar.y + 1);
  });
});

test.describe("Telefon (390 px)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Familie steht unter dem Kopf, ohne haftende Zeile und Sprungmarke", async ({ page }) => {
    await page.goto(`/people/${ID}`);
    const aside = page.getByTestId("person-aside");
    await expect(aside.getByRole("heading", { name: "Familie", exact: true })).toBeVisible();
    await expect(aside.getByTestId("person-family-jump")).toBeHidden();
    await expect(aside.getByTestId("person-family-bar")).toHaveCSS("position", "static");
    for (const name of ["Im Stammbaum zeigen", "Lebensweg auf der Karte"]) {
      expect((await aside.getByRole("link", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  });
});
