import { canonicalAccount, type OrganizationAccount } from "../bank-accounts";
import { isRealPaymentDate } from "../payment-import";
import { todayInTimeZone } from "../reminders";

export type Evidence = {
  date: string;
  previous: string;
  opening: number;
  closing: number;
};
function kbDate(raw: string) {
  if (!/^\d{6}$/.test(raw)) return "";
  const year = Number(raw.slice(-2));
  const date = [
    (year < 70 ? 2000 : 1900) + year,
    raw.slice(2, 4),
    raw.slice(0, 2),
  ].join("-");
  return isRealPaymentDate(date) ? date : "";
}
// The amounts are signed integer minor units. No guessing a reporting day
// from the last incoming payment (a day can contain debits only).
export function kbEvidence(bytes: Uint8Array): Evidence | null {
  const [h, ...lines] = new TextDecoder("windows-1250")
    .decode(bytes)
    .split(/\r?\n/)
    .filter(Boolean);
  if (h?.length !== 128 || !/^074\d{16}/.test(h)) return null;
  const previous = kbDate(h.slice(39, 45)),
    date = kbDate(h.slice(108, 114));
  if (!previous || !date || previous >= date) return null;
  function signed(start: number, balance: boolean) {
    const raw = h.slice(start, start + 14),
      sign = h[start + 14];
    if (!/^\d{14}$/.test(raw) || ![balance ? "+" : "0", "-"].includes(sign))
      return NaN;
    return Number(raw) * (sign === "-" ? -1 : 1);
  }
  const opening = signed(45, true),
    closing = signed(60, true),
    od = signed(75, false),
    ok = signed(90, false);
  let debit = 0,
    credit = 0;
  for (const line of lines) {
    if (
      line.length !== 128 ||
      line.slice(0, 3) !== "075" ||
      line.slice(3, 19) !== h.slice(3, 19) ||
      !/^\d{12}$/.test(line.slice(48, 60))
    )
      return null;
    const amount = Number(line.slice(48, 60));
    switch (line[60]) {
      case "1":
        debit += amount;
        break;
      case "2":
        credit += amount;
        break;
      case "4":
        debit -= amount;
        break;
      case "5":
        credit -= amount;
        break;
      default:
        return null;
    }
  }
  return opening - debit + credit === closing && debit === od && credit === ok
    ? { date, previous, opening, closing }
    : null;
}
type Statement = {
  statement_account: string | null;
  statement_currency: string | null;
  period_from: string | null;
  period_to: string | null;
  opening_minor: number | null;
  closing_minor: number | null;
  committed_at: string | null;
  status: string;
  account_mismatch: boolean;
  error_count: number;
  coverage_verified: boolean;
};
export function accountHealth(
  accounts: OrganizationAccount[],
  statements: Statement[],
  now: Date,
  limited = false,
) {
  const day = todayInTimeZone(now);
  const seen = new Set<string>();
  return accounts.flatMap((a) => {
    const iban = canonicalAccount(a.account),
      key = (iban ?? a.account) + "/" + a.currency;
    if (seen.has(key)) return [];
    seen.add(key);
    const movements = iban
      ? statements.filter(
          (s) =>
            canonicalAccount(s.statement_account) === iban &&
            s.status !== "discarded" &&
            (!s.statement_currency || s.statement_currency === a.currency),
        )
      : [];
    const valid = movements
      .filter(
        (s) =>
          s.coverage_verified &&
          s.statement_currency === a.currency &&
          s.status === "committed" &&
          !s.error_count &&
          !s.account_mismatch &&
          s.period_to &&
          s.period_from &&
          s.period_from < s.period_to &&
          s.committed_at &&
          s.opening_minor !== null &&
          s.closing_minor !== null,
      )
      .sort((a, b) => b.period_to!.localeCompare(a.period_to!));
    const first = valid[0];
    const age = first ? now.getTime() - Date.parse(first.committed_at!) : NaN;
    let reason = "Výpis ověřen";
    if (!iban) reason = "Neplatné číslo účtu";
    else if (limited) reason = "Neúplná historie";
    else if (movements.some((s) => s.status === "review"))
      reason = "Výpis ke kontrole";
    else if (!first)
      reason = movements.length ? "Chybí ověřené období" : "Chybí výpis";
    else if (first.period_to !== day || !(age >= 0 && age <= 86400000))
      reason = "Ověřte aktuálnost výpisu";
    else if (
      movements.some(
        (s) => !valid.includes(s) && (!s.period_to || s.period_to >= day),
      )
    )
      reason = "Neověřený výpis";
    else if (
      valid.some(
        (s, i) =>
          i > 0 &&
          (valid[i - 1].period_from !== s.period_to ||
            valid[i - 1].opening_minor !== s.closing_minor),
      )
    )
      reason = "Výpisy na sebe nenavazují";
    return [
      {
        account: a.account,
        currency: a.currency,
        through: first?.period_to ?? null,
        reason,
        closingMinor: reason === "Výpis ověřen" ? first.closing_minor : null,
        /** For display with its date only. Never an input for reminders or the forecast. */
        lastMinor: iban && !limited ? (first?.closing_minor ?? null) : null,
        current: reason === "Výpis ověřen",
      },
    ];
  });
}

export function statementCurrencies(
  account: string | null | undefined,
  accounts: OrganizationAccount[],
) {
  const iban = canonicalAccount(account);
  return iban
    ? [
        ...new Set(
          accounts
            .filter((a) => canonicalAccount(a.account) === iban)
            .map((a) => a.currency),
        ),
      ]
    : [];
}
