import styles from "./dashboard-summary.module.css";
import o from "./overview.module.css";

export default function DashboardLoading() {
  return (
    <main
      id="obsah"
      className={`content ${styles.page}`}
      aria-busy="true"
      role="status"
      aria-label="Načítání nástěnky"
    >
      <span className={styles.srOnly}>Načítání nástěnky</span>
      <div className={o.loadingHeading} aria-hidden="true" />
      <div className={o.metrics} aria-hidden="true">
        {Array.from({ length: 4 }, (_, index) => (
          <div className={o.metric} key={index}>
            <div className={o.loadingMetric} />
          </div>
        ))}
      </div>
      <div className={o.board} aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <div className={o.card} key={index}>
            <div className={o.skeleton} />
          </div>
        ))}
      </div>
    </main>
  );
}
