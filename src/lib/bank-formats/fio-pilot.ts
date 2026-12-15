import "server-only";
import type { RequestIdentity } from "../auth";
import { pilotOrg } from "../pilot/policy";
import { canonicalAccount, organizationAccounts } from "../bank-accounts";
import { todayInTimeZone } from "../reminders";
import { readFioPeriod } from "./fio-reader";

// A single read-only pilot connection. Never serialize this object to the client.
export function fioAvailable(identity: RequestIdentity) {
  const org = identity.membership.organization_id;
  return (
    !identity.support &&
    pilotOrg(org) &&
    process.env.SPLATNO_FIO_ORG === org &&
    Boolean(
      process.env.SPLATNO_FIO_READ_TOKEN &&
      process.env.SPLATNO_FIO_ACCOUNT &&
      process.env.SPLATNO_FIO_CURRENCY,
    )
  );
}
export async function pilotStatement(identity: RequestIdentity, day: string) {
  if (!fioAvailable(identity) || day >= todayInTimeZone()) throw Error();
  const org = identity.membership.organization_id;
  const account = canonicalAccount(process.env.SPLATNO_FIO_ACCOUNT);
  const currency = process.env.SPLATNO_FIO_CURRENCY!;
  const [company, extra] = await Promise.all([
    identity.service
      .from("organizations")
      .select("bank_account_czk,bank_account_eur")
      .eq("id", org)
      .single(),
    identity.service
      .from("organization_bank_accounts")
      .select("account,currency")
      .eq("organization_id", org),
  ]);
  if (
    !account ||
    company.error ||
    !company.data ||
    extra.error ||
    !extra.data ||
    !organizationAccounts(company.data, extra.data).some(
      (row) =>
        canonicalAccount(row.account) === account && row.currency === currency,
    )
  )
    throw Error();
  const bytes = await readFioPeriod(
    { account, currency, from: day, to: day },
    process.env.SPLATNO_FIO_READ_TOKEN!,
    async (key) => {
      const result = await identity.service.rpc("reserve_fio_read", {
        token_digest: key,
      });
      return !result.error && result.data === true;
    },
  );
  return {
    file: new File([new Uint8Array(bytes)], "fio-" + day + ".csv", {
      type: "text/csv",
    }),
    account,
  };
}
