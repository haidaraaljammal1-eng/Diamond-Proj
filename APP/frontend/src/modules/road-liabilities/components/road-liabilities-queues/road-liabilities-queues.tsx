"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import type {
  RoadLiabilityKindFilter,
  RoadLiabilityQueueFilter,
  RoadLiabilityWorkspaceTab,
} from "../../types/road-liabilities.types";
import styles from "./road-liabilities-queues.module.css";

const TABS: RoadLiabilityWorkspaceTab[] = [
  "all",
  "toll",
  "parking",
  "violation",
  "needs_attention",
  "collected",
  "exceptions",
];

export interface RoadLiabilitiesQueuesProps {
  queue: RoadLiabilityQueueFilter;
  kind: RoadLiabilityKindFilter;
  exceptionsOpen: boolean;
  onChange: (tab: RoadLiabilityWorkspaceTab) => void;
}

export function workspaceTabFromQuery(
  queue: RoadLiabilityQueueFilter,
  kind: RoadLiabilityKindFilter,
  exceptionsOpen: boolean,
): RoadLiabilityWorkspaceTab {
  if (exceptionsOpen) return "exceptions";
  if (queue === "needs_attention") return "needs_attention";
  if (queue === "settled") return "collected";
  if (kind === "toll") return "toll";
  if (kind === "parking") return "parking";
  if (kind === "violation") return "violation";
  return "all";
}

export function RoadLiabilitiesQueues({
  queue,
  kind,
  exceptionsOpen,
  onChange,
}: RoadLiabilitiesQueuesProps) {
  const t = useTranslations("RoadLiabilities");
  const value = workspaceTabFromQuery(queue, kind, exceptionsOpen);
  const listRef = useRef<HTMLDivElement>(null);

  const move = (direction: -1 | 1) => {
    const index = TABS.indexOf(value);
    const next = TABS[(index + direction + TABS.length) % TABS.length]!;
    onChange(next);
    queueMicrotask(() => {
      listRef.current
        ?.querySelector<HTMLButtonElement>(`[data-testid="road-liabilities-queue-${next}"]`)
        ?.focus();
    });
  };

  return (
    <div
      ref={listRef}
      className={styles.queues}
      role="tablist"
      aria-label={t("queues.label")}
      data-testid="road-liabilities-queues"
    >
      {TABS.map((tab) => {
        const active = value === tab;
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            id={`road-liabilities-tab-${tab}`}
            aria-selected={active}
            aria-controls="road-liabilities-workspace-panel"
            tabIndex={active ? 0 : -1}
            className={styles.tab}
            data-active={active ? "true" : "false"}
            data-testid={`road-liabilities-queue-${tab}`}
            onClick={() => onChange(tab)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                event.preventDefault();
                const rtl = document.documentElement.dir === "rtl";
                const forward = event.key === "ArrowRight" ? 1 : -1;
                move((rtl ? -forward : forward) as -1 | 1);
              }
            }}
          >
            {t(`queues.${tab}`)}
          </button>
        );
      })}
    </div>
  );
}
