"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ActionButton } from "@/components/action-button";
import { ChevronDown } from "@/components/chevron-down";
import { Icon } from "@/components/icons";
import styles from "./workspace-topbar.module.css";

const NEW_INVOICE = [
  { href: "/invoices/create", icon: "file-invoice", label: "Vystavit fakturu", note: "Splatno ji vytvoří" },
  { href: "/invoices/new", icon: "invoice", label: "Zapsat existující", note: "Jen sledovat úhradu" },
] as const;

/** The only place that adds invoices, so the navigation lists places and not actions. */
export function InvoiceActions({ mobile = false, className = "" }: { mobile?: boolean; className?: string }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: Event) => {
      if (menu.current?.open && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, []);
  return (
    <div className={`${styles.actions} ${mobile ? styles.mobileActions : ""} ${className}`} data-invoice-actions>
      <ActionButton href="/invoices/import" icon="upload" label="Importovat fakturu" short="Importovat" className={styles.secondary} />
      <details ref={menu} className={styles.newInvoice}>
        <summary className={styles.primary}>
          <Icon name="plus" />
          <span>Nová faktura</span>
          <ChevronDown />
        </summary>
        <div data-popup>
          {NEW_INVOICE.map(({ href, icon, label, note }) => (
            <Link key={href} href={href} onClick={() => { if (menu.current) menu.current.open = false; }}>
              <Icon name={icon} />
              <span><b>{label}</b><small>{note}</small></span>
            </Link>
          ))}
        </div>
      </details>
    </div>
  );
}
