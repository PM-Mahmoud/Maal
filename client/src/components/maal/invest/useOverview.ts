import { useCallback, useEffect, useState } from "react";
import { fetchOverview, PREF_LIVE, readPref, writePref, type Overview, type Range } from "./api";

/** Overview data with range + live-estimate state (live persisted per viewer). */
export function useOverview() {
  const [range, setRange] = useState<Range>("1M");
  const [live, setLiveState] = useState(() => readPref(PREF_LIVE, false));
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(false);
    fetchOverview(range, live, ctrl.signal)
      .then((d) => { setData(d); setLoading(false); })
      .catch((e) => { if (e.name !== "AbortError") { setError(true); setLoading(false); } });
    return () => ctrl.abort();
  }, [range, live, tick]);

  const setLive = useCallback((v: boolean) => { setLiveState(v); writePref(PREF_LIVE, v); }, []);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, range, setRange, live, setLive, reload };
}
