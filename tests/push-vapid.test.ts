/**
 * VAPID-Grundlage ohne Datenbank (lib/notifications/vapid.ts,
 * lib/crypto/secret-box.ts): Verschlüsselung des privaten Schlüssels,
 * Prüfung der Schlüssel, Variablen ganz/teilweise/gar nicht gesetzt,
 * Kontakt-Ableitung, Aus-Schalter. Gespeichertes Paar und Gleichzeitigkeit:
 * tests/push-vapid.db.test.ts.
 */
import { describe, expect, it } from "vitest";
import { createECDH } from "node:crypto";

import { openSecret, sealSecret, secretBoxAvailable, SecretBoxError } from "@/lib/crypto/secret-box";
import {
  envVapidKeys,
  generateVapidKeys,
  pushSwitchedOff,
  validPrivateKey,
  validPublicKey,
  vapidSubject,
  VAPID_FALLBACK_SUBJECT,
} from "@/lib/notifications/vapid";

const SECRET = { masterSecret: "test-geheimnis-nur-fuer-vitest-0123456789" };

describe("secret-box", () => {
  it("verschlüsselt und öffnet; Chiffrat enthält den Klartext nicht", () => {
    const sealed = sealSecret("streng-geheim", "push.vapid", SECRET);
    expect(sealed).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    expect(sealed).not.toContain("streng-geheim");
    expect(openSecret(sealed, "push.vapid", SECRET)).toBe("streng-geheim");
    // Zufälliger IV: zweimal versiegelt ergibt verschiedene Werte.
    expect(sealSecret("streng-geheim", "push.vapid", SECRET)).not.toBe(sealed);
  });

  it("anderes Geheimnis, anderer Zweck oder verändertes Chiffrat → unlesbar, ohne Details", () => {
    const sealed = sealSecret("streng-geheim", "push.vapid", SECRET);
    const fail = (fn: () => unknown) => {
      try {
        fn();
      } catch (err) {
        return err as SecretBoxError;
      }
      throw new Error("kein Fehler");
    };
    for (const err of [
      fail(() => openSecret(sealed, "push.vapid", { masterSecret: "ein-ganz-anderes-geheimnis-123" })),
      fail(() => openSecret(sealed, "anderer.zweck", SECRET)),
      fail(() => openSecret(sealed.slice(0, -3) + (sealed.endsWith("A") ? "BBB" : "AAA"), "push.vapid", SECRET)),
      fail(() => openSecret("v2.abc", "push.vapid", SECRET)),
    ]) {
      expect(err).toBeInstanceOf(SecretBoxError);
      expect(err.kind).toBe("unreadable");
      expect(err.message).not.toContain("streng-geheim");
    }
  });

  it("ohne Grundgeheimnis: no-secret", () => {
    expect(secretBoxAvailable({ masterSecret: "  " })).toBe(false);
    expect(secretBoxAvailable(SECRET)).toBe(true);
    try {
      sealSecret("x", "push.vapid", { masterSecret: "" });
      throw new Error("kein Fehler");
    } catch (err) {
      expect((err as SecretBoxError).kind).toBe("no-secret");
    }
  });
});

describe("VAPID-Schlüssel", () => {
  it("erzeugtes Paar ist gültig und passt zusammen (P-256)", () => {
    const keys = generateVapidKeys();
    expect(validPublicKey(keys.publicKey)).toBe(true);
    expect(validPrivateKey(keys.privateKey)).toBe(true);
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(keys.privateKey, "base64url"));
    expect(ecdh.getPublicKey().toString("base64url")).toBe(keys.publicKey);
    expect(generateVapidKeys().publicKey).not.toBe(keys.publicKey);
  });

  it("Prüfung: Länge und base64url", () => {
    expect(validPublicKey("BPub_key-1")).toBe(false);
    expect(validPrivateKey("abc+/=")).toBe(false);
    const { publicKey, privateKey } = generateVapidKeys();
    expect(validPublicKey(privateKey)).toBe(false);
    expect(validPrivateKey(publicKey)).toBe(false);
  });
});

describe("envVapidKeys — Variablen als Übersteuerung", () => {
  const pair = generateVapidKeys();
  const FULL = { VAPID_PUBLIC_KEY: pair.publicKey, VAPID_PRIVATE_KEY: pair.privateKey };

  it("beide gesetzt und gültig: complete", () => {
    expect(envVapidKeys(FULL)).toEqual({ state: "complete", keys: pair });
    expect(envVapidKeys({ VAPID_PUBLIC_KEY: ` ${pair.publicKey} `, VAPID_PRIVATE_KEY: pair.privateKey }).state).toBe("complete");
  });

  it("keiner gesetzt (auch leer): none", () => {
    expect(envVapidKeys({})).toEqual({ state: "none", keys: null });
    expect(envVapidKeys({ VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: " " }).state).toBe("none");
    // VAPID_SUBJECT allein betrifft nur den Kontakt.
    expect(envVapidKeys({ VAPID_SUBJECT: "mailto:a@example.test" }).state).toBe("none");
  });

  it("nur einer oder ungültig: partial (wird ignoriert)", () => {
    expect(envVapidKeys({ VAPID_PUBLIC_KEY: pair.publicKey }).state).toBe("partial");
    expect(envVapidKeys({ VAPID_PRIVATE_KEY: pair.privateKey }).state).toBe("partial");
    expect(envVapidKeys({ ...FULL, VAPID_PRIVATE_KEY: "kaputt" }).state).toBe("partial");
  });
});

describe("vapidSubject — Kontakt", () => {
  it("VAPID_SUBJECT, wenn gültig", () => {
    expect(vapidSubject({ VAPID_SUBJECT: "mailto:betrieb@example.test", AUTH_URL: "https://x.example.test" })).toBe(
      "mailto:betrieb@example.test",
    );
    expect(vapidSubject({ VAPID_SUBJECT: "https://kontakt.example.test" })).toBe("https://kontakt.example.test");
  });

  it("sonst die öffentliche https-Adresse (nur Ursprung)", () => {
    expect(vapidSubject({ AUTH_URL: "https://stammbaum.example.test/pfad?x=1" })).toBe("https://stammbaum.example.test");
    expect(vapidSubject({ VAPID_SUBJECT: "ungültig", AUTH_URL: "https://stammbaum.example.test" })).toBe(
      "https://stammbaum.example.test",
    );
  });

  it("http, lokal oder nichts: neutraler Platzhalter", () => {
    for (const AUTH_URL of [undefined, "", "http://stammbaum.example.test", "https://localhost:3000", "https://127.0.0.1", "kaputt"]) {
      expect(vapidSubject({ AUTH_URL }), String(AUTH_URL)).toBe(VAPID_FALLBACK_SUBJECT);
    }
    expect(VAPID_FALLBACK_SUBJECT).toMatch(/^mailto:\S+@\S+\.invalid$/);
  });
});

describe("pushSwitchedOff", () => {
  it("off/false/0/aus schaltet Push ab, sonst an", () => {
    expect(pushSwitchedOff({})).toBe(false);
    expect(pushSwitchedOff({ PUSH_NOTIFICATIONS: "on" })).toBe(false);
    for (const v of ["off", "false", "0", "aus", " OFF "]) expect(pushSwitchedOff({ PUSH_NOTIFICATIONS: v }), v).toBe(true);
  });
});
