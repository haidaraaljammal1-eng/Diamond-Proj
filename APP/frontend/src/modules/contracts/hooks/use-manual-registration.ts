"use client";

import { useEffect, useState } from "react";
import { isApiRequestError } from "@/infrastructure/api/errors";
import {
  getManualRegistration,
  recordManualRegistration,
  type ManualRegistration,
} from "../api/manual-registration.api";
import { saveContractPdfToDisk } from "../api/contracts.api";

// The panel is keyed by contract ID, so in-flight responses cannot overwrite
// another contract's local projection after the drawer switches contracts.
export function useManualRegistration(id: string) {
  const [view, setView] = useState<ManualRegistration>();
  const [loadState, setLoadState] = useState<
    "loading" | "ready" | "hidden" | "error"
  >("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    getManualRegistration(id, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setView(data);
        setLoadState("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoadState(
          isApiRequestError(error) && [403, 404].includes(error.status)
            ? "hidden"
            : "error",
        );
      });
    return () => controller.abort();
  }, [id, attempt]);
  return {
    view,
    loadState,
    retry: () => {
      setLoadState("loading");
      setAttempt((previous) => previous + 1);
    },
    record: async (reference: string) => {
      setView(await recordManualRegistration(id, reference));
    },
    downloadPdf: () => saveContractPdfToDisk(id),
  };
}
