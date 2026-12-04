/**
 * Synthetische GEDCOM-Datei für Messungen (scripts/bench-import*.ts):
 * erfundene Namen, Orte und Texte, Paare mit Kindern, viele Ereignisse,
 * Belege und Notizen. Gleiche Eingaben (Anzahl, GUID, Startwert) ergeben
 * dieselbe Datei.
 *
 * Achtung: Der Zufallsgenerator rechnet über die Genauigkeit von Zahlen in
 * JavaScript hinaus und wiederholt sich nach gut 10 000 Werten — etwa alle
 * 300 Personen kehren Name, Daten und Orte wieder. Für den Dublettenabgleich
 * ist das ein Extremfall (jede Person hat Hunderte gleiche Doppelgänger).
 * Bewusst so belassen, damit Messungen vergleichbar bleiben.
 */


const GIVEN_M = ["Anton", "Bruno", "Carl", "Dieter", "Emil", "Fritz", "Gustav", "Hugo", "Ingo", "Jost", "Kuno", "Lorenz"];
const GIVEN_F = ["Adele", "Berta", "Clara", "Dora", "Erna", "Frieda", "Greta", "Hilde", "Ida", "Jutta", "Kläre", "Lotte"];
const FAMILY = ["Ackerbrink", "Bergfeld", "Dornhage", "Eschwald", "Feldkamp", "Grünholt", "Haselmoor", "Kleebusch", "Lindhorst", "Moorbeck", "Nesselroth", "Ostwiese", "Quellbach", "Rabenhorst", "Sandeck", "Tannried"];
const PLACES = ["Neudorf", "Altheim", "Bachstedt", "Waldhofen", "Kirchberg am See", "Steinach", "Lindenau", "Mühlhausen-Ost", "Fichtenrode", "Wiesengrund"];
const WORDS = (
  "Hof Acker Ernte Kirche Pfarrer Taufe Pate Schule Lehrer Handwerk Schmied Müller Bäcker Weber Zimmermann Knecht Magd Witwe Erbe Vertrag " +
  "Brand Scheune Vieh Pferd Wagen Reise Auswanderung Hafen Schiff Brief Nachricht Krankheit Fieber Arzt Krieg Lazarett Rückkehr Hochzeit " +
  "Mitgift Haus Garten Wald Fluss Brücke Mühle Markt Steuer Amt Gericht Urkunde Abschrift Register Seite Eintrag Zeuge Vormund Kind"
).split(" ");

let rnd = 42;
const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
const sentence = (n: number) => {
  const w = Array.from({ length: n }, () => pick(WORDS).toLowerCase());
  w[0] = w[0][0].toUpperCase() + w[0].slice(1);
  return w.join(" ") + ".";
};
const text = (sentences: number) => Array.from({ length: sentences }, () => sentence(6 + Math.floor(rand() * 10))).join(" ");

/** GEDCOM mit `n` Personen in Paaren, Kindern, vielen Ereignissen, Belegen und Notizen. */
export function syntheticGedcom(n: number, guid: string, seed = 42): string {
  rnd = seed;
  const L: string[] = ["0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8", "1 SOUR BENCH", "2 NAME Synthetischer Messbaum", `1 _PROJECT_GUID ${guid}`];
  const sources = Math.max(10, Math.round(n / 15));
  for (let s = 1; s <= sources; s++) {
    L.push(`0 @S${s}@ SOUR`, `1 TITL Kirchenbuch ${pick(PLACES)} Band ${s}`, `1 NOTE ${text(3)}`);
  }
  const cite = (lvl: number) => {
    L.push(`${lvl} SOUR @S${1 + Math.floor(rand() * sources)}@`, `${lvl + 1} PAGE Seite ${1 + Math.floor(rand() * 400)}`);
    if (rand() < 0.6) L.push(`${lvl + 1} DATA`, `${lvl + 2} TEXT ${text(2)}`);
  };
  const ev = (tag: string, year: number, withNote: boolean) => {
    L.push(`1 ${tag}`, `2 DATE ${1 + Math.floor(rand() * 28)} MAR ${year}`, `2 PLAC ${pick(PLACES)}`);
    if (withNote) L.push(`2 NOTE ${text(1 + Math.floor(rand() * 3))}`);
    cite(2);
  };
  const fams: string[] = [];
  for (let i = 1; i <= n; i++) {
    const male = i % 2 === 1;
    const born = 1700 + Math.floor(rand() * 220);
    L.push(`0 @I${i}@ INDI`, `1 _UID ${guid.replace(/-/g, "").slice(0, 20)}${String(i).padStart(8, "0")}`);
    L.push(`1 NAME ${pick(male ? GIVEN_M : GIVEN_F)} /${pick(FAMILY)}/`, `1 SEX ${male ? "M" : "F"}`);
    ev("BIRT", born, rand() < 0.4);
    ev("BAPM", born, rand() < 0.3);
    if (born < 1900) ev("DEAT", born + 30 + Math.floor(rand() * 50), rand() < 0.4);
    L.push(`1 OCCU ${pick(["Schmied", "Bauer", "Weber", "Lehrer", "Müller", "Knecht", "Magd", "Händler"])}`, "2 DATE 1890");
    for (let r = 0; r < 2; r++) ev("RESI", born + 20 + r * 10, rand() < 0.5);
    if (rand() < 0.3) ev("CONF", born + 14, true);
    if (rand() < 0.15) ev("EMIG", born + 25, true);
    L.push(`1 NOTE ${text(2 + Math.floor(rand() * 6))}`);
    if (male && i + 1 <= n) {
      const f = `@F${(i + 1) / 2}@`;
      L.push(`1 FAMS ${f}`);
      fams.push(f);
    } else if (!male) L.push(`1 FAMS @F${i / 2}@`);
  }
  // Familien: Ehepaar (2k-1, 2k), Kinder sind zwei Personen eines späteren Paares
  for (let k = 1; k <= Math.floor(n / 2); k++) {
    L.push(`0 @F${k}@ FAM`, `1 HUSB @I${2 * k - 1}@`, `1 WIFE @I${2 * k}@`, "1 MARR", `2 DATE ${1720 + (k % 200)}`, `2 PLAC ${pick(PLACES)}`);
    cite(2);
    const child = 2 * k + 40;
    if (child <= n && k % 3 !== 0) L.push(`1 CHIL @I${child}@`);
  }
  L.push("0 TRLR");
  return L.join("\n") + "\n";
}
