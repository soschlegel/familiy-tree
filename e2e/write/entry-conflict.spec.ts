import { test, expect, authFile, expectNoA11yViolations, expectNoHorizontalOverflow, httpError } from "../support/fixtures";
import { apiAs, createPerson, createRelationship, deletePerson, deleteSource, uniq } from "../support/api";
import { openPersonManage } from "../support/person";
import type { APIRequestContext, Locator, Page, TestInfo } from "@playwright/test";

/**
 * Zwei Bearbeiter an demselben Ereignis, derselben Beziehung, derselben
 * Quelle, demselben weiteren Namen oder demselben Beleg: Zwischen Öffnen und
 * Speichern des Formulars ändert jemand anderes den Eintrag über die API.
 * Je Formular: beides bleibt, Konflikt entscheiden, Speichern ohne Änderung,
 * inzwischen gelöscht. (Personen: person-conflict.spec.ts.)
 */
test.use({ storageState: authFile("editor") });

let editor: APIRequestContext;
let admin: APIRequestContext;
const persons: string[] = [];
const sources: string[] = [];

test.beforeAll(async () => {
  editor = await apiAs("editor");
  admin = await apiAs("admin");
});
test.afterAll(async () => {
  for (const id of persons) await deletePerson(admin, id);
  for (const id of sources) await deleteSource(admin, id);
  await editor.dispose();
  await admin.dispose();
});

async function person(givenName = "E2E Eintrag") {
  const p = await createPerson(editor, { givenName: `${givenName}${uniq()}`, familyName: "Testfall" });
  persons.push(p.id);
  return p.id;
}
async function post(url: string, data: Record<string, unknown>) {
  const res = await editor.post(url, { data });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).id as string;
}
async function source(data: Record<string, unknown> = {}) {
  const id = await post("/api/sources", { title: `E2E Quelle ${uniq()}`, kind: "CHURCH_BOOK", ...data });
  sources.push(id);
  return id;
}

/** Ein Formular samt dem, was der Test darüber wissen muss. */
type Case = {
  name: string;
  /** Legt den Eintrag an, liefert Adresse der API und der Seite. */
  create: () => Promise<{ api: string; page: string }>;
  /** Öffnet das Formular. */
  open: (page: Page) => Promise<Locator>;
  /** Erstes Feld: Beschriftung und Werte; „other“ ändert nur der andere. */
  field: { key: string; label: string; before: string; mine: string; theirs: string };
  other: { key: string; label: string; theirs: string };
  /** Eigenes, unstrittiges Feld (nur Beschriftung und Wert). */
  own: { label: string; key: string; value: string };
  testId: string;
  save: string;
  /** Nach dem Speichern: Formular ist zu. */
  done: (page: Page) => Promise<void>;
  read: (api: string, page: string) => Promise<Record<string, unknown>>;
};

const personIdOf = (page: string) => page.split("/")[2];
const detailOf = async (page: string) => (await editor.get(`/api/persons/${personIdOf(page)}`)).json();

