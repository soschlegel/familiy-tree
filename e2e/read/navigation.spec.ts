import { test, expect, authFile } from "../support/fixtures";
import { openAdminMenu } from "../support/nav";

const ALL = ["Baum", "Karte", "Personen", "Suche", "Recherche", "Statistik", "Quellen", "Daten"];
/** Stehen im Untermenü „Verwaltung“ (components/NavBar.tsx). */
const ADMIN_ONLY = ["Familien", "Benutzer", "Änderungen", "Einstellungen", "Zeitgeschichte"];

const nav = (page: import("@playwright/test").Page) =>
  page.getByRole("navigation", { name: "Hauptnavigation" });

test.describe("Navigation je Rolle", () => {
  for (const role of ["admin", "editor", "viewer"] as const) {
    test(`${role}: Menüpunkte`, async ({ loginAs }) => {
      const { page } = await loginAs(role);
      await page.goto("/people");
      for (const label of ALL) {
        await expect(nav(page).getByRole("link", { name: label, exact: true })).toBeVisible();
      }
      // Verwaltungspunkte nur im Untermenü — vor dem Aufklappen nicht in der Zeile.
      for (const label of ADMIN_ONLY) {
        await expect(nav(page).getByRole("link", { name: label, exact: true })).toHaveCount(0);
      }
      await openAdminMenu(page);
      for (const label of ADMIN_ONLY) {
        await expect(nav(page).getByRole("link", { name: label, exact: true })).toHaveCount(role === "admin" ? 1 : 0);
      }
    });
  }
});

