import { test, expect, authFile, expectNoA11yViolations, httpError, waitForHydration, waitForTree } from "../support/fixtures";
import { apiAs } from "../support/api";
import { fullName, L, mock } from "../support/mock";

/**
 * Favoriten (lib/services/favorites.ts): Stern auf der Personenseite und in
 * der Personenliste, Filter „Nur Favoriten“ (`?favoriten=1`), Stern an der
 * Baumkarte, Abschnitt „Geburtstage deiner Favoriten“ auf der Startseite,
 * Schnittstelle und Rechte. Ändert nur Favoriten des Betrachters und räumt
 * sie am Ende wieder ab.
 */
test.describe.configure({ mode: "serial" });

const FOUNDER = L.founders.A;
const HIDDEN = mock.persons.find((p) => p.familyKeys.length === 1 && p.familyKeys[0] === "D")!.id;

/** Lebende Person aus Familie A mit sicherem, tagesgenauem Geburtstag (nicht 29.2.). */
const LIVING = mock.persons.find(
  (p) =>
    p.familyKeys.includes("A") &&
    p.birthDate &&
    p.birthDatePrecision === "DAY" &&
    p.birthDateQualifier === "EXACT" &&
    !p.deathDate &&
    !p.deathPlace?.trim() &&
    p.birthDate.getUTCFullYear() > 1950 &&
    !(p.birthDate.getUTCMonth() === 1 && p.birthDate.getUTCDate() === 29) &&
    p.id !== FOUNDER,
)!;
/** Eine zweite Person aus Familie A für den Stern in der Liste. */
const OTHER = mock.persons.find((p) => p.familyKeys.includes("A") && p.id !== FOUNDER && p.id !== LIVING.id)!;

const pad = (n: number) => String(n).padStart(2, "0");

test.beforeAll(async () => {
  const api = await apiAs("viewer");
  for (const id of [FOUNDER, LIVING.id, OTHER.id]) await api.put("/api/me/favorites", { data: { personId: id, favorite: false } });
  await api.dispose();
});

test.afterAll(async () => {
  const api = await apiAs("viewer");
  for (const id of [FOUNDER, LIVING.id, OTHER.id]) await api.put("/api/me/favorites", { data: { personId: id, favorite: false } });
  await api.dispose();
});

test("Personenseite: Stern an und aus, bleibt nach dem Neuladen", async ({ loginAs }) => {
  const { page } = await loginAs("viewer");
  await page.goto(`/people/${FOUNDER}`);
  const star = page.getByTestId("favorite-toggle");
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await expect(star).toHaveAccessibleName("Favorit");
  await waitForHydration(page, '[data-testid="favorite-toggle"]');
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(star).toBeEnabled();
  await page.reload();
  await expect(page.getByTestId("favorite-toggle")).toHaveAttribute("aria-pressed", "true");
  await expectNoA11yViolations(page);
});

