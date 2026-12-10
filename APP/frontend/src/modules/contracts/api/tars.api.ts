import { apiRequest, getStaffAccessToken } from "@/infrastructure/api/client";
import { env } from "@/config/env";
import type {
  ContractTarsResponseDto,
  ContractTarsStateDto,
} from "../types/tars.types";
import type { TarsOfficialOperationKey } from "../types/tars.types";
import { TARS_OFFICIAL_API_TYPE } from "../utils/tars-operation-api";
import { createIdempotencyKey } from "../utils/contract-link";

const CONTRACTS_PATH = "/contracts";
const TARS_PORTAL_PATH = "/integrations/tars";

export async function getContractTarsState(id: string): Promise<ContractTarsStateDto> {
  const response = await apiRequest<ContractTarsResponseDto>(`${CONTRACTS_PATH}/${id}/tars`);
  return response.data.tars;
}

export async function retryContractTarsOperation(
  contractId: string,
  operation: TarsOfficialOperationKey,
): Promise<unknown> {
  const type = TARS_OFFICIAL_API_TYPE[operation];
  return apiRequest(`${CONTRACTS_PATH}/${contractId}/tars/operations/${type}/retry`, {
    method: "POST",
    headers: { "Idempotency-Key": createIdempotencyKey() },
  });
}

export async function verifyContractTarsRenterOtp(
  contractId: string,
  code: string,
): Promise<void> {
  await apiRequest(`${CONTRACTS_PATH}/${contractId}/tars/renter-otp/verify`, {
    method: "POST",
    body: { code },
  });
}

export function contractTarsEvidenceUrl(evidenceKey: string): string {
  return `${env.apiUrl}${TARS_PORTAL_PATH}/evidence/${encodeURIComponent(evidenceKey)}`;
}

export function openContractTarsStream(
  contractId: string,
  onTick: () => void,
): () => void {
  const base = env.apiUrl;
  const url = `${base}${CONTRACTS_PATH}/${contractId}/tars/stream`;
  const controller = new AbortController();
  void (async () => {
    try {
      const token = await getStaffAccessToken();
      if (!token) return;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx = buffer.indexOf("\n\n");
        while (idx >= 0) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (chunk.includes("event: tars.contract")) onTick();
          idx = buffer.indexOf("\n\n");
        }
      }
    } catch {
      /* closed */
    }
  })();
  return () => controller.abort();
}