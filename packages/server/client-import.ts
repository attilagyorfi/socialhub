import { pool } from "../db";
import type { ClientImportRow } from "../core/client-import";
import { AppError } from "../core/security";
import type { Role } from "../core/domain";
import { createClient, updateClientExternalRef } from "./clients";
import type { Context } from "./context";
import { inviteMember } from "./team";

export type ClientImportResult = {
  line: number;
  name: string;
  status: "created" | "would_create" | "exists";
  clientId?: string;
  approvers: {
    email: string;
    status: "invited" | "would_invite" | "already_member" | "failed";
  }[];
  channels: string[];
};

// Partner import. Without `apply` nothing is written: the result shows what
// would happen. A row whose external_ref or name already exists in the
// organization is skipped, so the same file can be run again safely.
// Channels are stored in the brand profile as a plan; accounts are still
// connected one by one under Connected accounts (OAuth needs the client).
export async function importClients(
  operator: { userId: string; organizationId: string },
  rows: ClientImportRow[],
  options: { apply: boolean },
): Promise<ClientImportResult[]> {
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
  const results: ClientImportResult[] = [];
  for (const row of rows) {
    const existing = await pool.query(
      `SELECT id FROM clients
       WHERE organization_id=$1 AND deleted_at IS NULL
         AND (external_ref=$2 OR lower(name)=lower($3))
       LIMIT 1`,
      [operator.organizationId, row.externalRef, row.name],
    );
    if (existing.rowCount) {
      results.push({
        line: row.line,
        name: row.name,
        status: "exists",
        clientId: existing.rows[0].id,
        approvers: [],
        channels: row.channels,
      });
      continue;
    }
    if (!options.apply) {
      results.push({
        line: row.line,
        name: row.name,
        status: "would_create",
        approvers: row.approvers.map((email) => ({
          email,
          status: "would_invite",
        })),
        channels: row.channels,
      });
      continue;
    }
    const client = await createClient(
      operator.userId,
      row.name,
      operator.organizationId,
    );
    const c: Context = {
      userId: operator.userId,
      organizationId: operator.organizationId,
      clientId: client.id,
      role,
    };
    if (row.externalRef) await updateClientExternalRef(c, row.externalRef);
    if (row.channels.length)
      await pool.query(
        `UPDATE brand_profiles
         SET profile=profile||jsonb_build_object('channels',$1::jsonb),updated_at=now()
         WHERE organization_id=$2 AND client_id=$3`,
        [JSON.stringify(row.channels), operator.organizationId, client.id],
      );
    const approvers: ClientImportResult["approvers"] = [];
    for (const email of row.approvers) {
      try {
        await inviteMember(c, email, "CLIENT_REVIEWER", [client.id]);
        approvers.push({ email, status: "invited" });
      } catch (error) {
        approvers.push({
          email,
          status:
            error instanceof AppError && error.code === "ALREADY_MEMBER"
              ? "already_member"
              : "failed",
        });
      }
    }
    results.push({
      line: row.line,
      name: row.name,
      status: "created",
      clientId: client.id,
      approvers,
      channels: row.channels,
    });
  }
  return results;
}
