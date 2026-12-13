import { apiRequest } from "@/infrastructure/api/client";

export interface ManualRegistration {
  status: "PENDING" | "RECORDED" | "UNAVAILABLE";
  reference: string | null;
  recordedAt: string | null;
  missing: string[];
  canRecord: boolean;
}

export async function getManualRegistration(id: string, signal?: AbortSignal) {
  return (
    await apiRequest<ManualRegistration>(
      `/contracts/${id}/manual-registration`,
      { signal },
    )
  ).data;
}

export async function recordManualRegistration(id: string, reference: string) {
  return (
    await apiRequest<ManualRegistration>(
      `/contracts/${id}/manual-registration`,
      {
        method: "PUT",
        body: { reference, confirmed: true },
      },
    )
  ).data;
}
