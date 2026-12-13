"use client";

import { useState } from "react";
import styles from "./landing.module.css";

export function PaymentExample({ english }: { english: boolean }) {
  const [paid, setPaid] = useState(false);
  const label = (cs: string, en: string) => english ? en : cs;
  return (
    <div className={styles.receipt} data-paid={paid}>
      <div className={styles.receiptHead}>
        <span>{label("Ukázka párování", "Matching demo")}</span>
        <span>FV 2026–108</span>
      </div>
      <div className={styles.receiptRow}>
        <strong>{label("48 000 Kč", "CZK 48,000")}</strong>
        <button type="button" onClick={() => setPaid(!paid)}>
          {paid ? label("Zkusit znovu", "Reset demo") : label("Přijmout platbu", "Receive payment")}
        </button>
      </div>
      <div className={styles.matchTrack} aria-hidden="true">
        <span>{label("Banka", "Bank")}</span>
        <span>{label("Faktura", "Invoice")}</span>
      </div>
      <div className={styles.paymentStatus} role="status">
        {paid ? label("✓ Zaplaceno · Upomínka zrušena", "✓ Paid · Reminder cancelled")
          : label("Čeká na platbu · Upomínka naplánována", "Awaiting payment · Reminder scheduled")}
      </div>
    </div>
  );
}
