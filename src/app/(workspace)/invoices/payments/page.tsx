import { pilotOrg } from "@/lib/pilot/policy";
import { fioAvailable } from "@/lib/bank-formats/fio-pilot";
import { getCachedRequestIdentity } from "@/lib/auth";
import { loadPaymentsPageData } from "@/lib/payments-page-data";
import { PaymentsClient } from "./payments-client";

export default async function PaymentImportPage() {
  const identity = await getCachedRequestIdentity();
  const initialData = await loadPaymentsPageData(identity, { includePayments: false });
  return <PaymentsClient receivedEnabled={!!identity && pilotOrg(identity.membership.organization_id)} fioEnabled={!!identity && fioAvailable(identity)} initialData={initialData} />;
}
