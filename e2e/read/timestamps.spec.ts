import { test, expect, authFile } from "../support/fixtures";

/**
 * Zeitpunkte (components/LocalTime.tsx) erscheinen in der Zeitzone des
 * Betrachters, nicht in der des Servers — geprüft an der letzten Anmeldung in
 * der Benutzerverwaltung. Der Konsolen-Wächter (support/fixtures.ts) meldet
 * dabei jede Abweichung zwischen Server- und Browser-Darstellung (React #418).
 */
test.use({ storageState: authFile("admin") });

for (const timezoneId of ["America/New_York", "Asia/Tokyo"]) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });

    test("letzte Anmeldung in der Zeitzone des Browsers", async ({ page }) => {
      const users = (await (await page.request.get("/api/users")).json()) as { email: string; lastLoginAt: string | null }[];
      const iso = users.find((u) => u.email === "admin@example.test")!.lastLoginAt!;
      const local = (timeZone: string) => new Date(iso).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone });
      expect(local(timezoneId)).not.toBe(local("Europe/Berlin"));

      await page.goto("/admin/users");
      const login = page.locator('[data-testid="user-row"][data-email="admin@example.test"]').getByTestId("user-last-login");
      await expect(login).toHaveText(`zuletzt ${local(timezoneId)}`);
      await expect(login.locator("time")).toHaveAttribute("datetime", iso);
    });
  });
}