const CASES: Case[] = [
  {
    name: "Ereignis",
    create: async () => {
      const p = await person();
      const id = await post(`/api/persons/${p}/events`, { type: "OCCUPATION", value: "Müller", place: "Altdorf", date: "1880" });
      return { api: `/api/events/${id}`, page: `/people/${p}` };
    },
    open: async (page) => {
      await page.getByRole("button", { name: "Beruf ändern" }).click();
      return page.getByTestId("event-form");
    },
    field: { key: "place", label: "Ort", before: "Altdorf", mine: "Beispielstadt", theirs: "Musterdorf" },
    other: { key: "value", label: "Beruf", theirs: "Müllermeister" },
    own: { key: "agency", label: "Institution / Behörde / Pfarrei", value: "Mühlenzunft" },
    testId: "event-conflict",
    save: "Speichern",
    done: (page) => expect(page.getByTestId("event-form")).toHaveCount(0),
    read: async (api) => (await editor.get(api)).json(),
  },
  {
    name: "Beziehung",
    create: async () => {
      const [a, b] = [await person(), await person("E2E Partner")];
      const rel = await createRelationship(editor, {
        type: "PARTNER_OF", subtype: "DIVORCED", fromPersonId: a, toPersonId: b, startPlace: "Altdorf", startDate: "1880",
      });
      return { api: `/api/relationships/${rel.id}`, page: `/people/${a}` };
    },
    open: async (page) => {
      await openPersonManage(page);
      const row = page.getByTestId("relation-row");
      await row.getByRole("button", { name: "ändern" }).click();
      return row.locator("form");
    },
    field: { key: "startPlace", label: "Hochzeitsort", before: "Altdorf", mine: "Beispielstadt", theirs: "Musterdorf" },
    other: { key: "endPlace", label: "Scheidungsort", theirs: "Neudorf" },
    own: { key: "endDatePhrase", label: "Scheidungsdatum", value: "1899" },
    testId: "relation-conflict",
    save: "Speichern",
    done: (page) => expect(page.getByTestId("relation-row").locator("form")).toHaveCount(0),
    read: async (_api, page) => (await detailOf(page)).relations[0],
  },
  {
    name: "Quelle",
    create: async () => {
      const id = await source({ repository: "Altarchiv" });
      return { api: `/api/sources/${id}`, page: `/sources/${id}/edit` };
    },
    open: async (page) => page.getByRole("form", { name: "Quelle bearbeiten" }),
    field: { key: "repository", label: "Archiv / Aufbewahrungsort", before: "Altarchiv", mine: "Stadtarchiv", theirs: "Kreisarchiv" },
    other: { key: "callNumber", label: "Signatur", theirs: "KB 12" },
    own: { key: "notes", label: "Abschrift und Notizen", value: "Meine Abschrift." },
    testId: "source-conflict",
    save: "Änderungen speichern",
    done: (page) => expect(page).toHaveURL(/\/sources\/[\w-]+(\?saved=1)?$/),
    read: async (api) => (await (await editor.get(api)).json()).source,
  },
  {
    name: "Weiterer Name",
    create: async () => {
      const p = await person();
      const id = await post(`/api/persons/${p}/names`, { type: "VARIANT", givenName: "Anna", familyName: "Alt" });
      return { api: `/api/names/${id}`, page: `/people/${p}` };
    },
    open: async (page) => {
      await page.getByTestId("name-row").getByRole("button", { name: /ändern$/ }).click();
      return page.getByTestId("name-form");
    },
    field: { key: "familyName", label: "Nachname", before: "Alt", mine: "Beispiel", theirs: "Muster" },
    other: { key: "nickname", label: "Rufname", theirs: "Anni" },
    own: { key: "notes", label: "Notiz (z.B. wo belegt)", value: "Taufbuch" },
    testId: "name-conflict",
    save: "Speichern",
    done: (page) => expect(page.getByTestId("name-form")).toHaveCount(0),
    read: async (_api, page) => (await detailOf(page)).names[0],
  },
  {
    name: "Beleg",
    create: async () => {
      const [p, s] = [await person(), await source()];
      const id = await post("/api/citations", { sourceId: s, personId: p, fact: "BIRTH", detail: "Nr. 1" });
      return { api: `/api/citations/${id}`, page: `/people/${p}` };
    },
    open: async (page) => {
      const row = page.getByTestId("citation-row");
      await row.getByRole("button", { name: "ändern" }).click();
      return page.getByRole("form", { name: "Beleg ändern" });
    },
    field: { key: "detail", label: "Fundstelle", before: "Nr. 1", mine: "Nr. 2", theirs: "Nr. 3" },
    other: { key: "confidence", label: "Verlässlichkeit", theirs: "HIGH" },
    own: { key: "fact", label: "Belegt", value: "NAME" },
    testId: "citation-conflict",
    save: "Speichern",
    done: (page) => expect(page.getByRole("form", { name: "Beleg ändern" })).toHaveCount(0),
    read: async (_api, page) => (await detailOf(page)).citations[0],
  },
];

