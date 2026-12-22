// Services → Income fund (Figma page "30 Services · Income fund", 421:30,
// signed off 9 Dec 2026). HelloMaal shows a partner's income fund and links
// out to apply; it never holds money. The partner is named inside the app
// only, in the fine print and the leaving modal, never on public pages.
//
// Views: "Not invested" (421:132, everyone today) and "Your holding" (421:31),
// which turns on once the partner's monthly holdings feed exists (the API
// returns holding: null until then, so "See your holding here" stays Soon).
// Leaving HelloMaal modal (423:870) before every link out.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import {
  ArrowUpRight, Banknote, CalendarDays, ChartLine, Check, Clock, HandCoins, Info, TrendingUp,
} from "lucide-react";
import {
  FACTS_AS_AT, FUND_FACTS, MONTH_STEPS, chartScale, longDate, monthName, monthStep, shortDate, shortMonth, stepDates,
  summariseHolding, sydneyDate, type HoldingSummary,
} from "../../../../../shared/income-fund.mjs";
import { getIncomeFund, type IncomeFundData } from "./api";
import { Badge, CardHead, Faq, Rows, ServicePage, Steps, SvDialog, Tile } from "./parts";

const PARTNER = "Wholesum";

const money = (n: number, dp = 2) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-AU", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${money(Math.abs(n))}`;
const pct = (n: number | null) => (n === null ? "—" : `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}% p.a.`);
const Amount = ({ children }: { children: ReactNode }) => <span className="mh-amount">{children}</span>;

const FUND_LEGAL =
  `The ${PARTNER} Responsible Fund is invested in through Primary Investment Board – Class W (ARSN 618 038 323), issued by Primary Securities Ltd (AFSL 224107). ` +
  "Invest Wholesum Pty Ltd (ABN 17 666 905 728) is the investment manager and a corporate authorised representative (No. 1307369) of Non Correlated Advisors Pty Ltd (AFSL 430126). " +
  `Read the PDS and TMD before you decide. It isn’t a bank deposit and your capital is at risk. HelloMaal may receive a referral fee from ${PARTNER} if you invest. It doesn’t change what you pay.`;

const FAQS = [
  { q: "Who runs the fund?", a: "An outside fund manager runs it and a separate licensed company issues it. Both are named at the bottom of this page. HelloMaal shows you the details and links you to their site. We never hold your money." },
  { q: "Does HelloMaal get paid?", a: "HelloMaal may receive a referral fee from the fund manager if you invest. It doesn’t change what you pay, and it doesn’t change the fund’s fees." },
  { q: "How do I get my money out?", a: `Ask the fund manager to withdraw. It takes ${FUND_FACTS.noticeDays} days’ notice, a ${FUND_FACTS.earlyFeePct}% fee applies in the first ${FUND_FACTS.earlyFeeMonths} months, and the trustee can delay or pause withdrawals.` },
  { q: "What happens after I apply?", a: `The fund manager checks your application and identity. New investors join from the ${FUND_FACTS.joinFromDay}th of the month, and income is paid between the ${FUND_FACTS.incomeDays} of each month after that.` },
];

