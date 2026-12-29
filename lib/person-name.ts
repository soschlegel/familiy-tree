/**
 * Anzeigenamen — die eine Stelle, an der aus den Namensfeldern Text wird.
 * Reine Funktionen für Server, Browser, KI-Zugang und Tests.
 *
 * Nur zum Anzeigen. Bewusst nicht hier, weil dort andere Regeln gelten:
 * Vergleichsformen für Dubletten, Importe und das Zusammenführen
 * (lib/name-keys.ts, `relativeNameKey` in lib/duplicates.ts) und die
 * GEDCOM-Schreibweise (lib/services/gedcom-export.ts, lib/gedcom/).
 */

type NameParts = { givenName?: string | null; familyName?: string | null };

/** Anzeigename einer Person, die der Benutzer nicht sehen darf. */
export const RESTRICTED_NAME = "Nicht freigegeben";

/**
 * Üblicher Anzeigename: „Anna Beispiel“. Fehlende Teile entfallen; ohne
 * beide leer — was dann stehen soll („ohne Namen“ …), sagt der Aufrufer.
 */
export const personName = (p: NameParts): string => [p.givenName, p.familyName].filter(Boolean).join(" ");

/**
 * Mit Geburtsnamen, wo Gleichnamige zu unterscheiden sind (Dubletten,
 * Zusammenführen): „Anna Beispiel geb. Muster“. Zeigt den Geburtsnamen
 * immer, wenn er erfasst ist, auch wenn er dem Nachnamen gleicht — beim
 * Vergleich zählt, was im Eintrag steht.
 */
export const personNameWithBirth = (p: NameParts & { birthName: string | null }): string =>
  personName(p) + (p.birthName ? ` geb. ${p.birthName}` : "");

/** Geburtsname, wenn er etwas Neues sagt (erfasst und anders als der Nachname), sonst null. */
export const differingBirthName = (p: { familyName: string | null; birthName?: string | null }): string | null =>
  p.birthName && p.birthName !== p.familyName ? p.birthName : null;

/** Name mit allen Zusätzen: „Dr. Anna „Anni“ Beispiel jun.“ (weitere Namen, Lebenslauf). */
export const nameWithAdditions = (
  n: NameParts & { prefix?: string | null; suffix?: string | null; nickname?: string | null },
): string => [n.prefix, n.givenName, n.nickname ? `„${n.nickname}“` : null, n.familyName, n.suffix].filter(Boolean).join(" ");
