// Event forms inside "Add events or customise" (Figma page 24, events modal).
// Each form edits one event; figures under the fields (stamp duty, sale
// proceeds, debt-free year, share sale) come from the forecast engine via a
// preview of the scenario with this event in it, never from the client.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, Baby, BriefcaseBusiness, ChartColumn, ChevronDown, CreditCard, Gift, GraduationCap, House, Plus, Sparkle, Tag, Trash2, type LucideIcon } from "lucide-react";
import { openAddAccount } from "@/components/maal/accounts/api";
import { previewProjection, type EventDetail, type EventType, type ForecastEvent, type ForecastSettings, type Grant, type Setup } from "./api";
import { aud, EVENT_LABELS, newEventId } from "./format";
import { DateField, Note, NumberField, PostcodeField, Segmented, SelectField, TextField, ToggleRow } from "./ui";

export const EVENT_ICONS: Record<EventType, LucideIcon> = {
  buy_home: House, sell_home: Tag, have_kid: Baby, education_savings: GraduationCap, windfall: Gift,
  additional_income: BriefcaseBusiness, pay_down_debt: CreditCard, equity: ChartColumn, custom: Sparkle,
};

export const EVENT_ORDER: EventType[] = ["buy_home", "sell_home", "have_kid", "education_savings", "windfall", "additional_income", "pay_down_debt", "equity", "custom"];

const BLURBS: Record<EventType, string> = {
  buy_home: "See how a deposit or full purchase, stamp duty and new housing costs change your forecast.",
  sell_home: "Sell a property and add the proceeds, after selling costs and any linked loan, to your investments.",
  have_kid: "Add the everyday costs of raising a child for the years you choose.",
  education_savings: "Plan for school fees or university costs in the years they fall due.",
  windfall: "An inheritance, bonus, gift or the sale of an asset paid as a lump sum.",
  additional_income: "Extra income such as rent, a side business or dividends. Taxed as income.",
  pay_down_debt: "Put extra money towards your debts each month and see when you could be debt-free.",
  equity: "Rights or options from your employer. We model the tax when you sell, using the deferred taxing point.",
  custom: "Any other amount in or out, once or on repeat. For a career break, enter the take-home pay you’d miss.",
};

const STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];
const FREQ_OPTIONS = [
  { value: "one_off", label: "One-off" }, { value: "weekly", label: "Weekly" }, { value: "fortnightly", label: "Fortnightly" },
  { value: "monthly", label: "Monthly" }, { value: "yearly", label: "Yearly" },
];
const NUMERIC = new Set(["price", "purchaseCosts", "currentRent", "councilRates", "homeInsurance", "depositPct", "interestRate", "loanTermYears", "sellingCostPct",
  "costPerYear", "monthlyCost", "years", "amount", "feesPerYear", "endYear", "courseYears", "extraMonthly", "sharePrice", "salePrice", "exercisePrice", "sharesToSell", "repeatYears", "year"]);

export function blankEvent(type: EventType, thisYear: number, setup: Setup): ForecastEvent {
  const base: ForecastEvent = { id: newEventId(), type, title: EVENT_LABELS[type], enabled: true, year: thisYear + 1 };
  switch (type) {
    case "buy_home": return { ...base, price: "", paymentType: "cash", depositPct: 20, loanTermYears: 30, interestRate: 6, region: setup.defaults.state ?? "", postcode: setup.defaults.postcode ?? "", firstHomeBuyer: false, payingRent: false, currentRent: "", councilRates: "", homeInsurance: "" };
    case "sell_home": return { ...base, property: "", price: "", sellingCostPct: 2.5, mainResidence: true, payOffLoan: true };
    case "have_kid": return { ...base, title: "Have a child", costPerYear: setup.childCostPerYear, years: 18 };
    case "education_savings": return { ...base, title: "School fees", mode: "school", schoolType: "public", feesPerYear: "", endYear: thisYear + 6, courseYears: 3, payUpfront: false };
    case "windfall": return { ...base, windfallType: "inheritance", amount: "", destination: "investments" };
    case "additional_income": return { ...base, title: "Rental income", incomeType: "rental", amount: "", frequency: "monthly", endYear: "", franked: true };
    case "pay_down_debt": return { ...base, year: thisYear, extraMonthly: 300, strategy: "avalanche", include: setup.liabilities.filter((l) => l.balance > 0).map((l) => l.key) };
    case "equity": return { ...base, company: "", sharePrice: "", listed: true, grants: [{ type: "rsu", number: "", grantDate: null, vesting: "yearly4" }], saleDate: null, sharesToSell: "", salePrice: "", exerciseDate: null, exercisePrice: "" };
    case "custom": return { ...base, title: "", direction: "expense", amount: "", taxable: true, frequency: "one_off", endYear: "" };
    default: return base;
  }
}

