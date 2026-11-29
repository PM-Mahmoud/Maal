import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addToWatchlist, getWatchlist, mwKeys, removeFromWatchlist, type WatchlistResponse } from "./api";

/** Watchlist data plus an optimistic star toggle shared by the rail, drawer and holding page. */
export function useWatchlist() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: mwKeys.watchlist, queryFn: getWatchlist, staleTime: 60 * 1000 });
  const [error, setError] = useState<string | null>(null);

  const m = useMutation({
    mutationFn: async ({ symbol, on, name }: { symbol: string; on: boolean; name?: string }) => {
      if (on) await addToWatchlist(symbol, name);
      else await removeFromWatchlist(symbol);
    },
    onMutate: async ({ symbol, on }) => {
      setError(null);
      await qc.cancelQueries({ queryKey: mwKeys.watchlist });
      const prev = qc.getQueryData<WatchlistResponse>(mwKeys.watchlist);
      if (prev) {
        const all = [...prev.items, ...prev.suggestions];
        const hit = all.find((r) => r.symbol === symbol);
        const items = on
          ? (hit && !prev.items.some((r) => r.symbol === symbol) ? [...prev.items, { ...hit, starred: true }] : prev.items)
          : prev.items.filter((r) => r.symbol !== symbol);
        const suggestions = prev.suggestions.map((r) => (r.symbol === symbol ? { ...r, starred: on } : r))
          .filter((r) => !on || r.symbol !== symbol);
        if (!on && hit && !suggestions.some((r) => r.symbol === symbol)) suggestions.push({ ...hit, starred: false });
        qc.setQueryData<WatchlistResponse>(mwKeys.watchlist, { items, suggestions });
      }
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(mwKeys.watchlist, ctx.prev);
      setError((e as Error).message);
    },
    onSettled: (_d, _e, v) => {
      void qc.invalidateQueries({ queryKey: mwKeys.watchlist });
      void qc.invalidateQueries({ queryKey: mwKeys.holding(v.symbol) });
    },
  });

  const starred = new Set((q.data?.items || []).map((r) => r.symbol));
  return {
    ...q,
    error,
    starred,
    pending: m.isPending ? m.variables?.symbol : undefined,
    toggle: (symbol: string, name?: string) => m.mutate({ symbol, on: !starred.has(symbol), name }),
    set: (symbol: string, on: boolean, name?: string) => m.mutate({ symbol, on, name }),
  };
}
