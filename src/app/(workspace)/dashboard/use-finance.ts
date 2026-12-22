"use client";

import useSWR from "swr";
import { apiFetch } from "@/lib/api-client";
import type { FinanceSnapshot } from "@/lib/pilot/forecast";

/** One shared snapshot for the dashboard cards, tasks, outlook and the detail page. */
export function useFinance(org: string | undefined) {
  const { data, error, mutate } = useSWR<FinanceSnapshot>(
    org ? "/api/pilot/finance?org=" + encodeURIComponent(org) : null,
    (url: string) => apiFetch(url),
    { refreshInterval: 120000, keepPreviousData: false },
  );
  const failed = Boolean(error || (data && data.org !== org));
  return { snapshot: failed ? undefined : data, failed, reload: async () => { await mutate(); } };
}
