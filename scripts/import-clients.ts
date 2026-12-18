// Partnerimport: ügyfelek létrehozása CSV- vagy JSON-fájlból.
//   npm run clients:import -- --file ugyfelek.csv --as admin@example.test
//   npm run clients:import -- --file ugyfelek.csv --as admin@example.test --apply
// --apply nélkül semmit nem ír, csak megmutatja, mi történne.
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { pool } from "../packages/db";
import { parseClientImport } from "../packages/core/client-import";
import { importClients } from "../packages/server/client-import";

const { values } = parseArgs({
  options: {
    file: { type: "string" },
    as: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});
let exitCode = 0;
try {
  if (!values.file || !values.as)
    throw new Error(
      "Használat: npm run clients:import -- --file <fájl.csv|fájl.json> --as <admin e-mail> [--apply]",
    );
  const format = values.file.toLowerCase().endsWith(".json") ? "json" : "csv";
  const parsed = parseClientImport(await readFile(values.file, "utf8"), format);
  if (parsed.errors.length) {
    for (const error of parsed.errors)
      console.error(`${error.line}. sor: ${error.message}`);
    throw new Error("A fájl hibás, semmit nem importáltam.");
  }
  const operator = (
    await pool.query(
      `SELECT om.user_id,om.organization_id FROM organization_members om
       JOIN "user" u ON u.id=om.user_id
       WHERE lower(u.email)=lower($1) AND om.role IN ('OWNER','ADMIN')
       ORDER BY om.created_at LIMIT 1`,
      [values.as],
    )
  ).rows[0];
  if (!operator)
    throw new Error(
      "Ez a felhasználó nem tulajdonos vagy admin egy szervezetben sem.",
    );
  const results = await importClients(
    { userId: operator.user_id, organizationId: operator.organization_id },
    parsed.rows,
    { apply: values.apply },
  );
  const label = {
    created: "létrehozva",
    would_create: "létrejönne",
    exists: "már létezik, kihagyva",
  } as const;
  for (const result of results) {
    console.log(`${result.line}. ${result.name}: ${label[result.status]}`);
    if (result.channels.length)
      console.log(
        `   csatornák (csatlakoztatás a Fiókok oldalon): ${result.channels.join(", ")}`,
      );
    for (const approver of result.approvers)
      console.log(`   jóváhagyó ${approver.email}: ${approver.status}`);
  }
  if (!values.apply)
    console.log("Próbafutás volt. Íráshoz futtasd újra --apply kapcsolóval.");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  exitCode = 1;
} finally {
  await pool.end();
}
process.exit(exitCode);
