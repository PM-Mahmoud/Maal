// Cards under the Forecast chart (Figma page 24): AI summary banner,
// Exploration, Compare scenarios, Assets and liabilities table, FAQ and the
// illustrative disclaimer.
import { Fragment, useRef, useState } from "react";
import { PanelSection } from "@/components/maal/app/SidePanel";
import { ChevronDown, ChevronLeft, ChevronRight, Info, PenLine, Plus, Sparkles, FlaskConical, GitCompareArrows } from "lucide-react";
import { openAddAccount } from "@/components/maal/accounts/api";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import type { Projection, Row, Scenario, Suggestion } from "./api";
import { aud, signedAud } from "./format";

// ─── Summary by HelloMaal AI ─────────────────────────────────────────────────

export function SummaryBanner({ text, scenarioName, futureAge, futureNetWorth }: { text: string; scenarioName: string; futureAge: number; futureNetWorth: number }) {
  return (
    <button type="button" className="fc-summary"
      onClick={() => openAdvisorPopup({ question: `Explain my forecast (${scenarioName}). My projected net worth at ${futureAge} is ${aud(futureNetWorth)}. Summary: ${text}` })}>
      <span className="fc-summary-label"><Sparkles aria-hidden />Summary by HelloMaal AI</span>
      <span className="fc-summary-text mh-amount">{text}</span>
      <ChevronRight aria-hidden className="fc-chev" />
    </button>
  );
}

// ─── Exploration ─────────────────────────────────────────────────────────────

/** One line for each idea; the full sentence from the forecast engine stays as its tooltip. */
function shortIdea(s: Suggestion) {
  if (s.id === "expenses_10") return "Spend 10% less";
  if (s.id === "retire_later" && s.patch.retirementAge) return `Retire at ${s.patch.retirementAge}`;
  if (s.id === "concessional") return `Add ${/\$[\d,]+/.exec(s.text)?.[0] ?? "more"} a month to super before tax`;
  if (s.id === "income_growth") return "Income grows 5% a year";
  return s.text;
}

