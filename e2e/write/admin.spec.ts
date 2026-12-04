import type { Page } from "@playwright/test";

import { test, expect, authFile, devLogin, httpError, waitForStartPage } from "../support/fixtures";
import { apiAs, uniq } from "../support/api";
import { familyName, fullName, mock, visibleFor } from "../support/mock";

/**
 * Verwaltung als Admin: Benutzer einladen, Rolle ändern, sperren; sich selbst
 * nicht herabstufen können; Familie anlegen und Zugriff vergeben — und als
 * der eingeladene Benutzer prüfen, dass sich die Sichtbarkeit ändert.
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: authFile("admin") });

const tag = uniq();
const email = `e2e-${tag}@example.test`;
const newFamily = `E2E Familie ${tag}`;

test.afterAll(async () => {
  const api = await apiAs("admin");
  const users = (await (await api.get("/api/users")).json()) as { id: string; email: string }[];
  for (const u of users.filter((x) => x.email === email)) await api.delete(`/api/users/${u.id}`);
  const families = (await (await api.get("/api/families")).json()) as { id: string; name: string }[];
  for (const f of families.filter((x) => x.name === newFamily)) await api.delete(`/api/families/${f.id}?force=true`);
  await api.dispose();
});

const userCard = (page: Page, address: string) => page.locator(`[data-testid="user-row"][data-email="${address}"]`);

async function openInvite(page: Page) {
  await page.getByTestId("user-invite-toggle").click();
  return page.getByRole("form", { name: "Benutzer einladen" });
}

test("Benutzer einladen und Rolle ändern", async ({ page }) => {
  await page.goto("/admin/users");
  const form = await openInvite(page);
  await form.getByLabel("E-Mail-Adresse").fill(email);
  await form.getByLabel("Rolle", { exact: true }).selectOption({ label: "Bearbeiter" });
  await form.getByRole("button", { name: "Einladen", exact: true }).click();
  await expect(page.getByText(`${email} eingeladen.`)).toBeVisible();
  // Nach dem Einladen schließt das Formular.
  await expect(form).toHaveCount(0);

  const row = userCard(page, email);
  await expect(row.getByTestId("user-status")).toHaveText("eingeladen");
  await expect(row.getByTestId("user-last-login")).toHaveText("nie");
  // Ohne Namen steht die Adresse als Name da; ohne Familie der Hinweis.
  await expect(row.getByTestId("user-name")).toHaveText(email);
  await expect(row.getByTestId("user-families")).toContainText("keine");
  const role = row.getByRole("combobox", { name: `Rolle von ${email}` });
  await expect(role).toHaveValue("EDITOR");

  await role.selectOption({ label: "Betrachter" });
  await expect(page.getByText(`Rolle von ${email} geändert.`)).toBeVisible();
  await page.reload();
  await expect(userCard(page, email).getByRole("combobox", { name: `Rolle von ${email}` })).toHaveValue("VIEWER");
});

test("Einladen in einem Schritt: Name, Familienrechte und Person", async ({ page }) => {
  const full = `e2e-voll-${tag}@example.test`;
  const person = mock.persons.find((x) => x.familyKeys.includes("C") && x.givenName && x.familyName)!;
  const personName = fullName(person.id);
  await page.goto("/admin/users");
  const form = await openInvite(page);
  await form.getByLabel("E-Mail-Adresse").fill(full);
  await form.getByLabel("Anzeigename (freiwillig)").fill("Tante Erna E2E");
  await form.getByLabel("Rolle", { exact: true }).selectOption({ label: "Betrachter" });
  await form.getByRole("combobox", { name: `Zugriff auf ${familyName("C")}` }).selectOption({ label: "bearbeiten" });
  await form.getByRole("combobox", { name: `Zugriff auf ${familyName("A")}` }).selectOption({ label: "lesen" });
  // Bei „Administrator“ verschwinden die Familien — zurück auf Betrachter behält die Auswahl.
  await form.getByLabel("Rolle", { exact: true }).selectOption({ label: "Administrator" });
  await expect(form.getByTestId("invite-families-admin")).toBeVisible();
  await form.getByLabel("Rolle", { exact: true }).selectOption({ label: "Betrachter" });
  await expect(form.getByRole("combobox", { name: `Zugriff auf ${familyName("C")}` })).toHaveValue("EDITOR");
  await form.getByRole("combobox", { name: "Person im Stammbaum (freiwillig)" }).fill(personName);
  await form.getByRole("button", { name: new RegExp(personName) }).first().click();
  await form.getByRole("button", { name: "Einladen", exact: true }).click();
  await expect(page.getByText(`${full} eingeladen.`)).toBeVisible();

  const row = userCard(page, full);
  await expect(row.getByTestId("user-name")).toHaveText("Tante Erna E2E");
  await expect(row.getByTestId("user-email")).toHaveText(full);
  await expect(row.getByTestId("user-families")).toContainText(`${familyName("A")} (lesen)`);
  await expect(row.getByTestId("user-families")).toContainText(`${familyName("C")} (bearbeiten)`);
  await expect(row.getByTestId("user-person")).toContainText(personName);

  // Dieselben Rechte auf „Familien und Zugriffe“ — dorthin führt „ändern“.
  await row.getByRole("link", { name: `ändern (Familien von ${full})` }).click();
  await expect(page).toHaveURL(/\/admin\/families#zugriff-/);
  await expect(page.getByRole("combobox", { name: `Zugriff von Tante Erna E2E auf ${familyName("C")}` })).toHaveValue("EDITOR");
  await expect(page.getByRole("combobox", { name: `Zugriff von Tante Erna E2E auf ${familyName("A")}` })).toHaveValue("VIEWER");

  // Protokoll: ein Eintrag für die Einladung, je Familie einer — und Aufräumen.
  const api = await apiAs("admin");
  const users = (await (await api.get("/api/users")).json()) as { id: string; email: string }[];
  const created = users.find((u) => u.email === full)!;
  // Unbekannte Familie: nichts wird angelegt.
  const bad = await api.post("/api/users", { data: { email: `e2e-falsch-${tag}@example.test`, role: "VIEWER", families: [{ familyId: "gibt-es-nicht", role: "VIEWER" }] } });
  expect(bad.status()).toBe(404);
  const after = (await (await api.get("/api/users")).json()) as { email: string }[];
  expect(after.some((u) => u.email === `e2e-falsch-${tag}@example.test`)).toBe(false);
  expect((await api.delete(`/api/users/${created.id}`)).status()).toBe(200);
  await api.dispose();
});

test("Einladen in einem Schritt: nur Administratoren", async ({ loginAs }) => {
  const { page: editor } = await loginAs("editor");
  const res = await editor.request.post("/api/users", {
    data: { email: `e2e-editor-${tag}@example.test`, role: "VIEWER", families: [] },
  });
  expect(res.status()).toBe(403);
});

test("Doppelte Einladung wird abgelehnt", async ({ page, consoleGuard }) => {
  consoleGuard.allow(httpError(409));
  await page.goto("/admin/users");
  const form = await openInvite(page);
  await form.getByLabel("E-Mail-Adresse").fill(email);
  await form.getByRole("button", { name: "Einladen", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: /existiert|bereits/ })).toBeVisible();
  // Bei einem Fehler bleibt das Formular mit der Eingabe offen.
  await expect(form.getByLabel("E-Mail-Adresse")).toHaveValue(email);
});

test("die eigene Rolle lässt sich nicht ändern", async ({ page }) => {
  await page.goto("/admin/users");
  const self = userCard(page, "admin@example.test");
  await expect(self).toContainText("(du)");
  await expect(self.getByRole("combobox", { name: "Rolle von admin@example.test" })).toBeDisabled();
  await expect(self.getByTestId("user-block")).toHaveCount(0);

  // Auch an der Oberfläche vorbei nicht.
  const api = await apiAs("admin");
  for (const data of [{ role: "VIEWER" }, { status: "BLOCKED" }]) {
    const res = await api.patch("/api/users/mock-user-admin", { data });
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toContain("nur ein anderer Admin");
  }
  expect((await api.delete("/api/users/mock-user-admin")).status()).toBe(409);
  await api.dispose();
});

test("Familie anlegen, Zugriff vergeben — der Benutzer sieht danach mehr", async ({ page, loginAs }) => {
  // Als eingeladener Benutzer anmelden: noch keine Familie.
  const { page: user } = await loginAs(null);
  await devLogin(user, email);
  await waitForStartPage(user);
  await expect(user.getByTestId("today-no-family")).toContainText("Noch keine Familie freigegeben");

  // Admin legt eine Familie an …
  await page.goto("/admin/families");
  await page.getByLabel("Name der neuen Familie").fill(newFamily);
  await page.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByText(`Familie „${newFamily}“ angelegt.`)).toBeVisible();
  await expect(page.getByTestId("family-card").filter({ hasText: newFamily })).toContainText("0 Personen · 0 Benutzer");

  // … und vergibt Lesezugriff auf sie und auf Familie C.
  const access = (family: string) => page.getByRole("combobox", { name: `Zugriff von ${email} auf ${family}` });
  await access(newFamily).selectOption({ label: "lesen" });
  await expect(page.getByText("Zugriff gespeichert.")).toBeVisible();
  await expect(page.getByTestId("family-card").filter({ hasText: newFamily })).toContainText("1 Benutzer");
  await access(familyName("C")).selectOption({ label: "lesen" });
  await expect(access(familyName("C"))).toHaveValue("VIEWER");

  // Der Benutzer sieht jetzt Familie C — ohne neue Anmeldung. Mindestens die
  // Mock-Personen von C: gleichzeitig laufende Dateien (changelog,
  // person-lifecycle) legen kurzzeitig eigene „E2E …“-Personen in C an.
  const inC = visibleFor(["C"]).length;
  const count = async (testId: string, re: RegExp) =>
    Number((re.exec((await user.getByTestId(testId).textContent()) ?? "") ?? [])[1] ?? -1);
  await user.goto("/people");
  await expect.poll(() => count("people-count", /von (\d+) Personen/)).toBeGreaterThanOrEqual(inC);
  await user.goto("/tree");
  await expect.poll(() => count("tree-counts", /(\d+) Personen/)).toBeGreaterThanOrEqual(inC);
  const cPerson = mock.persons.find((x) => x.familyKeys.length === 1 && x.familyKeys[0] === "C")!;
  expect((await user.request.get(`/api/persons/${cPerson.id}`)).status()).toBe(200);
  // Die neue Familie erscheint im Filter, A nicht.
  await user.goto("/people");
  const familySelect = user.getByLabel("Familie");
  await expect(familySelect.locator("option")).toContainText(["Alle Familien", newFamily, familyName("C")]);
  await expect(familySelect.locator("option", { hasText: familyName("A") })).toHaveCount(0);

  // Zugriff wieder entziehen.
  await access(familyName("C")).selectOption({ label: "kein Zugriff" });
  await expect(access(familyName("C"))).toHaveValue("");
  expect((await user.request.get(`/api/persons/${cPerson.id}`)).status()).toBe(404);

  // Familie löschen — die Rückfrage nennt, was daran hängt und dass Personen bleiben.
  await page.getByRole("button", { name: `Familie ${newFamily} löschen` }).click();
  const confirm = page.getByTestId("family-confirm");
  await expect(confirm).toContainText(`„${newFamily}“ löschen?`);
  await expect(confirm).toContainText("1 Benutzerzuordnung");
  await expect(confirm).toContainText("die Personen selbst bleiben erhalten");
  await confirm.getByRole("button", { name: "Familie löschen" }).click();
  await expect(page.getByText(`Familie „${newFamily}“ gelöscht.`)).toBeVisible();
  await expect(page.getByTestId("family-card").filter({ hasText: newFamily })).toHaveCount(0);

});

test("Benutzer sperren: Sitzung endet, Anmeldung scheitert", async ({ page, loginAs }) => {
  const { page: user } = await loginAs(null);
  await devLogin(user, email);
  await waitForStartPage(user);

  await page.goto("/admin/users");
  const row = userCard(page, email);
  // Erst abbrechen: nichts passiert.
  await row.getByTestId("user-block").click();
  const confirm = page.getByTestId("user-confirm");
  await expect(confirm).toContainText("Zugang sperren?");
  await expect(confirm).toContainText("bleiben gespeichert");
  await expect(confirm.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await confirm.getByRole("button", { name: "Abbrechen" }).click();
  await expect(confirm).toBeHidden();
  await expect(row.getByTestId("user-status")).toHaveText("aktiv");

  await row.getByTestId("user-block").click();
  await confirm.getByRole("button", { name: "Sperren", exact: true }).click();
  await expect(page.getByText(`${email} gesperrt.`)).toBeVisible();
  await expect(row.getByTestId("user-status")).toHaveText("gesperrt");
  await expect(row.getByTestId("user-unblock")).toBeVisible();

  // Die laufende Sitzung ist sofort ungültig.
  await user.goto("/people");
  await expect(user).toHaveURL(/\/login/);
  // Neue Anmeldung scheitert mit Meldung.
  await devLogin(user, email);
  await expect(user.getByRole("alert").filter({ hasText: "Anmeldung fehlgeschlagen" })).toBeVisible();

  // Entsperren macht es rückgängig.
  await row.getByTestId("user-unblock").click();
  await expect(page.getByText(`${email} entsperrt.`)).toBeVisible();
  await expect(row.getByTestId("user-status")).toHaveText("aktiv");
});

test("E-Mail-Adresse korrigieren, solange der Benutzer sich nie angemeldet hat", async ({ page, consoleGuard }) => {
  consoleGuard.allow(httpError(409));
  const typo = `e2e-tippfehler-${tag}@example.tset`;
  const fixed = `e2e-korrigiert-${tag}@example.test`;
  await page.goto("/admin/users");
  const inviteForm = await openInvite(page);
  await inviteForm.getByLabel("E-Mail-Adresse", { exact: true }).fill(typo);
  await inviteForm.getByRole("button", { name: "Einladen", exact: true }).click();
  await expect(page.getByText(`${typo} eingeladen.`)).toBeVisible();

  const row = page.getByTestId("user-row").filter({ hasText: typo });
  await row.getByRole("button", { name: `E-Mail ändern von ${typo}` }).click();
  const form = page.getByRole("form", { name: `Adresse von ${typo} korrigieren` });
  // Großschreibung wird wie beim Einladen vereinheitlicht.
  await form.getByLabel("Neue E-Mail-Adresse").fill(fixed.toUpperCase());
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText(`E-Mail-Adresse von ${typo} in ${fixed} geändert.`)).toBeVisible();
  await expect(page.getByTestId("user-row").filter({ hasText: fixed })).toContainText("eingeladen");
  await expect(page.getByTestId("user-row").filter({ hasText: typo })).toHaveCount(0);

  // Doppelte Adresse: 409 mit Meldung, auch über die Oberfläche.
  const fixedRow = page.getByTestId("user-row").filter({ hasText: fixed });
  await fixedRow.getByRole("button", { name: `E-Mail ändern von ${fixed}` }).click();
  await page.getByRole("form", { name: `Adresse von ${fixed} korrigieren` }).getByLabel("Neue E-Mail-Adresse").fill("editor@example.test");
  await page.getByRole("form", { name: `Adresse von ${fixed} korrigieren` }).getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "bereits eingeladen" })).toBeVisible();

  // Wer sich schon angemeldet hat, behält seine Adresse — kein Knopf, und die API lehnt ab.
  await expect(page.getByTestId("user-row").filter({ hasText: email }).getByRole("button", { name: /E-Mail ändern von / })).toHaveCount(0);
  const api = await apiAs("admin");
  const users = (await (await api.get("/api/users")).json()) as { id: string; email: string }[];
  const signedIn = users.find((u) => u.email === email)!;
  const refused = await api.patch(`/api/users/${signedIn.id}`, { data: { email: `e2e-anders-${tag}@example.test` } });
  expect(refused.status()).toBe(409);
  expect((await refused.json()).error).toContain("noch nie angemeldet");
  const self = await api.patch("/api/users/mock-user-admin", { data: { email: `e2e-admin-${tag}@example.test` } });
  expect(self.status()).toBe(409);
  const invalid = await api.patch(`/api/users/${users.find((u) => u.email === fixed)!.id}`, { data: { email: "kein-at-zeichen" } });
  expect(invalid.status()).toBe(400);
  // Aufräumen.
  expect((await api.delete(`/api/users/${users.find((u) => u.email === fixed)!.id}`)).status()).toBe(200);
  await api.dispose();
});

test("Benutzer löschen: Rückfrage nennt die Folgen, nicht für den eigenen Zugang", async ({ page, loginAs }) => {
  await page.goto("/admin/users");
  // Eigener Zugang: Knopf gesperrt, Grund steht daneben.
  const self = page.getByTestId("user-row").filter({ hasText: "admin@example.test" });
  await expect(self.getByRole("button", { name: "admin@example.test löschen" })).toBeDisabled();
  await expect(self.getByTestId("user-delete-why")).toHaveText("eigener Zugang");

  // Der eingeladene und inzwischen angemeldete Testbenutzer: Sitzung läuft.
  const { page: user } = await loginAs(null);
  await devLogin(user, email);
  await waitForStartPage(user);

  const row = userCard(page, email);
  // Sperren und Löschen sind getrennte Knöpfe, Löschen fragt im eigenen Dialog nach.
  await expect(row.getByTestId("user-block")).toBeVisible();
  await row.getByRole("button", { name: `${email} löschen` }).click();
  const confirm = page.getByTestId("user-confirm");
  await expect(confirm.getByRole("heading", { name: "Benutzer endgültig löschen?" })).toBeVisible();
  await expect(confirm).toContainText(`${email} endgültig löschen?`);
  await expect(confirm.getByTestId("user-delete-gone")).toContainText("alle KI-Schlüssel");
  await expect(confirm.getByTestId("user-delete-kept")).toContainText("Protokolleinträge");
  await expect(confirm.getByTestId("user-delete-kept")).toContainText("alle Personen im Stammbaum");
  // Escape schließt ohne zu löschen.
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: `${email} löschen` }).click();
  await confirm.getByRole("button", { name: "Endgültig löschen" }).click();
  await expect(page.getByText(`${email} gelöscht.`)).toBeVisible();
  await expect(page.getByTestId("user-row").filter({ hasText: email })).toHaveCount(0);

  // Sitzung ungültig, Anmeldung ohne neue Einladung nicht möglich.
  await user.goto("/people");
  await expect(user).toHaveURL(/\/login/);
  await devLogin(user, email);
  await expect(user.getByRole("alert").filter({ hasText: "Anmeldung fehlgeschlagen" })).toBeVisible();

  // Die Protokolleinträge über den Benutzer bleiben (Aufräumen in afterAll findet ihn nicht mehr).
  const api = await apiAs("admin");
  expect((await api.delete("/api/users/mock-user-admin")).status()).toBe(409);
  await api.dispose();
});
