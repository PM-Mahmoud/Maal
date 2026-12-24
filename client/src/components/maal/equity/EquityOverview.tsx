import { useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronDown, X } from "lucide-react";
import type { Company } from "./api";
import { Tip } from "./AddEquityDialog";
import { COST_STYLE, TAX_STYLE, aud, audCents, n, plural, sharePrice } from "./format";
import { VestingChart } from "./VestingChart";

export function CompanySelect({ companies, value, onChange }: { companies: Company[]; value: string; onChange: (id: string) => void }) {
  return (
    <label className="eq-field eq-field--select eq-company-select">
      <span className="eq-field-label">Company</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <ChevronDown aria-hidden />
    </label>
  );
}

export function PriceFacts({ company, withEmployment }: { company: Company; withEmployment?: boolean }) {
  return (
    <dl className="eq-facts">
      <div><dt>Latest share price:</dt><dd>{sharePrice(company.latest_share_price)}
        <Tip text="The most recent price per share. HelloMaal uses it to value your grants." /></dd></div>
      <div><dt>Market value:</dt><dd>{sharePrice(company.market_value)}
        <Tip text="Market value per share, used to estimate the taxable discount on your grants." /></dd></div>
      {withEmployment && (
        <div><dt>Employment status:</dt><dd>{company.employment_status === "left" ? "No longer employed" : "Employed"}
          <Tip text="Leaving a company can change what happens to unvested units and how long you have to exercise options." /></dd></div>
      )}
    </dl>
  );
}

/** Overview tab (HEL-153): value, vesting chart, how it's calculated, cost of exercising options. */
export function EquityOverview({ companies, company, onSelect, asOf }: { companies: Company[]; company: Company; onSelect: (id: string) => void; asOf: string }) {
  const s = company.summary;
  const [explain, setExplain] = useState(false);
  return (
    <div className="mh-grid eq-grid">
      <div className="mh-col">
        <section className="mh-card" aria-label={`${company.name} equity value`}>
          <div className="eq-card-top">
            <CompanySelect companies={companies} value={company.id} onChange={onSelect} />
            <h2 className="eq-company-name">{company.name}</h2>
            <PriceFacts company={company} />
          </div>
          <div className="eq-values">
            <div className="eq-value-main">
              <p className="eq-value-label">Estimated net grant value <Tip text="What all your grants would be worth at the latest share price, less the exercise price of options. Before tax." /></p>
              <p className="eq-value mh-amount">{aud(s.netGrantValue)}</p>
              <p className="eq-value-sub mh-amount">{plural(s.totalUnits, "unit")}</p>
            </div>
            <div>
              <p className="eq-value-label">Vested</p>
              <p className="eq-value eq-value--sm mh-amount">{aud(s.vestedValue)}</p>
              <p className="eq-value-sub mh-amount">{plural(s.vestedUnits, "unit")}</p>
            </div>
            <div>
              <p className="eq-value-label">Unvested</p>
              <p className="eq-value eq-value--sm mh-amount">{aud(s.unvestedValue)}</p>
              <p className="eq-value-sub mh-amount">{plural(s.unvestedUnits, "unit")}</p>
            </div>
          </div>
        </section>
        <section className="mh-card" aria-labelledby="eq-vesting">
          <div className="mh-card-head"><h2 className="mh-card-label m-0 font-normal" id="eq-vesting">Vesting schedule</h2></div>
          <div className="mh-card-body"><VestingChart points={company.schedule} todayMonth={asOf.slice(0, 7)} /></div>
        </section>
      </div>
      <aside className="mh-col" aria-label="How it's calculated and exercising options">
        <section className="mh-card" aria-labelledby="eq-how">
          <div className="mh-card-head"><h2 className="mh-card-label m-0 font-normal" id="eq-how">How it's calculated</h2></div>
          <div className="mh-card-body">
            <p className="eq-side-text">Learn how HelloMaal values your grants and estimates the cost and tax of exercising.</p>
            <button type="button" className="mh-btn-outline eq-btn-block" onClick={() => setExplain(true)}>Learn about your equity</button>
          </div>
        </section>
        <ExerciseCard company={company} />
      </aside>
      {explain && <HowItsCalculated onClose={() => setExplain(false)} />}
    </div>
  );
}

