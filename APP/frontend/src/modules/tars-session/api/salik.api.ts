import { apiRequest } from "@/infrastructure/api/client";

export type FeedName = "trips" | "pending" | "parking" | "violations";
export type SalikRecord = {
  ref: string; plate: string; place: string; at: string; amount: number;
  due?: number; paid?: number; expires?: string; status?: string; emirate?: string; direction?: string;
  duration?: string; service?: string; entryAt?: string; exitAt?: string; cardNumber?: string;
};
type Feed = { checked: string; warning?: string; rows: SalikRecord[] };
export type SalikFeedDiagnostic = {
  feed: string;
  stage: string;
  errorCode: string;
  durationMs?: number;
  matchedRowCount?: number;
  extractedRowCount?: number;
  paginationCount?: number;
  exportReceived?: boolean;
  exportDecoded?: boolean;
  validationResult?: string;
};
export type SalikFeedAvailability = "available" | "missing" | "unverified" | "warning" | "failed";
export type SalikSummary = {
  companyId: number;
  code: string;
  status: string;
  attempted?: string | null;
  lastSuccessAt?: string | null;
  feedAvailability?: Partial<Record<FeedName, SalikFeedAvailability>>;
  snapshot: {
    balance?: number;
    balanceAt?: string;
    feeds: Partial<Record<FeedName, Feed>>;
    meta?: { diagnostics?: SalikFeedDiagnostic[]; tripsReconcileDay?: string };
  };
  financialIntegration?: {
    ingestEnabled: boolean;
    attachEnabled: boolean;
    links: Array<{
      feed: "trips" | "pending" | "parking";
      officialRef: string;
      status:
        | "linked_contract"
        | "customer_liability"
        | "awaiting_reconciliation"
        | "collected"
        | "needs_attention"
        | "free_crossing"
        | "outside_period"
        | "integration_disabled";
      contractId: string | null;
      contractNumber: string | null;
      liabilityId: string | null;
    }>;
  };
};

export async function fetchSalik() {
  const response = await apiRequest<SalikSummary[]>("/integrations/tars/salik");
  return response.data;
}
