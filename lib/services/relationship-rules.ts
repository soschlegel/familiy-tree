import type { Prisma } from "@prisma/client";

import { pace } from "../pace";
import { MAX_BIOLOGICAL_PARENTS } from "../validation";

/**
 * Beziehungsregeln für viele Beziehungen auf einmal (GEDCOM-/Massenimport und
 * JSON/ZIP-Import) — dieselben wie in relationships.ts, aber im Speicher über
 * den ganzen Bestand. Wer danach schreibt, liest den Bestand unter
 * `lockFamilyGraph` (graph-lock.ts).
 */
export type RuleEdge = { id: string; type: string; subtype: string; from: string; to: string };

/** Alle Beziehungen, soweit die Regeln sie brauchen. */
export async function loadRuleEdges(db: Prisma.TransactionClient): Promise<RuleEdge[]> {
  const rows = await db.relationship.findMany({ select: { id: true, type: true, subtype: true, fromPersonId: true, toPersonId: true } });
  return rows.map((r) => ({ id: r.id, type: r.type, subtype: r.subtype, from: r.fromPersonId, to: r.toPersonId }));
}

/**
 * Prüft neue Beziehungen (`created`) und geänderte Arten (`changed`: ID →
 * neue Art) gegen den Bestand und untereinander: keine Dubletten (auch
 * umgekehrt), nicht zugleich Partner und Elternteil, höchstens zwei leibliche
 * Eltern, keine Zyklen. Was nicht geht, meldet `fail`; es zählt dann nicht mit.
 * Schon im Bestand verletzte Regeln werden nicht gemeldet.
 */
export async function checkRelationshipRules(
  existing: RuleEdge[],
  created: RuleEdge[],
  changed: Map<string, string>,
  fail: (edgeId: string, message: string) => void,
): Promise<void> {
  if (created.length === 0 && changed.size === 0) return;
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const tooMany = `Mehr als ${MAX_BIOLOGICAL_PARENTS} leibliche Elternteile`;
  const seenTyped = new Set<string>();
  const partnerPairs = new Set<string>();
  const parentPairs = new Set<string>();
  const bioCount = new Map<string, number>();
  const addBio = (child: string) => bioCount.set(child, (bioCount.get(child) ?? 0) + 1);
  // Zyklen: alle Eltern-Kind-Kanten (der Weg kann über Unbeteiligte führen).
  const children = new Map<string, string[]>();
  const addChild = (from: string, to: string) => void (children.get(from)?.push(to) ?? children.set(from, [to]));
  const becomesBio: RuleEdge[] = [];
  for (const r of existing) {
    const pk = pairKey(r.from, r.to);
    seenTyped.add(`${r.type}|${pk}`);
    if (r.type !== "PARENT_OF") {
      partnerPairs.add(pk);
      continue;
    }
    parentPairs.add(pk);
    addChild(r.from, r.to);
    // Wer „leiblich“ verliert, macht Platz; wer es wird, kommt danach dran.
    const next = changed.get(r.id) ?? r.subtype;
    if (r.subtype === "BIOLOGICAL" && next === "BIOLOGICAL") addBio(r.to);
    else if (next === "BIOLOGICAL") becomesBio.push(r);
  }
  for (const r of becomesBio) {
    if ((bioCount.get(r.to) ?? 0) >= MAX_BIOLOGICAL_PARENTS) fail(r.id, tooMany);
    else addBio(r.to);
  }

  const reaches = (start: string, target: string) => {
    const stack = [start];
    const seen = new Set<string>([start]);
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === target) return true;
      for (const n of children.get(cur) ?? []) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return false;
  };

  // Eltern-Kind-Kanten zuerst: Widersprechen sich eine Abstammung und eine
  // Partnerschaft derselben zwei Personen (z.B. Kind als Partner seiner
  // Mutter), trägt die Abstammung den Baum, und die Partnerschaft ist der
  // wahrscheinlichere Fehler — sie wird ausgelassen, nicht die Abstammung.
  // Innerhalb einer Art bleibt die Reihenfolge der Datei (stabile Sortierung).
  const ordered = [...created].sort((x, y) => Number(x.type !== "PARENT_OF") - Number(y.type !== "PARENT_OF"));
  for (const e of ordered) {
    await pace();
    const pk = pairKey(e.from, e.to);
    const typed = `${e.type}|${pk}`;
    if (seenTyped.has(typed)) {
      fail(e.id, "Diese Beziehung existiert bereits");
      continue;
    }
    if (e.type === "PARENT_OF" && partnerPairs.has(pk)) {
      fail(e.id, "Diese beiden Personen sind bereits als Partner verbunden");
      continue;
    }
    if (e.type === "PARTNER_OF" && parentPairs.has(pk)) {
      fail(e.id, "Eltern und Kind können nicht als Partner verbunden werden");
      continue;
    }
    if (e.type === "PARENT_OF") {
      if (e.subtype === "BIOLOGICAL" && (bioCount.get(e.to) ?? 0) >= MAX_BIOLOGICAL_PARENTS) {
        fail(e.id, tooMany);
        continue;
      }
      if (reaches(e.to, e.from)) {
        fail(e.id, "Diese Eltern-Kind-Beziehung würde einen Zyklus erzeugen");
        continue;
      }
      addChild(e.from, e.to);
      parentPairs.add(pk);
      if (e.subtype === "BIOLOGICAL") addBio(e.to);
    } else {
      partnerPairs.add(pk);
    }
    seenTyped.add(typed);
  }
}
