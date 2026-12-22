import type { ButtonHTMLAttributes, ReactNode } from "react";
import { SuccessTick } from "./success-mark";
import styles from "./success.module.css";

/** How long "Uloženo" stays; pass it to useBrief. */
export const SAVED_MS = 1400;

/** Main save button: label, spinner, check, label again, always the same width.
    `saved` may only be set once the server has confirmed the save. */
export function SaveButton({
  busy,
  saved,
  label,
  icon,
  busyLabel = "Ukládám…",
  doneLabel = "Uloženo",
  className = "btn primary",
  ...button
}: {
  busy: boolean;
  saved: boolean;
  label: string;
  icon?: ReactNode;
  busyLabel?: string;
  doneLabel?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">) {
  const state = busy ? "busy" : saved ? "done" : "idle";
  return (
    <button type="button" {...button} className={`${className} ${styles.button}`} data-state={state} data-idle={label} data-done={doneLabel}>
      <span className={styles.face}>
        {state === "busy" ? (
          <><i className={styles.spinner} aria-hidden="true" /><span className={styles.srOnly}>{busyLabel}</span></>
        ) : state === "done" ? (
          <><SuccessTick />{doneLabel}</>
        ) : (
          <>{icon}{label}</>
        )}
      </span>
    </button>
  );
}
