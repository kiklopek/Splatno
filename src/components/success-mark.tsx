import styles from "./success.module.css";

const tick = <path className={styles.tick} pathLength={1} d="M5 12.5l4.5 4.5L19 7.5" />;

/** The drawn check. Decorative: the text beside it carries the meaning.
    Render it only after the server has confirmed the whole action. */
export function SuccessMark({ size = "sm", className }: { size?: "sm" | "lg"; className?: string }) {
  return (
    <span className={className ? `${styles.mark} ${className}` : styles.mark} data-size={size} data-success-mark aria-hidden="true">
      <svg viewBox="0 0 24 24">{tick}</svg>
    </span>
  );
}

export function SuccessTick() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" data-success-mark>{tick}</svg>;
}