/** Änderung von jemand anderem. */
async function elsewhere(api: string, data: Record<string, unknown>) {
  const res = await admin.patch(api, { data });
  expect(res.status(), await res.text()).toBe(200);
}

const input = (form: Locator, label: string) => form.getByLabel(label, { exact: true });

async function enterOwn(form: Locator, c: Case) {
  if (c.name === "Ereignis") await form.getByText("Weitere Felder").click();
  const field = input(form, c.own.label);
  if (c.own.key === "fact") await field.selectOption(c.own.value);
  else await field.fill(c.own.value);
}

const storedOwn = (c: Case, row: Record<string, unknown>) =>
  c.own.key === "endDatePhrase" ? String(row.endDate).slice(0, 4) : row[c.own.key];

/** Bilder des Konfliktkastens: schmal und breit, hell und dunkel. */
async function shoot(page: Page, c: Case, testInfo: TestInfo) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
      await page.getByTestId(c.testId).scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`${c.testId}-${width}-${scheme}.png`) });
    }
    await expectNoA11yViolations(page);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

for (const c of CASES) {
  test.describe(c.name, () => {
    test("verschiedene Felder: beides bleibt, ohne Rückfrage", async ({ page }) => {
      const e = await c.create();
      await page.goto(e.page);
      const form = await c.open(page);
      await enterOwn(form, c);
      await elsewhere(e.api, { [c.field.key]: c.field.theirs, [c.other.key]: c.other.theirs });
      await form.getByRole("button", { name: c.save }).click();
      await c.done(page);
      const row = await c.read(e.api, e.page);
      expect(row).toMatchObject({ [c.field.key]: c.field.theirs, [c.other.key]: c.other.theirs });
      expect(storedOwn(c, row)).toBe(c.own.value);
    });

    test("dasselbe Feld: Meldung, Entscheidung, erneut speichern", async ({ page, consoleGuard }, testInfo) => {
      consoleGuard.allow(httpError(409));
      const e = await c.create();
      await page.goto(e.page);
      const form = await c.open(page);
      await enterOwn(form, c);
      await input(form, c.field.label).fill(c.field.mine);
      await elsewhere(e.api, { [c.field.key]: c.field.theirs, [c.other.key]: c.other.theirs });
      const save = form.getByRole("button", { name: c.save });
      await save.click();

      const alert = form.getByRole("alert").filter({ hasText: "Inzwischen von jemand anderem geändert" });
      await expect(alert).toBeFocused();
      await expect(alert).toContainText(`gespeichert: ${c.field.label}.`);
      await expect(alert).toContainText(`hier übernommen: ${c.other.label}`);
      const choice = form.getByTestId(`conflict-${c.field.key}`);
      await expect(choice).toContainText(c.field.theirs);
      await expect(choice).toContainText(c.field.mine);
      await expect(choice.getByRole("radio", { checked: true })).toHaveCount(0);
      await expect(input(form, c.field.label)).toHaveValue(c.field.mine);
      await expect(input(form, c.other.label)).toHaveValue(c.other.theirs);
      expect(await c.read(e.api, e.page)).toMatchObject({ [c.field.key]: c.field.theirs });
      await shoot(page, c, testInfo);

      // Ohne Entscheidung wird nicht gespeichert.
      await save.click();
      await expect(form.getByRole("alert").filter({ hasText: "Bitte entscheide bei jedem genannten Feld" })).toBeVisible();

      // Mit der Tastatur entscheiden und umentscheiden.
      await choice.getByLabel("Heutigen Wert übernehmen").focus();
      await page.keyboard.press("Space");
      await expect(input(form, c.field.label)).toHaveValue(c.field.theirs);
      await page.keyboard.press("ArrowRight");
      await expect(choice.getByLabel("Meine Eingabe behalten")).toBeChecked();
      await expect(input(form, c.field.label)).toHaveValue(c.field.mine);
      await save.click();
      await c.done(page);
      const row = await c.read(e.api, e.page);
      expect(row).toMatchObject({ [c.field.key]: c.field.mine, [c.other.key]: c.other.theirs });
      expect(storedOwn(c, row)).toBe(c.own.value);
    });

    test("ohne Änderung: nichts gesendet, das Formular schließt", async ({ page }) => {
      const e = await c.create();
      await page.goto(e.page);
      const form = await c.open(page);
      await elsewhere(e.api, { [c.field.key]: c.field.theirs });
      const patches: string[] = [];
      page.on("request", (r) => {
        if (r.method() === "PATCH") patches.push(r.url());
      });
      await form.getByRole("button", { name: c.save }).click();
      await c.done(page);
      expect(patches).toEqual([]);
      expect(await c.read(e.api, e.page)).toMatchObject({ [c.field.key]: c.field.theirs });
    });

    test("inzwischen gelöscht: klare Meldung, Eingaben verwerfen, nichts neu angelegt", async ({ page, consoleGuard }, testInfo) => {
      consoleGuard.allow(httpError(404));
      const e = await c.create();
      await page.goto(e.page);
      const form = await c.open(page);
      await input(form, c.field.label).fill(c.field.mine);
      expect((await admin.delete(e.api)).status()).toBe(200);
      const save = form.getByRole("button", { name: c.save });
      await save.click();
      const gone = form.getByRole("alert").filter({ hasText: "Diesen Eintrag gibt es nicht mehr" });
      await expect(gone).toBeFocused();
      await expect(input(form, c.field.label)).toHaveValue(c.field.mine);
      await expect(save).toBeDisabled();
      await page.screenshot({ path: testInfo.outputPath(`${c.testId}-geloescht.png`) });
      await form.getByRole("button", { name: "Eingaben verwerfen" }).click();
      if (c.name === "Quelle") {
        await expect(page).toHaveURL("/sources");
        return;
      }
      await c.done(page);
      const detail = await detailOf(e.page);
      expect([detail.events, detail.relations, detail.names, detail.citations].flat()).toEqual([]);
    });
  });
}

