import { PageHeader } from "@/components/layout/page-header";
import { FinancePanel } from "../../dashboard/finance-panel";

/** Everything behind the dashboard outlook: accounts, scenarios, open items. */
export function FinanceDetail({ org }: { org: string }) {
  return (
    <>
      <PageHeader
        title="Finance firmy"
        back={{ href: "/dashboard", label: "Nástěnka" }}
      />
      <FinancePanel org={org} />
    </>
  );
}
