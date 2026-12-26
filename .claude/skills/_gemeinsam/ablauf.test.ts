import { describe, expect, it } from "vitest";
import { oeffneAdminDb, prismaAlsPg } from "./ablauf.mjs";

/** Ersatz für PrismaClient, der die Aufrufe mitschreibt. */
function prismaErsatz() {
  const rufe: unknown[][] = [];
  return {
    rufe,
    $queryRawUnsafe: async (...a: unknown[]) => (rufe.push(["query", ...a]), [{ datname: "app_dev" }]),
    $executeRawUnsafe: async (...a: unknown[]) => (rufe.push(["execute", ...a]), 0),
    $connect: async () => void rufe.push(["connect"]),
    $disconnect: async () => void rufe.push(["disconnect"]),
  };
}

describe("prismaAlsPg", () => {
  it("liefert Zeilen bei Abfragen und führt alles andere nur aus", async () => {
    const prisma = prismaErsatz();
    const db = prismaAlsPg(prisma);
    expect(await db.query("SELECT datname FROM pg_database WHERE datname = $1", ["app_dev"])).toEqual({ rows: [{ datname: "app_dev" }] });
    expect(await db.query('CREATE DATABASE "app_probe_dev"')).toEqual({ rows: [] });
    expect(await db.query('DROP DATABASE IF EXISTS "app_probe_dev" WITH (FORCE)')).toEqual({ rows: [] });
    expect(prisma.rufe.map((r) => r[0])).toEqual(["query", "execute", "execute"]);
    expect(prisma.rufe[0]).toEqual(["query", "SELECT datname FROM pg_database WHERE datname = $1", "app_dev"]);
  });
});

describe("oeffneAdminDb", () => {
  const fehlt = (name: string): never => {
    throw new Error(`${name} fehlt`);
  };
  it("nimmt pg, wenn es da ist", async () => {
    const geladen: string[] = [];
    class Client {
      optionen: unknown;
      constructor(o: unknown) {
        this.optionen = o;
      }
      async connect() {}
      async end() {}
      async query() {
        return { rows: [1] };
      }
    }
    const { db } = await oeffneAdminDb("postgresql://h/postgres", ["/a"], (name: string) => (geladen.push(name), { Client }));
    expect(geladen).toEqual(["pg"]);
    expect(db).toBeInstanceOf(Client);
    expect((db as unknown as Client).optionen).toEqual({ connectionString: "postgresql://h/postgres" });
  });
  it("nimmt sonst @prisma/client aus dem ersten Verzeichnis mit erzeugtem Client", async () => {
    const prisma = prismaErsatz();
    const optionen: unknown[] = [];
    const lade = (name: string, [dir]: string[]) => {
      if (name === "pg" || dir === "/ohne") return fehlt(name);
      return {
        PrismaClient: function (o: unknown) {
          if (dir === "/leer") throw new Error("@prisma/client did not initialize yet.");
          optionen.push(o);
          return prisma;
        },
      };
    };
    const { db, ende } = await oeffneAdminDb("postgresql://h/postgres", ["/ohne", "/leer", "/da"], lade);
    expect(optionen).toEqual([{ datasourceUrl: "postgresql://h/postgres" }]);
    expect((await db.query("SELECT 1")).rows).toHaveLength(1);
    await ende();
    expect(prisma.rufe.at(-1)).toEqual(["disconnect"]);
    await expect(oeffneAdminDb("x", ["/leer"], lade)).rejects.toThrow(/did not initialize yet.*prisma generate/);
  });
  it("meldet, wenn beide fehlen", async () => {
    await expect(oeffneAdminDb("x", ["/a", "/b"], fehlt)).rejects.toThrow("Weder pg noch @prisma/client gefunden (node_modules fehlt?) in: /a, /b");
  });
});