function ExerciseCard({ company }: { company: Company }) {
  const e = company.exercise;
  const total = e.cost + e.tax;
  const r = 62; const c = 2 * Math.PI * r;
  const costLen = total > 0 ? (e.cost / total) * c : 0;
  const taxLen = total > 0 ? (e.tax / total) * c : 0;
  const hasOptions = company.grants.some((g) => g.grant_type === "option" || g.grant_type === "right");
  return (
    <section className="mh-card" aria-labelledby="eq-exercise">
      <div className="mh-card-head"><h2 className="mh-card-label m-0 font-normal" id="eq-exercise">Exercising options</h2></div>
      <div className="mh-card-body">
        <div className="eq-ring">
          <svg viewBox="0 0 160 160" aria-hidden>
            <circle cx="80" cy="80" r={r} className="eq-ring-track" />
            {costLen > 0 && <circle cx="80" cy="80" r={r} className="eq-ring-seg" style={COST_STYLE} strokeDasharray={`${costLen} ${c}`} transform="rotate(-90 80 80)" />}
            {taxLen > 0 && <circle cx="80" cy="80" r={r} className="eq-ring-seg" style={TAX_STYLE} strokeDasharray={`${taxLen} ${c}`} strokeDashoffset={-costLen} transform="rotate(-90 80 80)" />}
          </svg>
          <div className="eq-ring-centre"><span className="eq-ring-value mh-amount">{aud(total)}</span><span className="eq-ring-label">Total exercise cost</span></div>
        </div>
        <ul className="eq-ring-legend">
          <li><span className="eq-swatch eq-swatch--dot" style={COST_STYLE} aria-hidden />Cost of exercise<span className="mh-amount">{aud(e.cost)}</span></li>
          <li><span className="eq-swatch eq-swatch--dot" style={TAX_STYLE} aria-hidden />Tax from exercise (estimate)
            <Tip text="An education-only estimate of the extra income tax, Medicare levy and HELP repayment if the discount on your vested, tax-deferred units were taxed this year, using the income in your profile." />
            <span className="mh-amount">{aud(e.tax)}</span></li>
        </ul>
        <div className="eq-ring-total">
          <p>Total from exercising <span className="mh-amount">{plural(e.units, "vested unit")}</span></p>
          <p className="eq-ring-total-value mh-amount">{audCents(total)}</p>
        </div>
        {hasOptions && n(e.incomeUsed) <= 0 && e.tax > 0 && (
          <p className="eq-hint">Add your annual income in your profile for a closer tax estimate.</p>
        )}
      </div>
    </section>
  );
}

function HowItsCalculated({ onClose }: { onClose: () => void }) {
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="eq-scrim" />
        <DialogPrimitive.Content className="mh-shell eq-dialog" aria-describedby={undefined}>
          <header className="eq-dialog-head">
            <DialogPrimitive.Title className="eq-eyebrow">How it's calculated</DialogPrimitive.Title>
            <DialogPrimitive.Close className="eq-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </header>
          <div className="eq-form-body eq-explain">
            <h3>Grant value</h3>
            <p>Each grant is valued at the latest share price you entered. Options are worth the share price less the exercise price (never below $0) until you exercise them. Rights and shares are worth the full share price. Figures are before tax.</p>
            <h3>Vesting</h3>
            <p>With no schedule, a grant counts as fully vested on its grant date. With a schedule, nothing vests before the cliff. After that, units vest each period in proportion to the time served, rounded down to whole units, with the rest on the final date.</p>
            <h3>Cost of exercise</h3>
            <p>The exercise price multiplied by your vested options that you haven't exercised yet.</p>
            <h3>Tax from exercise</h3>
            <p>Under Australia's employee share scheme rules, the discount on tax-deferred options and rights (market value less exercise price) is generally taxed as income at the deferred taxing point. That is usually when the units have vested, been exercised where needed, and can be sold, and at the latest 15 years after the grant. HelloMaal adds the discount on your vested units to the income in your profile and shows the extra income tax, Medicare levy and HELP repayment.</p>
            <p>Grants taxed upfront were taxed in the year you received them. Grants under the startup concession are generally not taxed until you sell, when capital gains tax applies (with the CGT discount if held long enough).</p>
            <h3>Net worth</h3>
            <p>Only the vested value of grants you choose to show (the eye icon on the Portfolio tab) counts in your net worth. Unvested units never count.</p>
            <p className="eq-hint">These are educational estimates, not tax advice. Your actual tax depends on your plan rules and full circumstances. Check the ATO's guidance on employee share schemes or speak with a registered tax agent.</p>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
