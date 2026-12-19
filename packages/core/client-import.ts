import { z } from "zod";
import {
  detectDelimiter,
  listSeparator,
  parseCsv,
  stripBom,
  type ImportError,
} from "./calendar-import";
import { platforms, type Platform } from "./domain";

// Partner import: creates several clients from one CSV or JSON file.
// Columns: name, external_ref, channels, approvers. Lists use "|".
export const clientImportColumns = [
  "name",
  "external_ref",
  "channels",
  "approvers",
] as const;
export const maxClientImportRows = 50;

export type ClientImportRow = {
  line: number;
  name: string;
  externalRef: string | null;
  channels: Platform[];
  approvers: string[];
};
export type ParsedClientImport = {
  rows: ClientImportRow[];
  errors: ImportError[];
};

const list = (value: unknown) =>
  Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value
          .split(listSeparator)
          .map((item) => item.trim())
          .filter(Boolean)
      : value === undefined || value === null
        ? []
        : value;

const rowInput = z.object({
  name: z
    .string({ error: "Hiányzik az ügyfél neve." })
    .trim()
    .min(1, "Hiányzik az ügyfél neve.")
    .max(120, "Az ügyfél neve legfeljebb 120 karakter lehet."),
  external_ref: z
    .union([z.string(), z.null()])
    .optional()
    .transform((value) => (value ?? "").trim().toLowerCase() || null)
    .refine((value) => value === null || /^[a-z0-9-]{1,64}$/.test(value), {
      message:
        "A külső azonosító legfeljebb 64 karakter: kisbetű, szám és kötőjel.",
    }),
  channels: z.preprocess(
    (value) =>
      (list(value) as unknown[]).map((item) =>
        typeof item === "string" ? item.trim().toLowerCase() : item,
      ),
    z
      .array(
        z.enum(platforms, {
          error: `Ismeretlen csatorna. Lehetséges: ${platforms.join(", ")}.`,
        }),
      )
      .max(platforms.length),
  ),
  approvers: z.preprocess(
    (value) =>
      (list(value) as unknown[]).map((item) =>
        typeof item === "string" ? item.trim().toLowerCase() : item,
      ),
    z
      .array(z.email("Hibás jóváhagyó e-mail-cím."))
      .max(10, "Legfeljebb 10 jóváhagyó adható meg ügyfelenként."),
  ),
});

function validate(
  line: number,
  draft: Record<string, unknown>,
): ClientImportRow | ImportError {
  const extra = Object.keys(draft).filter(
    (key) => !(clientImportColumns as readonly string[]).includes(key),
  );
  if (extra.length)
    return { line, message: `Ismeretlen mező: ${extra.join(", ")}.` };
  const parsed = rowInput.safeParse(draft);
  if (!parsed.success)
    return { line, message: parsed.error.issues[0]?.message ?? "Hibás sor." };
  return {
    line,
    name: parsed.data.name,
    externalRef: parsed.data.external_ref,
    channels: [...new Set(parsed.data.channels)],
    approvers: [...new Set(parsed.data.approvers)],
  };
}

function drafts(
  text: string,
  format: "csv" | "json",
): {
  items: { line: number; draft: Record<string, unknown> }[];
  error?: ImportError;
} {
  if (format === "json") {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { items: [], error: { line: 1, message: "Hibás JSON-fájl." } };
    }
    const array = Array.isArray(data)
      ? data
      : (data as { clients?: unknown })?.clients;
    if (!Array.isArray(array))
      return {
        items: [],
        error: {
          line: 1,
          message: 'A JSON-fájl egy lista legyen, vagy { "clients": [...] }.',
        },
      };
    return {
      items: array.map((item, index) => ({
        line: index + 1,
        draft:
          item && typeof item === "object" && !Array.isArray(item)
            ? (item as Record<string, unknown>)
            : { name: undefined },
      })),
    };
  }
  const { records, error } = parseCsv(text, detectDelimiter(text));
  if (error) return { items: [], error };
  const nonEmpty = records.filter((record) =>
    record.cells.some((cell) => cell.trim()),
  );
  const [header, ...body] = nonEmpty;
  if (!header) return { items: [], error: { line: 1, message: "Üres fájl." } };
  const columns = header.cells.map((cell) => cell.trim().toLowerCase());
  if (!columns.includes("name"))
    return {
      items: [],
      error: { line: header.line, message: "Hiányzik a name oszlop." },
    };
  return {
    items: body.map((record) => ({
      line: record.line,
      draft: Object.fromEntries(
        columns
          .map((column, i) => [column, record.cells[i] ?? ""] as const)
          .filter(([column]) => column),
      ),
    })),
  };
}

export function parseClientImport(
  input: string,
  format: "csv" | "json",
): ParsedClientImport {
  const text = stripBom(input);
  const { items, error } = drafts(text, format);
  if (error) return { rows: [], errors: [error] };
  if (!items.length)
    return {
      rows: [],
      errors: [{ line: 1, message: "Nincs importálható sor." }],
    };
  if (items.length > maxClientImportRows)
    return {
      rows: [],
      errors: [
        {
          line: 1,
          message: `Egyszerre legfeljebb ${maxClientImportRows} ügyfél importálható.`,
        },
      ],
    };
  const rows: ClientImportRow[] = [];
  const errors: ImportError[] = [];
  const refs = new Map<string, number>();
  const names = new Map<string, number>();
  for (const item of items) {
    const result = validate(item.line, item.draft);
    if ("message" in result) {
      errors.push(result);
      continue;
    }
    const nameKey = result.name.toLowerCase();
    const sameName = names.get(nameKey);
    if (sameName !== undefined) {
      errors.push({
        line: item.line,
        message: `A(z) ${result.name} ügyfél már szerepel a(z) ${sameName}. sorban.`,
      });
      continue;
    }
    names.set(nameKey, item.line);
    if (result.externalRef) {
      const seen = refs.get(result.externalRef);
      if (seen !== undefined) {
        errors.push({
          line: item.line,
          message: `A(z) ${result.externalRef} külső azonosító már szerepel a(z) ${seen}. sorban.`,
        });
        continue;
      }
      refs.set(result.externalRef, item.line);
    }
    rows.push(result);
  }
  return { rows, errors };
}
