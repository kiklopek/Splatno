import type { InvoiceInput } from "../types/invoice";
import { allowsCurrencyEvidencePrefill, ASSUMED_CZK_REASON, currencyMentions, DOLLAR_CURRENCIES, hasBareDollarSign, normalizeInvoiceCurrency, unambiguousCurrency } from "./invoice-currency";
import { isIsoDate } from "./invoice-validation";
import { conceptAlternation, findUnknownAccountingLabels, matchOcrConcept, OCR_VOCABULARY_VERSION, repairDroppedGlyphLabels, type OcrConcept, type OcrKeywordSuggestion } from "./invoice-ocr-vocabulary";
import { grossFromNet, netFromGross, roundMoney, vatAmountsMatch } from "./vat";
import { isIssuerReminderAddress } from "./reminder-recipient-safety";

export const LOCAL_OCR_MODEL = "local-tesseract-v3-geometry";

export function isOcrHourlyQuotaExceeded(limit: number | null, attempts: number) {
  return limit !== null && attempts >= limit;
}

export type OcrDocumentKind = "issued_invoice" | "proforma" | "credit_note" | "other";

export type OcrReminderPolicyAssignment = {
  status: "remembered" | "default" | "missing_ico";
  counterparty_ico: string | null;
  policy_id: string;
  policy_name: string;
};

export type OcrBoundingBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type OcrLayoutBlock = OcrBoundingBox & {
  text: string;
  confidence: number | null;
};

export type OcrLayoutLine = {
  page: number;
  line: number;
  text: string;
  source: "pdf_text" | "ocr";
  confidence: number | null;
  bounds: OcrBoundingBox | null;
  blocks: OcrLayoutBlock[];
};

export type OcrDocumentLayout = {
  pages: Array<{
    page: number;
    width: number;
    height: number;
    lines: OcrLayoutLine[];
  }>;
};

export type OcrFieldSource = {
  page: number;
  line: number;
  text: string;
  // "ai" is honest provenance for a field an external AI model answered from
  // its own reading of the document, as opposed to "pdf_text"/"ocr" which
  // point at an exact line this app's own parser matched. Never relabel an
  // AI answer as one of those -- the whole point of field_sources is letting
  // a human reviewer tell "the document says X on this line" apart from
  // "a model said X", and those carry different trust.
  //
  // "isdoc" and "qr" are exact machine-readable sources embedded in the
  // document itself (ISDOC XML attachment, QR platba/SPAYD). "ares" is the
  // Czech business registry looked up by a checksum-valid IČO.
  method: "pdf_text" | "ocr" | "derived" | "ai" | "isdoc" | "qr" | "ares" | "customer";
  confidence: number | null;
  bounds: OcrBoundingBox | null;
  role?: OcrFieldCandidate["role"];
};

export type OcrFieldDecisionStatus = "verified" | "review" | "missing";

export type OcrFieldCandidate = {
  value: string | number;
  page: number;
  text: string;
  method: OcrFieldSource["method"];
  confidence: number | null;
  role: "counterparty" | "issuer" | "document" | "unknown";
  // Where on `page` this exact value sits (normalised 0..1, top-left origin),
  // when the app's own parser found it in the document. Absent for values
  // only an external source knows (ISDOC/QR/ARES/AI without a matching
  // local reading) -- never a guess.
  bounds?: OcrBoundingBox | null;
};

export type OcrFieldDecision = {
  status: OcrFieldDecisionStatus;
  confidence: number;
  reasons: string[];
  candidates: OcrFieldCandidate[];
  // A "review" field whose value came from a single plausible source with
  // nothing contradicting it (e.g. only the AI read it, or the PDF text layer
  // is damaged). The value stays prefilled with a review tag in the form.
  // Conflicts and rejected values
  // never carry this flag -- those are withheld from the form entirely.
  needs_confirmation?: boolean;
};

export type OcrFieldName =
  | "invoice_number"
  | "variable_symbol"
  | "issue_date"
  | "due_date"
  | "counterparty_name"
  | "counterparty_ico"
  | "counterparty_dic"
  | "counterparty_email"
  | "amount_without_vat"
  | "vat_rate"
  | "amount"
  | "currency";

export type InvoiceOcrResult = {
  invoice: InvoiceInput;
  counterparty_registered_address?: string | null;
  field_sources: Partial<Record<OcrFieldName, OcrFieldSource>>;
  field_decisions: Partial<Record<OcrFieldName, OcrFieldDecision>>;
  confidence: number;
  warnings: string[];
  document_kind: OcrDocumentKind;
  // False/absent when the engine only filled in a default rather than
  // actually classifying the document (Gemini without a document_kind answer).
  document_kind_reported?: boolean;
  issuer_matches_organization: boolean | null;
  reminder_policy_assignment?: OcrReminderPolicyAssignment;
  model: string;
  response_id: string | null;
  vocabulary_version: string;
  keyword_suggestions: OcrKeywordSuggestion[];
};

export type InvoiceOcrOrganization = {
  name: string;
  ico: string | null;
  dic: string | null;
  email?: string | null;
};

type ParsedAmount = { value: number; currency: ReturnType<typeof unambiguousCurrency>; currencyInferred?: boolean };

// Both alternatives are fenced in by digit boundaries. Without them the
// grouped-thousands alternative happily matches a *prefix* of a longer plain
// number -- "2026" in a sentence became "202" + a leftover "6", and an 8-digit
// I\u010cO became four junk fragments -- so whichever amount got picked last was
// whatever fell off the end of an unrelated number.
//
// English ("1,234.50") and Swiss ("1'234.50") grouping come first. Without
// them "1,234.50" matched as "1" and "234.50", and the later fragment won --
// a silently wrong total. A comma group is accepted only when a dot decimal
// follows, so a Czech decimal comma ("1,920 m3") keeps its meaning.
const AMOUNT_SOURCE =
  "(?<!\\d)-?\\d{1,3}(?:,\\d{3})+\\.\\d{1,2}(?!\\d)"
  + "|(?<!\\d)-?\\d{1,3}(?:['\u2019]\\d{3})+(?:\\.\\d{1,2})?(?!\\d)"
  + "|(?<!\\d)-?\\d{1,3}(?:[ .\u00a0]\\d{3})*(?:[,.]\\d{1,2})?(?!\\d)|(?<!\\d)-?\\d+(?:[,.]\\d{1,2})?(?!\\d)";
const DROPPED_CZK_AFTER_AMOUNT = new RegExp(`(?:${AMOUNT_SOURCE})\\s+K(?=\\s*(?:$|[.,;)]))`, "u");

export function boundedText(value: string | null | undefined, max: number) {
  return (value ?? "").trim().slice(0, max);
}

export function normalizeComparable(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("cs")
    .replace(/[^a-z0-9]/g, "");
}

