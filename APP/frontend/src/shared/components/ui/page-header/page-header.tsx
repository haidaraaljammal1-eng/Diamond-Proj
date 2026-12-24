import type { ReactNode } from "react";
import styles from "./page-header.module.css";

export interface PageHeaderProps {
  /** Already-translated breadcrumb line (e.g. "Administration · Access"). */
  crumbs?: string;
  /** Already-translated page title. */
  title: string;
  /** Already-translated supporting line. */
  subtitle?: string;
  /** Page-level controls rendered at the end of the header row. */
  actions?: ReactNode;
  className?: string;
  /** Tighter integrations-style header; subtitle hides on narrow viewports. */
  density?: "default" | "compact";
}

/**
 * Shared page header (Demo `.vhead`). It knows nothing about APIs, stores,
 * routing or permissions — callers pass final, translated text.
 */
export function PageHeader({
  crumbs,
  title,
  subtitle,
  actions,
  className,
  density = "default",
}: PageHeaderProps) {
  return (
    <header
      className={[styles.header, density === "compact" ? styles.compact : "", className]
        .filter(Boolean)
        .join(" ")}
      data-density={density === "compact" ? "compact" : undefined}
    >
      <div>
        {crumbs ? <p className={styles.crumbs}>{crumbs}</p> : null}
        <h1 className={styles.title}>{title}</h1>
        {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
        <div className={styles.thread} aria-hidden="true" />
      </div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </header>
  );
}