export function IncomeFundPage() {
  const [data, setData] = useState<IncomeFundData | null>(null);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState<null | "apply" | "pds" | "manage">(null);
  useEffect(() => {
    let live = true;
    getIncomeFund().then((d) => { if (live) setData(d); }).catch((e: Error) => { if (live) { setError(e.message); setData({ holding: null, applyUrl: null, pdsUrl: null }); } });
    return () => { live = false; };
  }, []);
  const holding = useMemo(() => summariseHolding(data?.holding), [data]);
  const target = leaving === "pds" ? data?.pdsUrl ?? data?.applyUrl ?? null : data?.applyUrl ?? null;

  return (
    <>
      {holding ? (
        <ServicePage
          title="Income fund"
          lede={`Your holding in the income fund. Figures come from the fund manager and update once a month.`}
          actions={(
            <>
              <span className="sv-small">Last updated {shortDate(holding.asAt, true)}</span>
              <button type="button" className="sv-btn sv-btn--secondary" onClick={() => setLeaving("manage")}>Top up</button>
            </>
          )}
          main={<HoldingMain h={holding} />}
          side={<HoldingSide h={holding} onManage={() => setLeaving("manage")} />}
          foot={<p className="sv-fine">Holding figures come from {PARTNER}, are updated monthly and are historical, not a forecast. {FUND_LEGAL}</p>}
        />
      ) : (
        <ServicePage
          title="Income fund"
          busy={!data}
          lede="A fund that finances businesses and aims to pay you income every month. It’s run by a partner, not HelloMaal."
          main={<NotInvested error={error} onApply={() => setLeaving("apply")} onPds={() => setLeaving("pds")} />}
          side={<NotInvestedSide />}
          foot={<p className="sv-fine">Fund figures are from {PARTNER} as at {longDate(FACTS_AS_AT)} and are general information only. {FUND_LEGAL}</p>}
        />
      )}
      <LeavingDialog open={leaving !== null} onOpenChange={(o) => { if (!o) setLeaving(null); }} url={target} />
    </>
  );
}

/* ---------------- Not invested (421:132) ---------------- */

function NotInvested({ onApply, onPds, error }: { onApply: () => void; onPds: () => void; error: string }) {
  const f = FUND_FACTS;
  const facts = [
    { icon: TrendingUp, t: `${f.targetPa}% p.a. target`, d: "Not a forecast or guarantee. Returns can be lower or negative." },
    { icon: Banknote, t: `$${f.minimum.toLocaleString("en-AU")} minimum`, d: `Start from $${f.minimum.toLocaleString("en-AU")} and top up from $${f.topUpMinimum.toLocaleString("en-AU")}.` },
    { icon: CalendarDays, t: "Income paid monthly", d: `Paid between the ${f.incomeDays} of each month.` },
    { icon: Clock, t: `${f.noticeDays} days’ notice to withdraw`, d: `A ${f.earlyFeePct}% fee applies if you withdraw in the first ${f.earlyFeeMonths} months.` },
  ];
  return (
    <>
      <section className="mp-card sv-card sv-hero" aria-labelledby="sv-if-hero">
        <div className="sv-hero-top"><Tile icon={HandCoins} size="lg" tone="tint" /><Badge>Partner fund</Badge></div>
        <h2 id="sv-if-hero" className="sv-display">Income from ethical business finance</h2>
        <p className="sv-lead">The fund finances businesses through profit-share and fixed-rate deals, and aims to pay income every month. Your capital is at risk.</p>
        {error && <p className="sv-err" role="alert">{error}</p>}
        <div className="sv-cta">
          <button type="button" className="sv-btn sv-btn--primary sv-btn--lg" onClick={onApply}>Continue to the fund’s site</button>
          <span className="sv-small">You’ll read the PDS and apply there.</span>
        </div>
      </section>

      <section className="mp-card sv-card" aria-labelledby="sv-if-facts">
        <p id="sv-if-facts" className="sv-eyebrow">Key facts · as at {shortDate(FACTS_AS_AT, true)}</p>
        <div className="sv-two">
          {facts.map((x) => (
            <div key={x.t} className="sv-fact">
              <Tile icon={x.icon} size="sm" tone="card" />
              <div><h3 className="sv-h3">{x.t}</h3><p className="sv-text">{x.d}</p></div>
            </div>
          ))}
        </div>
      </section>

      <section className="mp-card sv-card" aria-labelledby="sv-if-fees">
        <h2 id="sv-if-fees" className="sv-h2s">Fees and risks</h2>
        <Rows rows={[
          { k: "Management fee", v: f.managementFee },
          { k: "Performance fee", v: f.performanceFee },
          { k: "Early withdrawal fee", v: `${f.earlyFeePct}% in the first ${f.earlyFeeMonths} months` },
        ]} />
        <ul className="sv-risks">
          <li><Info aria-hidden />Your capital is at risk, and returns can be lower than the target or negative.</li>
          <li><Info aria-hidden />Withdrawals can be delayed or paused by the trustee.</li>
          <li><Info aria-hidden />It isn’t a bank deposit and isn’t covered by the government deposit guarantee.</li>
        </ul>
        <button type="button" className="sv-link" onClick={onPds}>Read the PDS and TMD on the fund’s site<ArrowUpRight aria-hidden /></button>
      </section>

      <Faq id="sv-if-faq" items={FAQS} />
    </>
  );
}

