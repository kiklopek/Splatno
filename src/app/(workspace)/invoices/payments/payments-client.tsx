"use client";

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
      {!reviewActive && <Link href="/invoices/payments/archive" className={styles.mobileBack}><Icon name="arrow-left"/>Zpět na platby</Link>}
      {!reviewActive && <header className="section-header payments-hero">
        <div className="payments-hero-copy">
          <p>BANKOVNÍ PÁROVÁNÍ</p>
          <h1><span className={styles.desktopTitle}>Spárujte platby s fakturami</span><span className={styles.mobileTitle}>Nahrát bankovní výpis</span></h1>
          <span>Po nahrání výpisu zkontrolujete příchozí platby.
            {receivedEnabled && initialData.can_manage && <> Shody odchozích plateb po potvrzení výpisu najdete v sekci <Link href="/invoices/received">Přijaté faktury</Link>.</>}
          </span>
        </div>
        <div className="payments-hero-side">
          <Link href="/invoices/payments/archive" className="payments-switch payments-switch-archive">
            <span className="payments-switch-icon"><Icon name="statement" /></span>
            <span className="payments-switch-copy">
              <strong>Platby a archiv</strong>
              <small>Historie úhrad a uložené výpisy</small>
            </span>
            <span className="payments-switch-arrow" aria-hidden="true"><Icon name="arrow-right" /></span>
          </Link>
        </div>
      </header>}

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
