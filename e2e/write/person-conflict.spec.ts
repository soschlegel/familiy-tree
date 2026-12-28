import { test, expect, authFile, expectNoA11yViolations, expectNoHorizontalOverflow, httpError } from "../support/fixtures";
import { apiAs, createPerson, deletePerson, uniq } from "../support/api";

/**
 * Zwei Bearbeiter an derselben Person: Zwischen Laden und Speichern des
 * Formulars ändert jemand anderes die Person über die API.
 */
test.use({ storageState: authFile("editor") });

const ids: string[] = [];

test.afterAll(async () => {
  const api = await apiAs("admin");
  for (const id of ids) await deletePerson(api, id);
  await api.dispose();
});

async function person(data: Record<string, unknown> = {}) {
  const api = await apiAs("editor");
  const p = await createPerson(api, { givenName: `E2E Konflikt${uniq()}`, familyName: "Testfall", ...data });
  ids.push(p.id);
  await api.dispose();
  return p.id;
}

/** Änderung von jemand anderem. */
async function elsewhere(id: string, data: Record<string, unknown>) {
  const api = await apiAs("admin");
  const res = await api.patch(`/api/persons/${id}`, { data });
  expect(res.status(), await res.text()).toBe(200);
  await api.dispose();
}

async function stored(id: string) {
  const api = await apiAs("editor");
  const detail = await (await api.get(`/api/persons/${id}`)).json();
  await api.dispose();
  return detail.person as Record<string, unknown>;
}

test("verschiedene Felder: beides bleibt, ohne Rückfrage", async ({ page }) => {
  const id = await person();
  await page.goto(`/people/${id}/edit`);
  await page.getByLabel("Notizen").fill("Meine Notiz.");
  await elsewhere(id, { birthPlace: "Musterdorf" });
  await page.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page).toHaveURL(`/people/${id}`);
  await expect(page.getByTestId("person-birth")).toContainText("Musterdorf");
  await expect(page.getByRole("region", { name: "Notizen" })).toContainText("Meine Notiz.");
});

test("dieselben Felder: Meldung, Entscheidung je Feld, erneut speichern", async ({ page, consoleGuard }, testInfo) => {
  consoleGuard.allow(httpError(409));
  const id = await person({ birthPlace: "Altdorf", birthDate: "1850" });
  await page.goto(`/people/${id}/edit`);
  await page.getByLabel("Geburtsort").fill("Beispielstadt");
  await page.getByLabel("Geburtsdatum").fill("12.03.1850");
  await page.getByLabel("Notizen").fill("Meine Notiz.");
  await elsewhere(id, { birthPlace: "Musterdorf", birthDate: "um 1850", nickname: "Anni" });
  const save = page.getByRole("button", { name: "Änderungen speichern" });
  await save.click();

  const alert = page.getByRole("alert").filter({ hasText: "Inzwischen von jemand anderem geändert" });
  await expect(alert).toContainText("Geburtsdatum, Geburtsort");
  await expect(alert).toContainText("hier übernommen: Rufname / Spitzname");
  await expect(alert).toBeFocused();
  const place = page.getByTestId("conflict-birthPlace");
  const date = page.getByTestId("conflict-birthDate");
  await expect(place).toContainText("Musterdorf");
  await expect(date).toContainText("um 1850");
  // Eingaben sind noch da, gespeichert ist nichts davon.
  await expect(page.getByLabel("Geburtsort")).toHaveValue("Beispielstadt");
  await expect(page.getByLabel("Notizen")).toHaveValue("Meine Notiz.");
  await expect(page.getByLabel("Rufname / Spitzname")).toHaveValue("Anni");
  expect(await stored(id)).toMatchObject({ birthPlace: "Musterdorf", notes: null });

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`konflikt-${width}.png`), fullPage: true });
  }
  await expectNoA11yViolations(page);

  // Ohne Entscheidung wird nicht gespeichert.
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "Bitte entscheide bei jedem genannten Feld" })).toBeVisible();
  await expect(page).toHaveURL(`/people/${id}/edit`);

  // Hilfe im Fenster: Eingaben und offene Rückfrage bleiben.
  await page.getByTestId("help-link").click();
  const help = page.getByTestId("help-window");
  await expect(help.getByRole("heading", { level: 2 })).toHaveText("Wenn jemand anderes gleichzeitig etwas ändert");
  await page.goBack();
  await expect(help).toHaveCount(0);
  await expect(page).toHaveURL(`/people/${id}/edit`);
  await expect(page.getByLabel("Geburtsort")).toHaveValue("Beispielstadt");
  await expect(page.getByLabel("Notizen")).toHaveValue("Meine Notiz.");

  // Umentscheiden holt die eigene Eingabe zurück.
  await place.getByLabel("Heutigen Wert übernehmen").check();
  await expect(page.getByLabel("Geburtsort")).toHaveValue("Musterdorf");
  await place.getByLabel("Meine Eingabe behalten").check();
  await expect(page.getByLabel("Geburtsort")).toHaveValue("Beispielstadt");
  await date.getByLabel("Heutigen Wert übernehmen").check();
  await expect(page.getByLabel("Geburtsdatum")).toHaveValue("um 1850");

  await save.click();
  await expect(page).toHaveURL(`/people/${id}`);
  await expect(page.getByTestId("person-birth")).toContainText("um 1850 in Beispielstadt");
  expect(await stored(id)).toMatchObject({ birthPlace: "Beispielstadt", notes: "Meine Notiz.", nickname: "Anni" });
});