/** Form blanks to API values: "" → null, numeric strings → numbers. */
export function cleanEvent(e: ForecastEvent): ForecastEvent {
  const out: ForecastEvent = { ...e };
  for (const [k, v] of Object.entries(out)) {
    if (v === "") out[k] = null;
    else if (NUMERIC.has(k) && v != null && typeof v !== "boolean" && !Array.isArray(v)) out[k] = Number(v);
  }
  if (Array.isArray(e.grants)) out.grants = e.grants.map((g) => ({ ...g, number: Number(g.number) || 0 }));
  if (e.type === "equity" && typeof e.saleDate === "string" && e.saleDate) out.year = Number(e.saleDate.slice(0, 4));
  return out;
}

const pos = (v: unknown) => Number(v) > 0;
/** The member's own date, YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString("en-CA");

/** `saved` is the event as it was opened: its own year or sale date may have passed since. */
export function validateEvent(e: ForecastEvent, thisYear: number, saved?: ForecastEvent): Record<string, string> {
  const err: Record<string, string> = {};
  const y = Number(e.year);
  if (e.type !== "equity" && (!Number.isInteger(y) || (y < thisYear && y !== saved?.year) || y > thisYear + 80)) err.year = `Choose a year from ${thisYear} to ${thisYear + 80}.`;
  if (!String(e.title || "").trim()) err.title = "Give the event a name.";
  const need = (k: string, msg = "Enter an amount.") => { if (!pos(e[k])) err[k] = msg; };
  switch (e.type) {
    case "buy_home": need("price"); if (e.paymentType === "loan" && !(Number(e.depositPct) > 0 && Number(e.depositPct) <= 100)) err.depositPct = "Enter a deposit between 1% and 100%."; break;
    case "have_kid": need("costPerYear"); break;
    case "education_savings":
      if (e.mode === "school") { need("feesPerYear"); if (!(Number(e.endYear) >= y)) err.endYear = "End year must be on or after the start year."; }
      if (e.mode === "university" && e.payUpfront) need("feesPerYear");
      if (e.mode === "lump") need("amount");
      break;
    case "windfall": case "additional_income": case "custom": need("amount"); break;
    case "pay_down_debt": need("extraMonthly"); if (!e.include?.length) err.include = "Choose at least one debt."; break;
    case "equity":
      if (!String(e.company || "").trim()) err.company = "Enter the company name.";
      (e.grants ?? []).forEach((g, i) => { if (!pos(g.number)) err[`grants.${i}.number`] = "Enter how many were granted."; if (!g.grantDate) err[`grants.${i}.grantDate`] = "Enter the grant date."; });
      if (!e.saleDate) err.saleDate = "Enter the sale date."; else if (String(e.saleDate) < today() && e.saleDate !== saved?.saleDate) err.saleDate = "Choose a date from today on. A sale you’ve already made is in your balances.";
      need("sharesToSell", "Enter how many shares to sell."); need("salePrice", "Enter an expected price.");
      if ((e.grants ?? []).some((g) => g.type === "options")) need("exercisePrice", "Enter the exercise price.");
      break;
    default:
  }
  if (e.endYear && Number(e.endYear) < y && e.type !== "education_savings") err.endYear = "End year must be on or after the start year.";
  return err;
}

/** Engine notes for this event, from a preview of the scenario with it. */
export function useEventPreview(e: ForecastEvent, settings: ForecastSettings, events: ForecastEvent[], ready: boolean) {
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const key = ready ? JSON.stringify(cleanEvent(e)) : null;
  useEffect(() => {
    if (!key) { setDetail(null); return; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      const ev = cleanEvent(e);
      previewProjection(settings, [...events.filter((x) => x.id !== ev.id), { ...ev, enabled: true }], ctrl.signal)
        .then((p) => setDetail(p.eventDetails?.[ev.id] ?? null))
        .catch(() => { /* the form still saves; the chart shows the effect */ });
    }, 350);
    return () => { clearTimeout(timer); ctrl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, settings]);
  return detail;
}

export type FormCtx = {
  e: ForecastEvent;
  set: (k: string, v: unknown) => void;
  err: (k: string) => string | undefined;
  thisYear: number;
  setup: Setup;
  settings: ForecastSettings;
  events: ForecastEvent[];
  detail: EventDetail | null;
};