test.describe("als Admin", () => {
  test.use({ storageState: authFile("admin") });

  test("aria-current markiert den aktuellen Bereich, auch auf Unterseiten", async ({ page }) => {
    await page.goto("/sources");
    await expect(nav(page).getByRole("link", { name: "Quellen" })).toHaveAttribute("aria-current", "page");
    await expect(nav(page).getByRole("link", { name: "Personen" })).not.toHaveAttribute("aria-current", /.*/);

    await nav(page).getByRole("link", { name: "Personen" }).click();
    await expect(page).toHaveURL(/\/people$/);
    await expect(nav(page).getByRole("link", { name: "Personen" })).toHaveAttribute("aria-current", "page");

    await page.goto("/people/mock-p-001");
    await expect(nav(page).getByRole("link", { name: "Personen" })).toHaveAttribute("aria-current", "page");

    await page.goto("/admin/families");
    // Der Knopf „Verwaltung“ ist markiert, solange man in einem seiner Bereiche ist.
    await expect(nav(page).getByRole("button", { name: "Verwaltung" })).toHaveAttribute("data-active", "true");
    await openAdminMenu(page);
    await expect(nav(page).getByRole("link", { name: "Familien" })).toHaveAttribute("aria-current", "page");
    await expect(nav(page).getByRole("link", { name: "Daten" })).not.toHaveAttribute("aria-current", /.*/);
  });

  /** Seiten, deren Adresse unter keinem Menüpunkt liegt (lib/nav-section.ts). */
  const SUBPAGES = [
    { url: "/kinship", item: "Recherche" },
    { url: "/progress", item: "Recherche" },
    { url: "/research/duplicates", item: "Recherche" },
    { url: "/records", item: "Statistik" },
    { url: "/admin/places", item: "Daten" },
    { url: "/sources/mock-s-01", item: "Quellen" },
  ];

  test("Unterseiten markieren genau den zugehörigen Menüpunkt; Hilfe im Untermenü", async ({ page }) => {
    for (const { url, item } of SUBPAGES) {
      await page.goto(url);
      await expect(nav(page).locator("[aria-current]"), url).toHaveText([item]);
      await expect(nav(page).locator("[aria-current]"), url).toHaveAttribute("aria-current", "page");
    }
    await page.goto("/hilfe/personen");
    await expect(nav(page).getByRole("button", { name: "Verwaltung" })).toHaveAttribute("data-active", "true");
    await openAdminMenu(page);
    await expect(nav(page).locator("[aria-current]")).toHaveText(["Hilfe"]);
    // Startseite und Neuigkeiten gehören zu keinem Menüpunkt.
    await page.goto("/neuigkeiten");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(nav(page).locator("[aria-current]")).toHaveCount(0);
  });

  test("Ortsseite markiert „Karte“", async ({ page }) => {
    await page.goto("/people/mock-p-001");
    await page.getByTestId("place-link").first().click();
    await expect(page).toHaveURL(/\/places\//);
    await expect(nav(page).locator("[aria-current]")).toHaveText(["Karte"]);
  });

  test("Untermenü „Verwaltung“: Escape schließt und gibt den Fokus zurück, Link navigiert", async ({ page }) => {
    await page.goto("/people");
    const toggle = nav(page).getByRole("button", { name: "Verwaltung" });
    await expect(toggle).not.toHaveAttribute("data-active", /.*/);
    await openAdminMenu(page);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    // Gemeinsamer Aufklapp-Pfeil: offen um 90° gedreht (nach unten).
    await expect(toggle.locator(".disclosure-icon")).toHaveCSS("transform", /^matrix\((0|6\.\S+), 1, -1, /);
    await page.keyboard.press("Escape");
    await expect(page.locator("#admin-menu")).toBeHidden();
    await expect(toggle).toBeFocused();

    await openAdminMenu(page);
    await page.locator("#admin-menu").getByRole("link", { name: "Benutzer" }).click();
    await expect(page).toHaveURL(/\/admin\/users$/);
    await expect(page.locator("#admin-menu")).toBeHidden();
  });

  test.describe("schmalster Desktop (1024 px, Grenze lg)", () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    test("alle Menüpunkte und Abmelden in einer Zeile, kein Menü-Knopf", async ({ page }) => {
      await page.goto("/people");
      await expect(page.getByRole("button", { name: "Menü" })).toBeHidden();
      // Mittellinien statt Oberkanten: der Knopf „Verwaltung“ (Flex) und die
      // Links (inline) liegen um ein, zwei Pixel versetzt — eine Zeile sind
      // sie, solange die Mitten höchstens ein paar Pixel auseinanderliegen.
      const centers: number[] = [];
      const entries = [
        ...ALL.map((label) => nav(page).getByRole("link", { name: label, exact: true })),
        nav(page).getByRole("button", { name: "Verwaltung" }),
      ];
      for (const entry of entries) {
        await expect(entry).toBeVisible();
        const box = (await entry.boundingBox())!;
        centers.push(box.y + box.height / 2);
      }
      expect(Math.max(...centers) - Math.min(...centers), "Menüpunkte auf mehreren Zeilen").toBeLessThanOrEqual(4);
      // Der Name wird gekürzt statt umzubrechen — die Kopfzeile bleibt einzeilig.
      const header = (await nav(page).boundingBox())!;
      const signOut = (await nav(page).getByRole("button", { name: "Abmelden" }).boundingBox())!;
      expect(header.height).toBeLessThan(58);
      expect(signOut.x + signOut.width).toBeLessThanOrEqual(1024);
    });
  });

  test.describe("Telefon (390 px)", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("Unterseiten sind auch im Menü des Telefons markiert", async ({ page }) => {
      for (const [url, item] of [["/kinship", "Recherche"], ["/records", "Statistik"], ["/people/mock-p-001", "Personen"], ["/hilfe/personen", "Hilfe"]]) {
        await page.goto(url);
        const menu = page.locator("#mobile-menu");
        await expect(async () => {
          if (!(await menu.isVisible())) await page.getByRole("button", { name: "Menü" }).click();
          await expect(menu).toBeVisible({ timeout: 1_000 });
        }).toPass();
        await expect(menu.locator("[aria-current=page]"), url).toHaveText([item]);
      }
    });

    test("Menü klappt auf, navigiert und schließt", async ({ page }) => {
      await page.goto("/people");
      const toggle = page.getByRole("button", { name: "Menü" });
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      // Die Desktop-Links sind ausgeblendet.
      await expect(nav(page).getByRole("link", { name: "Quellen" })).toBeHidden();

      await toggle.click();
      const menu = page.locator("#mobile-menu");
      await expect(menu).toBeVisible();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      for (const label of [...ALL, ...ADMIN_ONLY]) {
        await expect(menu.getByRole("link", { name: label, exact: true })).toBeVisible();
      }
      await expect(menu.getByRole("link", { name: "Personen" })).toHaveAttribute("aria-current", "page");
      await expect(menu.getByRole("button", { name: "Abmelden" })).toBeVisible();

      // Escape schließt und gibt den Fokus zurück.
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(toggle).toBeFocused();

      // Nach einem Seitenwechsel ist das Menü zu.
      await toggle.click();
      await menu.getByRole("link", { name: "Quellen" }).click();
      await expect(page).toHaveURL(/\/sources$/);
      await expect(page.locator("#mobile-menu")).toBeHidden();

      // Klick daneben schließt. Das Menü des Administrators reicht bei 844 px
      // fast bis zum unteren Rand — für den Klick unterhalb mehr Höhe geben.
      await page.setViewportSize({ width: 390, height: 1000 });
      await toggle.click();
      await expect(menu).toBeVisible();
      const box = (await menu.boundingBox())!;
      expect(box.y + box.height, "Platz unter dem Menü").toBeLessThan(990);
      await page.mouse.click(200, 990);
      await expect(menu).toBeHidden();
    });
  });
});

