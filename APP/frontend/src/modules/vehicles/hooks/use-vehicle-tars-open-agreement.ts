"use client";

import { useEffect, useState } from "react";
import { getVehicleTarsOpenAgreement } from "../api/vehicles.api";
import type { VehicleTarsOpenAgreementDto } from "../types/vehicle.types";

export function useVehicleTarsOpenAgreement(
  vehicleId: number | null | undefined,
  excludeContractId?: string | null,
) {
  const [warning, setWarning] = useState<VehicleTarsOpenAgreementDto | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "failed">("idle");

  useEffect(() => {
    if (vehicleId == null) {
      setWarning(null);
      setStatus("idle");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    void getVehicleTarsOpenAgreement(vehicleId, excludeContractId ?? undefined)
      .then((data) => {
        if (cancelled) return;
        setWarning(data);
        setStatus("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setWarning(null);
        setStatus("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [vehicleId, excludeContractId]);

  return { warning, status };
}