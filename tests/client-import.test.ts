import { PGlite } from "@electric-sql/pglite";
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { parseClientImport } from "../packages/core/client-import";

const db = new PGlite();
vi.mock("../packages/db", async () => {
  const { drizzle } = await import("drizzle-orm/pglite");
  const { sql } = await import("drizzle-orm");
  const query = async (text: string, params?: unknown[]) => {
    const result = await db.query(text, params);
    return { ...result, rowCount: result.affectedRows || result.rows.length };
  };
  return {
    pool: { query, connect: async () => ({ query, release: () => {} }) },
    db: drizzle({ client: db }),
    sql,
  };
});
vi.mock("../packages/server/auth", () => ({ auth: { api: {} } }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
const sendMail = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../packages/server/mail", () => ({ sendMail }));
process.env.ENCRYPTION_KEY = randomBytes(32).toString("hex");

const { importClients } = await import("../packages/server/client-import");

beforeAll(async () => {
  const directory = new URL("../packages/db/migrations/", import.meta.url);
  for (const name of (await readdir(directory)).sort())
    await db.exec(await readFile(new URL(name, directory), "utf8"));
}, 60000);
afterAll(() => db.close());
beforeEach(() => sendMail.mockClear());

const csv = [
  "name;external_ref;channels;approvers",
  "Minta Kft.;minta;facebook|Instagram;anna@example.test|bela@example.test",
  "Próba Bt.;;linkedin;",
].join("\n");

describe("parseClientImport", () => {
  it("reads a semicolon CSV with lists", () => {
    const { rows, errors } = parseClientImport(`\uFEFF${csv}`, "csv");
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      {
        line: 2,
        name: "Minta Kft.",
        externalRef: "minta",
        channels: ["facebook", "instagram"],
        approvers: ["anna@example.test", "bela@example.test"],
      },
      {
        line: 3,
        name: "Próba Bt.",
        externalRef: null,
        channels: ["linkedin"],
        approvers: [],
      },
    ]);
  });

  it("reads JSON, as a list or under clients", () => {
    const item = {
      name: "Minta Kft.",
      external_ref: "minta",
      channels: ["facebook"],
      approvers: ["anna@example.test"],
    };
    for (const text of [
      JSON.stringify([item]),
      JSON.stringify({ clients: [item] }),
    ])
      expect(parseClientImport(text, "json").rows).toEqual([
        {
          line: 1,
          name: "Minta Kft.",
          externalRef: "minta",
          channels: ["facebook"],
          approvers: ["anna@example.test"],
        },
      ]);
  });

  it("reports invalid rows with their line number", () => {
    const { rows, errors } = parseClientImport(
      [
        "name,external_ref,channels,approvers",
        ",x,,",
        "A,Bad Ref!,,",
        "B,b,myspace,",
        "C,c,,not-an-email",
        "D,c,,",
      ].join("\n"),
      "csv",
    );
    expect(rows.map((row) => row.name)).toEqual(["D"]);
    expect(errors.map((error) => error.line)).toEqual([2, 3, 4, 5]);
    expect(errors[0].message).toContain("neve");
    expect(errors[1].message).toContain("külső azonosító");
    expect(errors[2].message).toContain("Ismeretlen csatorna");
    expect(errors[3].message).toContain("e-mail");
  });

  it("rejects unknown fields, duplicate refs and broken files", () => {
    expect(
      parseClientImport('[{"name":"A","password":"x"}]', "json").errors[0]
        .message,
    ).toContain("Ismeretlen mező");
    expect(
      parseClientImport("name,external_ref\nA,a\nB,a", "csv").errors[0].message,
    ).toContain("már szerepel");
    expect(
      parseClientImport("name\nMinta\nminta", "csv").errors[0].message,
    ).toContain("már szerepel");
    expect(parseClientImport("{", "json").errors[0].message).toBe(
      "Hibás JSON-fájl.",
    );
    expect(
      parseClientImport("external_ref\nx", "csv").errors[0].message,
    ).toContain("name oszlop");
  });
});

async function organization(role: "OWNER" | "ADMIN" | "SOCIAL_MANAGER") {
  const org = crypto.randomUUID(),
    user = crypto.randomUUID();
  await db.query("INSERT INTO organizations(id,name) VALUES($1,'Agency')", [
    org,
  ]);
  await db.query(`INSERT INTO "user"(id,name,email) VALUES($1,'Op',$2)`, [
    user,
    `${user}@example.test`,
  ]);
  await db.query(
    "INSERT INTO organization_members(organization_id,user_id,role) VALUES($1,$2,$3)",
    [org, user, role],
  );
  return { userId: user, organizationId: org };
}

