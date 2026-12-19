import { apiRequest } from "@/infrastructure/api/client";

export type FeedName = "trips" | "pending" | "parking" | "violations";
export type SalikRecord = {
  ref: string; plate: string; place: string; at: string; amount: number;
  due?: number; paid?: number; expires?: string; status?: string; emirate?: string; direction?: string;
  duration?: string; service?: string; entryAt?: string; exitAt?: string; cardNumber?: string;
};
type Feed = { checked: string; warning?: string; rows: SalikRecord[] };
export type SalikSummary = {
  companyId: number;
  code: string;
  status: string;
  attempted?: string | null;
  snapshot: { balance?: number; balanceAt?: string; feeds: Partial<Record<FeedName, Feed>> };
};

export async function fetchSalik() {
  const response = await apiRequest<SalikSummary[]>("/integrations/tars/salik");
  return response.data;
}
