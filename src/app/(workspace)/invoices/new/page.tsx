"use client";

import { PageHeader } from "@/components/layout/page-header";
import { ActionButton } from "@/components/action-button";
import "./mobile-create.css";
import { useRouter } from "next/navigation";
import { AppFrame } from "@/components/layout/app-shell";
import { InvoiceForm } from "@/components/invoice-form";
import { useInvalidateWorkspaceData } from "@/lib/workspace-cache";
import type { InvoiceInput } from "@/types/invoice";

export default function NewInvoicePage() {
  const router = useRouter();
  const invalidateWorkspaceData = useInvalidateWorkspaceData();
  async function create(input: InvoiceInput) {
    const response = await fetch("/api/invoices", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Fakturu se nepodařilo uložit.");
    // Seznam a Přehled sdílí SWR cache; bez invalidace zůstanou na starých číslech.
    void invalidateWorkspaceData();
    router.push(`/invoices/${data.invoice.id}`);
    router.refresh();
  }
  return <AppFrame layout="form"><div className="manual-invoice-page"><PageHeader
    title="Přidat fakturu ručně"
    description="Zapište fakturu, jejíž úhradu má firma sledovat."
    back={{ href: "/invoices", label: "Zpět na faktury" }}
    actions={<ActionButton href="/invoices/import" icon="upload" label="Raději importovat dokument" short="Importovat" />}
  /><InvoiceForm onSubmit={create}/></div></AppFrame>;
}