export function EventIntro({ type, title, children }: { type: EventType | "retirement"; title: string; children?: ReactNode }) {
  const Icon = type === "retirement" ? null : EVENT_ICONS[type];
  return (
    <div className="fc-intro">
      {Icon && <span className="fc-tile fc-tile--white"><Icon aria-hidden /></span>}
      <div><strong>{title}</strong><p>{children ?? (type !== "retirement" ? BLURBS[type] : null)}</p></div>
    </div>
  );
}

const years = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ value: String(from + i), label: String(from + i) }));

function YearField({ c, k = "year", label, from }: { c: FormCtx; k?: string; label: string; from?: number }) {
  const start = from ?? c.thisYear;
  const v = String(c.e[k] ?? "");
  const opts = years(start, 61);
  if (v && !opts.some((o) => o.value === v)) opts.unshift({ value: v, label: v });
  return <SelectField label={label} value={v} onChange={(x) => c.set(k, Number(x))} options={opts} error={c.err(k)}
    hint={k === "year" && Number(v) === c.thisYear ? "Counts in the first year of your forecast." : undefined} />;
}

const str = (v: unknown) => (v == null ? "" : String(v));

function Money({ c, k, label, suffix, info, hint, decimals }: { c: FormCtx; k: string; label: string; suffix?: string; info?: ReactNode; hint?: ReactNode; decimals?: boolean }) {
  return <NumberField label={label} money prefix="$" suffix={suffix} decimals={decimals} value={str(c.e[k])} onChange={(v) => c.set(k, v)} error={c.err(k)} info={info} hint={hint} />;
}

