import { archiveFilters } from "@/lib/archive-filters";
import { validPaymentHighlight } from "@/lib/workspace-search";
import { getCachedRequestIdentity } from "@/lib/auth";
import { loadPaymentsPageData } from "@/lib/payments-page-data";
import { PaymentsArchiveClient } from "./payments-archive-client";

export default async function PaymentsArchivePage({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) {
  const params = await searchParams;
  const highlightPaymentId = validPaymentHighlight(params.highlight);
  const query = new URLSearchParams();
  for (const [key,value] of Object.entries(params)) if (typeof value === "string") query.set(key,value);
  const archive = archiveFilters(query);
  const identity = await getCachedRequestIdentity();
  const initialData = await loadPaymentsPageData(identity, { highlightPaymentId, archive });
  return <PaymentsArchiveClient key={query.toString()} initialData={initialData} highlightPaymentId={highlightPaymentId} />;
}
