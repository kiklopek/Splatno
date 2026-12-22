"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { WorkspaceSearch } from "@/components/search/workspace-search";
import { useAccessProfile } from "@/lib/use-access-role";
import { canManageInvoices } from "@/lib/role-access";
import { InvoiceActions } from "./invoice-actions";
import { useSmallMobile } from "./mobile-header-slot";
import { WorkspaceNotifications } from "./workspace-notifications";
import styles from "./workspace-topbar.module.css";

export function WorkspaceTopbar({
  className = "",
  searchClassName = "",
}: {
  className?: string;
  searchClassName?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const mobile = useSmallMobile();
  const dashboard = usePathname() === "/dashboard";
  const canManage = canManageInvoices(useAccessProfile()?.role ?? null);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (mobile)
          document
            .querySelector<HTMLButtonElement>(".small-mobile-search-toggle")
            ?.click();
        else inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, [mobile]);
  return (
    <div className={`${styles.topbar} ${className}`} data-workspace-topbar>
      {!mobile && (
        <WorkspaceSearch
          inputRef={inputRef}
          className={`${styles.search} ${searchClassName}`}
        />
      )}
      <div className={styles.actionGroup}>
        {canManage && (!mobile || dashboard) ? (
          <InvoiceActions mobile={dashboard} />
        ) : null}
        <WorkspaceNotifications />
      </div>
    </div>
  );
}
