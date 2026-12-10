import { apiRequest } from "@/infrastructure/api/client";

export interface TarsFinesStatusRow {
  companyId: number;
  companyCode: string;
  companyName: string;
  salikLastPulledAt: string | null;
  finesLastPulledAt: string | null;
  unmatchedCount: number;
}

const BASE = "/integrations/tars";

export async function listTarsFinesStatus(): Promise<TarsFinesStatusRow[]> {
  const res = await apiRequest<TarsFinesStatusRow[]>(`${BASE}/fines/status`);
  return res.data;
}

export async function triggerTarsFinesSync(companyId: number): Promise<{ enqueued: number }> {
  const res = await apiRequest<{ enqueued: number }>(`${BASE}/fines/sync`, {
    method: "POST",
    body: JSON.stringify({ companyId }),
  });
  return res.data;
}