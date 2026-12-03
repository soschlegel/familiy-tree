/**
 * Drosseln und Zurückhalten des Suchindex (lib/search/throttle.ts,
 * lib/search/hold.ts, embedThreads in lib/search/embedder.ts) — ohne
 * Datenbank: Pausen nach der Dauer des Modellaufrufs, Vorrang für laufende
 * Anfragen (mit Obergrenze), Zähler laufender Importe gibt auch bei Fehlern
 * frei und meldet die letzte Freigabe, Threads aus der Umgebung.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_EMBED_THREADS, embedThreads } from "@/lib/search/embedder";
import { localHold, onSearchHoldReleased, withSearchHold } from "@/lib/search/hold";
import {
  EMBED_MAX_PAUSE_MS,
  EMBED_MAX_YIELD_MS,
  EMBED_MIN_PAUSE_MS,
  activeRequests,
  embedPauseMs,
  politePause,
  trackRequest,
} from "@/lib/search/throttle";

/** Uhr zum Vorspulen: `sleep` rückt die Zeit vor, `lateBy` simuliert eine belegte Ereignisschleife. */
function fakeClock(lateBy: (call: number) => number = () => 0) {
  let t = 0;
  let calls = 0;
  return {
    clock: {
      now: () => t,
      sleep: async (ms: number) => {
        t += ms + lateBy(calls++);
      },
    },
    calls: () => calls,
  };
}

describe("Einbetten: Pausen", () => {
  it("Pause wächst mit der Dauer des Modellaufrufs, mit Unter- und Obergrenze", () => {
    expect(embedPauseMs(0)).toBe(EMBED_MIN_PAUSE_MS);
    expect(embedPauseMs(10)).toBe(EMBED_MIN_PAUSE_MS);
    expect(embedPauseMs(300)).toBe(600);
    expect(embedPauseMs(60_000)).toBe(EMBED_MAX_PAUSE_MS);
  });

  it("ruhige App: genau die Pause", async () => {
    const f = fakeClock();
    expect(await politePause(200, f.clock, () => false)).toBe(200);
    expect(f.calls()).toBe(1);
  });

  it("laufende Anfrage hat Vorrang — gewartet wird, bis sie fertig ist", async () => {
    const f = fakeClock();
    let left = 3;
    const waited = await politePause(200, f.clock, () => left-- > 0);
    expect(waited).toBeGreaterThan(200);
    expect(f.calls()).toBe(4);
  });

  it("verspäteter Wecker (Ereignisschleife belegt) verlängert die Pause", async () => {
    const f = fakeClock((n) => (n < 2 ? 500 : 0));
    const waited = await politePause(100, f.clock, () => false);
    expect(waited).toBeGreaterThan(600);
    expect(f.calls()).toBe(3);
  });

  it("Dauerlast hält das Einbetten nicht ganz an (Obergrenze)", async () => {
    const f = fakeClock();
    const waited = await politePause(100, f.clock, () => true);
    expect(waited).toBeGreaterThanOrEqual(100 + EMBED_MAX_YIELD_MS);
    expect(waited).toBeLessThan(100 + EMBED_MAX_YIELD_MS + 500);
  });

  it("Anfragen zählen: Ende genau einmal", () => {
    const before = activeRequests();
    const end = trackRequest();
    const end2 = trackRequest();
    expect(activeRequests()).toBe(before + 2);
    end();
    end();
    expect(activeRequests()).toBe(before + 1);
    end2();
    expect(activeRequests()).toBe(before);
  });
});

describe("Einbetten: Threads des Modells", () => {
  it("Standard ohne Angabe, Übersteuerung über SEARCH_EMBED_THREADS, Unsinn → Standard", () => {
    expect(embedThreads({})).toBe(DEFAULT_EMBED_THREADS);
    expect(DEFAULT_EMBED_THREADS).toBe(1);
    expect(embedThreads({ SEARCH_EMBED_THREADS: "4" })).toBe(4);
    expect(embedThreads({ SEARCH_EMBED_THREADS: " 2 " })).toBe(2);
    expect(embedThreads({ SEARCH_EMBED_THREADS: "0" })).toBe(DEFAULT_EMBED_THREADS);
    expect(embedThreads({ SEARCH_EMBED_THREADS: "viele" })).toBe(DEFAULT_EMBED_THREADS);
    expect(embedThreads({ SEARCH_EMBED_THREADS: "999" })).toBe(DEFAULT_EMBED_THREADS);
  });
});

describe("Zurückhalten während eines Imports", () => {
  it("hält, solange ein Import läuft (auch verschachtelt), und meldet nur die letzte Freigabe", async () => {
    let released = 0;
    const off = onSearchHoldReleased(() => released++);
    try {
      expect(localHold().held).toBe(false);
      await withSearchHold(async () => {
        expect(localHold().held).toBe(true);
        expect(localHold().since).not.toBeNull();
        await withSearchHold(async () => expect(localHold().held).toBe(true));
        expect(localHold().held).toBe(true);
        expect(released).toBe(0);
      });
      expect(localHold()).toEqual({ held: false, since: null });
      expect(released).toBe(1);
    } finally {
      off();
    }
  });

  it("gibt auch bei Fehler frei; ein fehlerhafter Beobachter stört den Import nicht", async () => {
    let released = 0;
    const off1 = onSearchHoldReleased(() => {
      throw new Error("Beobachter kaputt");
    });
    const off2 = onSearchHoldReleased(() => released++);
    try {
      await expect(
        withSearchHold(async () => {
          throw new Error("Import abgebrochen");
        }),
      ).rejects.toThrow("Import abgebrochen");
      expect(localHold().held).toBe(false);
      expect(released).toBe(1);
      expect(await withSearchHold(async () => 42)).toBe(42);
    } finally {
      off1();
      off2();
    }
  });
});