test.describe("Zugriffsschutz für Verwaltungsseiten", () => {
  const cases = [
    { role: "viewer", urls: ["/admin/users", "/admin/families", "/people/new"] },
    { role: "editor", urls: ["/admin/users", "/admin/families", "/admin/changes"] },
    { role: "nofamily", urls: ["/admin/users", "/people/new"] },
  ] as const;
  for (const { role, urls } of cases) {
    test(`${role} wird umgeleitet und sieht den Hinweis`, async ({ loginAs }) => {
      const { page } = await loginAs(role);
      for (const url of urls) {
        await page.goto(url);
        // Die Fokus-Ansicht schreibt die Adresse danach auf ?focus=… um; der
        // Hinweis bleibt stehen.
        await expect(page, url).toHaveURL(/\/tree(\?|$)/);
        await expect(page.getByRole("alert").filter({ hasText: "fehlt dir die Berechtigung" })).toBeVisible();
      }
    });
  }

  test("Betrachter: Daten-Seite ohne Import", async ({ loginAs }) => {
    const { page } = await loginAs("viewer");
    await page.goto("/admin/data");
    await expect(page.getByRole("heading", { name: "Sichern und einspielen" })).toBeVisible();
    await expect(page.getByText("Nur Administratoren können Daten einspielen.")).toBeVisible();
    await expect(page.getByLabel("Exportdatei (JSON oder ZIP)")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Nur JSON" })).toBeVisible();
  });

  test("Bearbeiter sieht „Person anlegen“, Betrachter nicht", async ({ loginAs }) => {
    for (const [role, visible] of [["editor", 1], ["viewer", 0]] as const) {
      const { page } = await loginAs(role);
      await page.goto("/people");
      await expect(page.getByRole("link", { name: "Person anlegen" })).toHaveCount(visible);
    }
  });
});

test.describe("Benutzer ohne Familie", () => {
  test.use({ storageState: authFile("nofamily") });

  test("bekommt die Erklärung statt eines Baums", async ({ page }) => {
    await page.goto("/tree");
    const empty = page.getByTestId("tree-empty");
    await expect(empty).toBeVisible();
    await expect(empty.getByRole("heading", { name: "Noch keine Familie freigegeben" })).toBeVisible();
    await expect(empty).toContainText("Sobald ein Administrator dich einer Familie zuordnet");
    await expect(page.getByTestId("family-tree")).toHaveCount(0);
    // Keine Zahlen über fremde Familien.
    await expect(page.getByTestId("tree-counts")).toHaveCount(0);

    await page.goto("/people");
    await expect(page.getByTestId("people-count")).toHaveText("Keine Treffer");
    await page.goto("/research");
    await expect(page.getByText("Noch nichts auszuwerten.")).toBeVisible();
  });
});

test.describe("Build-Angabe in der Fußzeile", () => {
  // Gebaut von der GitHub-Action: „Build 2026.11.19 · 68c8471“; im Dev-Server
  // (Tests) ohne Build-Argumente: „Build lokal“ (lib/build-info.ts).
  const SIGNED_IN = /^Build (lokal|\d{4}\.\d{2}\.\d{2}( · [0-9a-f]{7})?)$/;
  const SIGNED_OUT = /^Build (lokal|\d{4}\.\d{2}\.\d{2})$/;

  test("angemeldet auf jeder Seite, auf der Anmeldeseite höchstens das Datum", async ({ loginAs }) => {
    const { page } = await loginAs("viewer");
    for (const path of ["/people", "/sources", "/admin/data"]) {
      await page.goto(path);
      await expect(page.getByTestId("build-info")).toHaveText(SIGNED_IN);
    }
    const { page: anon } = await loginAs(null);
    await anon.goto("/login");
    await expect(anon.getByTestId("build-info")).toHaveText(SIGNED_OUT);
  });

  for (const width of [1440, 390]) {
    test(`Baumseite bei ${width} px: Fußzeile sichtbar, ohne Überlappung und ohne Bildlauf`, async ({ loginAs }) => {
      const { page } = await loginAs("viewer");
      await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
      await page.goto("/tree");
      const tree = page.getByTestId("family-tree");
      await expect(tree).toBeVisible();
      const footer = page.getByTestId("build-info");
      await expect(footer).toBeInViewport();
      const [t, f] = [await tree.boundingBox(), await footer.boundingBox()];
      expect(t && f).toBeTruthy();
      expect(f!.y).toBeGreaterThanOrEqual(t!.y + t!.height);
      const scroll = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
      expect(scroll).toBeLessThanOrEqual(1);
    });
  }
});