// Every label regex below is written unaccented and matched against this
// stripped/lowercased form of each line, not the original text. Invoices from
// outside this app's own template use endless label wording variants
// ("Vystaveno dne" vs "Datum vystaven\u00ed" vs "Issue date"...), and OCR itself
// frequently mangles Czech diacritics first -- matching case/diacritic
// -insensitively is the single highest-leverage way to keep recognizing
// labels across unfamiliar layouts, without needing to enumerate every
// accented spelling separately. The actual value (an invoice number, a name,
// an amount...) is still always read out of the original, unstripped line --
// see labeledRemainder/findSection below -- so accents and letter case in the
// extracted value itself are never lost.
function stripDiacritics(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function normalizeOcrText(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\u00a0/g, " ")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function digits(value: string | null | undefined) {
  return (value ?? "").replace(/\D/g, "");
}

function parseMoney(value: string): number | null {
  const compact = value.replace(/[\s\u00a0'\u2019]/g, "");
  if (!compact) return null;
  const lastComma = compact.lastIndexOf(",");
  const lastDot = compact.lastIndexOf(".");
  const decimalIndex = Math.max(lastComma, lastDot);
  let normalized = compact;
  if (decimalIndex >= 0 && compact.length - decimalIndex - 1 <= 2) {
    normalized = `${compact.slice(0, decimalIndex).replace(/[.,]/g, "")}.${compact.slice(decimalIndex + 1)}`;
  } else {
    normalized = compact.replace(/[.,]/g, "");
  }
  const number = Number(normalized);
  if (!Number.isFinite(number)) return null;
  try {
    // roundMoney (-> minorUnits) vyhazuje výjimku pro cokoli mimo bezpečný
    // rozsah čísel -- a AMOUNT_SOURCE nemá horní mez na délku neseskupené
    // číslice, takže dlouhý nepřerušovaný řetězec (IBAN, dlouhé referenční
    // číslo) v libovolném řádku dokumentu sem klidně dorazí. bestSource()
    // prohledává KAŽDÝ řádek dokumentu, takže bez tohohle try/catch by
    // taková hodnota shodila celé parseInvoiceText -- OCR musí na
    // nerozpoznatelnou částku degradovat na "nenalezeno", ne spadnout.
    return roundMoney(number);
  } catch {
    return null;
  }
}

function currencyOnAmountLine(line: string, amount?: number) {
  // A total row may also mention an exchange currency. Read the token touching
  // the selected amount before considering currencies elsewhere on that row.
  const amountMatches = [...line.matchAll(new RegExp(`(${AMOUNT_SOURCE})`, "giu"))];
  for (const match of amountMatches) {
    if (amount === undefined && amountMatches.length !== 1) break;
    const parsed = parseMoney(match[1]);
    if (parsed === null || (amount !== undefined && Math.abs(parsed - amount) >= 0.011)) continue;
    const before = line.slice(0, match.index);
    const after = line.slice(match.index + match[0].length);
    const prefix = normalizeInvoiceCurrency(before.match(/([^\s:(),;]+)\s*$/u)?.[1]);
    const suffix = normalizeInvoiceCurrency(after.match(/^\s*([^\s:(),;]+)/u)?.[1]);
    if (prefix && suffix && prefix !== suffix) return { currency: null, currencyInferred: false };
    if (suffix || prefix) return { currency: (suffix ?? prefix)!, currencyInferred: false };
  }
  const explicit = unambiguousCurrency(line);
  if (explicit) return { currency: explicit, currencyInferred: false };
  // Some PDF text layers drop č: visible "3 750,00 Kč" is read as
  // "3 750,00 K". A lone K is accepted only immediately after an amount.
  if (!currencyMentions(line).length && !hasBareDollarSign(line) && DROPPED_CZK_AFTER_AMOUNT.test(line)) {
    return { currency: "CZK" as const, currencyInferred: true };
  }
  return { currency: null, currencyInferred: false };
}

function amountFromLine(line: string): ParsedAmount | null {
  const matches = [...line.matchAll(new RegExp(`(${AMOUNT_SOURCE})`, "giu"))];
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const value = parseMoney(matches[index][1]);
    if (value !== null && Math.abs(value) <= 999_999_999_999.99) {
      return { value, ...currencyOnAmountLine(line, value) };
    }
  }
  return null;
}

function firstAmountFromLine(line: string): ParsedAmount | null {
  const match = line.match(new RegExp(`(${AMOUNT_SOURCE})`, "iu"));
  if (!match) return null;
  const value = parseMoney(match[1]);
  return value !== null && Math.abs(value) <= 999_999_999_999.99
    ? { value, ...currencyOnAmountLine(line, value) }
    : null;
}

function amountsFromLine(line: string) {
  return [...line.matchAll(new RegExp(`(${AMOUNT_SOURCE})`, "giu"))]
    .map((match): ParsedAmount | null => {
      const value = parseMoney(match[1]);
      return value !== null && Math.abs(value) <= 999_999_999_999.99
        ? { value, ...currencyOnAmountLine(line, value) }
        : null;
    })
    .filter((amount): amount is ParsedAmount => amount !== null);
}

function findVatSummary(lines: string[]) {
  const rows = lines.flatMap(line => {
    const match = line.match(/^(?:dph|vat)\s*[:.]?\s*(\d{1,2}(?:[,.]\d{1,2})?)\s*%\s*(.*)$/i);
    if (!match) return [];
    const amounts = amountsFromLine(match[2]);
    if (amounts.length < 3) return [];
    return [{
      rate: parseMoney(match[1]),
      net: amounts[0],
      vat: amounts[amounts.length - 2],
      gross: amounts[amounts.length - 1],
    }];
  }).filter(row => row.rate !== null && vatAmountsMatch(row.net.value, row.rate, row.gross.value));

  if (!rows.length) return null;
  return {
    net: {
      value: roundMoney(rows.reduce((sum, row) => sum + row.net.value, 0)),
      currency: rows.find(row => row.net.currency)?.net.currency ?? rows.find(row => row.gross.currency)?.gross.currency ?? null,
    },
    gross: {
      value: roundMoney(rows.reduce((sum, row) => sum + row.gross.value, 0)),
      currency: rows.find(row => row.gross.currency)?.gross.currency ?? rows.find(row => row.net.currency)?.net.currency ?? null,
    },
    rates: rows.map(row => row.rate as number),
  };
}

const VAT_TABLE_HEADER_ROW = /^sazba\s+dph/;
const VAT_TABLE_BASE_ROW = /^zaklad\s+dane/;
const VAT_TABLE_OUT_OF_SCOPE_COLUMN = /neni\s+predmetem/;
const VAT_TABLE_TOTAL_COLUMN = /^celkem\b/;
const VAT_TABLE_RATE_IN_HEADER = /(\d{1,2}(?:[,.]\d{1,2})?)\s*%/;

type VatTableColumn = { rightEdge: number; rate: number | null; outOfScope: boolean; isTotal: boolean };

// Same root cause as the Dodavatel/Odběratel column mix-up handled by
// findCounterparty below, just applied to a numeric table instead of a
// counterparty section: a multi-rate VAT recap table (Není předmětem DPH |
// Osvobozeno 0% | Snížená | Základní 21% | Celkem) that layoutPdfPage
// reconstructs onto one merged text line leaves several numbers on that
// line, and pickPlausibleAmount above can only ever guess at ONE of them.
// When real per-token geometry is available we don't have to guess: checked
// against two real invoices' actual PDF geometry, a numeric cell's RIGHT
// edge (x + width) -- not its left edge, which drifts under wide headers
// like "Není předmětem" -- lines up almost exactly with its own column
// header's right edge, because both are right-aligned to the same column
// boundary. That gives an exact, per-document column assignment instead of
// a positional guess.
function findVatBreakdownTable(layout: OcrDocumentLayout): { net: ParsedAmount; vatRate: number } | null {
  for (const page of layout.pages) {
    for (let index = 0; index < page.lines.length; index += 1) {
      const headerLine = page.lines[index];
      if (!VAT_TABLE_HEADER_ROW.test(stripDiacritics(headerLine.text))) continue;
      const columns: VatTableColumn[] = headerLine.blocks
        .filter(block => !VAT_TABLE_HEADER_ROW.test(stripDiacritics(block.text)))
        .map(block => {
          const stripped = stripDiacritics(block.text);
          const rateMatch = block.text.match(VAT_TABLE_RATE_IN_HEADER);
          return {
            rightEdge: block.x + block.width,
            outOfScope: VAT_TABLE_OUT_OF_SCOPE_COLUMN.test(stripped),
            isTotal: !rateMatch && VAT_TABLE_TOTAL_COLUMN.test(stripped),
            rate: rateMatch ? parseMoney(rateMatch[1]) : null,
          };
        });
      if (columns.length < 2) continue;

      const baseLine = page.lines.slice(index + 1, index + 6).find(line => VAT_TABLE_BASE_ROW.test(stripDiacritics(line.text)));
      if (!baseLine) continue;

      const assigned = baseLine.blocks
        .map(block => ({ amount: firstAmountFromLine(block.text), rightEdge: block.x + block.width }))
        .filter((entry): entry is { amount: ParsedAmount; rightEdge: number } => entry.amount !== null)
        .map(entry => ({
          amount: entry.amount,
          column: columns.reduce((closest, column) =>
            Math.abs(column.rightEdge - entry.rightEdge) < Math.abs(closest.rightEdge - entry.rightEdge) ? column : closest),
        }));

      // Only trust this when it's unambiguous: exactly one column that's a
      // real, known rate (not the out-of-scope or total column) with money
      // in it. Zero such columns (nothing matched cleanly) or more than one
      // (a genuine multi-rate invoice) both fall through to the existing
      // plausibility/effective-rate handling instead of guessing here.
      const candidates = assigned.filter(entry => !entry.column.outOfScope && !entry.column.isTotal && entry.column.rate !== null && entry.amount.value > 0);
      if (candidates.length !== 1) continue;
      // The rate column tells us WHICH rate applies, but it isn't the whole
      // base: a "Není předmětem DPH" remainder sits in its own column and the
      // document sums both in its own "Celkem" column (12 942,00 + 0,18 =
      // 12 942,18, which is exactly what plus the tax makes the stated total).
      // Taking the rate column alone silently dropped those haléře, so prefer
      // the document's own total whenever it's there and at least as large.
      const documentBase = assigned.find(entry => entry.column.isTotal);
      const net = documentBase && documentBase.amount.value >= candidates[0].amount.value
        ? documentBase.amount
        : candidates[0].amount;
      return { net, vatRate: candidates[0].column.rate as number };
    }
  }
  return null;
}

// Labels are matched against the diacritic-stripped `strippedLines` array so
// broadened, unaccented label vocabulary works regardless of OCR/PDF accent
// fidelity; the remainder text used to extract the actual value always comes
// from the corresponding *original* `lines` entry (sliced at the label
// match's end offset -- diacritic stripping never changes Czech character
// count, so the offsets line up) so amount currency symbols like "Kč" and
// any accented characters in the value itself are never corrupted.
function labeledRemainder(lines: string[], strippedLines: string[], label: RegExp, index: number): string | null {
  const match = strippedLines[index]?.match(label);
  if (!match) return null;
  const offset = (match.index ?? 0) + match[0].length;
  return lines[index].slice(offset);
}

// An item table's heading row ("Text Množství DPH Cena Celkem bez DPH Celkem
// s DPH") contains the very same wording as a total's label, but no amount --
// so a money search that matched it would either grab the first item's figure
// or, worse, spill onto whatever line follows. Such a row is recognisable by
// having no digits at all while stacking several column words; a genuine
// label line ("Celkem bez DPH" with its amount on the next line) has at most
// a couple, so it keeps working.
const TABLE_HEADING_WORDS = /\b(?:text|popis|polozka|mnozstvi|pocet|cena|sazba|zaklad|dph|celkem|jednotka|mj|kus)\b/g;
function looksLikeTableHeading(strippedLine: string | undefined) {
  if (!strippedLine) return false;
  // A column heading can bake its own rate into the label, e.g. "Základ DPH
  // 21 % Celkem" -- the "21" there is describing the DPH column, not an
  // amount on a label:amount line. Strip "N %" before the digit check so
  // this still reads as digit-free, otherwise "zaklad dph" in it matches the
  // net-amount label search, sees a lone "21" leaking through with no
  // amount before it, and treats the RATE as if it were the net total.
  const withoutRatePercent = strippedLine.replace(/\d+(?:[,.]\d+)?\s*%/g, "");
  if (/\d/.test(withoutRatePercent)) return false;
  return (strippedLine.match(TABLE_HEADING_WORDS) ?? []).length >= 3;
}

function amountLabelRemainder(lines: string[], strippedLines: string[], label: RegExp, index: number) {
  if (looksLikeTableHeading(strippedLines[index])) return null;
  return labeledRemainder(lines, strippedLines, label, index);
}

// A value on the following line is usable only if that line is itself a
// value. Otherwise a missing field can silently steal the next field's value
// ("Číslo faktury:\nVariabilní symbol: 12345").
function bareNextValue(line: string, kind: "amount" | "date" | "number") {
  const trimmed = line.trim();
  if (!trimmed || trimmed.includes(":")) return false;
  if (kind === "date") return Boolean(parseDate(trimmed)) && /^\d/.test(trimmed);
  if (kind === "amount") return /^[-\d]/.test(trimmed) && !trimmed.includes("%") && Boolean(amountFromLine(trimmed));
  return /^[A-Z0-9][A-Z0-9./_-]{2,}$/iu.test(trimmed) && /\d/.test(trimmed);
}

function findFirstLabeledAmount(lines: string[], strippedLines: string[], labels: RegExp[]) {
  for (const label of labels) {
    for (let index = 0; index < lines.length; index += 1) {
      const remainder = amountLabelRemainder(lines, strippedLines, label, index);
      if (remainder === null) continue;
      const sameLine = firstAmountFromLine(remainder);
      if (sameLine) return sameLine;
      const nextLine = bareNextValue(lines[index + 1] ?? "", "amount") ? firstAmountFromLine(lines[index + 1]) : null;
      if (nextLine) return nextLine;
    }
  }
  return null;
}

function findLabeledAmount(lines: string[], strippedLines: string[], labels: RegExp[]) {
  for (const label of labels) {
    for (let index = 0; index < lines.length; index += 1) {
      const remainder = amountLabelRemainder(lines, strippedLines, label, index);
      if (remainder === null) continue;
      const sameLine = amountFromLine(remainder);
      if (sameLine) return sameLine;
      const nextLine = bareNextValue(lines[index + 1] ?? "", "amount") ? amountFromLine(lines[index + 1]) : null;
      if (nextLine) return nextLine;
    }
  }
  return null;
}

// Same as above but without the next-line fallback. A wording like "Celkem s
// DPH" is not only a total's label -- it's also a column heading in the item
// table, where the number underneath belongs to the first item (or, worse,
// isn't a number at all and the search spills into a sentence). A real total
// always carries its amount on its own line, so for total-style labels the
// stricter lookup is the safe one.
function findLabeledAmountOnSameLine(lines: string[], strippedLines: string[], labels: RegExp[]) {
  for (const label of labels) {
    for (let index = 0; index < lines.length; index += 1) {
      const remainder = amountLabelRemainder(lines, strippedLines, label, index);
      if (remainder === null) continue;
      const sameLine = amountFromLine(remainder);
      if (sameLine) return sameLine;
    }
  }
  return null;
}

// A multi-rate VAT breakdown table (Není předmětem DPH | Osvobozeno 0% |
// Snížená | Základní 21% | Celkem) that gets merged onto one text row (same
// row-by-Y-position reconstruction issue as the Dodavatel/Odběratel mix-up
// fixed in findCounterparty above) leaves several numbers on the labeled
// "Základ daně"/"Celkem bez DPH" line -- a fixed position (first/last) then
// just picks whichever column happens to sit there, e.g. a tiny "not subject
// to VAT" rounding remainder instead of the real base. When there's more
// than one candidate on the line, prefer whichever one, combined with the
// already-found gross total, implies a real VAT rate -- ideally one already
// seen elsewhere on the document, otherwise just a plausible 0-100% one --
// over blindly trusting position. With only one candidate (the common,
// already-correct case) or no known gross to compare against, this is
// identical to the plain last-match behavior above.
function pickPlausibleAmount(candidates: ParsedAmount[], gross: number | null, explicitVatRates: number[]): ParsedAmount | null {
  if (!candidates.length) return null;
  if (candidates.length === 1 || gross === null) return candidates[candidates.length - 1];
  const scored = candidates.map(candidate => {
    const rawRate = candidate.value > 0 ? (gross / candidate.value - 1) * 100 : Number.NaN;
    return {
      candidate,
      // A rate is a comparison score, not a monetary value. Do not send an
      // absurd OCR-derived ratio through the strict money minor-unit helper:
      // an out-of-range candidate must be rejected, not crash the import.
      rate: Number.isFinite(rawRate) && rawRate >= 0 && rawRate <= 100 ? rawRate : null,
    };
  });
  const explicitMatch = scored.find(entry => entry.rate !== null && explicitVatRates.some(rate => Math.abs(rate - entry.rate!) < 0.5));
  if (explicitMatch) return explicitMatch.candidate;
  const plausible = scored.find(entry => entry.rate !== null && entry.rate >= 0 && entry.rate <= 100);
  if (plausible) return plausible.candidate;
  return candidates[candidates.length - 1];
}

function findPlausibleNetAmount(
  lines: string[],
  strippedLines: string[],
  labels: RegExp[],
  gross: number | null,
  explicitVatRates: number[],
) {
  for (const label of labels) {
    for (let index = 0; index < lines.length; index += 1) {
      const remainder = amountLabelRemainder(lines, strippedLines, label, index);
      if (remainder === null) continue;
      const sameLine = pickPlausibleAmount(amountsFromLine(remainder), gross, explicitVatRates);
      if (sameLine) return sameLine;
      const nextLine = bareNextValue(lines[index + 1] ?? "", "amount") ? pickPlausibleAmount(amountsFromLine(lines[index + 1]), gross, explicitVatRates) : null;
      if (nextLine) return nextLine;
    }
  }
  return null;
}

function parseDate(value: string) {
  const iso = value.match(/\b(20\d{2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})\b/);
  const local = value.match(/\b(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(20\d{2})\b/);
  const parts = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[2], local[1]] : null;
  if (!parts) return "";
  const result = `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
  return isIsoDate(result) ? result : "";
}

function findLabeledDate(lines: string[], strippedLines: string[], labels: RegExp[]) {
  for (const label of labels) {
    for (let index = 0; index < lines.length; index += 1) {
      const remainder = labeledRemainder(lines, strippedLines, label, index);
      if (remainder === null) continue;
      const sameLine = parseDate(remainder);
      if (sameLine) return sameLine;
      const nextLine = bareNextValue(lines[index + 1] ?? "", "date") ? parseDate(lines[index + 1]) : "";
      if (nextLine) return nextLine;
    }
  }
  return "";
}

// A reference to legislation is never a document number: "Nejedná se o daňový
// doklad dle Zákona o DPH č. 302/2008 Sb." used to hand "302/2008" to the
// invoice-number label search (the "daňový doklad" label matched, the value
// search then walked on through the sentence) and it came out as verified.
function isLegalReference(candidate: string, before: string, after: string) {
  if (/^\s*Sb\b/iu.test(after)) return true;
  if (/(?:z[aá]kon|na[rř][ií]zen|vyhl[aá][sš]k|§)/iu.test(before) && /^\d{1,4}\/(?:19|20)\d{2}$/.test(candidate)) return true;
  return false;
}

function findValue(lines: string[], strippedLines: string[], labels: RegExp[], valuePattern: RegExp, requireDigit = false, rejectLegalReferences = false) {
  const globalPattern = new RegExp(valuePattern.source, valuePattern.flags.includes("g") ? valuePattern.flags : `${valuePattern.flags}g`);
  const firstValidMatch = (text: string) => {
    for (const match of text.matchAll(globalPattern)) {
      const candidate = match[1];
      if (!candidate || (requireDigit && !/\d/.test(candidate))) continue;
      if (rejectLegalReferences) {
        const start = match.index ?? 0;
        if (isLegalReference(candidate, text.slice(0, start), text.slice(start + match[0].length))) continue;
      }
      return candidate;
    }
    return undefined;
  };
  for (const label of labels) {
    for (let index = 0; index < lines.length; index += 1) {
      const remainder = labeledRemainder(lines, strippedLines, label, index);
      if (remainder === null) continue;
      const sameLine = firstValidMatch(remainder);
      if (sameLine) return sameLine;
      const nextLine = bareNextValue(lines[index + 1] ?? "", "number") ? firstValidMatch(lines[index + 1]) : undefined;
      if (nextLine) return nextLine;
    }
  }
  return "";
}

function conceptLineMatches(line: string, concept: OcrConcept) {
  const label = line.split(":", 1)[0] ?? line;
  return matchOcrConcept(label, concept) ?? matchOcrConcept(line, concept);
}

// Read only after the matched label. Searching the whole line can mistake a
// word in the label for a reference, or take a number from an earlier field.
function conceptRemainder(line: string, concept: OcrConcept) {
  const match = conceptLineMatches(line, concept);
  if (!match) return null;
  const pattern = match.matched.split(" ").map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[\\s:;,.#()[\\]{}\\/_-]+");
  const location = stripDiacritics(line).match(new RegExp(`(?<![a-z0-9])${pattern}(?![a-z])`, "iu"));
  if (!location || /[:\d]/.test(line.slice(0, location.index))) return null;
  return line.slice((location.index ?? 0) + location[0].length).replace(/^[\s:;.#=-]+/, "").trim();
}

function findConceptValue(lines: string[], concept: OcrConcept, valuePattern: RegExp, requireDigit = false) {
  for (let index = 0; index < lines.length; index += 1) {
    const afterColon = conceptRemainder(lines[index], concept);
    if (afterColon === null) continue;
    const sameLine = afterColon.match(valuePattern)?.[1] ?? "";
    if (sameLine && (!requireDigit || /\d/.test(sameLine))) return sameLine.trim();
    const nextLine = bareNextValue(lines[index + 1] ?? "", "number") ? lines[index + 1].match(valuePattern)?.[1] ?? "" : "";
    if (nextLine && (!requireDigit || /\d/.test(nextLine))) return nextLine.trim();
  }
  return "";
}

function findConceptDate(lines: string[], concept: "issue_date" | "due_date") {
  for (let index = 0; index < lines.length; index += 1) {
    const remainder = conceptRemainder(lines[index], concept);
    if (remainder === null) continue;
    const sameLine = parseDate(remainder);
    if (sameLine) return sameLine;
    const nextLine = bareNextValue(lines[index + 1] ?? "", "date") ? parseDate(lines[index + 1]) : "";
    if (nextLine) return nextLine;
  }
  return "";
}

function findConceptAmount(lines: string[], concept: "net_amount" | "gross_amount") {
  for (let index = 0; index < lines.length; index += 1) {
    if (looksLikeTableHeading(stripDiacritics(lines[index]))) continue;
    const remainder = conceptRemainder(lines[index], concept);
    if (remainder === null) continue;
    const sameLine = amountFromLine(remainder);
    if (sameLine) return sameLine;
    const nextLine = bareNextValue(lines[index + 1] ?? "", "amount") ? amountFromLine(lines[index + 1]) : null;
    if (nextLine) return nextLine;
  }
  return null;
}

// Section headings and their "stop" boundaries are detected against the
// diacritic-stripped/lowercased line (strippedLines), so wording variants and
// OCR-mangled accents both still match; the actual text pushed into the
// result comes from the original `lines` array at the same index, so names,
// addresses etc. keep their real accents.
//
// Word lists are shared (as plain alternation strings, not compiled regexes)
// between the issuer side and the counterparty side so each can be used both
// as a positive heading match and as the OTHER side's section-boundary stop
// word -- a document's "Dodavatel" block ends where its "Odběratel" block
// begins, and vice versa.
const ISSUER_HEADING_WORDS = conceptAlternation("issuer");
const COUNTERPARTY_HEADING_WORDS = conceptAlternation("counterparty");
const GENERIC_SECTION_STOP_WORDS = "platebni\\s+udaje|bankovni\\s+spojeni|platba|doprava|datum|produkt|polozky|popis|rekapitulace|celkem|iban|swift|bic";
const SECTION_STOP = new RegExp(`^(${ISSUER_HEADING_WORDS}|${GENERIC_SECTION_STOP_WORDS})\\b`);
const ISSUER_SECTION_STOP = new RegExp(`^(${COUNTERPARTY_HEADING_WORDS}|${GENERIC_SECTION_STOP_WORDS})\\b`);

function findSection(lines: string[], strippedLines: string[], heading: RegExp, stop: RegExp = SECTION_STOP, concept?: "issuer" | "counterparty") {
  const start = strippedLines.findIndex(line => heading.test(line) || Boolean(concept && conceptLineMatches(line, concept)));
  if (start < 0) return [];
  const result: string[] = [];
  const headingMatch = strippedLines[start].match(heading);
  const headingTail = headingMatch?.index === undefined
    ? lines[start].includes(":") ? lines[start].slice(lines[start].indexOf(":") + 1).trim() : ""
    : lines[start].slice(headingMatch.index + headingMatch[0].length).replace(/^[\s:.-]+/, "");
  if (headingTail) result.push(headingTail);
  for (let index = start + 1; index < Math.min(lines.length, start + 10); index += 1) {
    const oppositeConcept = concept === "issuer" ? "counterparty" : concept === "counterparty" ? "issuer" : null;
    if (stop.test(strippedLines[index]) || Boolean(oppositeConcept && conceptLineMatches(strippedLines[index], oppositeConcept))) break;
    result.push(lines[index]);
  }
  return result;
}

function uniqueMatches(text: string, pattern: RegExp, normalize: (value: string) => string = value => value) {
  return [...new Set([...text.matchAll(pattern)].map(match => normalize(match[1])).filter(Boolean))];
}

// Unaccented, matched against strippedLines. Broad on purpose: invoices
// outside this app's own template label the customer section as anything
// from "Odběratel" to "Klient", "Kupující" or plain English "Bill to"/"Sold
// to"/"Customer".
const COUNTERPARTY_HEADING = new RegExp(`(${COUNTERPARTY_HEADING_WORDS})\\b`);
const ISSUER_HEADING = new RegExp(`(${ISSUER_HEADING_WORDS})\\b`);
const IGNORED_NAME_LINE = new RegExp(`^(?:(?:${COUNTERPARTY_HEADING_WORDS})\\s*:?[\\s.-]*$|(?:ico|dic|vat|identifikacni\\s+cislo|danove\\s+identifikacni\\s+cislo|company\\s+(?:id|number)|tax\\s+id|prijemce\\s+(?:zbozi|platby)|dodaci\\s+adresa|ship\\s+to|ulice|adresa|street|address|tel|telefon|phone|e-?mail|elektronicka\\s+posta)(?=\\s|:|$))`);

const ICO_LABEL_WORDS = String.raw`(?:IČO?|ICO|I[0O]{2}|1[0O]{2}|Company[ \t]+ID|Company[ \t]+number|Identifikační[ \t]+číslo(?:[ \t]+osoby)?|Identifikacni[ \t]+cislo(?:[ \t]+osoby)?)`;
const ICO_PATTERN = new RegExp(String.raw`${ICO_LABEL_WORDS}\s*[:.]?\s*(\d[\d\s]{6,10})`, "giu");
// A space inside the VAT ID is accepted only before a digit ("CZ 699 001
// 234"). Otherwise "DIČ: CZ06765734 IČO : 06765734" on one line swallowed the
// next label's first letter and produced the non-existent "CZ06765734I".
const DIC_LABEL_WORDS = String.raw`(?:DIČ|DIC|IČ[ \t]*DPH|IC[ \t]*DPH|VAT(?:[ \t]+ID|[ \t]+number)?|Tax[ \t]+ID|Daňové[ \t]+identifikační[ \t]+číslo|Danove[ \t]+identifikacni[ \t]+cislo)`;
const DIC_PATTERN = new RegExp(String.raw`${DIC_LABEL_WORDS}\s*[:.]?\s*([A-Z]{2}[ \t]*[A-Z0-9](?:[A-Z0-9-]|[ \t](?=\d)){5,18})`, "giu");
const EMAIL_PATTERN = /\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/giu;
const EMAIL_LABEL = /\b(?:e[ -]?mail|mail|emailov[áa]\s+adresa|elektronick[áa]\s+pošta|elektronicka\s+posta|electronic\s+mail)\s*[:.]?\s*/iu;

// Read labelled facts throughout the document, including a value printed on
// the next line. The short party section above is useful for finding a name,
// but invoices often put registration and contact details much further down.
function scanLabeledValues(lines: string[], pattern: RegExp, label: RegExp, normalize: (value: string) => string, bareValue: RegExp, concept?: "ico" | "dic") {
  const found: Array<{ value: string; line: number }> = [];
  lines.forEach((line, index) => {
    for (const match of line.matchAll(pattern)) found.push({ value: normalize(match[1]), line: index });
    if (concept && !(concept === "ico" && conceptLineMatches(line, "dic"))) {
      const remainder = conceptRemainder(line, concept);
      if (remainder !== null) {
        if (bareValue.test(remainder)) found.push({ value: normalize(remainder), line: index });
        else if (!remainder && bareValue.test(lines[index + 1]?.trim() ?? "")) {
          found.push({ value: normalize(lines[index + 1]), line: index + 1 });
        }
      }
    }
    if (!label.test(line) || found.some(item => item.line === index) || index + 1 >= lines.length) return;
    // A label by itself can precede its value, but never borrow a different
    // labelled field or a party heading from the next line.
    const next = lines[index + 1].trim();
    if (!bareValue.test(next)) return;
    const joined = `${line} ${next}`;
    for (const match of joined.matchAll(pattern)) found.push({ value: normalize(match[1]), line: index + 1 });
  });
  return found.filter(item => Boolean(item.value));
}

// A single company/account in this app can legitimately issue invoices under
// more than one real legal identity (e.g. a sole trader/OSVČ for some
// invoices, one or more s.r.o. companies for others) -- Settings only stores
// one configured `organization` identity, so relying on it alone to say
// "this is us" fails for every invoice issued under any of the others. This
// finds whatever the DOCUMENT ITSELF labels as the issuer (Dodavatel/
// Vystavitel/Supplier/...), independent of the configured organization, so
// its IČO/DIČ/name can be excluded from counterparty candidates purely
// structurally.
function findIssuerSection(lines: string[], strippedLines: string[]) {
  return findSection(lines, strippedLines, ISSUER_HEADING, ISSUER_SECTION_STOP, "issuer");
}

// Two-column invoice templates (Dodavatel box left, Odběratel box right) are
// the single biggest source of wrong counterparty IČO/DIČ: `layoutPdfPage`
// reconstructs reading order by grouping PDF text items into rows purely by Y
// position, so once the two boxes' line counts drift out of sync (a longer
// company name, an extra "Zápis v obchodním rejstříku" line, ...), a later row
// ends up pairing the ISSUER's own IČ/DIČ with the COUNTERPARTY's address on
// one merged text line -- e.g. "IČ: 66151023 Hradecká 1116". The section/
// stop-word heuristic above has no way to catch this: the issuer's real
// IČO/DIČ physically sit past the point where the "Odběratel" heading already
// triggered the section stop, so they're never excluded and can even be found
// *before* the genuine counterparty value in the reconstructed text stream.
//
// The fix only text alone cannot provide: use the ORIGINAL per-token x
// position that PDF text extraction (and, for photographed/scanned invoices,
// per-word OCR bounding boxes) still carries in `layout`, even after two
// unrelated columns get joined into one display line. Whichever heading
// ("Dodavatel"/"Odběratel") a candidate value sits horizontally closer to is
// its true owner, regardless of which text line it was reconstructed onto.
function findHeadingBlockX(layout: OcrDocumentLayout | undefined, heading: RegExp, concept: "issuer" | "counterparty"): number | null {
  if (!layout) return null;
  for (const page of layout.pages) {
    for (const line of page.lines) {
      for (const block of line.blocks) {
        if (heading.test(stripDiacritics(block.text)) || conceptLineMatches(block.text, concept)) return block.x;
      }
    }
  }
  return null;
}

// Project party sections from original PDF tokens / OCR words, rather than
// reading a visual row spanning both parties as a single company name.
function partyColumnSection(layout: OcrDocumentLayout | undefined, role: "issuer" | "counterparty"): string[] | null {
  if (!layout) return null;
  for (const page of layout.pages) {
    const blocks = page.lines.flatMap(line => line.blocks);
    const issuer = blocks.find(block => ISSUER_HEADING.test(stripDiacritics(block.text)));
    const customer = blocks.find(block => COUNTERPARTY_HEADING.test(stripDiacritics(block.text)));
    if (!issuer || !customer || Math.abs(issuer.x - customer.x) <= 0.15 || Math.abs(issuer.y - customer.y) > 0.08) continue;
    const heading = role === "issuer" ? issuer : customer;
    const other = role === "issuer" ? customer : issuer;
    const boundary = (issuer.x + customer.x) / 2;
    const onLeft = heading.x < other.x;
    const projected = page.lines.flatMap(line => {
      const selected = line.blocks.filter(block => block.y >= heading.y - 0.005
        && (onLeft ? block.x < boundary : block.x >= boundary));
      return selected.length ? [selected.sort((a,b) => a.x-b.x).map(block => block.text).join(" ")] : [];
    });
    return findSection(projected, projected.map(stripDiacritics), role === "issuer" ? ISSUER_HEADING : COUNTERPARTY_HEADING,
      role === "issuer" ? ISSUER_SECTION_STOP : SECTION_STOP, role);
  }
  return null;
}

function valueColumnRole(layout: OcrDocumentLayout | undefined, value: string): "issuer" | "counterparty" | "ambiguous" | null {
  if (!layout || !value) return null;
  const compact = value.replace(/[\s-]/g, "").toUpperCase();
  if (!compact) return null;
  const found = new Set<"issuer" | "counterparty">();
  for (const page of layout.pages) {
    const blocks = page.lines.flatMap(line => line.blocks);
    const issuer = blocks.find(block => ISSUER_HEADING.test(stripDiacritics(block.text)) || conceptLineMatches(block.text, "issuer"));
    const counterparty = blocks.find(block => COUNTERPARTY_HEADING.test(stripDiacritics(block.text)) || conceptLineMatches(block.text, "counterparty"));
    if (!issuer || !counterparty || Math.abs(issuer.x - counterparty.x) <= 0.15) continue;
    for (const line of page.lines) {
      for (const block of line.blocks) {
        if (!block.text.replace(/[\s-]/g, "").toUpperCase().includes(compact)) continue;
        found.add(Math.abs(block.x - issuer.x) < Math.abs(block.x - counterparty.x) ? "issuer" : "counterparty");
      }
    }
  }
  return found.size > 1 ? "ambiguous" : found.values().next().value ?? null;
}

// Some PDFs put an identity on one physical line, for example
// "Robert Hlavica DIČ: CZ7311145842". When the document has no reliable
// section headings/geometry, the old whole-document fallback could take that
// DIČ for an entirely different counterparty. A value explicitly prefixed by
// another person's/company's name is stronger evidence than its mere position
// in the reconstructed text stream, so reject it instead of guessing.
function hasDifferentInlineOwner(
  lines: string[],
  pattern: RegExp,
  value: string,
  counterpartyName: string,
  organizationName: string,
) {
  const sought = value.replace(/[\s-]/g, "").toUpperCase();
  if (!sought) return false;
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;

  for (const line of lines) {
    for (const match of line.matchAll(new RegExp(pattern.source, flags))) {
      if ((match[1] ?? "").replace(/[\s-]/g, "").toUpperCase() !== sought) continue;
      const prefix = line.slice(0, match.index ?? 0)
        // Another identity number of the SAME party is not an owner name:
        // "DIČ: CZ06765734 IČO : 06765734" put "DIČ CZ…" in front of the IČO
        // and got it rejected as belonging to "someone else".
        .replace(new RegExp(ICO_PATTERN.source, "giu"), " ")
        .replace(new RegExp(DIC_PATTERN.source, "giu"), " ")
        .replace(new RegExp(`\\b(?:${ISSUER_HEADING_WORDS}|${COUNTERPARTY_HEADING_WORDS})\\b`, "giu"), " ")
        .replace(/[„“"':|()[\]{}]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const owner = normalizeComparable(prefix);
      if (!owner) continue;
      const counterparty = normalizeComparable(counterpartyName);
      const organization = normalizeComparable(organizationName);
      if (organization.length >= 5 && owner.includes(organization) && owner !== counterparty) return true;

      // Require at least two real words before treating an arbitrary prefix as
      // a party name. This deliberately does not reject short accounting
      // annotations such as "HS: IČ: ...".
      const words = prefix.match(/\p{L}[\p{L}.&-]*/gu) ?? [];
      if (words.length >= 2 && counterparty.length >= 3 && !owner.includes(counterparty) && !counterparty.includes(owner)) return true;
    }
  }
  return false;
}

function findCounterparty(
  lines: string[],
  strippedLines: string[],
  text: string,
  organization: InvoiceOcrOrganization,
  issuerSection: string[],
  layout?: OcrDocumentLayout,
) {
  const detailStart = strippedLines.findIndex(line => /^odberatel\s+detail$/.test(line));
  const detailLines = detailStart >= 0 ? lines.slice(detailStart + 1) : [];
  const detailStrippedLines = detailStart >= 0 ? strippedLines.slice(detailStart + 1) : [];
  const detailSection = detailLines.length ? findSection(detailLines, detailStrippedLines, COUNTERPARTY_HEADING, SECTION_STOP, "counterparty") : [];
  const columnSection = partyColumnSection(layout, "counterparty");
  const section = columnSection ?? (detailSection.length ? detailSection : findSection(lines, strippedLines, COUNTERPARTY_HEADING, SECTION_STOP, "counterparty"));
  const sectionText = section.join("\n");
  const organizationIco = digits(organization.ico);
  const organizationDic = normalizeComparable(organization.dic).toUpperCase();

  const issuerSectionText = issuerSection.join("\n");
  const issuerIcos = new Set(scanLabeledValues(issuerSection, ICO_PATTERN, new RegExp(`${ICO_LABEL_WORDS}\\s*[:.]?\\s*$`, "iu"), digits, /^\d[\d\s]{6,10}$/u, "ico").map(item => item.value).filter(value => value.length === 8));
  const issuerDics = new Set(scanLabeledValues(issuerSection, DIC_PATTERN, new RegExp(`${DIC_LABEL_WORDS}\\s*[:.]?\\s*$`, "iu"), value => value.replace(/[\s-]/g, "").toUpperCase(), /^[A-Z]{2}\s*[A-Z0-9][A-Z0-9\s-]{5,18}$/iu, "dic").map(item => item.value));
  const issuerNames = new Set(issuerSection.map(line => normalizeComparable(line)).filter(Boolean));
  const issuerEmails = new Set(uniqueMatches(issuerSectionText, EMAIL_PATTERN, value => value.toLowerCase()));

  const name = section.find(line => {
    const strippedLine = stripDiacritics(line);
    const normalized = normalizeComparable(line);
    return line.length >= 3 && !IGNORED_NAME_LINE.test(strippedLine) && !/@/.test(line) && !/^\d/.test(line)
      && !/^[A-Z]{2}\s*\d{6,}(?:\s*\d+)*$/iu.test(line.trim())
      && normalized !== normalizeComparable(organization.name)
      && !issuerNames.has(normalized);
  }) ?? "";

  // Only trust column position when the document actually has two distinct,
  // horizontally separated headings to compare against -- a single-column
  // template, or a layout without word-level geometry (fallbackLayout, plain
  // text-only callers/tests), leaves both null/close and this is skipped, so
  // behavior for those stays exactly as before.
  const issuerHeadingX = findHeadingBlockX(layout, ISSUER_HEADING, "issuer");
  const counterpartyHeadingX = findHeadingBlockX(layout, COUNTERPARTY_HEADING, "counterparty");
  const columnsDiffer = issuerHeadingX !== null && counterpartyHeadingX !== null && Math.abs(issuerHeadingX - counterpartyHeadingX) > 0.15;
  const belongsToIssuerColumn = (value: string) => {
    if (!columnsDiffer) return false;
    return valueColumnRole(layout, value) === "issuer";
  };

  const belongsToCounterpartyColumn = (value: string) => {
    if (!columnsDiffer) return false;
    return valueColumnRole(layout, value) === "counterparty";
  };

  // Plain text PDFs do not always supply usable coordinates. In that case a
  // labelled value after a customer heading belongs to that party until the
  // next explicit issuer heading. A generic heading such as "Datum" must not
  // end the search: contact and registration data can follow the totals.
  let currentParty: "issuer" | "counterparty" | null = null;
  const partyAtLine = lines.map((_, index) => {
    if (conceptLineMatches(strippedLines[index], "issuer")) currentParty = "issuer";
    if (conceptLineMatches(strippedLines[index], "counterparty")) currentParty = "counterparty";
    return currentParty;
  });
  let currentContactParty: "issuer" | "counterparty" | null = null;
  const contactPartyAtLine = lines.map((_, index) => {
    if (conceptLineMatches(strippedLines[index], "issuer")) currentContactParty = "issuer";
    else if (conceptLineMatches(strippedLines[index], "counterparty")) currentContactParty = "counterparty";
    else if (SECTION_STOP.test(strippedLines[index]) || /^(?:fakturu|doklad)\s+vystavil\b/.test(strippedLines[index])) currentContactParty = null;
    return currentContactParty;
  });
  const customerEvidence = (value: string, line: number) => {
    if (columnsDiffer) return belongsToCounterpartyColumn(value);
    return partyAtLine[line] === "counterparty";
  };
  // An unlabeled footer contact normally belongs to the issuer. Once the
  // document moves into payment, items or totals, text order alone is too weak
  // to assign an e-mail to the customer.
  const customerContactEvidence = (value: string, line: number) => {
    if (columnsDiffer) return belongsToCounterpartyColumn(value);
    return contactPartyAtLine[line] === "counterparty";
  };
  const labeledIcos = scanLabeledValues(lines, ICO_PATTERN, new RegExp(String.raw`${ICO_LABEL_WORDS}\s*[:.]?\s*$`, "iu"), digits, /^\d[\d\s]{6,10}$/u, "ico")
    .filter(item => item.value.length === 8);
  const labeledDics = scanLabeledValues(lines, DIC_PATTERN, new RegExp(String.raw`${DIC_LABEL_WORDS}\s*[:.]?\s*$`, "iu"),
    value => value.replace(/[\s-]/g, "").toUpperCase(), /^[A-Z]{2}\s*[A-Z0-9][A-Z0-9\s-]{5,18}$/iu, "dic");
  const labeledEmails = scanLabeledValues(lines, EMAIL_PATTERN, EMAIL_LABEL, value => value.toLowerCase(), /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/iu);

  const structuralIcoCandidates = [...new Set([...uniqueMatches(`${sectionText}\n${text}`, ICO_PATTERN, digits), ...labeledIcos.map(item => item.value)])]
    .filter(value => value.length === 8 && value !== organizationIco && !issuerIcos.has(value) && !belongsToIssuerColumn(value));
  const structuralDicCandidates = [...new Set([...uniqueMatches(`${sectionText}\n${text}`, DIC_PATTERN, value => value.replace(/[\s-]/g, "").toUpperCase()), ...labeledDics.map(item => item.value)])]
    .filter(value => value !== organizationDic && !issuerDics.has(value) && !belongsToIssuerColumn(value));
  const sectionIcos = new Set(uniqueMatches(sectionText, ICO_PATTERN, digits));
  const sectionDics = new Set(uniqueMatches(sectionText, DIC_PATTERN, value => value.replace(/[\s-]/g, "").toUpperCase()));
  const icoHasCounterpartyEvidence = (value: string) => valueColumnRole(layout, value) !== "ambiguous"
    && (sectionIcos.has(value) || labeledIcos.some(item => item.value === value && customerEvidence(value, item.line)));
  const dicHasCounterpartyEvidence = (value: string) => valueColumnRole(layout, value) !== "ambiguous"
    && (sectionDics.has(value) || labeledDics.some(item => item.value === value && customerEvidence(value, item.line)));
  const icoHasDifferentOwner = (value: string) => hasDifferentInlineOwner(lines, ICO_PATTERN, value, name, organization.name);
  const dicHasDifferentOwner = (value: string) => hasDifferentInlineOwner(lines, DIC_PATTERN, value, name, organization.name);

  // Identity fields are deliberately stricter than ordinary OCR fields:
  // appearing somewhere in the document is not evidence that a number
  // belongs to the customer. Accept it only inside the Odběratel/Customer
  // section or in the customer column established from document geometry.
  const icoCandidates = structuralIcoCandidates.filter(value => icoHasCounterpartyEvidence(value) && !icoHasDifferentOwner(value));
  const directDicCandidates = structuralDicCandidates.filter(value => dicHasCounterpartyEvidence(value) && !dicHasDifferentOwner(value));
  // Some PDF text layers lose the DIČ label while preserving the printed VAT
  // ID. Use the literal CZ+IČO only when that exact string is present in the
  // customer's part of the document; never invent a DIČ from the IČO alone.
  const matchingPrintedDic = directDicCandidates.length === 0 && icoCandidates.length === 1
    ? lines.findIndex((line, index) => {
      const expected = `CZ${icoCandidates[0]}`;
      return line.replace(/\s/g, "").toUpperCase().includes(expected)
        && customerEvidence(expected, index) && !issuerDics.has(expected) && expected !== organizationDic;
    })
    : -1;
  const dicCandidates = matchingPrintedDic >= 0 ? [`CZ${icoCandidates[0]}`] : directDicCandidates;
  // The e-mail used to be the one counterparty field with no supplier guard at
  // all: it fell back to the first address anywhere in the document, which on a
  // single-column template is the SUPPLIER's. That address then rode into the
  // customer registry and produced customers that are really us. Guard it the
  // same way the ICO and DIC are guarded. Finding nothing is the better
  // outcome -- the caller already warns that the e-mail needs to be filled in.
  const emailCandidates = [...new Set([
    ...uniqueMatches(sectionText, EMAIL_PATTERN, value => value.toLowerCase()),
    ...labeledEmails.filter(item => customerContactEvidence(item.value, item.line)).map(item => item.value),
    ...(columnsDiffer ? uniqueMatches(text, EMAIL_PATTERN, value => value.toLowerCase()).filter(belongsToCounterpartyColumn) : []),
  ])].filter(value => !issuerEmails.has(value) && !belongsToIssuerColumn(value)
    && !isIssuerReminderAddress(value, organization));
  // U samofakturace vystavuje doklad sám odběratel. Kontakt u „Fakturu
  // vystavil“ proto může být jeho, i když leží až za sekcí s položkami.
  // U běžné faktury tento fallback nepoužívat: v patičce bývá dodavatel.
  const selfBilled = strippedLines.some(line => /\b(?:vystaveno\s+zakaznikem|samofakturace|self[ -]?billing)\b/.test(line));
  const footerEmails = selfBilled && (name || icoCandidates.length) ? lines.flatMap((line, index) => {
    if (!/\b(?:fakturu\s+vystavil|doklad\s+vystavil|invoice\s+issued\s+by)\b/.test(strippedLines[index])) return [];
    return uniqueMatches(lines.slice(index, index + 4).join("\n"), EMAIL_PATTERN, value => value.toLowerCase())
      .filter(value => !issuerEmails.has(value) && !isIssuerReminderAddress(value, organization));
  }) : [];
  const uniqueFooterEmails = [...new Set(footerEmails)];
  const emailFromSelfBilledFooter = emailCandidates.length === 0 && uniqueFooterEmails.length === 1;
  const email = emailCandidates[0] ?? (emailFromSelfBilledFooter ? uniqueFooterEmails[0] : "");

  return {
    name: boundedText(name.replace(/^[\s:.-]+/, ""), 200),
    ico: boundedText(icoCandidates[0], 20),
    dic: boundedText(dicCandidates[0], 24),
    email: boundedText(email, 254),
    emailFromSelfBilledFooter,
    ambiguousName: Boolean(name && (
      (columnSection === null && strippedLines.some(line => ISSUER_HEADING.test(line) && COUNTERPARTY_HEADING.test(line)))
      || [organization.name, ...issuerSection.filter(line => !IGNORED_NAME_LINE.test(stripDiacritics(line)) && !/[@0-9]/.test(line))]
        .some(issuerName => { const own = normalizeComparable(issuerName); return own.length >= 5 && normalizeComparable(name).includes(own); })
    )),
    icoCandidates,
    dicCandidates,
    ambiguousIcoCandidates: structuralIcoCandidates.filter(value => valueColumnRole(layout, value) === "ambiguous"),
    ambiguousDicCandidates: structuralDicCandidates.filter(value => valueColumnRole(layout, value) === "ambiguous"),
    rejectedIcoOwner: structuralIcoCandidates.some(icoHasDifferentOwner),
    rejectedDicOwner: structuralDicCandidates.some(dicHasDifferentOwner),
    rejectedUnscopedIco: structuralIcoCandidates.some(value => !icoHasCounterpartyEvidence(value) && !icoHasDifferentOwner(value)),
    rejectedUnscopedDic: structuralDicCandidates.some(value => !dicHasCounterpartyEvidence(value) && !dicHasDifferentOwner(value)),
  };
}

// Headings are often letter-spaced for style ("Z Á L O H O V Á F A K T U R A").
// Glue runs of 4+ single letters back together before classifying, otherwise
// the spaced "f a k t u r a" inside such a heading won as a plain invoice and
// an advance invoice was silently treated as a real receivable.
function collapseLetterSpacing(strippedText: string) {
  return strippedText.replace(/(?<![a-z0-9])(?:[a-z] ){3,}[a-z](?![a-z0-9])/g, run => run.replace(/ /g, ""));
}

function documentKind(strippedText: string): OcrDocumentKind {
  const text = collapseLetterSpacing(strippedText);
  if (/dobropis|opravny\s+danovy\s+doklad|credit\s+note/.test(text)) return "credit_note";
  if (/proforma|zalohov[ay]\s*(?:faktura|list)|pro\s*forma|advance\s+invoice/.test(text)) return "proforma";
  if (/faktura|danovy\s+doklad|invoice|tax\s+document/.test(text)) return "issued_invoice";
  return "other";
}

function issuerMatches(text: string, organization: InvoiceOcrOrganization) {
  const textDigits = digits(text);
  const ico = digits(organization.ico);
  if (ico) return textDigits.includes(ico);
  const dic = normalizeComparable(organization.dic);
  if (dic) return normalizeComparable(text).includes(dic);
  const name = normalizeComparable(organization.name);
  return name.length >= 5 ? normalizeComparable(text).includes(name) : null;
}

function fallbackLayout(text: string): OcrDocumentLayout {
  return {
    pages: [{
      page: 1,
      width: 0,
      height: 0,
      lines: text.split("\n").map((line, index) => ({
        page: 1,
        line: index + 1,
        text: line,
        source: "ocr" as const,
        confidence: null,
        bounds: null,
        blocks: [],
      })),
    }],
  };
}

function sourceFromLine(line: OcrLayoutLine, method: OcrFieldSource["method"] = line.source): OcrFieldSource {
  return {
    page: line.page,
    line: line.line,
    text: boundedText(line.text, 300),
    method,
    confidence: line.confidence === null ? null : Math.max(0, Math.min(1, roundMoney(line.confidence / 100))),
    bounds: line.bounds,
  };
}

function standaloneCurrency(text: string) {
  const value = text.trim().replace(/^(?:měna|mena|currency)\s*[:.-]?\s*/iu, "").replace(/[\s:;,.]+$/u, "");
  return normalizeInvoiceCurrency(value);
}

function damagedCzkToken(text: string) {
  return text.trim() === "K";
}

function currencyEvidenceNearAmount(layout: OcrDocumentLayout, amount: number) {
  const found: Array<{ currency: NonNullable<ParsedAmount["currency"]>; source: OcrFieldSource; inferred: boolean }> = [];
  for (const page of layout.pages) {
    for (let index = 0; index < page.lines.length; index += 1) {
      const line = page.lines[index];
      const lineHasAmount = amountsFromLine(line.text).some(candidate => Math.abs(candidate.value - amount) < 0.011);
      const amountBlocks = line.blocks.filter(block => amountsFromLine(block.text).some(candidate => Math.abs(candidate.value - amount) < 0.011));
      if (!lineHasAmount && !amountBlocks.length) continue;

      const directCurrency = currencyOnAmountLine(line.text, amount);
      if (directCurrency.currency) found.push({ currency: directCurrency.currency, source: sourceFromLine(line), inferred: directCurrency.currencyInferred });

      for (const block of line.blocks) {
        const inferred = damagedCzkToken(block.text);
        const currency = standaloneCurrency(block.text) ?? (inferred ? "CZK" : null);
        if (!currency) continue;
        const nearAmountBlock = amountBlocks.some(amountBlock => Math.abs(block.y - amountBlock.y) <= Math.max(block.height, amountBlock.height, 0.012)
          && Math.min(Math.abs(block.x - (amountBlock.x + amountBlock.width)), Math.abs(amountBlock.x - (block.x + block.width))) < 0.12);
        if (nearAmountBlock || !amountBlocks.length) {
          found.push({ currency, source: { ...sourceFromLine(line), text: boundedText(block.text, 300), bounds: { x: block.x, y: block.y, width: block.width, height: block.height } }, inferred });
        }
      }

      if (!directCurrency.currency && !line.blocks.some(block => standaloneCurrency(block.text) || damagedCzkToken(block.text))) {
        for (const adjacent of [page.lines[index - 1], page.lines[index + 1]]) {
          if (!adjacent) continue;
          const inferred = damagedCzkToken(adjacent.text);
          const currency = standaloneCurrency(adjacent.text) ?? (inferred ? "CZK" : null);
          if (currency) found.push({ currency, source: sourceFromLine(adjacent), inferred });
        }
      }
    }
  }
  const distinct = [...new Set(found.map(entry => entry.currency))];
  if (distinct.length !== 1) return null;
  return found.find(entry => entry.currency === distinct[0]) ?? null;
}

function bestSource(
  layout: OcrDocumentLayout,
  value: string | number,
  options: { labels?: RegExp; kind?: "text" | "digits" | "date" | "amount" } = {},
) {
  if (value === "" || value === 0) return null;
  const lines = layout.pages.flatMap(page => page.lines);
  const kind = options.kind ?? "text";
  const comparable = normalizeComparable(String(value));
  const numeric = typeof value === "number" ? value : null;
  let selected: { line: OcrLayoutLine; score: number } | null = null;

  for (const line of lines) {
    let score = options.labels?.test(stripDiacritics(line.text)) ? 40 : 0;
    if (kind === "date") score += parseDate(line.text) === value ? 80 : 0;
    else if (kind === "amount" && numeric !== null) {
      score += amountsFromLine(line.text).some(amount => Math.abs(amount.value - numeric) < 0.011) ? 80 : 0;
    } else if (kind === "digits") {
      const sought = digits(String(value));
      score += sought && digits(line.text).includes(sought) ? 80 : 0;
    } else {
      score += comparable.length >= 2 && normalizeComparable(line.text).includes(comparable) ? 80 : 0;
    }
    if (score > 40 && (!selected || score > selected.score)) selected = { line, score };
  }
  return selected ? sourceFromLine(selected.line) : null;
}

function bestCounterpartySource(layout: OcrDocumentLayout, value: string, options: { labels?: RegExp; kind?: "text" | "digits" | "date" | "amount" } = {}) {
  const fallback = bestSource(layout, value, options);
  if (!value) return fallback;
  const role = valueColumnRole(layout, value);
  if (role === "issuer" || role === "ambiguous") return null;
  if (role !== "counterparty") return fallback;
  const compact = value.replace(/[\s-]/g, "").toUpperCase();
  for (const page of layout.pages) {
    const headings = page.lines.flatMap(line => line.blocks);
    const issuer = headings.find(block => ISSUER_HEADING.test(stripDiacritics(block.text)) || conceptLineMatches(block.text, "issuer"));
    const customer = headings.find(block => COUNTERPARTY_HEADING.test(stripDiacritics(block.text)) || conceptLineMatches(block.text, "counterparty"));
    if (!issuer || !customer) continue;
    for (const line of page.lines) {
      const block = line.blocks.find(item => item.text.replace(/[\s-]/g, "").toUpperCase().includes(compact)
        && Math.abs(item.x - customer.x) < Math.abs(item.x - issuer.x));
      if (block) return { ...sourceFromLine(line), bounds: { x: block.x, y: block.y, width: block.width, height: block.height }, role: "counterparty" as const };
    }
  }
  return fallback;
}

// Each of these warnings is only true at the moment OCR ran -- nothing
// re-runs it as the accountant fills a field in by hand afterwards, so
// without this the review screen would keep telling them a field "wasn't
// recognized" even after they've just typed it in themselves. Keying each
// warning to the InvoiceInput field it's actually about (single source of
// truth with the `warnings.push(...)` calls below) lets the UI drop it live
// once that field has a value, while every other warning here -- issuer
// mismatch, VAT rate ambiguity, document type -- isn't a simple "is this
// field empty" check and is left alone.
export const OCR_MISSING_FIELD_WARNING: Partial<Record<keyof InvoiceInput, string>> = {
  invoice_number: "Číslo faktury nebylo rozpoznáno.",
  counterparty_name: "Název odběratele nebyl rozpoznán.",
  counterparty_email: "E-mail odběratele nebyl rozpoznán a je nutné jej doplnit.",
  counterparty_ico: "IČO odběratele nebylo rozpoznáno.",
  amount: "Částka k úhradě nebyla rozpoznána.",
  issue_date: "Datum vystavení nebylo rozpoznáno.",
  due_date: "Datum splatnosti nebylo rozpoznáno.",
};

export const DAMAGED_TEXT_LAYER_WARNING = "PDF má poškozený text (chybí znaky č, ě, ř, ň), zkontrolujte údaje.";
const DAMAGED_NAME_REASON = "Textová vrstva PDF ztrácí znaky č, ě, ř, ň – název může být neúplný. Potvrďte ho podle dokumentu.";

// Two-column headers ("Číslo faktury: / Datum vystavení: / ..." on the left,
// the values on the right) come out of the PDF text layer as a run of bare
// labels followed by the same number of bare values. Pair them back up --
// but only when every single pair is type-consistent (a date label gets a
// date, a number label a number, nothing else gets a date). One mismatch
// means the columns don't line up 1:1 and the run is left untouched, so a
// shifted pairing can never assign a value to the wrong label.
const STACKED_LABEL = /^([^\d:]{2,48}):\s*$/;

function stackedLabelKind(label: string): "date" | "number" | "text" {
  const stripped = stripDiacritics(label);
  if (/datum|splatnost|duzp|\bdate\b|\bdue\b|vystaven/.test(stripped)) return "date";
  if (/cislo|symbol|\bvs\b|\bks\b|\bss\b|number|\bno\b|objednavk|uctu|\bucet\b|iban/.test(stripped)) return "number";
  return "text";
}

function stackedValueFits(kind: "date" | "number" | "text", value: string) {
  const isDate = Boolean(parseDate(value));
  if (kind === "date") return isDate && value.length <= 24;
  if (isDate || value.includes(":")) return false;
  if (kind === "number") return /\d/.test(value) && value.length <= 40 && /^[\p{L}\d][\p{L}\d ./_-]*$/u.test(value);
  return value.length <= 80;
}

function pairStackedLabels(lines: string[]) {
  const result: string[] = [];
  let index = 0;
  while (index < lines.length) {
    let runEnd = index;
    while (runEnd < lines.length && STACKED_LABEL.test(lines[runEnd])) runEnd += 1;
    const count = runEnd - index;
    if (count < 2) {
      result.push(lines[index]);
      index += 1;
      continue;
    }
    const labels = lines.slice(index, runEnd).map(line => line.replace(STACKED_LABEL, "$1").trim());
    const values = lines.slice(runEnd, runEnd + count);
    const partyHeading = labels.some(label => {
      const stripped = stripDiacritics(label);
      return COUNTERPARTY_HEADING.test(stripped) || ISSUER_HEADING.test(stripped);
    });
    const aligned = !partyHeading
      && values.length === count
      && values.every(value => !STACKED_LABEL.test(value))
      && labels.every((label, offset) => stackedValueFits(stackedLabelKind(label), values[offset]));
    if (!aligned) {
      result.push(...lines.slice(index, runEnd));
      index = runEnd;
      continue;
    }
    labels.forEach((label, offset) => result.push(`${label}: ${values[offset]}`));
    index = runEnd + count;
  }
  return result;
}

export function relevantOcrWarnings(warnings: string[], invoice: InvoiceInput): string[] {
  const fieldWarnings = Object.entries(OCR_MISSING_FIELD_WARNING) as Array<[keyof InvoiceInput, string]>;
  return warnings.filter(warning => {
    const entry = fieldWarnings.find(([, text]) => text === warning);
    if (!entry) return true;
    const value = invoice[entry[0]];
    return typeof value === "number" ? !(value > 0) : !(typeof value === "string" && value.trim());
  });
}

const OCR_FIELDS: OcrFieldName[] = [
  "invoice_number", "variable_symbol", "issue_date", "due_date",
  "counterparty_name", "counterparty_ico", "counterparty_dic", "counterparty_email",
  "amount_without_vat", "vat_rate", "amount", "currency",
];

export const OCR_REVIEW_FIELDS = OCR_FIELDS;

export function pickOcrReviewValues(invoice: InvoiceInput) {
  return Object.fromEntries(OCR_REVIEW_FIELDS.map(field => [field, ocrFieldValue(invoice, field) ?? null]));
}

const FIELD_WARNING_TERMS: Record<OcrFieldName, readonly string[]> = {
  invoice_number: ["číslo faktury", "číslo dokladu"],
  variable_symbol: ["variabilní symbol"],
  issue_date: ["datum vystavení"],
  due_date: ["datum splatnosti"],
  counterparty_name: ["název odběratele", "jméno odběratele"],
  counterparty_ico: ["ičo"],
  counterparty_dic: ["dič"],
  counterparty_email: ["e-mail odběratele"],
  amount_without_vat: ["základ bez dph", "základ daně"],
  vat_rate: ["sazba dph", "více sazeb dph"],
  amount: ["částka k úhradě", "celková částka"],
  currency: ["měna"],
};

function ocrFieldValue(invoice: InvoiceInput, field: OcrFieldName) {
  return (invoice as unknown as Record<OcrFieldName, string | number | undefined>)[field];
}

function hasOcrFieldValue(invoice: InvoiceInput, field: OcrFieldName, source?: OcrFieldSource) {
  const value = ocrFieldValue(invoice, field);
  if (field === "vat_rate") return Boolean(source) || typeof value === "number";
  return typeof value === "number" ? value > 0 : Boolean(value?.trim());
}

// --- Geometry hand-over -----------------------------------------------------
// The import screen highlights WHERE in the document a field's value sits.
// Only the app's own parser knows that (layout lines with bounds). When a more
// precise source (ISDOC, QR, ARES, AI) supplies the winning value, the box of
// the local reading may be reused -- but ONLY if it is the very same value.
// Value equality for agreement between sources (ocrValuesAgree) is looser on
// purpose (money tolerance, fuzzy company names); a box borrowed through that
// looser rule could highlight a different number than the one in the form.
// This module never changes a value, only where a value is shown.

export function ocrValuesIdenticalForGeometry(field: OcrFieldName, left: string | number, right: string | number): boolean {
  if (field === "amount" || field === "amount_without_vat" || field === "vat_rate") {
    const a = Number(left);
    const b = Number(right);
    return Number.isFinite(a) && Number.isFinite(b) && Math.round(a * 100) === Math.round(b * 100);
  }
  const a = String(left).trim();
  const b = String(right).trim();
  if (!a || !b) return false;
  switch (field) {
    case "issue_date":
    case "due_date":
      return isIsoDate(a) && a === b;
    case "counterparty_ico":
      return digits(a).length > 0 && digits(a) === digits(b) && !/[a-z]/i.test(a + b);
    case "variable_symbol": {
      const compactA = a.replace(/\s/g, "");
      const compactB = b.replace(/\s/g, "");
      if (/^\d+$/.test(compactA) && /^\d+$/.test(compactB)) return compactA.replace(/^0+/, "") === compactB.replace(/^0+/, "");
      return compactA === compactB;
    }
    case "counterparty_dic":
      return a.replace(/[\s-]/g, "").toUpperCase() === b.replace(/[\s-]/g, "").toUpperCase();
    case "counterparty_email":
      return a.toLowerCase() === b.toLowerCase();
    case "currency":
      return a.toUpperCase() === b.toUpperCase();
    default: {
      const comparableA = normalizeComparable(a);
      return comparableA.length > 0 && comparableA === normalizeComparable(b);
    }
  }
}

export type OcrLocalGeometry = { page: number; line: number; text: string; bounds: OcrBoundingBox };

// A box is only trusted when it was matched to this value itself. A "derived"
// source points at the line of a DIFFERENT value it was computed from (e.g.
// the net amount derived from the gross line), so it never lends its box.
function geometryOf(entry: { page: number; text: string; method: OcrFieldSource["method"]; bounds?: OcrBoundingBox | null; line?: number }): OcrLocalGeometry | null {
  if (!entry.bounds || entry.method === "derived") return null;
  return { page: entry.page, line: entry.line ?? 0, text: entry.text, bounds: { ...entry.bounds } };
}

// Finds the local reading of exactly `value` -- first the field's own source
// (whose value is `sourceValue`), then any candidate the parser offered.
export function findLocalGeometry(
  field: OcrFieldName,
  value: string | number,
  { source, sourceValue, candidates = [] }: { source?: OcrFieldSource; sourceValue?: string | number; candidates?: OcrFieldCandidate[] },
): OcrLocalGeometry | null {
  if (source && sourceValue !== undefined && ocrValuesIdenticalForGeometry(field, sourceValue, value)) {
    const geometry = geometryOf(source);
    if (geometry) return geometry;
  }
  for (const candidate of candidates) {
    if (!ocrValuesIdenticalForGeometry(field, candidate.value, value)) continue;
    const geometry = geometryOf(candidate);
    if (geometry) return geometry;
  }
  return null;
}

// Candidate built from the source of its own value: carries that source's box
// (page and bounds always travel together). Key omitted when there is none.
export function candidateBoundsFromSource(source: Pick<OcrFieldSource, "page" | "text" | "method" | "bounds"> | undefined): { bounds?: OcrBoundingBox } {
  const geometry = source ? geometryOf(source) : null;
  return geometry ? { bounds: geometry.bounds } : {};
}

export function isValidCzSkIco(value: string | null | undefined) {
  const normalized = digits(value ?? "");
  if (!/^\d{8}$/.test(normalized)) return false;
  const sum = normalized.slice(0, 7).split("").reduce((total, digit, index) => total + Number(digit) * (8 - index), 0);
  return Number(normalized[7]) === (11 - sum % 11) % 10;
}

export function deriveOcrFieldDecisions(
  invoice: InvoiceInput,
  fieldSources: Partial<Record<OcrFieldName, OcrFieldSource>>,
  warnings: string[],
  extraReasons: Partial<Record<OcrFieldName, string[]>> = {},
) {
  return Object.fromEntries(OCR_FIELDS.map(field => {
    const source = fieldSources[field];
    const value = ocrFieldValue(invoice, field);
    const present = hasOcrFieldValue(invoice, field, source);
    const candidateWasRejected = Boolean(extraReasons[field]?.length);
    const reasons = [...(extraReasons[field] ?? [])];
    const relevantWarnings = warnings.filter(warning => FIELD_WARNING_TERMS[field]
      .some(term => normalizeComparable(warning).includes(normalizeComparable(term))));
    reasons.push(...relevantWarnings);
    if (present && !source) reasons.push("Hodnota nemá dohledatelný zdrojový řádek v dokumentu.");
    if (source?.method === "derived") reasons.push("Hodnota byla dopočítána, nikoli přímo přečtena z dokumentu.");
    if (source?.confidence !== null && source?.confidence !== undefined && source.confidence < 0.65) reasons.push("Zdrojový text má nízkou OCR jistotu.");
    if (field === "counterparty_ico" && typeof value === "string" && /^\d{8}$/.test(digits(value)) && !isValidCzSkIco(value)) {
      reasons.push("IČO neprošlo kontrolním součtem pro české nebo slovenské subjekty.");
    }
    if (field === "counterparty_dic" && typeof value === "string" && /^CZ\d{8}$/i.test(value) && invoice.counterparty_ico
      && digits(value) !== digits(invoice.counterparty_ico)) {
      reasons.push("České DIČ právnické osoby neodpovídá nalezenému IČO.");
    }

    const baseConfidence = source?.confidence ?? (source?.method === "pdf_text" ? 0.96 : source?.method === "ocr" ? 0.82 : source?.method === "ai" ? 0.6 : source?.method === "derived" ? 0.55 : 0);
    const status: OcrFieldDecisionStatus = !present ? candidateWasRejected ? "review" : "missing" : reasons.length ? "review" : "verified";
    const candidates: OcrFieldCandidate[] = present && source ? [{
      value: value as string | number,
      page: source.page,
      text: source.text,
      method: source.method,
      confidence: source.confidence,
      role: source.role ?? (field.startsWith("counterparty_") ? "counterparty" : "document"),
      ...candidateBoundsFromSource(source),
    }] : [];
    return [field, {
      status,
      confidence: status === "missing" ? 0 : status === "review" ? Math.min(baseConfidence, 0.59) : baseConfidence,
      reasons: [...new Set(reasons)],
      candidates,
    } satisfies OcrFieldDecision];
  })) as Partial<Record<OcrFieldName, OcrFieldDecision>>;
}

const AI_REVIEW_FIELDS = new Set<OcrFieldName>([
  "invoice_number", "issue_date", "due_date", "counterparty_name", "counterparty_ico",
  "counterparty_email", "amount_without_vat", "vat_rate", "amount", "currency",
]);

export function needsOcrAiReview(result: InvoiceOcrResult) {
  return [...AI_REVIEW_FIELDS].some(field => result.field_decisions[field]?.status !== "verified");
}

export function omitUnverifiedOcrValues(result: InvoiceOcrResult, organization?: InvoiceOcrOrganization): InvoiceOcrResult {
  const invoice = { ...result.invoice };
  const fieldDecisions = { ...result.field_decisions };
  const fieldSources = { ...result.field_sources };
  // The generic review filter below clears a value unless needs_confirmation
  // is set. Keep a currency actually visible in the amount/source row, even
  // when it was already parsed before reaching this filter.
  const currencyDecision = fieldDecisions.currency;
  const currencyEvidence = [fieldSources.currency?.text, fieldSources.amount?.text]
    .filter((value): value is string => Boolean(value));
  const detectedCurrencies = [...new Set(currencyEvidence.map(value => currencyOnAmountLine(value, invoice.amount).currency ?? standaloneCurrency(value)
    ?? (damagedCzkToken(value) ? "CZK" : null)).filter((value): value is NonNullable<ReturnType<typeof unambiguousCurrency>> => Boolean(value)))];
  const candidateCurrencies = [...new Set((currencyDecision?.candidates ?? [])
    .map(candidate => normalizeInvoiceCurrency(String(candidate.value))).filter((value): value is NonNullable<ReturnType<typeof normalizeInvoiceCurrency>> => Boolean(value)))];
  if (allowsCurrencyEvidencePrefill(currencyDecision) && candidateCurrencies.length <= 1 && detectedCurrencies.length === 1
    && (!invoice.currency || normalizeInvoiceCurrency(invoice.currency) === detectedCurrencies[0])
    && (candidateCurrencies.length === 0 || candidateCurrencies[0] === detectedCurrencies[0])) {
    invoice.currency = detectedCurrencies[0];
    if (currencyDecision?.status !== "verified") {
      fieldDecisions.currency = {
        ...(currencyDecision ?? { status: "review", confidence: 0.5, reasons: [], candidates: [] }),
        status: "review",
        needs_confirmation: true,
        reasons: [...new Set([...(currencyDecision?.reasons ?? []), "Měna byla načtena z řádku částky. Potvrďte ji podle dokladu."])],
      };
    }
  }
  for (const field of OCR_REVIEW_FIELDS) {
    const decision = fieldDecisions[field];
    if (decision?.status !== "review" || decision.needs_confirmation || hasOcrFieldValue(invoice, field)) continue;
    const candidates = decision.candidates.filter(candidate => candidate.role !== "issuer" && candidate.role !== "unknown");
    const values = [...new Set(candidates.map(candidate => String(candidate.value).trim()))];
    if (values.length !== 1) continue;
    // Only uncertainty about reading quality is safe to prefill. A withheld
    // value may have failed an identity, money, date or contact check; those
    // reasons are deliberately never interpreted from their Czech wording.
    if (decision.reasons.some(reason => reason !== "Zdrojový text má nízkou OCR jistotu."
      && reason !== "Hodnota nemá dohledatelný zdrojový řádek v dokumentu.")) continue;
    const candidate = candidates[0];
    if (field === "counterparty_email" && (!organization || isIssuerReminderAddress(String(candidate.value), organization))) continue;
    if (field === "counterparty_ico" && !isValidCzSkIco(String(candidate.value))) continue;
    if (field === "currency" && !unambiguousCurrency(String(candidate.value))) continue;
    if ((field === "amount" || field === "amount_without_vat") && !(Number(candidate.value) > 0)) continue;
    (invoice as unknown as Record<OcrFieldName, string | number>)[field] = field === "currency"
      ? normalizeInvoiceCurrency(String(candidate.value)) ?? "" : candidate.value;
    fieldSources[field] = {
      page: candidate.page, line: 0, text: candidate.text, method: candidate.method,
      confidence: candidate.confidence, bounds: candidate.bounds ?? null, role: candidate.role,
    };
    fieldDecisions[field] = { ...decision, needs_confirmation: true, reasons: [...decision.reasons, "Předvyplněno z jediného pravděpodobného nálezu. Potvrďte podle dokladu."] };
  }
  for (const field of OCR_REVIEW_FIELDS) {
    const decision = fieldDecisions[field];
    if (decision?.status === "verified") continue;
    // Review describes confidence, not absence. Keep an already selected,
    // sourced reading in the form instead of turning it into a suggestion
    // that only appears after the person starts typing. Conflicting or
    // rejected readings remain empty; the parser has not selected them.
    const source = fieldSources[field];
    const value = ocrFieldValue(invoice, field);
    if (decision?.status === "review" && hasOcrFieldValue(invoice, field, source)
      && source && source.role !== "issuer" && source.role !== "unknown"
      && decision.candidates.every(candidate => candidate.role !== "issuer" && candidate.role !== "unknown"
        && ocrValuesIdenticalForGeometry(field, candidate.value, value as string | number))) {
      fieldDecisions[field] = { ...decision, needs_confirmation: true };
      continue;
    }
    // Single-source reading with nothing against it: stays prefilled, the
    // form displays a review tag (see needs_confirmation).
    if (decision?.status === "review" && decision.needs_confirmation) continue;
    (invoice as unknown as Record<OcrFieldName, string | number>)[field] = field === "amount"
      || field === "amount_without_vat"
      || field === "vat_rate" ? 0 : "";
  }
  return { ...result, invoice, field_decisions: fieldDecisions, field_sources: fieldSources };
}

export function parseInvoiceText({ text: sourceText, fileUrl, organization, ocrConfidence = null, extraWarnings = [], layout }: {
  text: string;
  fileUrl: string;
  organization: InvoiceOcrOrganization;
  ocrConfidence?: number | null;
  extraWarnings?: string[];
  layout?: OcrDocumentLayout;
}): InvoiceOcrResult {
  // Damaged PDF text layers drop č/ď/ě/ň/ř/ť/ů ("ODB RATEL: I O: 26229854").
  // Labels are repaired from the vocabulary; values cannot be, so the
  // document is reported as damaged and its free-text name needs a human.
  const repair = repairDroppedGlyphLabels(normalizeOcrText(sourceText));
  const damagedTextLayer = repair.repaired.length > 0;
  const text = repair.text;
  const lines = pairStackedLabels(text.split("\n").map(line => line.trim()).filter(Boolean));
  // Label matching runs against this diacritic-stripped, lowercased parallel
  // array (see stripDiacritics above) so wording variants and OCR-mangled
  // accents both still match; values (digits, amounts, dates) are read from
  // the same stripped line since none of them are accent-sensitive.
  const strippedLines = lines.map(stripDiacritics);
  const strippedText = strippedLines.join("\n");
  const warnings = [...extraWarnings];
  if (damagedTextLayer) warnings.push(DAMAGED_TEXT_LAYER_WARNING);
  const kind = documentKind(strippedText);
  const issuerMatch = issuerMatches(text, organization);
  const documentLayout = layout ?? fallbackLayout(text);

  const invoiceNumber = findValue(lines, strippedLines,
    [
      /cislo\s+(?:faktury|dokladu|dd)/,
      /^faktura\s*[:#.-]+\s*(?=[a-z0-9./_-]*\d)/,
      /\bfa\.?\s*(?:c\.?|cislo)\s*[:#.-]?/,
      /\bfaktura\b\s*[-–—]?\s*(?:danovy\s+doklad\s*)?(?:c(?:islo)?\.?|no\.?|number|#)\s*[:#.-]?/,
      /\bdanovy\s+doklad\b\s*(?:c(?:islo)?\.?|no\.?)?\s*[:#.-]?/,
      /\bdoklad\b\s*(?:c(?:islo)?\.?|no\.?)\s*[:#.-]?/,
      /\binvoice\b\s*(?:no\.?|number|#)/,
      /\bdocument\s*(?:number|no\.?)\b/,
      /\binv\.?\s*(?:no\.?|#)\b/,
    ],
    /([A-Z0-9][A-Z0-9./_-]{2,})/i,
    // A real invoice number always has at least one digit. Without this, a
    // label match on a line whose actual number lives elsewhere (e.g. two
    // PDF columns collapsed onto one text line by layout reconstruction)
    // could pick up a neighboring plain word instead -- e.g. "Dodavatel"
    // ("Supplier") on an invoice layout that isn't this app's own template.
    true, true) || findConceptValue(lines, "invoice_number", /([A-Z0-9][A-Z0-9./_-]{2,})/i, true);
  const variableSymbol = findValue(lines, strippedLines, [/variabiln[yi]\s+symbol/, /\bvar\.?\s*symbol/, /^vs\b/, /\bv\.?s\.?\s*[:#.-]/, /\bpayment\s+reference\b/], /(\d{3,20})/)
    || findConceptValue(lines, "variable_symbol", /(\d{3,20})/, true);
  const issueDate = findLabeledDate(lines, strippedLines, [
    /datum\s+vystaveni(?:a)?/, /datum\s+vyhotoveni/, /datum\s+vydani/, /den\s+vystaveni/, /vystaveno\s+dne/, /vystavene\s+dna/, /vystaven[oa]/, /vydano\s+dne/,
    /issue\s*date/, /date\s+of\s+issue/, /invoice\s+date/,
  ]) || findConceptDate(lines, "issue_date");
  let dueDate = findLabeledDate(lines, strippedLines, [
    /datum\s+splatnosti/, /splatnost/, /splatn[ae]\s+dn[ae]/, /uhradte\s+do/, /splatit\s+do/,
    /due\s*date/, /due\s+on/, /payment\s+due/, /maturity\s+date/,
  ]) || findConceptDate(lines, "due_date");
  if (dueDate && issueDate && dueDate < issueDate) {
    warnings.push("Datum splatnosti je dřívější než datum vystavení a nebylo předvyplněno.");
    dueDate = "";
  }

  const vatSummary = findVatSummary(lines);
  const dueAmount = findLabeledAmount(lines, strippedLines, [/celk(?:em|om)\s+k\s+uhrad[ae]/, /castka\s+k\s+uhrad[ae]/, /suma\s+na\s+uhradu/, /k\s+uhrad[ae]/, /amount\s+due/, /balance\s+due/, /zu\s+zahlen/, /do\s+zap[lł]aty/])
    ?? findConceptAmount(lines, "gross_amount");
  // A document total may legitimately exceed what's left to pay (prepayments),
  // which is what initial_paid below is derived from -- but it can never be
  // *less*. Anything smaller than the amount due is a mis-read label, not a
  // total, so it's dropped rather than allowed to outrank "K úhradě".
  const labelledTotal = findLabeledAmountOnSameLine(lines, strippedLines, [/celk(?:em|om)\s+s\s+dph/, /celkova\s+hodnota/, /grand\s+total/]);
  const documentTotal = labelledTotal && (!dueAmount || labelledTotal.value >= dueAmount.value) ? labelledTotal : null;
  const gross = documentTotal ?? findLabeledAmount(lines, strippedLines, [
    /celk(?:em|om)\s+k\s+uhrad[ae]/, /castka\s+k\s+uhrad[ae]/, /suma\s+na\s+uhradu/, /k\s+uhrad[ae]/, /celk(?:em|om)\s+s\s+dph/,
    /celkem\s+k\s+platb[ae]/, /k\s+proplaceni/, /celkem\s+kc/,
    /grand\s+total/, /total\s+due/, /total\s+amount/, /amount\s+due/, /balance\s+due/,
    /zu\s+zahlen/, /gesamtbetrag/, /rechnungsbetrag/, /endbetrag/, /do\s+zap[lł]aty/,
    // A bare "Total" heading the line, never "Subtotal" or "Total VAT/net".
    /^(?:invoice\s+)?total\b(?!\s*(?:vat|tax|dph|net|excl|bez|without))/,
  ]) ?? findConceptAmount(lines, "gross_amount")
    // Last resort before the VAT summary: a bare "CELKEM : 3 370,00 Kč" line.
    // Only its own line (or the next) counts, and only when nothing more
    // specific labelled the total.
    ?? findLabeledAmount(lines, strippedLines, [/^celk(?:em|om)\s*:/])
    ?? vatSummary?.gross ?? null;
  const vatTable = findVatBreakdownTable(documentLayout);
  const explicitVatRates = uniqueMatches(text, /(?:sazba\s+dph|sazba\s+dan[ěe]|tax\s+rate|vat\s+rate|dph|vat)\s*[:.]?\s*(\d{1,2}(?:[,.]\d{1,2})?)\s*%/giu, value => String(parseMoney(value) ?? ""));
  const vatRecap = text.split(/rekapitulace\s+dph/i)[1] ?? "";
  const recapVatRates = uniqueMatches(vatRecap, /\b(\d{1,2}(?:[,.]\d{1,2})?)\s*%/gu, value => String(parseMoney(value) ?? ""));
  const vatRates = (explicitVatRates.length ? explicitVatRates : recapVatRates.length ? recapVatRates : vatSummary?.rates.map(String) ?? [])
    .map(Number).filter(value => value >= 0 && value <= 100);
  const distinctVatRates = vatTable ? [vatTable.vatRate] : [...new Set(vatRates)];
  const net = vatTable?.net
    ?? vatSummary?.net
    ?? findPlausibleNetAmount(lines, strippedLines, [
      /celk(?:em|om)\s+bez\s+dph/, /castka\s+bez\s+dph/, /cena\s+bez\s+dph/, /zaklad\s+dane/, /zaklad\s+dph/,
      /tax\s+base/, /subtotal/, /net\s+amount/, /mezisoucet|medzisucet/,
    ], gross?.value ?? null, distinctVatRates)
    ?? findConceptAmount(lines, "net_amount")
    ?? findFirstLabeledAmount(lines, strippedLines, [/soucet\s+polozek/, /souhrn\s+polozek/])
    ?? null;

  let amount = gross?.value ?? 0;
  let amountWithoutVat = net?.value ?? 0;
  let vatRate = distinctVatRates.length === 1 ? distinctVatRates[0] : 0;
  if (amount && amountWithoutVat) {
    const effectiveRate = amountWithoutVat > 0 ? roundMoney((amount / amountWithoutVat - 1) * 100) : -1;
    // A real Czech VAT rate never exceeds ~30%. If the captured "net" total
    // implies anything wildly outside that, it almost certainly isn't the
    // real subtotal at all (e.g. a quantity or item count picked up from an
    // unfamiliar invoice layout) rather than a genuine multi-rate invoice --
    // trust the (more specifically labeled) gross total instead of silently
    // showing a nonsensical net/rate pair.
    const plausible = effectiveRate >= 0 && effectiveRate <= 100;
    if (!plausible) {
      amountWithoutVat = amount;
      vatRate = distinctVatRates.length === 1 ? distinctVatRates[0] : 0;
      warnings.push("Základ bez DPH nebyl spolehlivě rozpoznán (nalezená hodnota neodpovídala celkové částce). Zkontrolujte a doplňte správnou částku bez DPH.");
    } else if (distinctVatRates.length > 1) {
      vatRate = effectiveRate;
      warnings.push("Faktura obsahuje více sazeb DPH. Předvyplněna je efektivní sazba z celkových částek.");
    } else if (!vatAmountsMatch(amountWithoutVat, vatRate, amount)) {
      vatRate = effectiveRate;
      warnings.push("Sazba DPH byla dopočítána z celkových částek; před uložením ji zkontrolujte.");
    }
  } else if (amount && distinctVatRates.length === 1) {
    amountWithoutVat = netFromGross(amount, vatRate);
  } else if (amountWithoutVat && distinctVatRates.length === 1) {
    amount = grossFromNet(amountWithoutVat, vatRate);
  } else if (amount && !amountWithoutVat) {
    amountWithoutVat = amount;
    warnings.push("Základ bez DPH nebyl jednoznačně nalezen. Byla použita stejná částka jako celkem.");
  } else if (amountWithoutVat && !amount) {
    amount = amountWithoutVat;
    warnings.push("Celková částka nebyla jednoznačně nalezena. Byla použita částka bez DPH.");
  }

  const issuerSection = partyColumnSection(documentLayout, "issuer") ?? findIssuerSection(lines, strippedLines);
  const counterparty = findCounterparty(lines, strippedLines, text, organization, issuerSection, documentLayout);
  const grossCurrencyEvidence = gross ? currencyEvidenceNearAmount(documentLayout, gross.value) : null;
  const netCurrencyEvidence = net ? currencyEvidenceNearAmount(documentLayout, net.value) : null;
  const grossCurrency = gross?.currency ?? grossCurrencyEvidence?.currency ?? null;
  const netCurrency = net?.currency ?? netCurrencyEvidence?.currency ?? null;
  const currencyInferred = Boolean((grossCurrency === "CZK" && (gross?.currency ? (gross as ParsedAmount).currencyInferred : grossCurrencyEvidence?.inferred))
    || (netCurrency === "CZK" && (net?.currency ? (net as ParsedAmount).currencyInferred : netCurrencyEvidence?.inferred)));
  const explicitCurrencies = [...new Set([grossCurrency, netCurrency].filter((value): value is NonNullable<ParsedAmount["currency"]> => Boolean(value)))];
  const documentCurrencies = [...new Set(currencyMentions(text))];
  const labeledCurrencyEntries = documentLayout.pages.flatMap(page => page.lines.flatMap((line, index) => {
    const remainder = conceptRemainder(line.text, "currency");
    if (remainder === null) return [];
    const valueLine = remainder ? line : page.lines[index + 1];
    if (!valueLine) return [];
    const value = remainder || valueLine.text.trim();
    const code = normalizeInvoiceCurrency(value);
    if (!code && !/^[A-Z]{3}$/iu.test(value)) return [];
    return [{ currency: code, unsupported: code ? null : value.toUpperCase(), source: sourceFromLine(valueLine) }];
  }));
  const labeledCurrencies = [...new Set(labeledCurrencyEntries.map(entry => entry.currency).filter((value): value is NonNullable<ParsedAmount["currency"]> => Boolean(value)))];
  const unsupportedCurrency = labeledCurrencyEntries.find(entry => entry.unsupported)?.unsupported;
  // A bare "$" is a printed currency, just not a specific one. Assuming CZK
  // here would turn a dollar invoice into a koruna receivable.
  const dollarOnly = !explicitCurrencies.length && !documentCurrencies.length && hasBareDollarSign(text);
  const currencyConflict = new Set([...explicitCurrencies, ...labeledCurrencies]).size > 1
    || (!explicitCurrencies.length && !labeledCurrencies.length && documentCurrencies.length > 1) || Boolean(unsupportedCurrency) || dollarOnly;
  const currency = currencyConflict ? "" : explicitCurrencies[0] ?? labeledCurrencies[0] ?? (documentCurrencies.length === 1 ? documentCurrencies[0] : "CZK");

  if (kind !== "issued_invoice") warnings.unshift("Dokument nemusí být běžná vydaná faktura. Před uložením ověřte jeho typ.");
  // A mismatch here is expected and harmless for a business that legitimately
  // invoices under more than one legal identity (a sole trader/OSVČ alongside
  // one or more s.r.o. companies, say) -- findCounterparty already handles
  // that structurally via the document's own Dodavatel/Vystavitel section, so
  // this stays an informational nudge to double-check rather than an implied
  // error.
  if (issuerMatch === false) warnings.unshift("Vystavitel dokumentu neodpovídá firmě nastavené v Nastavení. Pokud fakturujete i pod jinou firmou nebo jako OSVČ/fyzická osoba, může to být v pořádku – jinak zkontrolujte, že jde o vydanou fakturu vaší organizace.");
  if (!invoiceNumber) warnings.push(OCR_MISSING_FIELD_WARNING.invoice_number!);
  if (!counterparty.name) warnings.push(OCR_MISSING_FIELD_WARNING.counterparty_name!);
  if (!counterparty.email) warnings.push(OCR_MISSING_FIELD_WARNING.counterparty_email!);
  if (counterparty.rejectedIcoOwner) warnings.push("IČO uvedené u jiné osoby nebo firmy nebylo přiřazeno odběrateli. Zkontrolujte IČO ručně.");
  if (counterparty.rejectedDicOwner) warnings.push("DIČ uvedené u jiné osoby nebo firmy nebylo přiřazeno odběrateli. Zkontrolujte DIČ ručně.");
  if (counterparty.rejectedUnscopedIco) warnings.push("IČO bez jednoznačné vazby na sekci odběratele nebylo přiřazeno. Zkontrolujte IČO ručně.");
  if (counterparty.rejectedUnscopedDic) warnings.push("DIČ bez jednoznačné vazby na sekci odběratele nebylo přiřazeno. Zkontrolujte DIČ ručně.");
  if (counterparty.icoCandidates.length > 1) warnings.push("V sekci odběratele bylo nalezeno více kandidátů IČO. Zkontrolujte IČO ručně.");
  if (counterparty.dicCandidates.length > 1) warnings.push("V sekci odběratele bylo nalezeno více kandidátů DIČ. Zkontrolujte DIČ ručně.");
  // DIČ deliberately isn't checked the same way: plenty of legitimate
  // counterparties (non-VAT-payers, individuals) have none at all, so a
  // missing DIČ isn't itself evidence of a recognition failure the way a
  // missing IČO almost always is.
  if (!counterparty.ico) warnings.push(OCR_MISSING_FIELD_WARNING.counterparty_ico!);
  if (!amount) warnings.push(OCR_MISSING_FIELD_WARNING.amount!);
  if (!issueDate) warnings.push(OCR_MISSING_FIELD_WARNING.issue_date!);
  if (!dueDate) warnings.push(OCR_MISSING_FIELD_WARNING.due_date!);

  const required = [invoiceNumber, counterparty.name, counterparty.ico, counterparty.email, amount > 0, issueDate, dueDate];
  const fieldConfidence = required.filter(Boolean).length / required.length;
  const confidence = Math.max(0, Math.min(1, roundMoney(ocrConfidence === null ? fieldConfidence : fieldConfidence * 0.75 + ocrConfidence / 100 * 0.25)));
  const grossSource = bestSource(documentLayout, amount,{ kind: "amount", labels: /k\s+uhrad[ae]|suma\s+na\s+uhradu|celk(?:em|om)\s+s\s+dph|k\s+platb[ae]|k\s+proplaceni|grand\s+total|total\s+due|total\s+amount|amount\s+due|balance\s+due|zu\s+zahlen|gesamtbetrag|rechnungsbetrag|endbetrag|do\s+zap[lł]aty|^(?:invoice\s+)?total\b/ });
  const netSource = bestSource(documentLayout, amountWithoutVat, { kind: "amount", labels: /bez\s+dph|zaklad|subtotal|soucet\s+polozek|medzisucet|tax\s+base|net\s+amount/ });
  const vatSource = bestSource(documentLayout, vatRate, { kind: "amount", labels: /dph|vat|tax\s+rate|sazba\s+dane/ });
  const fieldSources: Partial<Record<OcrFieldName, OcrFieldSource>> = {
    invoice_number: bestSource(documentLayout, invoiceNumber, { labels: /cislo\s+(?:faktury|dokladu)|invoice\s*(?:no|number)|document\s*(?:no|number)|faktura|danovy\s+doklad/ }) ?? undefined,
    variable_symbol: bestSource(documentLayout, variableSymbol, { kind: "digits", labels: /variabiln[yi]\s+symbol|var\.?\s*symbol|payment\s+reference|^vs\b/ }) ?? undefined,
    issue_date: bestSource(documentLayout, issueDate, { kind: "date", labels: /datum\s+(?:vystaveni(?:a)?|vyhotoveni|vydani)|vystaven[oa]|vystavene\s+dna|issue\s*date|invoice\s+date/ }) ?? undefined,
    due_date: bestSource(documentLayout, dueDate, { kind: "date", labels: /splatnost|due\s*(?:date|on)|maturity\s+date/ }) ?? undefined,
    counterparty_name: bestCounterpartySource(documentLayout, counterparty.name, { labels: COUNTERPARTY_HEADING }) ?? undefined,
    counterparty_ico: bestCounterpartySource(documentLayout, counterparty.ico, { kind: "digits", labels: /ico|i[0o]{2}|company\s+id/ }) ?? undefined,
    counterparty_dic: bestCounterpartySource(documentLayout, counterparty.dic, { labels: /dic|ic\s*dph|vat/ }) ?? undefined,
    counterparty_email: bestCounterpartySource(documentLayout, counterparty.email) ?? undefined,
    amount_without_vat: netSource ?? (grossSource ? { ...grossSource, method: "derived" } : undefined),
    vat_rate: vatSource ?? (grossSource ? { ...grossSource, method: "derived" } : undefined),
    amount: grossSource ?? (netSource ? { ...netSource, method: "derived" } : undefined),
    currency: grossCurrencyEvidence?.currency === currency ? grossCurrencyEvidence.source
      : netCurrencyEvidence?.currency === currency ? netCurrencyEvidence.source
        : labeledCurrencyEntries.find(entry => entry.currency === currency)?.source
          ?? [grossSource, netSource].find(source => source && currencyOnAmountLine(source.text, amount).currency === currency) ?? undefined,
  };

  const invoice: InvoiceInput = {
    invoice_number: boundedText(invoiceNumber, 100),
    counterparty_name: counterparty.name,
    counterparty_ico: counterparty.ico,
    counterparty_dic: counterparty.dic,
    counterparty_email: counterparty.email,
    variable_symbol: boundedText(variableSymbol, 20),
    amount_without_vat: roundMoney(Math.max(0, amountWithoutVat)),
    vat_rate: roundMoney(Math.max(0, vatRate)),
    amount: roundMoney(Math.max(0, amount)),
    money_evidence: {
      original_total: roundMoney(Math.max(0, amount)),
      total_source: gross ? "read" : "derived",
      adjustment: roundMoney(amount - grossFromNet(amountWithoutVat, vatRate)),
      adjustment_reason: "",
      adjustment_confirmed: false,
      initial_paid: documentTotal && dueAmount && documentTotal.value >= dueAmount.value ? roundMoney(documentTotal.value - dueAmount.value) : 0,
      initial_paid_confirmed: false,
      multi_rate: distinctVatRates.length > 1,
      source: fieldSources.amount ? JSON.parse(JSON.stringify(fieldSources.amount)) : null,
    },
    currency,
    issue_date: issueDate,
    due_date: dueDate,
    notes: "",
    source: "ocr",
    file_url: fileUrl,
  };
  const uniqueWarnings = [...new Set(warnings.map(warning => boundedText(warning, 240)).filter(Boolean))].slice(0, 12);
  const fieldDecisions = deriveOcrFieldDecisions(invoice, fieldSources, uniqueWarnings);
  if (currencyConflict && fieldDecisions.currency) {
    fieldDecisions.currency = {
      status: "review", confidence: 0,
      reasons: [unsupportedCurrency ? `Na dokladu je měna ${unsupportedCurrency}, kterou tento formulář zatím nenabízí. Zkontrolujte měnu před uložením.`
        : dollarOnly ? "Na dokladu je jen symbol $, který může označovat americký, kanadský i australský dolar. Vyberte měnu podle dokladu."
          : "Na dokladu jsou různé měny. Vyberte měnu celkové částky podle dokladu."],
      candidates: [...new Set([...explicitCurrencies, ...documentCurrencies, ...(dollarOnly ? DOLLAR_CURRENCIES : [])])].map(value => ({
        value, page: 1, text: value, method: "ocr", confidence: null, role: "document" as const,
      })),
    };
  } else if (currencyInferred && fieldDecisions.currency) {
    fieldDecisions.currency = {
      ...fieldDecisions.currency, status: "review", confidence: Math.min(fieldDecisions.currency.confidence, 0.59), needs_confirmation: true,
      reasons: [...new Set([...fieldDecisions.currency.reasons, "Za částkou je v textové vrstvě jen K; v PDF pravděpodobně chybí znak č. Potvrďte měnu podle dokladu."])],
    };
  } else if (fieldDecisions.currency && (!fieldSources.currency || (labeledCurrencies.length > 0 && !explicitCurrencies.length))) {
    fieldDecisions.currency = {
      ...fieldDecisions.currency, status: "review", confidence: 0.4, needs_confirmation: true,
      reasons: [documentCurrencies.length ? "Měna byla rozpoznána mimo řádek celkové částky. Potvrďte ji podle dokladu." : ASSUMED_CZK_REASON],
    };
  }
  if (counterparty.emailFromSelfBilledFooter && fieldDecisions.counterparty_email) {
    fieldDecisions.counterparty_email = {
      ...fieldDecisions.counterparty_email,
      status: "review",
      confidence: Math.min(fieldDecisions.counterparty_email.confidence, 0.59),
      reasons: [...new Set([...fieldDecisions.counterparty_email.reasons, "Kontakt je v patičce samofakturačního dokladu. Potvrďte, že patří odběrateli."])],
      needs_confirmation: true,
    };
  }
  if (counterparty.ambiguousName && fieldDecisions.counterparty_name) {
    const reason = "Název odběratele může obsahovat údaje dodavatele nebo obou sloupců. Ověřte jej podle dokumentu.";
    uniqueWarnings.unshift(reason);
    fieldDecisions.counterparty_name = {
      ...fieldDecisions.counterparty_name, status: "review", confidence: 0.35,
      needs_confirmation: false, reasons: [...fieldDecisions.counterparty_name.reasons, reason],
      candidates: fieldDecisions.counterparty_name.candidates.map(candidate => ({ ...candidate, role: "unknown" })),
    };
    invoice.counterparty_name = "";
    delete fieldSources.counterparty_name;
  } else if (fieldSources.counterparty_name?.method === "ocr" && fieldDecisions.counterparty_name) {
    fieldDecisions.counterparty_name = {
      ...fieldDecisions.counterparty_name, status: "review", confidence: Math.min(fieldDecisions.counterparty_name.confidence, 0.59),
      needs_confirmation: true, reasons: [...fieldDecisions.counterparty_name.reasons, "Název byl přečten z obrázku. Potvrďte jeho přesné znění podle dokladu."],
    };
  }
  if (damagedTextLayer && invoice.counterparty_name && fieldDecisions.counterparty_name) {
    fieldDecisions.counterparty_name = {
      ...fieldDecisions.counterparty_name,
      status: "review",
      confidence: Math.min(fieldDecisions.counterparty_name.confidence, 0.59),
      reasons: [...new Set([...fieldDecisions.counterparty_name.reasons, DAMAGED_NAME_REASON])],
      needs_confirmation: counterparty.ambiguousName ? false : fieldDecisions.counterparty_name.status === "verified" ? true : fieldDecisions.counterparty_name.needs_confirmation,
    };
  }
  const attachIdentityCandidates = (field: "counterparty_ico" | "counterparty_dic", candidates: string[], ambiguous: string[]) => {
    const values = [...new Set([...candidates, ...ambiguous])];
    if ((values.length < 2 && !ambiguous.length) || !fieldDecisions[field]) return;
    fieldDecisions[field] = {
      ...fieldDecisions[field],
      status: "review",
      confidence: Math.min(fieldDecisions[field]!.confidence, 0.49),
      reasons: [...new Set([...fieldDecisions[field]!.reasons, "Přiřazení identifikačního údaje k odběrateli není jednoznačné. Vyberte jej podle dokumentu."])],
      candidates: values.map(value => {
        const uncertain = ambiguous.includes(value);
        const source = uncertain ? null : bestCounterpartySource(documentLayout, value, { kind: field === "counterparty_ico" ? "digits" : "text" });
        return {
          value,
          page: source?.page ?? 1,
          text: source?.text ?? value,
          method: source?.method ?? "ocr",
          confidence: source?.confidence ?? null,
          role: uncertain ? "unknown" as const : "counterparty" as const,
          // bestSource only returns a line that contains this very value.
          ...candidateBoundsFromSource(source ?? undefined),
        };
      }),
    };
  };
  attachIdentityCandidates("counterparty_ico", counterparty.icoCandidates, counterparty.ambiguousIcoCandidates);
  attachIdentityCandidates("counterparty_dic", counterparty.dicCandidates, counterparty.ambiguousDicCandidates);

  return {
    invoice,
    field_sources: fieldSources,
    field_decisions: fieldDecisions,
    confidence,
    warnings: uniqueWarnings,
    document_kind: kind,
    issuer_matches_organization: issuerMatch,
    model: LOCAL_OCR_MODEL,
    response_id: null,
    vocabulary_version: OCR_VOCABULARY_VERSION,
    keyword_suggestions: findUnknownAccountingLabels(sourceText),
  };
}

// Received invoices reverse the roles assumed by the issued-invoice form.
export function receivedParties(text: string, layout?: OcrDocumentLayout) {
  const lines = normalizeOcrText(text).split("\n").map(line => line.trim()).filter(Boolean);
  const stripped = lines.map(stripDiacritics);
  const seller = partyColumnSection(layout, "issuer") ?? findIssuerSection(lines, stripped);
  const buyer = partyColumnSection(layout, "counterparty") ?? findSection(lines, stripped, COUNTERPARTY_HEADING, SECTION_STOP, "counterparty");
  const identifiers = (section: string[]) => uniqueMatches(section.join("\n"), ICO_PATTERN, digits).filter(value => value.length === 8);
  return {
    name: seller.find(line => !IGNORED_NAME_LINE.test(stripDiacritics(line)) && !/@/.test(line) && /\p{L}/u.test(line)) ?? "",
    seller: identifiers(seller),
    buyer: identifiers(buyer),
  };
}
