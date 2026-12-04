import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { route, badRequest, forbidden, notFound } from "@/lib/api";
import { audit, auditActor } from "@/lib/audit";
import { can } from "@/lib/authz";
import { userInviteInput } from "@/lib/validation";
import { latestReleaseId } from "@/lib/release-notes-data";

/**
 * Alle Benutzer — samt KI-Recht (aiAccess) und Zahl der aktiven
 * KI-Schlüssel (activeTokens: nicht widerrufen, nicht abgelaufen).
 */
export const GET = route("user:read", async () => {
  const now = new Date();
  const users = await prisma.user.findMany({
    orderBy: [{ role: "asc" }, { email: "asc" }],
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      status: true,
      createdAt: true,
      lastLoginAt: true,
      aiAccess: true,
      _count: {
        select: {
          apiTokens: {
            where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          },
        },
      },
    },
  });
  return NextResponse.json(
    users.map(({ _count, ...u }) => ({ ...u, activeTokens: _count.apiTokens })),
  );
});

/**
 * Legt einen Benutzer an — das ist der Einladungsvorgang. Ohne Eintrag hier
 * wird jeder OAuth-Login abgelehnt (siehe signIn-Callback in lib/auth.ts).
 *
 * Einladen in einem Schritt: optional gleich Familienrechte (`families`) und
 * eigene Person (`personId`). Dieselben Regeln wie die Einzelwege
 * (POST /api/families/[id]/members, PATCH /api/users/[id]): Familienrechte
 * nur mit `family:manage`, Familien und Person müssen existieren. Alles in
 * einer Transaktion — entweder ist der Benutzer vollständig angelegt oder gar
 * nicht. Protokoll wie bei den Einzelwegen: ein CREATE für den Benutzer, je
 * Familie ein UPDATE mit der Rolle.
 */
export const POST = route("user:manage", async (ctx, req) => {
  const parsed = userInviteInput.safeParse(await req.json());
  if (!parsed.success) return badRequest(parsed.error.issues);
  const { families, personId, ...data } = parsed.data;

  if (families.length > 0 && !can(ctx.role, "family:manage")) return forbidden("Familienrechte vergeben");

  const existing = await prisma.user.findUnique({
    where: { email: data.email },
  });
  if (existing) {
    return NextResponse.json(
      { error: "Diese E-Mail ist bereits eingeladen." },
      { status: 409 },
    );
  }

  if (families.length > 0) {
    const found = await prisma.family.count({ where: { id: { in: families.map((f) => f.familyId) } } });
    if (found !== families.length) return notFound();
  }
  // Eigene Person: muss es geben (Administratoren sehen alle Personen).
  if (personId && !(await prisma.person.count({ where: { id: personId } }))) return notFound();

  // Neue Benutzer kennen noch keine frühere Version — „Was ist neu?“ beginnt
  // für sie erst mit dem nächsten Release (docs/entwicklung/neuigkeiten.md).
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        ...data,
        personId: personId ?? null,
        status: "INVITED",
        lastSeenReleaseId: latestReleaseId(),
      },
      select: { id: true, email: true, name: true, role: true, status: true, personId: true },
    });
    if (families.length > 0) {
      await tx.userFamily.createMany({
        data: families.map((f) => ({ userId: created.id, familyId: f.familyId, role: f.role })),
      });
    }
    return created;
  });

  await audit({
    ...auditActor(ctx.scope),
    action: "CREATE",
    entityType: "User",
    entityId: user.id,
    diff: {
      email: user.email,
      role: user.role,
      ...(user.name ? { name: user.name } : {}),
      ...(user.personId ? { personId: user.personId } : {}),
    },
  });
  for (const f of families) {
    await audit({
      ...auditActor(ctx.scope),
      action: "UPDATE",
      entityType: "User",
      entityId: user.id,
      diff: { familyId: f.familyId, role: f.role, changes: { role: { from: null, to: f.role } } },
    });
  }

  return NextResponse.json({ ...user, families }, { status: 201 });
});
