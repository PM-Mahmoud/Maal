import { Fragment, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, PenLine, Sparkles } from "lucide-react";
import { UsageLimitPrompt } from "@/components/maal/UsageLimitPrompt";
import { UsageLimitError } from "@/lib/usage-limit.mjs";
import { aiSummary, type ForecastEvent, type ForecastSettings, type Projection, type Row, type Scenario, type Suggestion } from "./api";
import { aud, signedAud } from "./format";

// ─── Summary ─────────────────────────────────────────────────────────────────

export function SummaryCard({ text, settings, events }: { text: string; settings: ForecastSettings; events: ForecastEvent[] }) {
  const [ai, setAi] = useState<{ text: string; source: string } | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "limited" | "error">("idle");
  const [limit, setLimit] = useState("");
  const key = JSON.stringify([settings, events]);
  const [forKey, setForKey] = useState(key);
  if (forKey !== key) { setForKey(key); setAi(null); setState("idle"); }

  async function reword() {
    setState("loading");
    try {
      setAi(await aiSummary(settings, events));
      setState("idle");
    } catch (e) {
      if (e instanceof UsageLimitError) { setLimit(e.message); setState("limited"); }
      else setState("error");
    }
  }

  return (
    <section className="fc-summary" aria-labelledby="fc-summary-label">
      <div className="fc-summary-head">
        <h3 id="fc-summary-label" className="fc-label"><Sparkles aria-hidden className="fc-spark" />Summary</h3>
        <button type="button" className="fc-text-btn" onClick={reword} disabled={state === "loading"}>
          {state === "loading" ? "Wording…" : ai?.source === "ai" ? "Reword again" : "Reword with Maal AI"}
        </button>
      </div>
      <p className="fc-summary-text">{ai?.text || text}</p>
      {ai?.source === "ai" && <p className="fc-fine">Worded by Maal AI from your forecast’s own numbers.</p>}
      {state === "limited" && <UsageLimitPrompt message={limit} />}
      {state === "error" && <p className="fc-fine" role="alert">Couldn’t reword the summary just now. The summary above is from your forecast.</p>}
    </section>
  );
}

// ─── Exploration ─────────────────────────────────────────────────────────────

