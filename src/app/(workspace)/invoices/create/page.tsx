"use client";

import { use } from "react";
import { AppFrame } from "@/components/layout/app-shell";
import { InvoiceCreation } from "@/components/invoice-creation/invoice-creation";
import styles from "@/components/invoice-creation/invoice-creation.module.css";

export default function CreateInvoicePage({
  searchParams,
}: {
  searchParams: Promise<{ deposit?: string | string[] }>;
}) {
  const { deposit } = use(searchParams);
  return (
    <AppFrame className={`content section-page ${styles.page}`}>
      <InvoiceCreation
        depositId={typeof deposit === "string" ? deposit : undefined}
      />
    </AppFrame>
  );
}
