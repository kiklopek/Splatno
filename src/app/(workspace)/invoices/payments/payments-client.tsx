"use client";

import { PageHeader } from "@/components/layout/page-header";
import { ActionButton } from "@/components/action-button";
import { AccountingExport } from "./accounting-export";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AppFrame } from "@/components/layout/app-shell";
import { Icon } from "@/components/icons";
import type { PaymentsPageData } from "@/lib/payments-page-data";
import { GpcImportPanel } from "./gpc-import-panel";
import styles from "./payments-upload.module.css";

// Tato podstránka slouží výhradně k nahrání a zpracování bankovního výpisu.
// Zaúčtované platby a archiv výpisů mají vlastní podstránku
// /invoices/payments/archive, kde je na ně podstatně víc místa.
export function PaymentsClient({ initialData, fioEnabled = false, receivedEnabled = false }: { initialData: PaymentsPageData; receivedEnabled?: boolean; fioEnabled?: boolean }) {
  const [committed, setCommitted] = useState(false);
  const [reviewActive, setReviewActive] = useState(false);
  const changeReview = useCallback((active: boolean) => {
    setReviewActive(active);
    if (active) setCommitted(false);
  }, []);
  const gpcEnabled = initialData.gpc_enabled;

  useEffect(() => {
    if (reviewActive) window.scrollTo({ top: 0 });
  }, [reviewActive]);

  return (
    <AppFrame layout={reviewActive ? "document" : "task"} className={`content section-page payments-page payments-upload-page ${styles.page}${reviewActive ? ` ${styles.reviewPage}` : ""}`}>
      <div className={styles.stage} data-workspace-stage>
      {!reviewActive && <PageHeader
        title="Nahrát bankovní výpis"
        essential={receivedEnabled && initialData.can_manage}
        description={<>
          Příchozí platby spárujeme s fakturami, výsledek potvrdíte vy.
          {receivedEnabled && initialData.can_manage && <> Odchozí platby pak najdete v sekci <Link href="/invoices/received">Přijaté faktury</Link>.</>}
        </>}
        actions={<ActionButton href="/invoices/payments/archive" icon="statement" label="Platby a archiv" short="Archiv" />}
      />}

      <div id="import-vypisu" className="payments-anchor" />
      {gpcEnabled ? (
        <GpcImportPanel
          fioEnabled={fioEnabled}
          invoices={initialData.open_invoices}
          canManage={initialData.can_manage}
          onCommitted={() => setCommitted(true)}
          camtEnabled={initialData.assistance_flags?.camt ?? false}
          onReviewActiveChange={changeReview}
        />
      ) : (
        <section className="page-panel payments-unavailable">
          <span className="payments-loading-icon payments-warning-icon"><Icon name="alert" /></span>
          <div>
            <h2>Import bankovního výpisu není dostupný</h2>
            <p className="form-error" role="alert">Import bankovních výpisů není pro vaši roli nebo toto prostředí povolený.</p>
            <p>Náhled ani potvrzení fakturami nepohne, dokud kontrolu výslovně nepotvrdíte.</p>
          </div>
        </section>
      )}
      {committed && !reviewActive && (
        <p className="form-success payments-committed-note">
          Příchozí platby najdete v sekci{" "}
          <Link href="/invoices/payments/archive">Platby a archiv</Link>.
          {receivedEnabled && <> <Link href="/invoices/received">Zkontrolovat shody odchozích plateb →</Link></>}
        </p>
      )}
      {!reviewActive && initialData.can_manage && <AccountingExport />}
      </div>
    </AppFrame>
  );
}
