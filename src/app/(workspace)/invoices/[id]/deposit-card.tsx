"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { Icon } from "@/components/icons";
import { ExactMoney } from "@/components/money-amount";
import { apiFetch } from "@/lib/api-client";
import { confirmAction } from "@/lib/confirm-action";
import { formatCzechDate } from "@/lib/display-date";
import { issuedDocument } from "@/lib/invoice-creation";
import { useAccessProfile } from "@/lib/use-access-role";
import type { Invoice } from "@/types/invoice";
import styles from "./invoice-detail.module.css";

type DepositState = {
  tax: { document_number: string; tax_date: string } | null;
  settlement: { id: string; invoice_number: string } | null;
};

/** The deposit's next step, or the deposits a final invoice deducted. */
export function DepositCard({ invoice, canManage }: { invoice: Invoice; canManage: boolean }) {
  const document = issuedDocument(invoice);
  const pilot = useAccessProfile()?.pilot === true;
  const deposit = document?.kind === "deposit";
  const paid = invoice.status === "paid";
  const { data, error, mutate } = useSWR<DepositState>(
    deposit && paid ? `/api/invoices/${invoice.id}/deposit` : null,
    (url: string) => apiFetch<DepositState>(url),
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  if (!document || (!deposit && !document.deposits?.length)) return null;

  if (!deposit)
    return (
      <section className={`${styles.card} ${styles.document} ${styles.deposit}`} aria-label="Odečtené zálohy">
        <header><h2>Odečtené zálohy</h2></header>
        <ul className={styles.depositList}>
          {document.deposits!.map((item) => (
            <li key={item.id}>
              <Link href={`/invoices/${item.id}`}>{item.number}</Link>
              <strong><ExactMoney value={item.gross} currency={invoice.currency} /></strong>
            </li>
          ))}
        </ul>
        {invoice.status === "cancelled" && <p className={styles.description}>Vyúčtování je stornované, zálohy jsou znovu volné.</p>}
      </section>
    );

  async function change(action: "issue_tax" | "withdraw_tax") {
    if (busy) return;
    const issue = action === "issue_tax";
    if (!(await confirmAction({
      title: issue ? "Vystavit daňový doklad k přijaté platbě?" : `Zrušit daňový doklad ${data?.tax?.document_number ?? ""}?`,
      description: issue
        ? `Doklad k záloze ${invoice.invoice_number} vstoupí do přehledu DPH podle dne platby. Zákazníkovi se nic neodešle.`
        : "Doklad zmizí z přehledu DPH. Pokud ho už zákazník dostal, dejte mu vědět.",
      confirmLabel: issue ? "Vystavit doklad" : "Zrušit doklad",
      ...(issue ? { confirmVariant: "primary" as const } : {}),
    }))) return;
    setBusy(true);
    setFailure("");
    try {
      await apiFetch(`/api/invoices/${invoice.id}/deposit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      await mutate();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Doklad se nepodařilo změnit.");
    } finally {
      setBusy(false);
    }
  }
  const needsTax = document.supplier.vat_payer && !data?.tax;
  const editable = canManage && pilot;
  return (
    <section className={`${styles.card} ${styles.document} ${styles.deposit}`} aria-label="Vyúčtování zálohy">
      <header><h2>Vyúčtování zálohy</h2></header>
      {!paid ? (
        <p className={styles.description}>{invoice.status === "cancelled" ? "Zálohová faktura je stornovaná." : "Vyúčtovat ji půjde, až bude celá uhrazená."}</p>
      ) : error ? (
        <p className={styles.description} role="alert">Stav zálohy se nepodařilo načíst. <button type="button" className={styles.textButton} onClick={() => void mutate()}>Zkusit znovu</button></p>
      ) : !data ? (
        <p className={styles.description} role="status">Načítám…</p>
      ) : (
        <>
          <p className={styles.description}>
            {data.settlement ? <>Odečteno na faktuře <Link href={`/invoices/${data.settlement.id}`}>{data.settlement.invoice_number}</Link>.</>
              : needsTax ? "Záloha je uhrazená. Nejdřív vystavte daňový doklad k přijaté platbě."
              : "Záloha je uhrazená a čeká na konečnou fakturu."}
          </p>
          <div className={styles.depositActions}>
            {editable && !data.settlement && (needsTax
              ? <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void change("issue_tax")}>{busy ? "Vystavuji…" : "Vystavit daňový doklad"}</button>
              : <Link className={styles.secondaryButton} href={`/invoices/create?deposit=${invoice.id}`}>Vystavit vyúčtování <Icon name="arrow-right" /></Link>)}
            {data.tax && <a className={styles.secondaryButton} href={`/api/invoices/${invoice.id}/pdf?document=tax`} target="_blank" rel="noreferrer"><Icon name="download" />Daňový doklad z {formatCzechDate(data.tax.tax_date)}</a>}
            {editable && data.tax && !data.settlement && <button type="button" className={styles.textButton} disabled={busy} onClick={() => void change("withdraw_tax")}>Zrušit daňový doklad</button>}
          </div>
        </>
      )}
      {failure && <p className={styles.warning} role="alert">{failure}</p>}
    </section>
  );
}