function NotInvestedSide() {
  const steps = MONTH_STEPS.map((s) => ({ title: `Days ${s.from}–${s.to}`, text: s.text }));
  return (
    <>
      <section className="mp-card sv-card" aria-labelledby="sv-if-month">
        <CardHead icon={CalendarDays} id="sv-if-month" title="How each month works" />
        <Steps items={steps} />
      </section>
      <section className="mp-card sv-card" aria-labelledby="sv-if-soon">
        <CardHead icon={ChartLine} id="sv-if-soon" title="See your holding here" trailing={<Badge quiet>Soon</Badge>} />
        <p className="sv-text sv-mt12">After you invest, you’ll be able to see your value, income and returns in HelloMaal alongside the rest of your money.</p>
      </section>
    </>
  );
}

/* ---------------- Your holding (421:31) ---------------- */

function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={150}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>
          <button type="button" className="sv-info" aria-label={label}><Info aria-hidden /></button>
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content className="mh sv-tip" sideOffset={6}>{children}</TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}

function HoldingMain({ h }: { h: HoldingSummary }) {
  return (
    <>
      <section className="mp-card sv-card" aria-labelledby="sv-h-snap">
        <div className="sv-head">
          <h2 id="sv-h-snap" className="sv-eyebrow">Your holding</h2>
          <span className="sv-head-trail" />
        </div>
        <div className="sv-value">
          <p className="sv-label">Current value<InfoTip label="About current value">Units held × the latest unit price, as reported by the fund manager.</InfoTip></p>
          <p className="sv-big"><Amount>{money(h.value)}</Amount></p>
          <p className="sv-delta" data-down={h.growth < 0 || undefined}><TrendingUp aria-hidden /><span><Amount>{signed(h.growth)}</Amount> since you started on {longDate(h.startDate)}</span></p>
        </div>
        <div className="sv-three">
          <div className="sv-stat">
            <p className="sv-label">Total invested<InfoTip label="About total invested">Money you put in, less any withdrawals.</InfoTip></p>
            <p className="sv-num-m"><Amount>{money(h.invested)}</Amount></p>
            <p className="sv-small">Money you put in, less withdrawals</p>
          </div>
          <div className="sv-stat">
            <p className="sv-label">Total return<InfoTip label="About total return">Income plus the change in value, annualised from your start date.</InfoTip></p>
            <p className="sv-num-m">{pct(h.totalReturnPa)}</p>
            <p className="sv-small"><Amount>{money(h.totalGain)}</Amount> · income plus change in value</p>
          </div>
          <div className="sv-stat">
            <p className="sv-label">Income return<InfoTip label="About income return">Income paid or reinvested, annualised from your start date.</InfoTip></p>
            <p className="sv-num-m">{pct(h.incomeReturnPa)}</p>
            <p className="sv-small"><Amount>{money(h.incomeTotal)}</Amount> · income paid so far</p>
          </div>
        </div>
        <div className="sv-note sv-mt16">
          <Info aria-hidden />
          <p className="sv-small">The fund targets {FUND_FACTS.targetPa}% p.a. That’s a target, not a forecast or guarantee. Returns here are annualised from your start date, and your capital is at risk.</p>
        </div>
      </section>

      {h.months.length > 0 && <ValueChart h={h} />}
      {h.months.length > 0 && <IncomeBars h={h} />}
    </>
  );
}

