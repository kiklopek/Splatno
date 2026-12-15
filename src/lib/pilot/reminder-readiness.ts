import { isValidEmail } from "../auth-policy";
import { minorUnits } from "../money";
import { isRealPaymentDate } from "../payment-import";
import {
  followupLabel,
  followupSchedule,
  isActiveFollowup,
  type Followup,
} from "./followup";

type Bill = {
  invoice_number: string;
  due_date: string;
  counterparty_email: string | null;
  reminders_paused: boolean;
  amount: number;
  paid_amount: number;
  currency: string;
};
type Context = {
  day: string;
  accounts: { current: boolean; currency: string }[];
  review: number | null;
  payments: number | null;
};

// Počet načtený z DB. undefined, NaN, záporné nebo neceločíselné = neznámý
// stav, nikdy „nic k řešení“.
const known = (count: number | null | undefined): count is number =>
  typeof count === "number" && Number.isInteger(count) && count >= 0;

// minorUnits() na vadné částce (NaN, Infinity, text, mimo rozsah) vyhazuje.
// Výpadek celého přehledu kvůli jednomu rozbitému řádku není přijatelný, a
// tiché 0 by vypadalo jako uhrazeno -- zůstatek je proto NaN a doprovází ho
// blokující kontrola.
function outstanding(amount: number, paid: number): number {
  try {
    return (minorUnits(amount) - minorUnits(paid)) / 100;
  } catch {
    return Number.NaN;
  }
}

// A read-only checklist. This snapshot must never authorize an email or
// alter a scheduled reminder, even if the checklist currently has no issues.
export function reminderReadiness(
  bill: Bill,
  last: Followup | undefined,
  context: Context,
) {
  const { day, accounts, review, payments } = context;
  const blockers: string[] = [];
  const active = isActiveFollowup(last);
  const balance = outstanding(bill.amount, bill.paid_amount);
  const validContact = isValidEmail(bill.counterparty_email);
  // Data se porovnávají jako text, proto musí být obě platná RRRR-MM-DD.
  const validDay = isRealPaymentDate(day);
  const overdue =
    validDay && isRealPaymentDate(bill.due_date) && bill.due_date < day;
  if (active) {
    const schedule = followupSchedule(last, day);
    if (last.kind === "promise")
      blockers.push(
        schedule === "overdue"
          ? "Termín příslibu uplynul. Ověřte úhradu a zaznamenejte další krok."
          : schedule === "unknown"
            ? "U příslibu chybí platný termín úhrady. Doplňte ho v historii jednání."
            : "Odběratel slíbil úhradu. Před dalším kontaktem ověřte dohodu.",
      );
    // Spor smí být bez termínu -- blokuje tak jako tak, dokud se neuzavře.
    else blockers.push("Nejdřív prověřte a uzavřete spor v historii jednání.");
  }
  if (bill.reminders_paused)
    blockers.push(
      "Upomínky jsou pozastavené. Po vyřešení situace zkontrolujte nastavení faktury.",
    );
  if (!validContact)
    blockers.push("Na faktuře opravte nebo doplňte e-mail odběratele.");
  if (!validDay)
    blockers.push("Dnešní datum nelze ověřit. Obnovte přehled.");
  if (!overdue)
    blockers.push("Ověřte datum splatnosti. Faktura nemusí být po termínu.");
  // !(balance > 0) chytá i NaN z nečitelné částky; `balance <= 0` by ho pustilo.
  if (!(balance > 0) || !(bill.paid_amount >= 0))
    blockers.push("Ověřte zůstatek faktury a přiřazené platby.");
  if (!bill.invoice_number.trim()) blockers.push("Doplňte číslo faktury.");
  const paymentChecks: string[] = [];
  if (!accounts.some((account) => account.currency === bill.currency))
    paymentChecks.push(
      "V nastavení ověřte, na který účet má úhrada v této měně přijít.",
    );
  if (accounts.some((account) => !account.current))
    paymentChecks.push(
      "Zkontrolujte chybějící nebo neúplné výpisy v přehledu účtů.",
    );
  if (!known(review) || !known(payments))
    paymentChecks.push("Stav plateb nelze ověřit. Obnovte přehled.");
  if (known(review) && review > 0)
    paymentChecks.push("Dokončete kontrolu otevřených výpisů.");
  if (known(payments) && payments > 0)
    paymentChecks.push(
      "Prověřte, zda mezi nepřiřazenými platbami není úhrada této faktury.",
    );
  blockers.push(...paymentChecks);
  const reason =
    followupLabel(last, day) ??
    (active
      ? "Ověřit dohodu"
      : bill.reminders_paused
        ? "Pozastaveno"
        : !validContact
          ? "Doplnit kontakt"
          : paymentChecks.length
            ? "Ověřit úhradu"
            : blockers.length
              ? "Zkontrolovat fakturu"
              : "Zkontrolovat splatnost");
  const preview = blockers.length
    ? null
    : `Dobrý den, u faktury ${bill.invoice_number} se splatností ${bill.due_date.split("-").reverse().join(". ")} evidujeme zbývající částku ${balance.toLocaleString("cs-CZ", { minimumFractionDigits: 2 })} ${bill.currency}. Prosíme o ověření úhrady. Pokud jste již zaplatili, děkujeme a prosíme o informaci k platbě.`;
  return {
    reason,
    balance,
    reminder: { blockers, preview, checkPayments: paymentChecks.length > 0 },
  };
}
