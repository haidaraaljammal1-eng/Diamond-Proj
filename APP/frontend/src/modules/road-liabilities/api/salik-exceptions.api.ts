import { apiRequest } from "@/infrastructure/api/client";
import type { RoadLiabilityPageMeta } from "../types/road-liabilities.types";
import { parseRoadLiabilityPageMeta } from "./road-liabilities.api";

export interface SalikExceptionItemDto {
  id: string;
  companyId: number;
  reason: string;
  officialRef: string | null;
  feed: string | null;
  createdAt: string;
  retryable: boolean;
  canonicalEventId: string | null;
  attachStatus: string | null;
  eligibility: string | null;
  liabilityId: string | null;
  vehicleId: number | null;
  plateNumber: string | null;
  amountFils: number | null;
  attributedContractId: string | null;
}

export async function getSalikExceptions(params: {
  page: number;
  pageSize: number;
  companyId: number | null;
  search: string;
}): Promise<{ data: SalikExceptionItemDto[]; meta: RoadLiabilityPageMeta | null }> {
  const search = new URLSearchParams();
  search.set("page", String(params.page));
  search.set("pageSize", String(params.pageSize));
  if (params.companyId != null) search.set("companyId", String(params.companyId));
  if (params.search.trim()) search.set("search", params.search.trim());
  const response = await apiRequest<SalikExceptionItemDto[]>(
    `/road-liabilities/exceptions?${search.toString()}`,
  );
  return { data: response.data, meta: parseRoadLiabilityPageMeta(response.meta) };
}

export async function retrySalikException(id: string): Promise<{
  id: string;
  outcome: string;
  attachStatus: string;
  liabilityId: string | null;
}> {
  const response = await apiRequest<{
    id: string;
    outcome: string;
    attachStatus: string;
    liabilityId: string | null;
  }>(`/road-liabilities/exceptions/${id}/retry`, { method: "POST" });
  return response.data;
}