test("während der Rückfrage noch einmal geändert: neue Rückfrage", async ({ page, consoleGuard }) => {
  consoleGuard.allow(httpError(409));
  const id = await person();
  await page.goto(`/people/${id}/edit`);
  await page.getByLabel("Geburtsort").fill("Beispielstadt");
  await elsewhere(id, { birthPlace: "Musterdorf" });
  const save = page.getByRole("button", { name: "Änderungen speichern" });
  await save.click();
  const place = page.getByTestId("conflict-birthPlace");
  await place.getByLabel("Meine Eingabe behalten").check();
  await elsewhere(id, { birthPlace: "Neudorf" });
  await save.click();
  await expect(place).toContainText("Neudorf");
  await expect(place.getByLabel("Meine Eingabe behalten")).not.toBeChecked();
  // Weitertippen im Feld gilt als Entscheidung für die eigene Eingabe.
  await page.getByLabel("Geburtsort").fill("Beispielstadt Nord");
  await expect(place.getByLabel("Meine Eingabe behalten")).toBeChecked();
  await save.click();
  await expect(page).toHaveURL(`/people/${id}`);
  expect(await stored(id)).toMatchObject({ birthPlace: "Beispielstadt Nord" });
});

test("neue Sterbeangabe: „verstorben“ bleibt, Datumsfehler zeigt das neue Datum", async ({ page, consoleGuard }) => {
  consoleGuard.allow(httpError(409));
  consoleGuard.allow(httpError(400));
  const save = page.getByRole("button", { name: "Änderungen speichern" });

  // Häkchen entfernt, inzwischen steht ein Sterbedatum da: Hinweis ohne Auswahl.
  const a = await person({ deceased: true });
  await page.goto(`/people/${a}/edit`);
  await page.getByTestId("person-deceased").uncheck();
  await elsewhere(a, { deathDate: "1990" });
  await save.click();
  await expect(page.getByTestId("conflict-deceased")).toContainText("Inzwischen ist eine Sterbeangabe eingetragen");
  await expect(page.getByTestId("conflict-deceased").getByRole("radio")).toHaveCount(0);
  await expect(page.getByLabel("Sterbedatum")).toHaveValue("1990");
  await expect(page.getByTestId("person-deceased")).toBeChecked();
  await save.click();
  await expect(page).toHaveURL(`/people/${a}`);

  // Sterbedatum vor einem inzwischen ergänzten Geburtsdatum.
  const b = await person();
  await page.goto(`/people/${b}/edit`);
  await page.getByLabel("Sterbedatum").fill("1840");
  await elsewhere(b, { birthDate: "1850" });
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "hier übernommen: Geburtsdatum" })).toBeVisible();
  await expect(page.getByLabel("Geburtsdatum")).toHaveValue("1850");
  await expect(page.getByLabel("Sterbedatum")).toHaveValue("1840");
});
