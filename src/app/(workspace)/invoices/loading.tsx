import { PageHeader } from "@/components/layout/page-header";
import { AppFrame } from "@/components/layout/app-shell";
import { InvoiceListSkeleton } from "./invoice-list-skeleton";
import styles from "./invoices.module.css";
export default function InvoicesLoading() {
  return (
    <AppFrame className={`content section-page ${styles.page}`}>
      <PageHeader title="Všechny faktury" />
      <section className={styles.panel}>
        <InvoiceListSkeleton />
      </section>
    </AppFrame>
  );
}
