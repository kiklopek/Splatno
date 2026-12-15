import {decodeStatement, csvSource, mappedCsv, type Mapping} from "./bank-formats/mapped-csv";
import { createHash } from "node:crypto";
import { parseStatementCsv } from "./payment-import";
import type { GpcParseResult, GpcPreviewEntry } from "./gpc-parser";

function sha256(value: Uint8Array | string) {
  return createHash("sha256").update(value).digest("hex");
}

// CSV statements carry no bank account number, so account-mismatch checking
// (which only applies to structured formats like GPC) is skipped for this format.
export function parseCsvStatement(bytes: Uint8Array, custom?: {headerLine:number; map:Mapping}): GpcParseResult {
  if (bytes.byteLength === 0) throw new Error("Soubor CSV je prázdný.");
  if (!custom) {
    const source = csvSource(bytes);
    if (source.split)
      throw Error("Výpis rozlišuje příjmy a výdaje. Použijte volbu Jiný formát CSV a zkontrolujte oba sloupce.");
    if (source.map.direction !== undefined)
      throw Error("Výpis rozlišuje směr platby. Použijte volbu Jiný formát CSV a zkontrolujte sloupec směru.");
  }
  const rows = parseStatementCsv(custom ? mappedCsv(bytes,custom.headerLine,custom.map) : decodeStatement(bytes).text);

  const entries: GpcPreviewEntry[] = rows.map((row) => ({
    line: row.line,
    recordType: "csv",
    disposition: row.disposition,
    reason: row.reason,
    fingerprint: row.payment ? sha256(`csv:${row.payment.external_id}`) : sha256(`csv-line:${row.line}`),
    payment: row.payment,
  }));
  const payments = rows.flatMap((row) => (row.payment ? [row.payment] : []));

  return {
    fileHash: sha256(bytes),
    accountNumber: null,
    entries,
    payments,
    totals: {
      accepted: payments.length,
      ignored: entries.filter((entry) => entry.disposition === "ignored").length,
      errors: entries.filter((entry) => entry.disposition === "error").length,
    },
  };
}
