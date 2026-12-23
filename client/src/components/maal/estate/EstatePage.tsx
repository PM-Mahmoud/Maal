import { useEffect, useState } from "react";
import { PageHeader } from "@/components/maal/page/PageHeader";
import { getWill, type SavedWill } from "./api";
import { EstateOverview } from "./Overview";
import { EstateDashboard, DASH_TABS, type DashTab } from "./Dashboard";
import "./estate.css";

export { DASH_TABS, type DashTab };

/** Shared Beta note above the app disclaimer (the shell renders that). */
export function EstateFoot() {
  return (
    <p className="ep-fine ep-foot">
      Estate planning is in Beta. It’s general information only and doesn’t consider your objectives, financial situation or needs.
      HelloMaal isn’t a law firm and doesn’t give legal advice. Wills laws differ by state and territory. Speak with a lawyer about your
      situation, and a qualified scholar about an Islamic will.
    </p>
  );
}

/**
 * Services → Estate planning. No will (or a draft): the overview with plans.
 * Once the will is created: the dashboard (Overview, Summary, People, Documents).
 */
export function EstatePage({ tab }: { tab: DashTab }) {
  const [will, setWill] = useState<SavedWill | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    getWill().then((r) => { if (live) setWill(r.will); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [attempt]);
  const made = will && will.status !== "draft";
  return (
    <div className="mp ep">
      <PageHeader title="Estate planning" />
      <div className="mp-body ep-body">
        <h1 className="ep-page-title">Estate planning</h1>
        <p className="mp-lede">{made ? "Your will, your documents and the people in them, in one place." : "Write your will, choose who looks after your family, and keep your documents in one place."}</p>
        {error ? (
          <section className="mp-card ep-card" role="alert">
            <h2 className="ep-h3">We couldn’t load your will</h2>
            <p className="ep-text" style={{ marginTop: 8 }}>{error}</p>
            <button type="button" className="ep-btn ep-btn--secondary" style={{ marginTop: 16 }} onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </section>
        ) : will === undefined ? (
          <div className="mp-card ep-skel" role="status" aria-busy="true" aria-label="Loading your will" />
        ) : made ? (
          <EstateDashboard will={will} tab={tab} onChange={setWill} />
        ) : (
          <EstateOverview draft={will} />
        )}
        <EstateFoot />
      </div>
    </div>
  );
}
