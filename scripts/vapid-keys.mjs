#!/usr/bin/env node
// Erzeugt ein VAPID-Schlüsselpaar für die Push-Benachrichtigungen
// (docs/komponenten/benachrichtigungen.md) und gibt es als Zeilen für die
// .env bzw. die Stack-Umgebung aus:
//
//   node scripts/vapid-keys.mjs [mailto:du@example.org]
//
// NICHT NÖTIG im Normalbetrieb: Die App erzeugt ihr Paar beim ersten Bedarf
// selbst und speichert es verschlüsselt in der Datenbank. Dieses Skript ist
// nur für eine bewusste Übersteuerung per Variablen (z. B. dasselbe Paar für
// mehrere Installationen). Dann dauerhaft behalten: Jeder Wechsel des Paars —
// auch Variablen setzen oder wieder entfernen — meldet alle Geräte ab (sie
// müssen die Benachrichtigungen neu einschalten). Den privaten Schlüssel wie
// ein Passwort behandeln — nie ins Repository.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { generateVAPIDKeys } = require("web-push");

const subject = process.argv[2] ?? "mailto:admin@example.org";
if (!/^mailto:\S+@\S+$/.test(subject) && !/^https:\/\/\S+$/.test(subject)) {
  console.error("Kontakt bitte als mailto:adresse@… oder https://… angeben.");
  process.exit(2);
}
const { publicKey, privateKey } = generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log(`VAPID_SUBJECT=${subject}`);
