import type { Page } from "@playwright/test";

import { test, expect, authFile, expectNoA11yViolations, expectNoHorizontalOverflow, httpError } from "../support/fixtures";
import { L, forbiddenNamesFor, fullName, mock } from "../support/mock";
import { openPersonManage, pickSource } from "../support/person";

/**
 * Auswahlfelder für Personen und Quellen: suchen beim Tippen auf dem Server,
 * die Seite selbst bringt keine Listen mehr mit. Speichert nichts.
 */
test.use({ storageState: authFile("editor") });

/** Bildschirmfotos zum Ansehen: Ordner in MERGE_SCREENS (wie die übrigen Specs). */
const shots = process.env.MERGE_SCREENS;
const START = L.founders.A;
const OTHER = mock.persons.find((p) => p.id !== START && p.familyKeys.includes("A") && p.familyName)!;

const popup = (page: Page) => page.getByTestId("picker-popup");

async function personField(page: Page) {
  await page.goto(`/people/${START}`);
  await openPersonManage(page);
  return page.getByRole("form", { name: "Beziehung hinzufügen" }).getByRole("combobox", { name: "Person" });
}

test("Personenauswahl: suchen, Tastatur, ändern, keine Treffer", async ({ page }) => {
  const field = await personField(page);
  const form = page.getByRole("form", { name: "Beziehung hinzufügen" });
  await field.fill(fullName(OTHER.id));
  await expect(popup(page).getByRole("option", { name: new RegExp(`^${fullName(OTHER.id)}`) }).first()).toHaveAttribute("aria-selected", "true");
  await expect(field).toHaveAttribute("aria-activedescendant", /.+/);
  await expectNoA11yViolations(page);

  // Pfeil hinunter und wieder hinauf, Enter wählt.
  await field.press("ArrowDown");
  await expect(popup(page).getByRole("option").first()).toHaveAttribute("aria-selected", "false");
  await field.press("ArrowUp");
  await field.press("Enter");
  await expect(form.getByRole("group", { name: "Person" })).toContainText(fullName(OTHER.id));
  await expect(popup(page)).toHaveCount(0);

  // „ändern“ führt zurück ins Suchfeld.
  await form.getByRole("button", { name: /Auswahl .* aufheben/ }).click();
  await expect(field).toBeFocused();
  await field.fill("Xyzzyq");
  await expect(popup(page)).toContainText("Keine Person gefunden.");
  await field.press("Escape");
  await expect(popup(page)).toHaveCount(0);
});

test("Personenauswahl: Enter wählt nie einen Treffer der vorigen Eingabe, späte Antworten zählen nicht", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const field = await personField(page);
  await field.fill(OTHER.givenName);
  await expect(popup(page).getByRole("option").first()).toBeVisible();

  await page.route("**/api/persons/pick?q=Xyzzyq*", async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  await field.fill("Xyzzyq");
  await expect(popup(page)).toContainText("Suche …");
  await expect(popup(page).getByRole("option")).toHaveCount(0);
  await field.press("Enter");
  await expect(field).toHaveValue("Xyzzyq");

  await field.fill(fullName(OTHER.id));
  await expect(popup(page).getByRole("option", { name: new RegExp(`^${fullName(OTHER.id)}`) }).first()).toBeVisible();
  release();
  await expect(popup(page).getByRole("option", { name: new RegExp(`^${fullName(OTHER.id)}`) }).first()).toBeVisible();
  await expect(popup(page)).not.toContainText("Keine Person gefunden.");
});

test("Fehler der Suche steht am Feld", async ({ page, consoleGuard }) => {
  consoleGuard.allow(httpError(429));
  const field = await personField(page);
  await page.route("**/api/persons/pick*", (route) => route.fulfill({ status: 429, json: { error: "Zu viele Anfragen." } }));
  await field.fill("Anna");
  await expect(popup(page).getByRole("alert")).toHaveText("Zu viele Anfragen.");
  await expect(popup(page).getByRole("option")).toHaveCount(0);
});

test("Quellenauswahl: suchen und wählen, Hinweis bei weiteren Treffern", async ({ page }) => {
  await page.goto(`/people/${START}`);
  const section = page.getByTestId("person-sources");
  await section.getByRole("button", { name: "Beleg hinzufügen" }).click();
  const form = section.getByRole("form", { name: "Beleg hinzufügen" });
  const title = mock.sources.find((s) => s.id === L.sources.churchBookA)!.title;
  await pickSource(form, title);
  await expectNoA11yViolations(page);

  await page.route("**/api/sources/pick*", (route) =>
    route.fulfill({ json: { items: [{ id: "x", title: "Erfundenes Taufbuch", kind: "CHURCH_BOOK", author: null, repository: "Archiv Probstadt", callNumber: "P 12" }], more: true } }),
  );
  await form.getByRole("button", { name: /Auswahl .* aufheben/ }).click();
  await expect(popup(page).getByRole("option", { name: "+ Neue Quelle anlegen…" })).toBeInViewport();
  await expect(page.getByTestId("picker-more")).toHaveText("Es gibt weitere Treffer — bitte genauer suchen.");
  await expect(popup(page).getByRole("option").first()).toContainText("Archiv Probstadt · P 12");
});

test("die Seite bringt keine Personenliste mit, verborgene sind nicht auffindbar", async ({ page, loginAs }) => {
  const html = await (await page.request.get(`/people/${START}`)).text();
  // Früher stand jede sichtbare Person im Seitentext — auch ohne Bezug.
  const known = mock.persons.filter((p) => p.familyKeys.includes("A") && html.includes(`"id":"${p.id}","givenName"`));
  expect(known.length).toBeLessThan(mock.persons.filter((p) => p.familyKeys.includes("A")).length / 2);

  const viewer = (await loginAs("viewer")).page;
  for (const name of forbiddenNamesFor(["A"]).slice(0, 5)) {
    const res = await viewer.request.get(`/api/persons/pick?q=${encodeURIComponent(name)}`);
    expect(await res.json(), name).toEqual({ items: [], more: false });
  }
});

for (const width of [390, 1440]) {
  test(`Ansicht bei ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const field = await personField(page);
    await field.fill("a");
    await expect(popup(page).getByRole("option").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await popup(page).evaluate((el) => el.scrollIntoView({ block: "end" }));
    if (shots) await page.screenshot({ path: `${shots}/auswahl-person-${width}.png` });
    await field.press("Escape");

    const section = page.getByTestId("person-sources");
    await section.getByRole("button", { name: "Beleg hinzufügen" }).click();
    await section.getByRole("combobox", { name: "Quelle", exact: true }).click();
    await expect(popup(page).getByRole("option").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    if (shots) await page.screenshot({ path: `${shots}/auswahl-quelle-${width}.png` });
    await page.keyboard.press("Escape");

    await page.getByTestId("merge-open").click();
    await page.getByPlaceholder("Name der doppelten Person…").fill("a");
    await expect(popup(page).getByRole("option").first()).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/auswahl-merge-${width}.png` });
  });
}
