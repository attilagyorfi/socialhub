import { pool } from "../db";
import type { Role } from "../core/domain";
import { AppError } from "../core/security";
import type { Context } from "./context";
import { sendMail } from "./mail";
import { accessRequestMail } from "./mail-templates";
import { accessRequestsTableExists } from "./access-requests-table";
import { inviteMember } from "./team";
import { audit, transaction } from "./transaction";

const emailList = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

// Platform operators review requests from people outside every organization.
export function isPlatformAdmin(email: string) {
  const admins = emailList(process.env.PLATFORM_ADMIN_EMAILS);
  return (
    admins.length ? admins : emailList(process.env.ACCESS_REQUEST_EMAIL)
  ).includes(email.trim().toLowerCase());
}

export function signUpMode(): "open" | "invite" {
  const mode = process.env.SIGNUP_MODE;
  if (mode === "open" || mode === "invite") return mode;
  return process.env.NODE_ENV === "production" ? "invite" : "open";
}

// In invite mode an account is created only for a pending invitation, or for
// a platform administrator bootstrapping the first organization.
export async function canCreateAccount(email: string) {
  if (signUpMode() === "open") return true;
  const normalized = email.trim().toLowerCase();
  if (isPlatformAdmin(normalized)) return true;
  const invitation = await pool.query(
    "SELECT 1 FROM member_invitations WHERE email=$1 AND status='PENDING' AND expires_at>now() LIMIT 1",
    [normalized],
  );
  return Boolean(invitation.rowCount);
}

// Known accounts always get their sign-in link; unknown addresses only when
// they could create an account, so strangers receive no dead-end email.
export async function shouldSendMagicLink(email: string) {
  const account = await pool.query(
    `SELECT 1 FROM "user" WHERE lower(email)=$1`,
    [email.trim().toLowerCase()],
  );
  return Boolean(account.rowCount) || canCreateAccount(email);
}

async function operator(c: Context) {
  const person = (
    await pool.query(`SELECT email FROM "user" WHERE id=$1`, [c.userId])
  ).rows[0];
  if (
    !(["OWNER", "ADMIN"] as Role[]).includes(c.role) ||
    !person ||
    !isPlatformAdmin(person.email)
  )
    throw new AppError(
      403,
      "FORBIDDEN",
      "Only platform operators can review access requests.",
    );
}

async function notify(request: {
  id: string;
  name: string;
  email: string;
  company: string | null;
  message: string | null;
}) {
  const to = process.env.ACCESS_REQUEST_EMAIL;
  if (!to) {
    console.warn(
      JSON.stringify({
        event: "access_request_email_unconfigured",
        requestId: request.id,
      }),
    );
    return;
  }
  try {
    const mail = accessRequestMail("hu", {
      ...request,
      url: process.env.APP_URL ?? "",
    });
    await sendMail(to, mail.subject, mail.text);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "access_request_email_failed",
        requestId: request.id,
        errorName: error instanceof Error ? error.name : "Unknown",
      }),
    );
  }
}

export async function submitAccessRequest(input: {
  name: string;
  email: string;
  company?: string;
  message?: string;
  locale: "hu" | "en";
}) {
  const email = input.email.trim().toLowerCase();
  // Known accounts and repeated requests get the same answer, so the form
  // reveals nothing about who already has access.
  const account = await pool.query(
    `SELECT 1 FROM "user" WHERE lower(email)=$1`,
    [email],
  );
  if (account.rowCount) return { ok: true };
  const row = (
    await pool.query(
      `INSERT INTO access_requests(name,email,company,message,locale)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING
       RETURNING id,name,email,company,message`,
      [
        input.name.trim(),
        email,
        input.company?.trim() || null,
        input.message?.trim() || null,
        input.locale,
      ],
    )
  ).rows[0];
  // The answer does not wait for SMTP either.
  if (row) void notify(row);
  return { ok: true };
}

export async function listAccessRequests(c: Context) {
  await operator(c);
  if (!(await accessRequestsTableExists(pool))) return [];
  return (
    await pool.query(
      `SELECT id,name,email,company,message,locale,created_at
       FROM access_requests WHERE status='PENDING' ORDER BY created_at`,
    )
  ).rows;
}

// An approval claims the pending request before the invitation goes out, so
// two operators cannot send two invitations for one request. The claim lives
// in handled_by/handled_at of a still PENDING row (no schema change), and its
// exact handled_at value (as text, to keep the microseconds) is the token. A claim left behind by a crashed
// request expires, so the request can be approved again later.
const claimMinutes = 10;
const unclaimed = `(handled_at IS NULL OR handled_at < now()-make_interval(mins => ${claimMinutes}))`;

async function refuse(id: string): Promise<never> {
  const request = (
    await pool.query("SELECT status FROM access_requests WHERE id=$1", [id])
  ).rows[0];
  if (!request) throw new AppError(404, "NOT_FOUND", "Request not found.");
  if (request.status !== "PENDING")
    throw new AppError(
      409,
      "REQUEST_HANDLED",
      "This request has already been handled.",
    );
  throw new AppError(
    409,
    "REQUEST_IN_PROGRESS",
    "Another operator is approving this request.",
  );
}

async function claim(c: Context, id: string) {
  const claimed = (
    await pool.query(
      `UPDATE access_requests SET handled_by=$2,handled_at=clock_timestamp(),updated_at=now()
       WHERE id=$1 AND status='PENDING' AND ${unclaimed}
       RETURNING email,handled_at::text AS token`,
      [id, c.userId],
    )
  ).rows[0];
  if (!claimed) return refuse(id);
  return claimed as { email: string; token: string };
}

async function release(id: string, token: string) {
  await pool.query(
    `UPDATE access_requests SET handled_by=NULL,handled_at=NULL,updated_at=now()
     WHERE id=$1 AND status='PENDING' AND handled_at=$2::timestamptz`,
    [id, token],
  );
}

export async function approveAccessRequest(
  c: Context,
  id: string,
  role: Role,
  clientIds: string[],
) {
  await operator(c);
  const request = await claim(c, id);
  let invitation: Awaited<ReturnType<typeof inviteMember>>;
  try {
    invitation = await inviteMember(c, request.email, role, clientIds);
  } catch (error) {
    // A failed invitation leaves the request pending for another attempt.
    await release(id, request.token);
    throw error;
  }
  await transaction(async (tx) => {
    const updated = await tx.query(
      `UPDATE access_requests SET status='APPROVED',handled_by=$2,handled_at=now(),
       organization_id=$3,invitation_id=$4,updated_at=now()
       WHERE id=$1 AND status='PENDING' AND handled_at=$5::timestamptz`,
      [id, c.userId, c.organizationId, invitation.id, request.token],
    );
    if (!updated.rowCount)
      throw new AppError(
        409,
        "REQUEST_HANDLED",
        "This request has already been handled.",
      );
    await audit(tx, c, "access_request.approved", id, {
      role,
      invitationId: invitation.id,
    });
  });
  return invitation;
}

export async function rejectAccessRequest(c: Context, id: string) {
  await operator(c);
  return transaction(async (tx) => {
    // A request under approval cannot be rejected until its claim ends.
    const updated = await tx.query(
      `UPDATE access_requests SET status='REJECTED',handled_by=$2,handled_at=now(),updated_at=now()
       WHERE id=$1 AND status='PENDING' AND ${unclaimed}`,
      [id, c.userId],
    );
    if (!updated.rowCount) await refuse(id);
    await audit(tx, c, "access_request.rejected", id);
    return { ok: true };
  });
}
