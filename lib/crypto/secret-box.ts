/**
 * Kleine Verschlüsselung für Geheimnisse, die die App selbst in der
 * Datenbank ablegt (heute: privater VAPID-Schlüssel der Push-Mitteilungen,
 * lib/notifications/vapid.ts). Beschreibung: docs/komponenten/bibliotheken.md.
 *
 *   sealSecret(klartext, zweck)  → "v1.<base64url>"
 *   openSecret(versiegelt, zweck) → klartext
 *
 * - AES-256-GCM (authentifiziert): verändertes Chiffrat, falscher Zweck oder
 *   anderes AUTH_SECRET → `SecretBoxError`, nie stiller Unsinn.
 * - Schlüssel je Zweck per HKDF-SHA256 aus `AUTH_SECRET` (Info: Version und
 *   Zweck); der Zweck geht zusätzlich als AAD ein. Ein Wert für einen Zweck
 *   lässt sich nicht als anderer öffnen.
 * - Format: `v1.` + base64url(IV 12 Byte ‖ Tag 16 Byte ‖ Chiffrat). Das
 *   Präfix erlaubt später einen Verfahrenswechsel.
 * - Fehlertexte nennen nie Klartext, Schlüssel oder Chiffrat.
 *
 * Betrieb: Wer `AUTH_SECRET` ändert, macht alle so gespeicherten Werte
 * unlesbar (für Push: neues Schlüsselpaar, Geräte schalten neu ein).
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HKDF_SALT = "stammbaum/secret-box";
const PURPOSE_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

export class SecretBoxError extends Error {
  /** `no-secret`: AUTH_SECRET fehlt; `unreadable`: Wert lässt sich nicht öffnen. */
  readonly kind: "no-secret" | "unreadable" | "usage";
  constructor(kind: SecretBoxError["kind"], message: string) {
    super(message);
    this.name = "SecretBoxError";
    this.kind = kind;
  }
}

export type SecretBoxOptions = {
  /** Grundgeheimnis statt process.env.AUTH_SECRET (Tests). */
  masterSecret?: string;
};

/** Ist ein Grundgeheimnis vorhanden? (Ohne kann nichts versiegelt werden.) */
export function secretBoxAvailable(opts?: SecretBoxOptions): boolean {
  return Boolean((opts?.masterSecret ?? process.env.AUTH_SECRET ?? "").trim());
}

function deriveKey(purpose: string, opts?: SecretBoxOptions): Buffer {
  if (!PURPOSE_RE.test(purpose)) throw new SecretBoxError("usage", "Ungültiger Zweck für die Verschlüsselung.");
  const secret = (opts?.masterSecret ?? process.env.AUTH_SECRET ?? "").trim();
  if (!secret) throw new SecretBoxError("no-secret", "AUTH_SECRET fehlt — Geheimnisse lassen sich nicht verschlüsseln.");
  return Buffer.from(hkdfSync("sha256", secret, HKDF_SALT, `${VERSION}:${purpose}`, 32));
}

/** Verschlüsselt `plaintext` für den Zweck `purpose` (z. B. "push.vapid"). */
export function sealSecret(plaintext: string, purpose: string, opts?: SecretBoxOptions): string {
  const key = deriveKey(purpose, opts);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(purpose, "utf8"));
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64url")}`;
}

/** Öffnet ein Ergebnis von `sealSecret`; wirft `SecretBoxError` bei jedem Fehler. */
export function openSecret(sealed: string, purpose: string, opts?: SecretBoxOptions): string {
  const key = deriveKey(purpose, opts);
  const dot = sealed.indexOf(".");
  if (dot <= 0 || sealed.slice(0, dot) !== VERSION) {
    throw new SecretBoxError("unreadable", "Unbekanntes Format des verschlüsselten Werts.");
  }
  const raw = Buffer.from(sealed.slice(dot + 1), "base64url");
  if (raw.length < IV_BYTES + TAG_BYTES) throw new SecretBoxError("unreadable", "Verschlüsselter Wert ist zu kurz.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(purpose, "utf8"));
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
  } catch {
    // Keine Details: Manipulation, falscher Zweck oder anderes AUTH_SECRET.
    throw new SecretBoxError("unreadable", "Verschlüsselter Wert lässt sich nicht öffnen.");
  }
}
