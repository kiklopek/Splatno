import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import styles from "./page-header.module.css";

/**
 * The heading every workspace page shares: way back, title, one sentence and at
 * most two actions. On phones the sentence is hidden unless `essential`.
 */
export function PageHeader({
  title,
  description,
  essential = false,
  back,
  actions,
  className = "",
}: {
  title: ReactNode;
  description?: ReactNode;
  essential?: boolean;
  back?: { href: string; label: string };
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`${styles.header} ${className}`} data-page-header>
      {back && (
        <Link href={back.href} className={styles.back}>
          <Icon name="arrow-left" />
          {back.label}
        </Link>
      )}
      <div className={styles.row}>
        <div className={styles.copy}>
          <h1>{title}</h1>
          {description && <p data-essential={essential || undefined}>{description}</p>}
        </div>
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
    </header>
  );
}
