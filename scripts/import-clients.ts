// Partnerimport: ügyfelek létrehozása CSV- vagy JSON-fájlból.
//   npm run clients:import -- --file ugyfelek.csv --as admin@example.test
//   npm run clients:import -- --file ugyfelek.csv --as admin@example.test --apply
// --apply nélkül semmit nem ír, csak megmutatja, mi történne. Ha a felhasználó
// több szervezetben is tulajdonos vagy admin, az --org <azonosító> kötelező.
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { pool } from "../packages/db";
import { parseClientImport } from "../packages/core/client-import";
import { importClients } from "../packages/server/client-import";

const { values } = parseArgs({
  options: {
    file: { type: "string" },
    as: { type: "string" },
    org: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});
const clientLabel = {
  created: "létrehozva",
  would_create: "létrejönne",
  exists: "már létezik, kihagyva",
} as const;
const approverLabel = {
  invited: "meghívó elküldve",
  would_invite: "meghívót kapna",
  already_member: "már tag, a hozzáférést a Csapat oldalon add meg",
  pending_invitation: "már van függő meghívója, a Csapat oldalon kezeld",
  failed: "a meghívó nem sikerült",
} as const;
let exitCode = 0;
try {
  if (!values.file || !values.as)
    throw new Error(
      "Használat: npm run clients:import -- --file <fájl.csv|fájl.json> --as <admin e-mail> [--org <azonosító>] [--apply]",
    );
  const format = values.file.toLowerCase().endsWith(".json") ? "json" : "csv";
  const parsed = parseClientImport(await readFile(values.file, "utf8"), format);
  if (parsed.errors.length) {
    for (const error of parsed.errors)
      console.error(`${error.line}. sor: ${error.message}`);
    throw new Error("A fájl hibás, semmit nem importáltam.");
  }
  const memberships = (
    await pool.query(
      `SELECT om.user_id,om.organization_id,o.name FROM organization_members om
       JOIN "user" u ON u.id=om.user_id
       JOIN organizations o ON o.id=om.organization_id AND o.deleted_at IS NULL
       WHERE lower(u.email)=lower($1) AND om.role IN ('OWNER','ADMIN')
       ORDER BY o.name`,
      [values.as],
    )
  ).rows.filter((row) => !values.org || row.organization_id === values.org);
  if (!memberships.length)
    throw new Error(
      "Ez a felhasználó nem tulajdonos vagy admin ebben a szervezetben.",
    );
  if (memberships.length > 1) {
    for (const row of memberships)
      console.error(`  ${row.organization_id}  ${row.name}`);
    throw new Error(
      "A felhasználó több szervezetben is admin. Válassz egyet: --org <azonosító>.",
    );
  }
  const operator = memberships[0];
  console.log(`Szervezet: ${operator.name} (${operator.organization_id})`);
  const report = await importClients(
    { userId: operator.user_id, organizationId: operator.organization_id },
    parsed.rows,
    { apply: values.apply },
  );
  for (const result of report.clients) {
    const reason =
      result.status === "exists"
        ? result.matchedBy === "external_ref"
          ? " (azonos külső azonosító)"
          : " (azonos név)"
        : "";
    console.log(
      `${result.line}. ${result.name}: ${clientLabel[result.status]}${reason}`,
    );
    if (result.channels.length && result.status !== "exists")
      console.log(
        `   csatornák (csatlakoztatás a Fiókok oldalon): ${result.channels.join(", ")}`,
      );
  }
  for (const approver of report.approvers)
    console.log(
      `Jóváhagyó ${approver.email} (${approver.clients.join(", ")}): ${approverLabel[approver.status]}`,
    );
  if (!values.apply)
    console.log("Próbafutás volt. Íráshoz futtasd újra --apply kapcsolóval.");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  exitCode = 1;
} finally {
  await pool.end();
}
process.exit(exitCode);
