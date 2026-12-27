/** Zeitpunkte anzeigen (lib/change-time.ts): Schreibweise und Zeitzonen. */
import { describe, expect, it } from "vitest";

import { formatChangeTime, formatTimestamp } from "@/lib/change-time";

describe("formatTimestamp", () => {
  const iso = "2026-12-31T23:30:00.000Z";

  it("derselbe Zeitpunkt je Zeitzone, auch über den Tageswechsel", () => {
    expect(formatTimestamp(iso, { timeZone: "UTC" })).toBe("31.12.2026, 23:30");
    expect(formatTimestamp(iso, { timeZone: "Europe/Berlin" })).toBe("01.01.2027, 00:30");
    expect(formatTimestamp(iso, { timeZone: "America/New_York" })).toBe("31.12.2026, 18:30");
  });

  it("nur der Tag", () => {
    expect(formatTimestamp(iso, { dateOnly: true, timeZone: "UTC" })).toBe("31.12.2026");
    expect(formatTimestamp(iso, { dateOnly: true, timeZone: "Europe/Berlin" })).toBe("1.1.2027");
  });

  it("Änderungsverlauf immer in deutscher Zeit, auch im Sommer", () => {
    expect(formatChangeTime(iso)).toBe("01.01.2027, 00:30");
    expect(formatChangeTime("2026-07-01T10:00:00.000Z")).toBe("01.07.2026, 12:00");
  });
});
