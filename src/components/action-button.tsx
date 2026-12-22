import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import styles from "./action-button.module.css";

type Shared = {
  icon: IconName;
  /** Full wording. Also the accessible name and tooltip in every state. */
  label: string;
  /** Used when the row is too narrow for the full wording. */
  short?: string;
  variant?: "primary" | "secondary";
  /**
   * Money, sending and irreversible actions keep their words: the button gets
   * shorter, but never turns into a bare icon.
   */
  keepText?: boolean;
};
type Props = Shared &
  (
    | { href: string; className?: string }
    | ({ href?: undefined } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">)
  );

/** Full text, then short text, then icon, by the width of its own row. */
export function ActionButton({ icon, label, short, variant = "secondary", keepText = false, className = "", ...rest }: Props) {
  const shared = {
    className: `btn ${variant} ${styles.action} ${className}`,
    "aria-label": label,
    title: label,
    "data-keep-text": keepText || undefined,
    "data-short": short ? true : undefined,
  };
  const content: ReactNode = (
    <>
      <Icon name={icon} />
      <span className={styles.full}>{label}</span>
      {short && <span className={styles.short}>{short}</span>}
    </>
  );
  if (rest.href !== undefined)
    return (
      <Link {...shared} href={rest.href}>
        {content}
      </Link>
    );
  return (
    <button type="button" {...rest} {...shared}>
      {content}
    </button>
  );
}