function ValueChart({ h }: { h: HoldingSummary }) {
  const pts = h.months;
  const scale = chartScale([h.invested, ...pts.map((p) => p.value)]);
  const W = 600, H = 150;
  const x = (i: number) => (pts.length === 1 ? W / 2 : (i / (pts.length - 1)) * W);
  const y = (v: number) => H - ((v - scale.min) / (scale.max - scale.min)) * H;
  const ticks = Array.from({ length: 5 }, (_, i) => scale.min + i * scale.step);
  const [hover, setHover] = useState(pts.length - 1);
  const p = pts[hover] ?? pts[pts.length - 1];
  const pctX = (v: number) => `${((v + 6) / (W + 12)) * 100}%`;
  const pctY = (v: number) => `${((v + 6) / (H + 12)) * 100}%`;
  const range = `${shortMonth(pts[0].month)} – ${shortMonth(pts[pts.length - 1].month)} ${pts[pts.length - 1].month.slice(0, 4)}`;
  return (
    <section className="mp-card sv-card" aria-labelledby="sv-h-chart">
      <CardHead id="sv-h-chart" title="Value over time" trailing={<span className="sv-small">{range}</span>} />
      <div className="sv-chart">
        <div className="sv-yaxis" aria-hidden>{[...ticks].reverse().map((t) => <span key={t}><Amount>{money(t, 0)}</Amount></span>)}</div>
        <div className="sv-plot">
          <div className="sv-area">
            <svg viewBox={`-6 -6 ${W + 12} ${H + 12}`} preserveAspectRatio="none" role="img" aria-label={`Value at month end, from ${money(pts[0].value)} to ${money(pts[pts.length - 1].value)}`}>
              {ticks.map((t) => <line key={t} x1={0} x2={W} y1={y(t)} y2={y(t)} className="sv-grid-line" vectorEffect="non-scaling-stroke" />)}
              <polyline className="sv-line" points={pts.map((q, i) => `${x(i)},${y(q.value)}`).join(" ")} vectorEffect="non-scaling-stroke" />
            </svg>
            {pts.map((q, i) => (
              <button key={q.month} type="button" className="sv-pt" data-on={i === hover || undefined}
                style={{ left: pctX(x(i)), top: pctY(y(q.value)) }}
                onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} aria-label={`${monthName(q.month + "-01")}: ${money(q.value)}`} />
            ))}
            <div className="sv-tipbox" data-flip={hover < pts.length / 2 || undefined} style={{ left: pctX(x(hover)), top: pctY(y(p.value)) }} aria-hidden>
              <span className="sv-small">{monthEnd(p.month)}</span>
              <strong><Amount>{money(p.value)}</Amount></strong>
            </div>
          </div>
          <div className="sv-xaxis" aria-hidden>{pts.map((q) => <span key={q.month}>{shortMonth(q.month)}</span>)}</div>
        </div>
      </div>
      <p className="sv-small sv-mt12">Each point is the value at month end, including income already paid to you. It isn’t a withdrawal quote.</p>
    </section>
  );
}

function monthEnd(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return shortDate(`${ym}-${String(d).padStart(2, "0")}`, true);
}

function IncomeBars({ h }: { h: HoldingSummary }) {
  const max = Math.max(...h.months.map((m) => m.income), 1);
  return (
    <section className="mp-card sv-card" aria-labelledby="sv-h-income">
      <CardHead id="sv-h-income" title="Monthly income" trailing={<span className="sv-strong"><Amount>{money(h.incomeTotal)}</Amount> paid so far</span>} />
      <ul className="sv-bars" aria-label="Income by month">
        {h.months.map((m) => (
          <li key={m.month}>
            <span className="sv-small"><Amount>{money(m.income)}</Amount></span>
            <i style={{ height: `${Math.max(4, (m.income / max) * 126)}px` }} aria-hidden />
            <span className="sv-small">{shortMonth(m.month)}</span>
          </li>
        ))}
      </ul>
      <div className="sv-two sv-mt16">
        <div className="sv-split"><span className="sv-small">Paid to your bank account</span><strong><Amount>{money(h.incomePaid)}</Amount></strong></div>
        <div className="sv-split"><span className="sv-small">Reinvested</span><strong><Amount>{money(h.reinvested)}</Amount></strong></div>
      </div>
      <p className="sv-small sv-mt12">Income is paid between the {FUND_FACTS.incomeDays} of each month. Past income doesn’t tell you what future income will be.</p>
    </section>
  );
}

