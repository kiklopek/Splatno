import {
  normalizeVariableSymbol,
  type PaymentImportRow,
} from "../payment-import";
import type { MatchableInvoice, MatchProposal } from "../payment-matching";

export function pilotOrg(id: string) {
  return (
    !!id &&
    !!process.env.SPLATNO_PILOT_ORGS?.split(",").some(
      (value) => value.trim() === id,
    )
  );
}
// A second operator gate prevents a legacy default of "vs" from activating a new pilot.
export function provisioned(id: string) {
  return (
    pilotOrg(id) &&
    !!process.env.SPLATNO_PILOT_READY?.split(",").some(
      (value) => value.trim() === id,
    )
  );
}
export function pilotCandidate(
  candidate: MatchProposal | null,
  payment: PaymentImportRow | undefined,
  matches: MatchableInvoice[],
  allowed: boolean,
) {
  if (!candidate || candidate.confidence !== "safe") return candidate;
  const invoice = matches[0];
  const vs = normalizeVariableSymbol(payment?.variable_symbol);
  if (
    allowed &&
    payment &&
    payment.counterparty_account_verified !== false &&
    candidate.kind === "exact" &&
    matches.length === 1 &&
    candidate.invoiceIds.length === 1 &&
    invoice.id === candidate.invoiceIds[0] &&
    vs &&
    vs !== "0" &&
    vs === normalizeVariableSymbol(invoice.variable_symbol) &&
    invoice.currency === payment.currency &&
    invoice.amount === payment.amount &&
    invoice.paid_amount === 0 &&
    invoice.issue_date &&
    invoice.issue_date <= payment.booked_on
  )
    return candidate;
  return {
    ...candidate,
    confidence: "review" as const,
    reason: "Pilot vyžaduje kontrolu. " + candidate.reason,
  };
}
