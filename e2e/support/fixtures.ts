import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

import { USERS, type Role } from "./mock";

export { expect };

export const AUTH_DIR = path.join(__dirname, "..", ".auth");
export const authFile = (role: Role) => path.join(AUTH_DIR, `${role}.json`);

/**
 * Konsolenmeldungen, die kein Fehler der App sind. Bewusst eng gefasst.
 */
const GLOBAL_ALLOW: RegExp[] = [
  // React Flow warnt im Dev-Modus unter StrictMode beim doppelten Mounten,
  // obwohl nodeTypes/edgeTypes außerhalb der Komponente stehen.
  /\[React Flow\]: It looks like you've created a new nodeTypes or edgeTypes object/,
];

// Hydration-Fehler (React #418) zählen immer als Testfehler — auch gegen den
// Produktions-Build. Der frühere seltene #418 beim Laden kam aus einem
// React-Fehler, den lib/next-patches/react-hydration-replay-fix.cjs behebt.

type Guard = {
  /** Erwartete Fehlermeldungen (z.B. 404 eines absichtlich gesperrten Aufrufs). */
  allow: (pattern: RegExp) => void;
  /** Zusätzlich erlaubte Meldungen dieses Tests. */
  patterns: RegExp[];
  /** Bisher gesammelte unerwartete Meldungen. */
  problems: string[];
};

/**
 * CSP-Wächter: Konsolenmeldungen des Browsers zu einer Verletzung der
 * Content-Security-Policy (lib/csp.ts) — auch im Modus Report-Only. Solche
 * Meldungen zählen immer als Fehler, ein `allow` des Tests hebt das nicht auf.
 */
const CSP_CONSOLE = /Content Security Policy|Content-Security-Policy|\[CSP-Verletzung\]/i;

/**
 * Meldet jedes `securitypolicyviolation`-Ereignis als Konsolenfehler (für
 * Fälle ohne eigene Browsermeldung). Playwright führt Init-Skripte außerhalb
 * der Richtlinie aus — die CSP blockiert den Wächter selbst also nicht.
 */
function reportCspViolations() {
  document.addEventListener("securitypolicyviolation", (e) => {
    console.error(`[CSP-Verletzung] ${e.effectiveDirective} blockiert ${e.blockedURI || "(inline)"} (${e.disposition})`);
  });
}

/**
 * Sammelt unerwartete Konsolenfehler und Seitenfehler (uncaught exceptions)
 * einer Seite. Am Testende schlägt der Test fehl, wenn etwas dabei war.
 */
export async function watchPage(page: Page, guard: Guard, extraAllow: RegExp[]) {
  const label = () => {
    try {
      return new URL(page.url()).pathname + new URL(page.url()).search;
    } catch {
      return page.url();
    }
  };
  await page.addInitScript(reportCspViolations);
  page.on("pageerror", (err) => {
    guard.problems.push(`[pageerror @ ${label()}] ${err.message}`);
  });
  // Rückfragen stellt die App nur über den eigenen Dialog (e2e/support/confirm.ts).
  page.on("dialog", (d) => {
    if (d.type() === "confirm") guard.problems.push(`[Dialog des Browsers @ ${label()}] ${d.message()}`);
    void (d.type() === "beforeunload" ? d.accept() : d.dismiss());
  });
  page.on("console", (msg) => {
    const text = msg.text();
    if (CSP_CONSOLE.test(text)) {
      guard.problems.push(`[CSP @ ${label()}] ${text}`);
      return;
    }
    if (msg.type() !== "error") return;
    if ([...GLOBAL_ALLOW, ...extraAllow].some((re) => re.test(text))) return;
    guard.problems.push(`[console.error @ ${label()}] ${text}`);
  });
}

type Fixtures = {
  consoleGuard: Guard;
  /**
   * Weitere Rolle in einem eigenen Browser-Kontext (mit derselben Überwachung);
   * null = ohne Anmeldung.
   */
  loginAs: (role: Role | null) => Promise<{ page: Page; context: BrowserContext }>;
};