test("Beziehung: Art gewechselt, während das Scheidungsdatum geändert wurde", async ({ page, consoleGuard }) => {
  consoleGuard.allow(httpError(409));
  const c = CASES[1];
  const e = await c.create();
  await elsewhere(e.api, { endDate: "1890" });
  await page.goto(e.page);
  const form = await c.open(page);
  await form.getByLabel("Näheres").selectOption({ label: "verheiratet" });
  await expect(form.getByLabel("Scheidungsdatum")).toHaveCount(0);
  await elsewhere(e.api, { endDate: "1895" });
  const save = form.getByRole("button", { name: c.save });
  await save.click();
  const choice = form.getByTestId("conflict-endDate");
  await expect(choice).toContainText("1895");
  await expect(choice).toContainText("(leer)");
  // Der heutige Wert bleibt gespeichert, auch wenn „verheiratet“ das Feld ausblendet.
  await choice.getByLabel("Heutigen Wert übernehmen").check();
  await save.click();
  await c.done(page);
  const row = await c.read(e.api, e.page);
  expect(row.subtype).toBe("MARRIED");
  expect(String(row.endDate)).toContain("1895");
});

test("Ereignis: Regel gegen einen inzwischen geänderten Stand zeigt, wogegen", async ({ page, consoleGuard }) => {
  consoleGuard.allow(httpError(400));
  const p = await person();
  const api = `/api/events/${await post(`/api/persons/${p}/events`, { type: "CENSUS", label: "Zählung", date: "1880" })}`;
  await page.goto(`/people/${p}`);
  await page.getByRole("button", { name: "Volkszählung ändern" }).click();
  const form = page.getByTestId("event-form");
  await form.getByLabel("Bezeichnung (Präzisierung)").fill("");
  await elsewhere(api, { type: "CUSTOM" });
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(form.getByRole("alert")).toContainText("hier übernommen: Art");
  await expect(form.getByLabel("Art", { exact: true })).toHaveValue("CUSTOM");
  await expect(form.getByLabel("Bezeichnung des Ereignisses")).toHaveValue("");
});
