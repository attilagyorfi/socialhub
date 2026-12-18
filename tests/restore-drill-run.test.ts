import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// pg is mocked: the drill must stop before creating anything when the target
// database is not empty or DATABASE_URL is missing.
const queries = vi.hoisted(() => [] as string[]);
const publicTables = vi.hoisted(() => ({
  rows: [] as { tablename: string }[],
}));
vi.mock("pg", () => ({
  Client: class {
    async connect() {}
    async end() {}
    async query(sql: string) {
      queries.push(sql);
      if (sql.includes("pg_tables")) return publicTables;
      return { rows: [] };
    }
  },
}));
vi.mock("../packages/server/backups", () => ({
  backupBucket: () => "bucket",
  listBackups: async () => [],
}));
vi.mock("../packages/server/media", () => ({ storageClient: () => ({}) }));

const { runRestoreDrill } = await import("../packages/server/restore-drill");

const production =
  "postgresql://app:prodsecret@postgres.railway.internal:5432/railway";
const target =
  "postgresql://drill:drillsecret@drill.railway.internal:5432/railway";

beforeEach(() => {
  queries.length = 0;
  publicTables.rows = [];
  process.env.RESTORE_DATABASE_URL = target;
  process.env.DATABASE_URL = production;
});
afterEach(() => {
  delete process.env.RESTORE_DATABASE_URL;
  delete process.env.DATABASE_URL;
});

describe("runRestoreDrill guards", () => {
  it("refuses a target database that already has tables", async () => {
    publicTables.rows = [{ tablename: "organizations" }];
    const report = await runRestoreDrill();
    expect(report.ok).toBe(false);
    expect(report.error).toContain("not empty");
    expect(queries.some((q) => q.startsWith("CREATE DATABASE"))).toBe(false);
    expect(JSON.stringify(report)).not.toContain("secret");
  });

  it("refuses to run without DATABASE_URL", async () => {
    delete process.env.DATABASE_URL;
    const report = await runRestoreDrill();
    expect(report.error).toContain("DATABASE_URL is required");
    expect(queries).toEqual([]);
  });

  it("drops its database even when the run fails later", async () => {
    const report = await runRestoreDrill();
    expect(report.error).toContain("No backup found");
    expect(queries.some((q) => q.startsWith("CREATE DATABASE"))).toBe(true);
    expect(queries.some((q) => q.startsWith("DROP DATABASE IF EXISTS"))).toBe(
      true,
    );
    expect(JSON.stringify(report)).not.toContain("secret");
  });
});
