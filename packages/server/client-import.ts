import { pool } from "../db";
import type { ClientImportRow } from "../core/client-import";
import { AppError } from "../core/security";
import type { Role } from "../core/domain";
import { defaultBrandProfile } from "./clients";
import type { Context } from "./context";
import { inviteMember } from "./team";
import { audit, transaction } from "./transaction";

export type ApproverStatus =
  | "invited"
  | "would_invite"
  | "already_member"
  | "pending_invitation"
  | "failed";

export type ClientImportResult = {
  line: number;
  name: string;
  status: "created" | "would_create" | "exists";
  clientId?: string;
  // Why an existing client matched: the same external_ref or the same name.
  matchedBy?: "external_ref" | "name";
  channels: string[];
};

export type ClientImportReport = {
  clients: ClientImportResult[];
  // One invitation per address, covering every new client it approves.
  approvers: { email: string; clients: string[]; status: ApproverStatus }[];
};

const uniqueViolation = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === "23505";

// Partner import. Without `apply` nothing is written: the report shows what
// would happen. A row whose external_ref or name already exists in the
// organization is skipped, so the same file can be run again. Each client is
// created with its external_ref and channels in one transaction, so a failed
// row leaves nothing half-made. Channels are stored in the brand profile as a
// plan; accounts are still connected one by one under Connected accounts.
export async function importClients(
  operator: { userId: string; organizationId: string },
  rows: ClientImportRow[],
  options: { apply: boolean },
): Promise<ClientImportReport> {
  const membership = await pool.query(
    "SELECT role FROM organization_members WHERE organization_id=$1 AND user_id=$2",
    [operator.organizationId, operator.userId],
  );
  const role = membership.rows[0]?.role as Role | undefined;
  if (role !== "OWNER" && role !== "ADMIN")
    throw new AppError(
      403,
      "FORBIDDEN",
      "Ügyfeleket csak a szervezet tulajdonosa vagy adminisztrátora importálhat.",
    );
  const clients: ClientImportResult[] = [];
  // email → new clients (id and name) it should approve
  const approvals = new Map<string, { id?: string; name: string }[]>();
  for (const row of rows) {
    const existing = (
      await pool.query(
        `SELECT id,external_ref FROM clients
         WHERE organization_id=$1 AND deleted_at IS NULL
           AND (external_ref=$2 OR lower(name)=lower($3))
         ORDER BY (external_ref IS NOT DISTINCT FROM $2) DESC LIMIT 1`,
        [operator.organizationId, row.externalRef, row.name],
      )
    ).rows[0];
    if (existing) {
      clients.push({
        line: row.line,
        name: row.name,
        status: "exists",
        clientId: existing.id,
        matchedBy:
          row.externalRef && existing.external_ref === row.externalRef
            ? "external_ref"
            : "name",
        channels: row.channels,
      });
      continue;
    }
    let clientId: string | undefined;
    if (options.apply) {
      try {
        clientId = await transaction(async (tx) => {
          const client = (
            await tx.query(
              "INSERT INTO clients(organization_id,name,external_ref) VALUES($1,$2,$3) RETURNING id",
              [operator.organizationId, row.name, row.externalRef],
            )
          ).rows[0];
          await tx.query(
            "INSERT INTO brand_profiles(organization_id,client_id,profile) VALUES($1,$2,$3)",
            [
              operator.organizationId,
              client.id,
              JSON.stringify({
                ...defaultBrandProfile(row.name),
                ...(row.channels.length ? { channels: row.channels } : {}),
              }),
            ],
          );
          await audit(
            tx,
            { ...operator, clientId: client.id, role },
            "client.created",
            client.id,
            {
              source: "import",
              external_ref: row.externalRef,
              channels: row.channels,
            },
          );
          return client.id as string;
        });
      } catch (error) {
        if (uniqueViolation(error))
          throw new AppError(
            409,
            "EXTERNAL_REF_TAKEN",
            `${row.line}. sor: a(z) ${row.externalRef} külső azonosító már foglalt ennél a szervezetnél.`,
          );
        throw error;
      }
    }
    clients.push({
      line: row.line,
      name: row.name,
      status: options.apply ? "created" : "would_create",
      clientId,
      channels: row.channels,
    });
    for (const email of row.approvers)
      approvals.set(email, [
        ...(approvals.get(email) ?? []),
        { id: clientId, name: row.name },
      ]);
  }
  const approvers: ClientImportReport["approvers"] = [];
  for (const [email, targets] of approvals) {
    const names = targets.map((target) => target.name);
    if (!options.apply) {
      approvers.push({ email, clients: names, status: "would_invite" });
      continue;
    }
    const ids = targets.map((target) => target.id!);
    const c: Context = { ...operator, clientId: ids[0], role };
    try {
      await inviteMember(c, email, "CLIENT_REVIEWER", ids);
      approvers.push({ email, clients: names, status: "invited" });
    } catch (error) {
      approvers.push({
        email,
        clients: names,
        status:
          error instanceof AppError && error.code === "ALREADY_MEMBER"
            ? "already_member"
            : uniqueViolation(error)
              ? "pending_invitation"
              : "failed",
      });
    }
  }
  return { clients, approvers };
}
