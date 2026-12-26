"use client";

import { useCallback, useEffect, useState } from "react";
import {
  getSalikExceptions,
  retrySalikException,
  type SalikExceptionItemDto,
} from "../api/salik-exceptions.api";

export function useSalikExceptions(companyId: number | null, search: string, enabled: boolean) {
  const [items, setItems] = useState<SalikExceptionItemDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const load = useCallback(
    async (nextPage = 1) => {
      if (!enabled) return;
      setLoading(true);
      setError(false);
      try {
        const result = await getSalikExceptions({
          page: nextPage,
          pageSize: 20,
          companyId,
          search,
        });
        setItems(result.data);
        setTotalPages(result.meta?.totalPages ?? 1);
        setPage(result.meta?.page ?? nextPage);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    },
    [companyId, enabled, search],
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  const retry = useCallback(
    async (id: string) => {
      setRetryingId(id);
      try {
        await retrySalikException(id);
        await load(page);
      } finally {
        setRetryingId(null);
      }
    },
    [load, page],
  );

  return { items, page, totalPages, loading, error, retryingId, load, retry };
}