function Box({ label, rows, children }: { label: string; rows: { label: string; value: ReactNode; strong?: boolean }[]; children?: ReactNode }) {
  return (
    <div className="fc-box" aria-live="polite">
      <p className="fc-box-label">{label}</p>
      <dl>{rows.map((r) => <div key={r.label} data-strong={r.strong || undefined}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
      {children}
    </div>
  );
}

const amt = (n: number | undefined | null) => <span className="mh-amount">{aud(Number(n) || 0)}</span>;

// ─── Buy a home ──────────────────────────────────────────────────────────────

function BuyHome(c: FormCtx) {
  const { e, set, detail, setup } = c;
  const loan = e.paymentType === "loan";
  const price = Number(e.price) || 0;
  const office = detail?.office || (e.region ? setup.stampDutyOffices?.[String(e.region)] : null);
  const url = e.region ? setup.stateRevenueOffices?.[String(e.region)] : null;
  return (
    <>
      <TextField label="Title" value={str(e.title)} onChange={(v) => set("title", v)} error={c.err("title")} />
      <Money c={c} k="price" label="Home price" info="The price you expect to pay, in today's dollars." />
      <SelectField label="Payment type" value={str(e.paymentType)} onChange={(v) => set("paymentType", v)} options={[
        { value: "cash", label: "Pay in full from savings" }, { value: "loan", label: "Home loan" },
        { value: "interest_free", label: "Interest-free home finance (coming soon)", disabled: true },
      ]} />
      {loan && (
        <>
          <Note>HelloMaal doesn't recommend taking on interest-bearing debt. This models a loan you've already chosen so you can see its full cost.</Note>
          <NumberField label="Deposit" suffix="%" decimals value={str(e.depositPct)} onChange={(v) => set("depositPct", v)} error={c.err("depositPct")}
            info="The share of the price you pay upfront. The rest is borrowed." hint={price > 0 ? <>Your deposit is {amt(price * (Number(e.depositPct) || 0) / 100)}.</> : undefined} />
          {Number(e.depositPct) < 20 && <Note>With a deposit under 20%, lenders usually charge lenders mortgage insurance (LMI). LMI isn't included in this forecast.</Note>}
        </>
      )}
      <YearField c={c} label="Purchase year" />
      {loan && (
        <div className="fc-row2">
          <SelectField label="Loan term" value={str(e.loanTermYears)} onChange={(v) => set("loanTermYears", Number(v))} options={[10, 15, 20, 25, 30, 35].map((y) => ({ value: String(y), label: `${y} years` }))} />
          <NumberField label="Interest rate" suffix="%" decimals value={str(e.interestRate)} onChange={(v) => set("interestRate", v)} info="The yearly rate on the loan. Rates change over time; this forecast holds it steady." />
        </div>
      )}
      <div className="fc-row2">
        <SelectField label="State or territory" value={str(e.region)} onChange={(v) => set("region", v)} options={[{ value: "", label: "Choose" }, ...STATES.map((s) => ({ value: s, label: s }))]} />
        <PostcodeField label="Postcode" value={str(e.postcode)} onChange={(v) => set("postcode", v)} error={c.err("postcode")} />
      </div>
      <ToggleRow label="First home buyer" checked={!!e.firstHomeBuyer} onChange={(v) => set("firstHomeBuyer", v)}
        hint={e.firstHomeBuyer && detail?.firstHomeText ? detail.firstHomeText : "First home buyer concessions depend on your state, the price and other rules."} />
      {price > 0 && (
        <Box label="Upfront costs" rows={[
          { label: loan ? "Deposit" : "Home price", value: amt(detail?.deposit ?? (loan ? price * (Number(e.depositPct) || 0) / 100 : price)) },
          { label: "Stamp duty (estimate)", value: detail?.stampDutyEstimated ? amt(detail.stampDuty) : e.region ? "…" : "Choose a state" },
          { label: "Total upfront from savings", value: amt(detail?.upfront ?? 0), strong: true },
        ]}>
          <p className="fc-fine">
            {loan && detail?.loanAmount ? <>Loan amount {amt(detail.loanAmount)}, about {amt(detail.monthlyRepayment)} a month. </> : null}
            {office ? <>Estimate based on current {office} rates. </> : null}
            {url ? <a href={url} target="_blank" rel="noopener noreferrer">Check the {office ?? "revenue office"} calculator before you buy<ArrowUpRight aria-hidden className="fc-ext" /></a> : "Choose a state to estimate stamp duty."}
          </p>
        </Box>
      )}
      {!!detail?.shortfall && <Note>You’d be about {amt(detail.shortfall)} short in {str(e.year)}. The forecast shows this as negative cash. A later year or a lower price would narrow the gap.</Note>}
      <p className="fc-sub">Impact on expenses</p>
      <ToggleRow label="I currently pay rent" checked={!!e.payingRent} onChange={(v) => set("payingRent", v)} />
      {!!e.payingRent && <Money c={c} k="currentRent" label="Current rent (stops when you buy)" suffix="a month" />}
      <div className="fc-row2">
        <Money c={c} k="councilRates" label="Council rates" suffix="a year" />
        <Money c={c} k="homeInsurance" label="Home insurance" suffix="a year" />
      </div>
      <p className="fc-fine">Leave rates and insurance blank to use 1% of the home price a year for rates, insurance and upkeep.</p>
    </>
  );
}

// ─── Sell a property ─────────────────────────────────────────────────────────

function SellProperty(c: FormCtx) {
  const { e, set, detail, setup, events } = c;
  const hasHome = setup.accounts.some((g) => g.accounts.some((a) => a.kind === "property"));
  const planned = events.filter((x) => x.type === "buy_home" && x.id !== e.id);
  const options = [
    ...(hasHome ? [{ value: "existing", label: "Your property (from your accounts)" }] : []),
    ...planned.map((p) => ({ value: p.id, label: `${p.title} (planned ${p.year})` })),
  ];
  return (
    <>
      <TextField label="Title" value={str(e.title)} onChange={(v) => set("title", v)} error={c.err("title")} />
      {options.length ? (
        <SelectField label="Property" value={str(e.property) || options[0].value} onChange={(v) => set("property", v)} options={options} />
      ) : detail?.notSold === true && (
        <div className="fc-empty-row">
          <p>Add a property account or plan a Buy a home event first.</p>
          <button type="button" className="fc-btn fc-btn--secondary" onClick={() => openAddAccount("manual")}><Plus aria-hidden />Add a property account</button>
        </div>
      )}
      <YearField c={c} label="Sale year" />
      {options.length > 0 && detail?.notSold && <Note>There’s nothing to sell in {str(e.year)}. Choose a year after you buy, or another property.</Note>}
      <Money c={c} k="price" label="Expected sale price (optional)" info="Leave blank to use the property's projected value in the sale year." />
      <NumberField label="Selling costs" suffix="% of sale price" decimals value={str(e.sellingCostPct)} onChange={(v) => set("sellingCostPct", v)}
        info="Agent fees, marketing and legal costs. 2.5% is a typical starting point." />
      <ToggleRow label="Main residence" checked={e.mainResidence !== false} onChange={(v) => set("mainResidence", v)}
        hint={e.mainResidence !== false ? "Your main residence is generally exempt from capital gains tax." : "Capital gains tax applies. We estimate it with the 50% discount rules in force in the sale year."} />
      <ToggleRow label="Pay off a linked loan" checked={e.payOffLoan !== false} onChange={(v) => set("payOffLoan", v)} hint="Repay the mortgage on this property from the sale." />
      {detail?.salePrice != null && (
        <Box label={`Sale in ${detail.year ?? e.year}`} rows={[
          { label: "Sale price", value: amt(detail.salePrice) },
          { label: "Selling costs", value: amt(detail.sellingCosts) },
          ...(detail.loanRepaid ? [{ label: "Loan repaid", value: amt(detail.loanRepaid) }] : []),
          ...(e.mainResidence === false ? [{ label: "Capital gain (estimate)", value: amt(detail.capitalGain) }] : []),
          { label: "Added to your investments", value: amt(detail.proceeds), strong: true },
        ]} />
      )}
    </>
  );
}

// ─── Have a child ────────────────────────────────────────────────────────────

function HaveChild(c: FormCtx) {
  const { e, set } = c;
  return (
    <>
      <TextField label="Title" value={str(e.title)} onChange={(v) => set("title", v)} error={c.err("title")} />
      <Money c={c} k="costPerYear" label="Cost per year" info="Food, clothing, childcare, activities and everyday costs, in today's dollars."
        hint="A typical yearly cost for an Australian family. Change it to suit yours." />
      <YearField c={c} label="Child's birth year" />
      <SelectField label="Length of costs" value={str(e.years || 18)} onChange={(v) => set("years", Number(v))} options={[18, 21, 25].map((y) => ({ value: String(y), label: `${y} years` }))} />
    </>
  );
}

// ─── Education costs ─────────────────────────────────────────────────────────

function Education(c: FormCtx) {
  const { e, set } = c;
  const mode = e.mode === "university" ? "university" : e.mode === "lump" ? "lump" : "school";
  return (
    <>
      {mode !== "lump" && (
        <Segmented label="Education type" value={mode} onChange={(v) => { set("mode", v); set("title", v === "school" ? "School fees" : "University"); }}
          options={[{ value: "school", label: "School fees" }, { value: "university", label: "University" }]} />
      )}
      <TextField label="Title" value={str(e.title)} onChange={(v) => set("title", v)} error={c.err("title")} />
      {mode === "school" && (
        <>
          <SelectField label="School type" value={str(e.schoolType || "public")} onChange={(v) => set("schoolType", v)} options={[
            { value: "public", label: "Public" }, { value: "catholic", label: "Catholic" }, { value: "independent", label: "Independent" },
          ]} />
          <Money c={c} k="feesPerYear" label="Fees per year" info="Fees rise each year with education costs, not general inflation." />
          <div className="fc-row2"><YearField c={c} label="Starts" /><YearField c={c} k="endYear" label="Ends" /></div>
        </>
      )}
      {mode === "university" && (
        <>
          <div className="fc-row2">
            <SelectField label="Course length" value={str(e.courseYears || 3)} onChange={(v) => set("courseYears", Number(v))} options={[1, 2, 3, 4, 5, 6].map((y) => ({ value: String(y), label: `${y} ${y === 1 ? "year" : "years"}` }))} />
            <YearField c={c} label="Starts" />
          </div>
          <ToggleRow label="Pay fees upfront instead of HECS-HELP" checked={!!e.payUpfront} onChange={(v) => set("payUpfront", v)}
            hint="With HECS-HELP the student repays the loan from their own income later, so it doesn't change your forecast." />
          {!!e.payUpfront && <Money c={c} k="feesPerYear" label="Fees per year" info="Fees rise each year with education costs, not general inflation." />}
        </>
      )}
      {mode === "lump" && (<><Money c={c} k="amount" label="Amount needed" /><YearField c={c} label="Year the money is needed" /></>)}
    </>
  );
}

// ─── Windfall ────────────────────────────────────────────────────────────────

const WINDFALL_HELP: Record<string, string> = {
  inheritance: "Inheritances are generally not taxed as income in Australia.",
  bonus: "A bonus is taxed as income in the year you receive it.",
  sale: "Enter the amount after any tax on the sale.",
  gift: "Gifts are generally not taxed as income in Australia.",
};

function Windfall(c: FormCtx) {
  const { e, set } = c;
  const t = str(e.windfallType || "inheritance");
  return (
    <>
      <TextField label="Title" value={str(e.title)} onChange={(v) => set("title", v)} error={c.err("title")} />
      <SelectField label="Type" value={t} onChange={(v) => set("windfallType", v)} hint={WINDFALL_HELP[t]} options={[
        { value: "inheritance", label: "Inheritance" }, { value: "bonus", label: "Bonus" }, { value: "sale", label: "Sale of an asset" }, { value: "gift", label: "Gift" },
      ]} />
      <Money c={c} k="amount" label="Amount" />
      <YearField c={c} label="Year received" />
    </>
  );
}

// ─── Additional income ───────────────────────────────────────────────────────

function AdditionalIncome(c: FormCtx) {
  const { e, set } = c;
  const oneOff = e.frequency === "one_off";
  return (
    <>
      <TextField label="Title" value={str(e.title)} onChange={(v) => set("title", v)} error={c.err("title")} />
      <SelectField label="Type" value={str(e.incomeType || "rental")} onChange={(v) => set("incomeType", v)} options={[
        { value: "rental", label: "Rental income" }, { value: "side_business", label: "Side business" }, { value: "dividends", label: "Dividends" },
      ]} />
      {e.incomeType === "dividends" && <ToggleRow label="Fully franked" checked={e.franked !== false} onChange={(v) => set("franked", v)} hint="Franking credits offset tax at the 30% company rate." />}
      <div className="fc-row2">
        <Money c={c} k="amount" label="Amount (before tax)" />
        <SelectField label="Frequency" value={str(e.frequency || "yearly")} onChange={(v) => set("frequency", v)} options={FREQ_OPTIONS} />
      </div>
      <div className="fc-row2">
        <YearField c={c} label={oneOff ? "Year" : "Start year"} />
        {!oneOff && (
          <SelectField label="End year" value={str(e.endYear)} onChange={(v) => set("endYear", v ? Number(v) : "")} error={c.err("endYear")}
            options={[{ value: "", label: "No end year" }, ...years(Number(e.year) || c.thisYear, 61)]} />
        )}
      </div>
    </>
  );
}

// ─── Pay down debt ───────────────────────────────────────────────────────────

function PayDownDebt(c: FormCtx) {
  const { e, set, setup, detail } = c;
  const debts = setup.liabilities.filter((l) => l.balance > 0);
  const include = e.include ?? [];
  if (!debts.length) {
    return (
      <div className="fc-empty-row">
        <p><strong>You have no debts to pay down</strong></p>
        <p>Add a loan, credit card or HECS-HELP debt to your accounts to plan extra repayments.</p>
        <button type="button" className="fc-btn fc-btn--secondary" onClick={() => openAddAccount("manual")}><Plus aria-hidden />Add a debt</button>
      </div>
    );
  }
  const rank = (key: string) => detail?.debts?.find((d) => d.key === key);
  const ord = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
  const extra = Number(e.extraMonthly) || 0;
  const chosen = debts.filter((d) => include.includes(d.key));
  const hecs = chosen.some((d) => d.kind === "hecs");
  const charged = chosen.some((d) => d.kind !== "hecs");
  return (
    <>
      <Money c={c} k="extraMonthly" label="Extra repayment" suffix="a month" info="Money on top of your minimum repayments. When a debt is cleared, its minimum rolls onto the next one."
        hint="We take this from your spare cash flow each month." />
      <YearField c={c} label="Start year" />
      <Segmented label="Strategy" value={(e.strategy as "avalanche" | "snowball") || "avalanche"} onChange={(v) => set("strategy", v)} options={[
        { value: "avalanche", label: "Avalanche", sub: "Highest interest first" }, { value: "snowball", label: "Snowball", sub: "Smallest balance first" },
      ]} />
      <fieldset className="fc-checklist">
        <legend className="fc-sub">Debts to include</legend>
        {debts.map((d) => {
          const r = rank(d.key);
          return (
            <label key={d.key} className="fc-check">
              <input type="checkbox" checked={include.includes(d.key)} onChange={(ev) => set("include", ev.target.checked ? [...include, d.key] : include.filter((k) => k !== d.key))} />
              <span className="fc-check-text">
                <strong>{d.label}</strong>
                <small>{d.kind === "hecs" ? "Indexed, repaid through tax" : `${d.interestRate != null ? `${d.interestRate}%` : "Rate not set"}`}{d.minMonthly ? <> · {amt(d.minMonthly)} min/month</> : null}</small>
              </span>
              <span className="fc-check-end">{amt(d.balance)}{r?.paidOffYear && include.includes(d.key) ? <small>Paid off {ord(r.rank)}</small> : null}</span>
            </label>
          );
        })}
        {c.err("include") && <small className="fc-err">{c.err("include")}</small>}
      </fieldset>
      {detail?.debtFreeYear != null && include.length > 0 && (
        <div className="fc-result" aria-live="polite">
          <p className="fc-box-label">With {amt(extra)} extra a month</p>
          <p className="fc-result-big">Debt-free in {detail.debtFreeYear}</p>
          <p>{detail.minimumsDebtFreeYear && detail.minimumsDebtFreeYear !== detail.debtFreeYear ? <>Instead of {detail.minimumsDebtFreeYear} with minimum repayments only. </> : null}
            You'd save about {amt(detail.interestSaved)} in {hecs && charged ? "interest and indexation" : hecs ? "indexation" : "interest"}.</p>
          <p className="fc-fine">{e.strategy === "snowball" ? "Snowball clears the smallest balance first, for quick wins." : "Avalanche clears the highest rate first, which usually saves the most interest."}
            {detail.sameOrderBothStrategies ? " With your debts, both strategies pay them off in the same order." : ""}{hecs && charged && e.strategy !== "snowball" ? " HECS-HELP is indexed instead of charged interest, so extra repayments usually go to other debts first." : ""}</p>
        </div>
      )}
    </>
  );
}

// ─── Employee shares (3 steps) ───────────────────────────────────────────────

const VESTING = [
  { value: "yearly3", label: "Yearly over 3 years" }, { value: "yearly4", label: "Yearly over 4 years" },
  { value: "quarterly4", label: "Quarterly over 4 years" }, { value: "all", label: "All at once" },
];

export function EmployeeShares(c: FormCtx & { step: number }) {
  const { e, set, detail, step } = c;
  const grants = (e.grants ?? []) as Grant[];
  const [open, setOpen] = useState(0);
  const setGrant = (i: number, patch: Partial<Grant>) => set("grants", grants.map((g, gi) => (gi === i ? { ...g, ...patch } : g)));
  const options = grants.some((g) => g.type === "options");
  return (
    <>
      <div className="fc-steps" aria-label={`Step ${step} of 3`}>{[1, 2, 3].map((s) => <span key={s} data-on={s <= step || undefined} />)}</div>
      {step === 1 && (
        <>
          <TextField label="Company" value={str(e.company)} onChange={(v) => { set("company", v); set("title", v ? `${v} shares` : "Employee shares"); }} error={c.err("company")} />
          <Money c={c} k="sharePrice" label="Share price today" decimals info="Used as the starting point for your sale price. You can change it on the last step." />
          <ToggleRow label="Listed on the ASX" checked={e.listed !== false} onChange={(v) => set("listed", v)} />
        </>
      )}
      {step === 2 && (
        <>
          <p className="fc-sub">Your grants</p>
          {grants.map((g, i) => {
            const isOpen = open === i;
            return (
              <div key={i} className="fc-grant">
                <button type="button" className="fc-grant-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? -1 : i)}>
                  <span><strong>Grant {i + 1}</strong>{pos(g.number) ? ` · ${Number(g.number).toLocaleString("en-AU")} ${g.type === "options" ? "options" : "rights"}` : ""}</span>
                  <span className="fc-badge">{g.type === "options" ? "Options" : "RSUs"}</span>
                  <ChevronDown aria-hidden data-open={isOpen || undefined} />
                </button>
                {isOpen && (
                  <div className="fc-grant-body">
                    <SelectField label="Type" value={g.type} onChange={(v) => setGrant(i, { type: v as Grant["type"] })} options={[{ value: "rsu", label: "Rights (RSUs)" }, { value: "options", label: "Options" }]} />
                    <NumberField label="Number granted" value={str(g.number)} onChange={(v) => setGrant(i, { number: v })} error={c.err(`grants.${i}.number`)} />
                    <DateField label="Grant date" value={g.grantDate} onChange={(v) => setGrant(i, { grantDate: v || null })} error={c.err(`grants.${i}.grantDate`)} />
                    <SelectField label="Vesting" value={g.vesting} onChange={(v) => setGrant(i, { vesting: v as Grant["vesting"] })} options={VESTING} />
                    {grants.length > 1 && <button type="button" className="fc-link fc-link--bad" onClick={() => { set("grants", grants.filter((_, gi) => gi !== i)); setOpen(0); }}><Trash2 aria-hidden />Remove grant</button>}
                  </div>
                )}
              </div>
            );
          })}
          {grants.length < 10 && (
            <button type="button" className="fc-link" onClick={() => { set("grants", [...grants, { type: "rsu", number: "", grantDate: null, vesting: "yearly4" }]); setOpen(grants.length); }}>
              <Plus aria-hidden />Add another grant
            </button>
          )}
        </>
      )}
      {step === 3 && (
        <>
          <Note>Employee shares are usually taxed at the deferred taxing point. We model it as the year you sell, at your marginal rate. Your circumstances may differ, so check with the ATO.</Note>
          <DateField label="Sale date" value={str(e.saleDate) || null} onChange={(v) => set("saleDate", v || null)} error={c.err("saleDate")} />
          <NumberField label="Shares to sell" value={str(e.sharesToSell)} onChange={(v) => set("sharesToSell", v)} error={c.err("sharesToSell")} />
          <Money c={c} k="salePrice" label="Expected price per share" decimals info="Your best guess of the share price when you sell."
            hint={pos(e.sharePrice) ? <>Share price today is ${Number(e.sharePrice).toFixed(2)}.</> : undefined} />
          {options && (
            <div className="fc-row2">
              <DateField label="Exercise date" value={str(e.exerciseDate) || null} onChange={(v) => set("exerciseDate", v || null)} />
              <Money c={c} k="exercisePrice" label="Exercise price per option" decimals />
            </div>
          )}
          {detail?.sold != null && (
            <Box label="At the sale" rows={[
              { label: "Vested by then", value: Number(detail.vested ?? 0).toLocaleString("en-AU") },
              { label: "Shares sold", value: Number(detail.sold ?? 0).toLocaleString("en-AU") },
              ...(detail.exerciseCost ? [{ label: "Cost to exercise", value: amt(detail.exerciseCost) }] : []),
              { label: "Taxable gain", value: amt(detail.gain) },
              { label: "Sale proceeds", value: amt(detail.proceeds), strong: true },
            ]}>
              {Number(detail.sold) < Number(e.sharesToSell) && <p className="fc-fine">Only vested shares can be sold, so we sell {Number(detail.sold).toLocaleString("en-AU")}.</p>}
            </Box>
          )}
        </>
      )}
    </>
  );
}

// ─── Custom event ────────────────────────────────────────────────────────────

function Custom(c: FormCtx) {
  const { e, set } = c;
  const oneOff = !e.frequency || e.frequency === "one_off";
  return (
    <>
      <Segmented label="Money" value={(e.direction as "income" | "expense") || "expense"} onChange={(v) => set("direction", v)} options={[{ value: "income", label: "Income" }, { value: "expense", label: "Expense" }]} />
      <TextField label="Title" value={str(e.title)} onChange={(v) => set("title", v)} error={c.err("title")} />
      <div className="fc-row2">
        <Money c={c} k="amount" label="Amount" />
        <SelectField label="Frequency" value={str(e.frequency || "one_off")} onChange={(v) => set("frequency", v)} options={FREQ_OPTIONS} />
      </div>
      {e.direction === "income" && (
        <SelectField label="Tax" value={e.taxable === false ? "free" : "taxable"} onChange={(v) => set("taxable", v === "taxable")} options={[{ value: "taxable", label: "Taxable" }, { value: "free", label: "Tax-free" }]} />
      )}
      <div className="fc-row2">
        <YearField c={c} label={oneOff ? "Year" : "Start year"} />
        {!oneOff && (
          <SelectField label="End year" value={str(e.endYear)} onChange={(v) => set("endYear", v ? Number(v) : "")} error={c.err("endYear")}
            options={[{ value: "", label: "No end year" }, ...years(Number(e.year) || c.thisYear, 61)]} />
        )}
      </div>
    </>
  );
}

export const FORMS: Record<Exclude<EventType, "equity">, (c: FormCtx) => ReactNode> = {
  buy_home: BuyHome, sell_home: SellProperty, have_kid: HaveChild, education_savings: Education, windfall: Windfall,
  additional_income: AdditionalIncome, pay_down_debt: PayDownDebt, custom: Custom,
};

/** Fields shown on each employee shares step, for step-by-step validation. */
export function equityStepErrors(errors: Record<string, string>, step: number) {
  const keys = Object.keys(errors);
  if (step === 1) return keys.filter((k) => k === "company");
  if (step === 2) return keys.filter((k) => k.startsWith("grants"));
  return keys;
}

export function useErrors(e: ForecastEvent, thisYear: number, saved?: ForecastEvent) {
  return useMemo(() => validateEvent(e, thisYear, saved), [e, thisYear, saved]);
}
