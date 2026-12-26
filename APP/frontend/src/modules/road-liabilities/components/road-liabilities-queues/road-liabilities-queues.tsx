"use client";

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

  return (
    <div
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
            aria-selected={active}
            className={styles.tab}
            data-active={active ? "true" : "false"}
            data-testid={`road-liabilities-queue-${tab}`}
            onClick={() => onChange(tab)}
          >
            {t(`queues.${tab}`)}
          </button>
        );
      })}
    </div>
  );
}