export function ExplorationCard({ suggestions, futureAge, onApply }: { suggestions: Suggestion[]; futureAge: number; onApply: (picked: Suggestion[]) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <section className="mh-card fc-explore">
      <div className="mh-card-head"><h2 className="mh-card-label m-0 font-normal">Exploration</h2></div>
      <div className="mh-card-body">
        <p className="fc-card-lead">See how your forecast could change with a few what-ifs</p>
        {suggestions.length === 0 ? (
          <p className="mh-muted mh-small">Add your income and expenses to see what-if ideas.</p>
        ) : (
          <ul className="fc-checks">
            {suggestions.map((s) => (
              <li key={s.id}>
                <label className="fc-check">
                  <input type="checkbox" checked={picked.includes(s.id)} onChange={() => toggle(s.id)} />
                  <span>
                    {s.text}
                    <small data-tone={s.impact >= 0 ? "up" : "down"}><span className="mh-amount">{signedAud(s.impact)}</span> net worth at {futureAge}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="mh-btn-outline fc-wide" disabled={!picked.length}
          onClick={() => { onApply(suggestions.filter((s) => picked.includes(s.id))); setPicked([]); }}>
          Update scenario
        </button>
      </div>
    </section>
  );
}

// ─── Compare scenarios ───────────────────────────────────────────────────────

export function CompareCard({ scenarios, activeId, results, futureAge, onSelect, onCreate, creating }: {
  scenarios: Scenario[]; activeId: string; results: Record<string, number | undefined>; futureAge: number;
  onSelect: (id: string) => void; onCreate: () => void; creating: boolean;
}) {
  const others = scenarios.filter((s) => s.id !== activeId);
  return (
    <section className="mh-card fc-compare">
      <div className="mh-card-head"><h2 className="mh-card-label m-0 font-normal">Compare scenarios</h2></div>
      <div className="mh-card-body fc-compare-body">
        {others.length === 0 ? (
          <div className="fc-compare-empty">
            <PenLine aria-hidden />
            <p>Create a new scenario to compare it with your current one.</p>
          </div>
        ) : (
          <ul className="fc-compare-list">
            {scenarios.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => onSelect(s.id)} data-active={s.id === activeId}>
                  <span>{s.name}{s.id === activeId && <em> · viewing</em>}</span>
                  <span className="fc-num mh-amount">{results[s.id] == null ? "…" : aud(results[s.id] as number)}</span>
                </button>
              </li>
            ))}
            <li className="fc-fine">Net worth at {futureAge}, today’s dollars.</li>
          </ul>
        )}
        <button type="button" className="mh-btn-outline fc-wide" onClick={onCreate} disabled={creating || scenarios.length >= 10}>
          {creating ? "Creating…" : "Create new scenario"}
        </button>
      </div>
    </section>
  );
}

// ─── Assets and liabilities table ────────────────────────────────────────────

const ASSET_ROWS: { key: keyof Row["assets"]; label: string }[] = [
  { key: "cash", label: "Cash" }, { key: "investments", label: "Investments" }, { key: "super", label: "Super" },
  { key: "property", label: "Property" }, { key: "other", label: "Other" },
];
const DEBT_ROWS: { key: keyof Row["liabilities"]; label: string }[] = [
  { key: "mortgage", label: "Mortgages" }, { key: "loans", label: "Loans" }, { key: "creditCards", label: "Credit cards" },
  { key: "hecs", label: "HECS-HELP" }, { key: "other", label: "Other" },
];

export function ForecastTable({ projection }: { projection: Projection }) {
  const [open, setOpen] = useState({ assets: true, liabilities: true });
  const rows = projection.rows;
  const head = (r: Row) => (r.t === 0 ? "Today" : `Age ${r.age}`);
  const cell = (v: number) => <td className="fc-num mh-amount" data-neg={v < 0 || undefined}>{aud(v)}</td>;
  return (
    <section className="mh-card">
      <div className="mh-card-head">
        <h2 className="mh-card-label m-0 font-normal">Assets and liabilities forecast</h2>
        <span className="mh-card-actions fc-fine">Today’s dollars</span>
      </div>
      <div className="fc-table-wrap" tabIndex={0} aria-label="Assets and liabilities by age (scrolls sideways)">
        <table className="fc-table">
          <thead>
            <tr><th scope="col">Type</th>{rows.map((r) => <th key={r.t} scope="col">{head(r)}</th>)}</tr>
          </thead>
          <tbody>
            <GroupRow label="Assets" open={open.assets} onToggle={() => setOpen((o) => ({ ...o, assets: !o.assets }))} values={rows.map((r) => r.assetsTotal)} />
            {open.assets && ASSET_ROWS.map((a) => (
              <tr key={a.key} className="fc-sub"><th scope="row">{a.label}</th>{rows.map((r) => <Fragment key={r.t}>{cell(r.assets[a.key])}</Fragment>)}</tr>
            ))}
            <GroupRow label="Liabilities" open={open.liabilities} onToggle={() => setOpen((o) => ({ ...o, liabilities: !o.liabilities }))} values={rows.map((r) => r.liabilitiesTotal)} />
            {open.liabilities && DEBT_ROWS.map((a) => (
              <tr key={a.key} className="fc-sub"><th scope="row">{a.label}</th>{rows.map((r) => <Fragment key={r.t}>{cell(r.liabilities[a.key])}</Fragment>)}</tr>
            ))}
            <tr className="fc-total"><th scope="row">Net worth</th>{rows.map((r) => <Fragment key={r.t}>{cell(r.netWorth)}</Fragment>)}</tr>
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
      {values.map((v, i) => <td key={i} className="fc-num mh-amount" data-neg={v < 0 || undefined}>{aud(v)}</td>)}
    </tr>
  );
}

// ─── FAQ ─────────────────────────────────────────────────────────────────────

const FAQS = [
  { q: "How does the forecast work?", a: "Maal starts from your current balances, then steps forward one year at a time: income after tax, Medicare and HELP repayments, your spending, super contributions at the Super Guarantee rate, investment growth and, from age 67, any Age Pension you would qualify for under the assets and income tests. All figures are in today’s dollars." },
  { q: "What are simulated markets?", a: "Markets don’t return the same amount every year. The success % runs your plan through 500 simulated sequences of returns (a Monte Carlo simulation) and counts how often your savings last to your planning age and meet any legacy you set." },
  { q: "Is the forecast AI-generated?", a: "No. Every number comes from Maal’s forecast calculator using published Australian rules. You can ask Maal AI to reword the summary, and it may only use the numbers the calculator produced." },
  { q: "Which Australian rules are included?", a: "Income tax and Medicare, HELP repayments, the Super Guarantee and concessional cap, super preservation age, the Age Pension assets and income tests with deeming, and ASFA retirement standards for lifestyle. The $1,000 standard deduction applies from 2026-27, the Work Bonus ($300 a fortnight) is applied to work income in the Age Pension income test, and once you retire at least the age-based minimum is drawn from super each year. Only up to the transfer balance cap moves into the tax-free retirement phase. Stamp duty and LMI are not modelled." },
  { q: "Is this financial advice?", a: "No. The forecast is an illustration for education. It doesn’t consider your full circumstances, and actual results will differ. Consider speaking with a licensed financial adviser before making decisions." },
];

export function FaqRow() {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const scroll = (d: number) => ref.current?.scrollBy({ left: d * 300, behavior: "smooth" });
  return (
    <section className="mh-card">
      <div className="mh-card-head">
        <h2 className="mh-card-label m-0 font-normal">FAQ</h2>
        <div className="mh-card-actions">
          <button type="button" className="mh-dots" aria-label="Previous questions" onClick={() => scroll(-1)}><ChevronLeft aria-hidden className="size-4" /></button>
          <button type="button" className="mh-dots" aria-label="More questions" onClick={() => scroll(1)}><ChevronRight aria-hidden className="size-4" /></button>
        </div>
      </div>
      <div className="fc-faq" ref={ref}>
        {FAQS.map((f, i) => (
          <article key={f.q} className="fc-faq-card">
            <h3>{f.q}</h3>
            {open === i ? <p>{f.a}</p> : null}
            <button type="button" className="fc-text-btn" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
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
      <p>The Maal forecast is hypothetical and based on the information you and your linked accounts provide. Results are not guaranteed and should not be read as a prediction of future results. It is general information for education only and does not consider your objectives, financial situation or needs.</p>
      <p>All projections are illustrative and shown in today’s dollars. They assume long-run returns, inflation within the Reserve Bank’s target band and current tax, super and Age Pension rules, all of which change over time. Simulated markets do not reflect every possible outcome, and past returns do not guarantee future returns.</p>
      <p>Maal does not estimate stamp duty, lenders mortgage insurance, fees or the tax on investment earnings outside super. Check the rules that apply to you with the ATO, Services Australia or your state revenue office, and consider advice from a licensed financial adviser before acting.</p>
    </div>
  );
}