export function ExplorationCard({ suggestions, futureAge, onApply }: { suggestions: Suggestion[]; futureAge: number; onApply: (picked: Suggestion[]) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <PanelSection id="forecast.explore" title="Exploration" short="What if" icon={FlaskConical} figure={suggestions.length || undefined} privateFigure={false} open>
      <div>
        {suggestions.length === 0 ? (
          <p className="fc-fine">Add your income and expenses to see what-if ideas.</p>
        ) : (
          <ul className="fc-checks">
            {suggestions.map((s) => (
              <li key={s.id}>
                <label className="fc-check">
                  <input type="checkbox" checked={picked.includes(s.id)} onChange={() => toggle(s.id)} />
                  <span className="fc-check-text">
                    <span className="mh-amount" title={s.text}>{shortIdea(s)}</span>
                    <small data-tone={s.impact >= 0 ? "up" : "down"}><span className="mh-amount">{signedAud(s.impact)}</span> net worth at {futureAge}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="fc-btn fc-btn--secondary fc-btn--block" disabled={!picked.length}
          onClick={() => { onApply(suggestions.filter((s) => picked.includes(s.id))); setPicked([]); }}>
          Update scenario
        </button>
      </div>
    </PanelSection>
  );
}

// ─── Compare scenarios ───────────────────────────────────────────────────────

/** `age` = the scenario's own planning age, where its net worth is taken. */
export type CompareResult = { netWorth: number; success: number | null; age: number };

export function CompareCard({ scenarios, activeId, results, futureAge, onSelect, onCreate }: {
  scenarios: Scenario[]; activeId: string; results: Record<string, CompareResult | undefined>; futureAge: number;
  onSelect: (id: string) => void; onCreate: () => void;
}) {
  const many = scenarios.length > 1;
  // Scenarios can run to different ages, so then each figure says its own.
  const sameAge = scenarios.every((s) => !results[s.id] || results[s.id]!.age === futureAge);
  const ask = () => {
    const lines = scenarios.map((s) => { const r = results[s.id]; return r ? `${s.name}: ${aud(r.netWorth)} at ${r.age}${r.success != null ? `, ${r.success}% success` : ""}` : null; }).filter(Boolean);
    openAdvisorPopup({ question: `Compare my forecast scenarios. ${lines.join("; ")}.` });
  };
  return (
    <PanelSection id="forecast.compare" title="Compare scenarios" short="Scenarios" icon={GitCompareArrows} figure={scenarios.length} privateFigure={false} open>
      <div className="fc-compare-body">
        {!many ? (
          <div className="fc-compare-empty">
            <PenLine aria-hidden />
            <p>Create a new scenario to compare it with your current one.</p>
          </div>
        ) : (
          <table className="fc-ctable">
            <thead><tr><th scope="col">Title</th><th scope="col">{sameAge ? `Net worth at ${futureAge}` : "Net worth at planning age"}</th><th scope="col">Success</th></tr></thead>
            <tbody>
              {scenarios.map((s) => {
                const r = results[s.id];
                return (
                  <tr key={s.id} data-active={s.id === activeId || undefined}>
                    <th scope="row"><button type="button" className="fc-link" onClick={() => onSelect(s.id)} aria-current={s.id === activeId || undefined}>{s.name}</button></th>
                    <td className="fc-num mh-amount">{r ? aud(r.netWorth) : "…"}{r && !sameAge && <small className="fc-cage">at {r.age}</small>}</td>
                    <td className="fc-num">{r?.success != null ? `${r.success}%` : "…"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="fc-compare-foot">
          {many && <button type="button" className="fc-btn fc-btn--secondary" onClick={ask}><Sparkles aria-hidden />Ask HelloMaal AI</button>}
          <button type="button" className="fc-btn fc-btn--secondary" onClick={onCreate} disabled={scenarios.length >= 10}><Plus aria-hidden />New scenario</button>
        </div>
      </div>
    </PanelSection>
  );
}

// ─── Assets and liabilities table ────────────────────────────────────────────

const DEBT_ROWS: { key: keyof Row["liabilities"]; label: string }[] = [
  { key: "mortgage", label: "Mortgages" }, { key: "loans", label: "Loans" }, { key: "creditCards", label: "Credit cards" },
  { key: "hecs", label: "HECS-HELP" }, { key: "other", label: "Other" },
];

export function ForecastTable({ projection, onInfo }: { projection: Projection; onInfo: () => void }) {
  const [open, setOpen] = useState({ assets: true, liabilities: true, super: false });
  const rows = projection.rows;
  const head = (r: Row) => (r.t === 0 ? "Today" : `Age ${r.age}`);
  const cell = (v: number, i: number) => <td key={i} className="fc-num mh-amount" data-neg={v < 0 || undefined} data-extra={i > 1 || undefined}>{aud(v)}</td>;
  // Only super up to the transfer balance cap moves into the retirement phase;
  // the engine reports that part, and the rest stays in accumulation.
  const pensionOf = (r: Row) => (r.phase === "retired" ? Math.min(r.assets.super, Math.max(0, r.superRetirementPhase ?? 0)) : 0);
  const hasSuperPension = rows.some((r) => pensionOf(r) > 0);
  return (
    <section className="mh-card fc-card" aria-labelledby="fc-table">
      <div className="fc-card-head">
        <h2 id="fc-table" className="mh-card-label m-0 font-normal">Assets and liabilities forecast</h2>
        <div className="fc-card-actions">
          <button type="button" className="fc-iconbtn" aria-label="About this table" onClick={onInfo}><Info aria-hidden /></button>
          <button type="button" className="fc-iconbtn" aria-label="Add an account" onClick={() => openAddAccount()}><Plus aria-hidden /></button>
          <button type="button" className="fc-iconbtn" aria-label="Ask HelloMaal AI about this table"
            onClick={() => openAdvisorPopup({ question: `Explain my projected assets and liabilities. Net worth today ${aud(rows[0].netWorth)}, at ${rows.at(-1)!.age} ${aud(rows.at(-1)!.netWorth)}.` })}>
            <Sparkles aria-hidden />
          </button>
        </div>
      </div>
      <div className="fc-table-wrap" tabIndex={0} aria-label="Assets and liabilities by age (scrolls sideways)">
        <table className="fc-table">
          <thead>
            <tr><th scope="col">Type</th>{rows.map((r, i) => <th key={r.t} scope="col" data-extra={i > 1 || undefined}>{head(r)}</th>)}</tr>
          </thead>
          <tbody>
            <GroupRow label="Assets" open={open.assets} onToggle={() => setOpen((o) => ({ ...o, assets: !o.assets }))} values={rows.map((r) => r.assetsTotal)} />
            {open.assets && (
              <>
                <tr className="fc-sub"><th scope="row">Cash</th>{rows.map((r, i) => cell(r.assets.cash, i))}</tr>
                <tr className="fc-sub"><th scope="row">Investments</th>{rows.map((r, i) => cell(r.assets.investments, i))}</tr>
                <tr className="fc-sub">
                  <th scope="row">
                    <button type="button" className="fc-group-btn" aria-expanded={open.super} onClick={() => setOpen((o) => ({ ...o, super: !o.super }))}>
                      Super<ChevronDown aria-hidden data-open={open.super || undefined} />
                    </button>
                  </th>
                  {rows.map((r, i) => cell(r.assets.super, i))}
                </tr>
                {open.super && (
                  <>
                    <tr className="fc-sub2"><th scope="row">Accumulation</th>{rows.map((r, i) => cell(r.assets.super - pensionOf(r), i))}</tr>
                    {hasSuperPension && <tr className="fc-sub2"><th scope="row">Pension</th>{rows.map((r, i) => cell(pensionOf(r), i))}</tr>}
                  </>
                )}
                <tr className="fc-sub"><th scope="row">Property</th>{rows.map((r, i) => cell(r.assets.property, i))}</tr>
                <tr className="fc-sub"><th scope="row">Other</th>{rows.map((r, i) => cell(r.assets.other, i))}</tr>
              </>
            )}
            <GroupRow label="Liabilities" open={open.liabilities} onToggle={() => setOpen((o) => ({ ...o, liabilities: !o.liabilities }))} values={rows.map((r) => r.liabilitiesTotal)} />
            {open.liabilities && DEBT_ROWS.filter((d) => rows.some((r) => r.liabilities[d.key] > 0)).map((a) => (
              <tr key={a.key} className="fc-sub"><th scope="row">{a.label}</th>{rows.map((r, i) => cell(r.liabilities[a.key], i))}</tr>
            ))}
            <tr className="fc-total"><th scope="row">Net worth</th>{rows.map((r, i) => <Fragment key={r.t}>{cell(r.netWorth, i)}</Fragment>)}</tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function GroupRow({ label, open, onToggle, values }: { label: string; open: boolean; onToggle: () => void; values: number[] }) {
  return (
    <tr className="fc-group">
      <th scope="row">
        <button type="button" onClick={onToggle} aria-expanded={open} className="fc-group-btn">
          <ChevronDown aria-hidden data-open={open || undefined} />{label}
        </button>
      </th>
      {values.map((v, i) => <td key={i} className="fc-num mh-amount" data-neg={v < 0 || undefined} data-extra={i > 1 || undefined}>{aud(v)}</td>)}
    </tr>
  );
}

// ─── FAQ ─────────────────────────────────────────────────────────────────────

const FAQS = [
  { q: "A guide to the forecast", a: "The forecast starts from your linked and manual accounts, then steps forward one year at a time: income after tax, your spending, super contributions, investment growth, your events and, from age 67, any Age Pension you'd qualify for. Change anything with Add events or customise." },
  { q: "How market scenarios work", a: "Markets don't return the same amount every year. The success % runs your plan through 500 market scenarios with different yearly returns and counts how often your savings last to your planning age and meet any net worth target." },
  { q: "Is the forecast AI-generated?", a: "No. Every number comes from HelloMaal's forecast calculator using published Australian rules. HelloMaal built it; speaking with a financial planner is coming soon. HelloMaal AI can explain your forecast using the calculator's numbers." },
  { q: "What assumptions does it use?", a: "Long-run returns of 3% for cash, 7% for investments and super and 4.5% for property, 2.5% inflation, current income tax (including the $1,000 standard deduction from 2026-27), Medicare, HECS-HELP, super and Age Pension rules (including the Work Bonus), and stamp duty from current state rates. Once you retire, at least the age-based minimum is drawn from super each year, and only up to the transfer balance cap moves into the tax-free retirement phase. Open the (i) above the chart for the full methodology." },
];

export function FaqRow() {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const scroll = (d: number) => ref.current?.scrollBy({ left: d * 300, behavior: "smooth" });
  return (
    <section className="mh-card fc-card" aria-labelledby="fc-faq">
      <div className="fc-card-head">
        <h2 id="fc-faq" className="mh-card-label m-0 font-normal">FAQ</h2>
        <div className="fc-card-actions">
          <button type="button" className="fc-iconbtn" aria-label="Previous questions" onClick={() => scroll(-1)}><ChevronLeft aria-hidden /></button>
          <button type="button" className="fc-iconbtn" aria-label="More questions" onClick={() => scroll(1)}><ChevronRight aria-hidden /></button>
        </div>
      </div>
      <div className="fc-faq" ref={ref}>
        {FAQS.map((f, i) => (
          <article key={f.q} className="fc-faq-card">
            <h3>{f.q}</h3>
            {open === i && <p>{f.a}</p>}
            <button type="button" className="fc-link" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
              {open === i ? "Show less" : "Read more"}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

// ─── Disclaimer ──────────────────────────────────────────────────────────────

export function IllustrativeDisclaimer() {
  return (
    <div className="fc-disclaimer">
      <p>The HelloMaal forecast is hypothetical and based on your accounts and the details you enter. Results are not guaranteed and should not be read as a prediction of future results. It is general information for education only and does not consider your objectives, financial situation or needs.</p>
      <p>Projections assume long-run returns, inflation within the Reserve Bank's target band and current tax, super, stamp duty and Age Pension rules, all of which change over time. Market scenarios don't reflect every possible outcome, and past returns don't guarantee future returns. Stamp duty, capital gains tax and employee share tax are estimates. Returns on investments outside super are treated as after tax, so your actual result could be lower. Lenders mortgage insurance and fees are not included.</p>
      <p>Check the rules that apply to you with the ATO, Services Australia or your state revenue office before acting.</p>
    </div>
  );
}