function HoldingSide({ h, onManage }: { h: HoldingSummary; onManage: () => void }) {
  const today = sydneyDate();
  const dates = stepDates(today);
  const now = monthStep(today);
  const lastDay = dates[2].split(" ")[0].split("–")[1];
  const texts = [MONTH_STEPS[0].text, MONTH_STEPS[1].text, `Income is paid 28–${lastDay} ${dates[2].split(" ")[1]}.`];
  return (
    <>
      <section className="mp-card sv-card" aria-labelledby="sv-h-month">
        <CardHead icon={CalendarDays} id="sv-h-month" title={`${monthName(today)} at the fund`} />
        <Steps items={dates.map((d, i) => ({ title: d, text: texts[i], pill: i === now ? "Now" : undefined }))} current={now} />
        <p className="sv-small sv-mt12">Based on today’s date in Sydney. It shows where the month is up to, not that processing is done.</p>
      </section>
      <section className="mp-card sv-card" aria-labelledby="sv-h-details">
        <h2 id="sv-h-details" className="sv-h3">Holding details</h2>
        <Rows rows={[
          { k: "Units held", v: <Amount>{h.unitsHeld.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Amount> },
          { k: "Unit price", v: `${money(h.unitPrice)} · ${shortDate(h.unitPriceDate)}` },
          { k: "Investing since", v: longDate(h.startDate) },
          ...(h.incomeAccount ? [{ k: "Income paid to", v: h.incomeAccount }] : []),
          { k: "To withdraw", v: `${FUND_FACTS.noticeDays} days’ notice` },
        ]} />
        <button type="button" className="sv-link sv-mt8" onClick={onManage}>Withdraw or change details on the fund’s site<ArrowUpRight aria-hidden /></button>
        <p className="sv-small sv-mt8">Withdrawals and account changes happen on the fund’s site.</p>
      </section>
    </>
  );
}

/* ---------------- Leaving HelloMaal (423:870) ---------------- */

function LeavingDialog({ open, onOpenChange, url }: { open: boolean; onOpenChange: (o: boolean) => void; url: string | null }) {
  return (
    <SvDialog open={open} onOpenChange={onOpenChange} icon={ArrowUpRight} title="You’re leaving HelloMaal"
      footer={(
        <>
          <button type="button" className="sv-btn sv-btn--secondary" onClick={() => onOpenChange(false)}>Stay on HelloMaal</button>
          {url ? (
            <a className="sv-btn sv-btn--primary" href={url} target="_blank" rel="noopener noreferrer sponsored" onClick={() => onOpenChange(false)}>
              Continue to {PARTNER}<span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            <button type="button" className="sv-btn sv-btn--primary" disabled>Continue to {PARTNER}</button>
          )}
        </>
      )}>
      <p className="sv-text">The income fund is run by {PARTNER}. On their site you’ll read the PDS and Target Market Determination, and apply if it suits you.</p>
      <ul className="sv-know">
        <li><Check aria-hidden />Your application, money and account are held with {PARTNER}, not HelloMaal.</li>
        <li><Check aria-hidden />Your capital is at risk. It isn’t a bank deposit.</li>
        <li><Check aria-hidden />HelloMaal may receive a referral fee if you invest. It doesn’t change what you pay.</li>
      </ul>
      {!url && <p className="sv-small" role="status">The link to {PARTNER} is being set up. Please check back soon.</p>}
    </SvDialog>
  );
}
