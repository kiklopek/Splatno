import "server-only";
import { createHash } from "node:crypto";
import type { RequestIdentity } from "./auth";
import {
  InvoiceCreationError,
  creationDocument,
  creationInput,
  parseCreationDraft,
  type AvailableDeposit,
  type InvoiceSupplier,
  type IssuedInvoiceDocument,
} from "./invoice-creation";
import { pilotOrg } from "./pilot/policy";

export const CREATION_COMPANY_FIELDS =
  "name, ico, dic, registered_address, email, vat_payer, logo_path, bank_account_czk, bank_account_eur, bank_accounts:organization_bank_accounts(account, currency)";
export const CREATION_CUSTOMER_FIELDS = "id, name, ico, dic, email, address";
export function creationSupplier(row: {
  name: string;
  logo_path?: string | null;
  ico?: string | null;
  dic?: string | null;
  registered_address?: string | null;
  email?: string | null;
  vat_payer?: boolean | null;
  bank_account_czk?: string | null;
  bank_account_eur?: string | null;
  bank_accounts?: { account: string; currency: string }[] | null;
}): InvoiceSupplier {
  return {
    name: row.name,
    logo_path: row.logo_path ?? null,
    ico: row.ico ?? "",
    dic: row.dic ?? "",
    address: row.registered_address ?? "",
    email: row.email ?? "",
    vat_payer: row.vat_payer ?? null,
    bank_account_czk: row.bank_account_czk ?? "",
    bank_account_eur: row.bank_account_eur ?? "",
    bank_accounts: row.bank_accounts ?? [],
  };
}
export function creationRequest(value: unknown) {
  const draft = parseCreationDraft(value);
  return {
    draft,
    hash: createHash("sha256").update(JSON.stringify(draft)).digest("hex"),
  };
}
type Reader = { service: RequestIdentity["service"]; membership: { organization_id: string } };

/** Fully paid deposits of one customer that no final invoice has deducted yet. */
export async function availableDeposits(
  identity: Reader,
  customer: string,
  currency: string,
): Promise<AvailableDeposit[]> {
  const { data, error } = await identity.service.rpc("available_deposits", {
    target_org: identity.membership.organization_id,
    target_customer: customer,
    target_currency: currency,
  });
  if (error || !data)
    throw new InvoiceCreationError("Zálohy se nepodařilo ověřit. Zkuste to znovu.", 503);
  return data.map((row) => ({
    id: row.id,
    number: row.number,
    net: Number(row.net),
    tax: Number(row.tax),
    gross: Number(row.gross),
    breakdown: row.breakdown,
    vat_payer: row.vat_payer,
    ...(row.tax_number ? { tax_number: row.tax_number, tax_date: row.tax_date ?? undefined } : {}),
  }));
}
export async function prepareCreation(
  value: unknown,
  supplier: InvoiceSupplier,
  identity: { service: RequestIdentity["service"]; membership: { organization_id: string } },
) {
  const { draft, hash } = creationRequest(value);
  if (draft.customer_id) {
    const { data, error } = await identity.service
      .from("customers")
      .select(CREATION_CUSTOMER_FIELDS)
      .eq("organization_id", identity.membership.organization_id)
      .eq("id", draft.customer_id)
      .maybeSingle();
    if (error)
      throw new InvoiceCreationError("Odběratele se nepodařilo ověřit. Zkuste to znovu.", 503);
    if (!data) throw new InvoiceCreationError("Vybraný zákazník není dostupný v této firmě.");
    draft.customer = {
      name: data.name,
      ico: data.ico ?? "",
      dic: data.dic ?? "",
      address: data.address || draft.customer.address,
      email: draft.customer.email,
    };
  }
  const wanted = draft.deposit_ids ?? [];
  if ((draft.kind || wanted.length) && !pilotOrg(identity.membership.organization_id))
    throw new InvoiceCreationError("Zálohové faktury nejsou pro tuto firmu dostupné.", 403);
  const deposits = wanted.length && draft.customer_id
    ? (await availableDeposits(identity, draft.customer_id, draft.currency)).filter((deposit) => wanted.includes(deposit.id))
    : [];
  const document = creationDocument(draft, supplier, hash, deposits);
  return { input: creationInput(document), document };
}
export function sameCreation(
  document: IssuedInvoiceDocument | null,
  requestId: string,
  requestHash: string,
) {
  return (
    document?.request_id === requestId && document.request_hash === requestHash
  );
}