export const test = base.extend<Fixtures>({
  consoleGuard: [
    async ({}, use) => {
      const patterns: RegExp[] = [];
      const guard: Guard = { allow: (re) => void patterns.push(re), patterns, problems: [] };
      await use(guard);
      expect(guard.problems, "Unerwartete Konsolen- oder Seitenfehler").toEqual([]);
    },
    { auto: true },
  ],
  page: async ({ page, consoleGuard }, use) => {
    await watchPage(page, consoleGuard, consoleGuard.patterns);
    await use(page);
  },
  loginAs: async ({ browser, consoleGuard }, use) => {
    const opened: BrowserContext[] = [];
    await use(async (role) => {
      const context = await browser.newContext({
        storageState: role ? authFile(role) : { cookies: [], origins: [] },
      });
      opened.push(context);
      const page = await context.newPage();
      await watchPage(page, consoleGuard, consoleGuard.patterns);
      return { page, context };
    });
    for (const c of opened) await c.close();
  },
});

/** Anmelden über den Dev-Login der Login-Seite. */
export async function devLogin(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Dev-Login: E-Mail-Adresse").fill(email);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
}

/** Nach der Anmeldung: Startseite „Heute in der Familie“ unter `/` (app/page.tsx). */
export async function waitForStartPage(page: Page) {
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByRole("heading", { level: 1, name: /in der Familie$/ })).toBeVisible();
}

export async function newRoleContext(browser: Browser, role: Role) {
  return browser.newContext({ storageState: authFile(role) });
}

export { USERS };

/**
 * Automatische Barrierefreiheitsprüfung (axe, WCAG 2.1 A/AA).
 * Ausnahmen — bewusst und begründet:
 * - `nextjs-portal`: das Entwickler-Overlay von Next.js gibt es nur im
 *   Dev-Modus, nicht in der App.
 * - `.react-flow__minimap`, `.react-flow__controls`: Bedienelemente von
 *   React Flow (Fremdbibliothek, SVG ohne Textalternative bzw. eigene
 *   Knöpfe); der Baum selbst ist über die Karten-Links bedienbar.
 */
export async function expectNoA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .exclude("nextjs-portal")
    .exclude(".react-flow__minimap")
    .exclude(".react-flow__controls")
    .analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n` +
      v.nodes
        .slice(0, 5)
        .map((n) => `    ${n.target.join(" ")} — ${n.failureSummary?.split("\n").slice(1, 2).join(" ")}`)
        .join("\n"),
  );
  expect(summary, `Barrierefreiheit auf ${page.url()}`).toEqual([]);
}

/** Keine waagerechte Scrollleiste auf der Seite. */
export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    const offenders: string[] = [];
    if (doc.scrollWidth > doc.clientWidth + 1) {
      for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        if (r.right > doc.clientWidth + 1 && r.width > 0) {
          offenders.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} (${Math.round(r.right)}px)`);
          if (offenders.length >= 5) break;
        }
      }
    }
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, offenders };
  });
  expect(overflow.offenders, `Seite ${page.url()} ist ${overflow.scrollWidth}px breit bei ${overflow.clientWidth}px`).toEqual([]);
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
}

/** Wartet, bis der Baum gezeichnet ist und keine Navigation mehr läuft. */
export async function waitForTree(page: Page) {
  const tree = page.getByTestId("family-tree");
  await expect(tree).toBeVisible();
  await expect(tree).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("tree-person").first()).toBeAttached();
  return tree;
}

/**
 * Wartet, bis React ein Element hydriert hat. Nach einer vollständigen
 * Navigation (z.B. GET-Formular) ist die Seite sonst schon bedienbar, aber
 * Ereignisse wie onChange hängen noch nicht daran.
 */
export async function waitForHydration(page: Page, selector: string) {
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel);
      return Boolean(el) && Object.keys(el!).some((k) => k.startsWith("__reactProps"));
    },
    selector,
  );
}

/**
 * Telefonbreite: eingeklappte Bedienelemente öffnen („Mehr“ in Baum und
 * Karte, die Zeile mit Bezugsperson und Auswahl auf der Karte).
 */
export async function openPhoneTools(page: Page, testId: "tree-tools-toggle" | "map-tools-toggle" | "map-controls-toggle") {
  await waitForHydration(page, `[data-testid="${testId}"]`);
  const toggle = page.getByTestId(testId);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect((await toggle.boundingBox())!.height, `Höhe von ${testId}`).toBeGreaterThanOrEqual(44);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

/** Browsermeldung für eine absichtlich fehlschlagende Anfrage (z.B. 404, 409). */
export function httpError(status: number): RegExp {
  return new RegExp(`Failed to load resource: the server responded with a status of ${status}(?!\\d)`);
}