describe("importClients", () => {
  it("writes nothing without apply", async () => {
    const operator = await organization("OWNER");
    const { rows } = parseClientImport(csv, "csv");
    const report = await importClients(operator, rows, { apply: false });
    expect(report.clients.map((r) => r.status)).toEqual([
      "would_create",
      "would_create",
    ]);
    expect(report.approvers).toEqual([
      {
        email: "anna@example.test",
        clients: ["Minta Kft."],
        status: "would_invite",
      },
      {
        email: "bela@example.test",
        clients: ["Minta Kft."],
        status: "would_invite",
      },
    ]);
    const count = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM clients WHERE organization_id=$1",
      [operator.organizationId],
    );
    expect(count.rows[0].n).toBe(0);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("creates clients, refs, channels and reviewer invitations, and is re-runnable", async () => {
    const operator = await organization("ADMIN");
    const { rows } = parseClientImport(csv, "csv");
    const report = await importClients(operator, rows, { apply: true });
    expect(report.clients.map((r) => r.status)).toEqual(["created", "created"]);
    expect(report.approvers.map((a) => a.status)).toEqual([
      "invited",
      "invited",
    ]);
    const client = (
      await db.query<{ external_ref: string; profile: { channels: string[] } }>(
        `SELECT c.external_ref,b.profile FROM clients c
         JOIN brand_profiles b ON b.client_id=c.id WHERE c.id=$1`,
        [report.clients[0].clientId],
      )
    ).rows[0];
    expect(client.external_ref).toBe("minta");
    expect(client.profile.channels).toEqual(["facebook", "instagram"]);
    const audit = await db.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE resource_id=$1",
      [report.clients[0].clientId],
    );
    expect(audit.rows.map((row) => row.action)).toContain("client.created");
    const invitations = await db.query<{ role: string; client_id: string }>(
      `SELECT i.role,ic.client_id FROM member_invitations i
       JOIN member_invitation_clients ic ON ic.invitation_id=i.id
       WHERE i.organization_id=$1 ORDER BY i.email`,
      [operator.organizationId],
    );
    expect(invitations.rows).toEqual([
      { role: "CLIENT_REVIEWER", client_id: report.clients[0].clientId },
      { role: "CLIENT_REVIEWER", client_id: report.clients[0].clientId },
    ]);
    expect(sendMail).toHaveBeenCalledTimes(2);

    const again = await importClients(operator, rows, { apply: true });
    expect(again.clients.map((r) => [r.status, r.matchedBy])).toEqual([
      ["exists", "external_ref"],
      ["exists", "name"],
    ]);
    expect(again.approvers).toEqual([]);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it("invites a shared approver once for every client", async () => {
    const operator = await organization("OWNER");
    const { rows } = parseClientImport(
      "name,external_ref,approvers\nA,a,kozos@example.test\nB,b,kozos@example.test",
      "csv",
    );
    const report = await importClients(operator, rows, { apply: true });
    expect(report.approvers).toEqual([
      { email: "kozos@example.test", clients: ["A", "B"], status: "invited" },
    ]);
    const access = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM member_invitation_clients ic
       JOIN member_invitations i ON i.id=ic.invitation_id
       WHERE i.organization_id=$1 AND i.email='kozos@example.test'`,
      [operator.organizationId],
    );
    expect(access.rows[0].n).toBe(2);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("reports members and pending invitations instead of failing", async () => {
    const operator = await organization("OWNER");
    const member = crypto.randomUUID();
    await db.query(
      `INSERT INTO "user"(id,name,email) VALUES($1,'M','tag@example.test')`,
      [member],
    );
    await db.query(
      "INSERT INTO organization_members(organization_id,user_id,role) VALUES($1,$2,'VIEWER')",
      [operator.organizationId, member],
    );
    await importClients(
      operator,
      parseClientImport("name,approvers\nElső,fuggo@example.test", "csv").rows,
      { apply: true },
    );
    const report = await importClients(
      operator,
      parseClientImport(
        "name,approvers\nMásodik,tag@example.test|fuggo@example.test",
        "csv",
      ).rows,
      { apply: true },
    );
    expect(report.clients[0].status).toBe("created");
    expect(report.approvers.map((a) => [a.email, a.status])).toEqual([
      ["tag@example.test", "already_member"],
      ["fuggo@example.test", "pending_invitation"],
    ]);
  });

  it("refuses an operator who is not owner or admin", async () => {
    const operator = await organization("SOCIAL_MANAGER");
    await expect(
      importClients(operator, parseClientImport(csv, "csv").rows, {
        apply: true,
      }),
    ).rejects.toThrow("tulajdonosa vagy adminisztrátora");
  });
});
