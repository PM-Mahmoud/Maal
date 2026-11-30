import { Link } from "@tanstack/react-router";
import { EstateLanding } from "./EstateLanding";
import { CommunityTab, DocumentsTab, OverviewTab, SummaryTab } from "./tabs";
import { LegalFooter, useEstate } from "./shared";
import { ESTATE_PATH } from "./api";
import "../nav/nav.css";
import "./estate.css";

export type EstateTab = "overview" | "summary" | "community" | "documents";
export const ESTATE_TABS: { key: EstateTab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "summary", label: "Summary" },
  { key: "community", label: "Community" },
  { key: "documents", label: "Documents" },
];

/** HEL-160: /app/services/estate-planning — landing before a plan exists, tabs after. */
export function EstatePage({ tab }: { tab: EstateTab }) {
  const q = useEstate();
  const state = q.data;
  const active = !!state?.plan;

  return (
    <div className="es-root">
      <header className={`mn-tabs${active ? "" : " es-head-plain"}`}>
        <h1 className="mn-tabs-title es-head-title">Estate planning</h1>
        {active && (
          <nav className="mn-tabs-row" aria-label="Estate planning sections">
            {ESTATE_TABS.map((t) => (
              <Link key={t.key} to={ESTATE_PATH} search={{ tab: t.key }} className="mn-tab" data-active={tab === t.key} aria-current={tab === t.key ? "page" : undefined}>
                {t.label}
              </Link>
            ))}
          </nav>
        )}
      </header>
      <div className="es-body">
        {q.isLoading && <div className="es-generating" role="status"><span className="es-spin" aria-hidden /><p className="es-small es-muted">Loading your estate plan…</p></div>}
        {q.isError && (
          <div className="es-card"><div className="es-card-body">
            <p className="es-p">We couldn't load your estate plan.</p>
            <div className="es-actions"><button type="button" className="es-btn" onClick={() => q.refetch()}>Try again</button></div>
          </div></div>
        )}
        {state && !state.plan && <EstateLanding state={state} />}
        {state && state.plan && (
          <>
            {tab === "overview" && <OverviewTab state={state} />}
            {tab === "summary" && <SummaryTab state={state} />}
            {tab === "community" && <CommunityTab state={state} />}
            {tab === "documents" && <DocumentsTab state={state} />}
            <LegalFooter />
          </>
        )}
        {q.isError && <LegalFooter />}
      </div>
    </div>
  );
}