test("Personenliste: Stern je Karte und Filter „Nur Favoriten“ (verlinkbar)", async ({ loginAs }) => {
  const { page } = await loginAs("viewer");
  await page.goto(`/people?favoriten=1`);
  await expect(page.getByTestId("people-only-favorites")).toBeChecked();
  const items = page.getByTestId("people-item");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toHaveAttribute("data-person-id", FOUNDER);
  await expect(items.first().getByTestId("favorite-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(items.first().getByTestId("favorite-toggle")).toHaveAccessibleName(`Favorit: ${fullName(FOUNDER)}`);

  // Ohne Filter: eine weitere Person über den Stern in der Liste markieren.
  await waitForHydration(page, "#people-favorites");
  await page.getByTestId("people-only-favorites").uncheck();
  await expect(page).toHaveURL(/\/people(\?|$)(?!.*favoriten)/);
  await page.getByLabel("Name").fill(OTHER.givenName + (OTHER.familyName ? ` ${OTHER.familyName}` : ""));
  await page.getByLabel("Name").press("Enter");
  const other = page.locator(`[data-testid="people-item"][data-person-id="${OTHER.id}"]`);
  await expect(other).toBeVisible();
  await waitForHydration(page, `[data-person-id="${OTHER.id}"] [data-testid="favorite-toggle"]`);
  await other.getByTestId("favorite-toggle").click();
  await expect(other.getByTestId("favorite-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(other.getByTestId("favorite-toggle")).toBeEnabled();

  // Filter wieder an — jetzt beide; Seitenverweise behalten den Filter.
  await page.goto(`/people?favoriten=1`);
  await expect(items).toHaveCount(2);
  expect((await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-person-id")))).sort()).toEqual([FOUNDER, OTHER.id].sort());
  await expectNoA11yViolations(page);

  // Wieder ab: verschwindet aus der gefilterten Liste nach dem Neuladen.
  await waitForHydration(page, `[data-person-id="${OTHER.id}"] [data-testid="favorite-toggle"]`);
  await page.locator(`[data-testid="people-item"][data-person-id="${OTHER.id}"]`).getByTestId("favorite-toggle").click();
  await expect(items).toHaveCount(1);
});

test("Favoriten gehören dem Benutzer: der Bearbeiter sieht die des Betrachters nicht", async ({ loginAs }) => {
  const { page } = await loginAs("editor");
  await page.goto(`/people?favoriten=1`);
  await expect(page.getByTestId("people-item")).toHaveCount(0);
  await expect(page.getByTestId("people-empty-hint")).toContainText("Du hast noch keine Favoriten");
  await page.goto(`/people/${FOUNDER}`);
  await expect(page.getByTestId("favorite-toggle")).toHaveAttribute("aria-pressed", "false");
  await page.goto("/");
  await expect(page.getByTestId("favorite-birthdays-empty")).toContainText("Du hast noch keine Favoriten");
});

test("Stammbaum: Stern an der Karte in Fokus-Ansicht und ganzem Baum, Legende erklärt ihn", async ({ loginAs }) => {
  const { page } = await loginAs("viewer");
  await page.goto(`/tree?focus=${FOUNDER}`);
  await waitForTree(page);
  const card = page.locator(`[data-testid="tree-person"][data-person-id="${FOUNDER}"]`);
  await expect(card).toHaveAttribute("data-favorite", "true");
  await expect(card.getByTestId("tree-favorite")).toBeVisible();
  // Andere Karten tragen keinen Stern.
  await expect(page.locator('[data-testid="tree-person"][data-favorite="true"]')).toHaveCount(1);

  await page.goto(`/tree?view=generations&focus=${FOUNDER}`);
  await waitForTree(page);
  await expect(page.locator(`[data-testid="tree-person"][data-person-id="${FOUNDER}"]`)).toHaveAttribute("data-favorite", "true");
  await expect(page.getByTestId("legend-favorite")).toContainText("dein Favorit");
});

test("Startseite: „Geburtstage deiner Favoriten“ mit dem nächsten Geburtstag", async ({ loginAs }) => {
  const api = await apiAs("viewer");
  expect((await api.put("/api/me/favorites", { data: { personId: LIVING.id, favorite: true } })).status()).toBe(200);
  await api.dispose();

  const { page } = await loginAs("viewer");
  // Ein Tag in der Zukunft genau am Geburtstag: dort steht er „an diesem Tag“.
  const b = LIVING.birthDate!;
  const year = 2030;
  await page.goto(`/?datum=${year}-${pad(b.getUTCMonth() + 1)}-${pad(b.getUTCDate())}`);
  const section = page.getByTestId("favorite-birthdays-section");
  await expect(section.getByRole("heading", { name: "Geburtstage deiner Favoriten" })).toBeVisible();
  const first = section.getByTestId("favorite-birthdays-list").getByTestId("today-item").first();
  await expect(first).toHaveAttribute("data-days-away", "0");
  await expect(first.getByTestId("today-mark")).toHaveText("an diesem Tag");
  await expect(first.getByTestId("today-person-link")).toHaveAttribute("href", `/people/${LIVING.id}`);
  await expect(first).toContainText(`wird ${year - b.getUTCFullYear()}`);
  await expect(section.getByTestId("help-link")).toHaveAttribute("href", "/hilfe/favoriten#geburtstage-deiner-favoriten");
  await expectNoA11yViolations(page);
});

test("Schnittstelle: nur sichtbare Personen, nur für sich selbst", async ({ consoleGuard }) => {
  consoleGuard.allow(httpError(404));
  const api = await apiAs("viewer");
  expect((await api.put("/api/me/favorites", { data: { personId: HIDDEN, favorite: true } })).status()).toBe(404);
  expect((await api.put("/api/me/favorites", { data: { personId: "gibt-es-nicht", favorite: true } })).status()).toBe(404);
  expect((await api.put("/api/me/favorites", { data: { personId: FOUNDER } })).status()).toBe(400);
  expect((await api.put("/api/me/favorites", { data: { personId: FOUNDER, favorite: true, userId: "x" } })).status()).toBe(400);
  // Entfernen verrät nichts — auch bei einer nicht sichtbaren Person 200.
  const off = await api.put("/api/me/favorites", { data: { personId: HIDDEN, favorite: false } });
  expect(off.status()).toBe(200);
  expect(await off.json()).toEqual({ personId: HIDDEN, favorite: false });
  await api.dispose();
});

test.describe("Telefon", () => {
  test.use({ storageState: authFile("viewer"), viewport: { width: 390, height: 844 }, hasTouch: true });

  test("Stern in der Liste ist groß genug zum Tippen", async ({ page }) => {
    await page.goto(`/people?favoriten=1`);
    const box = (await page.getByTestId("favorite-toggle").first().boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  });
});
