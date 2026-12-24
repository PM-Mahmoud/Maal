import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Bell, Bitcoin, BriefcaseBusiness, Calculator, CalendarDays, ChartLine, CircleCheck, CircleDollarSign, Copy, CreditCard, Gem,
  HandCoins, Info, Landmark, Link2, Lock, PiggyBank, RefreshCw, Scale, Sparkles, Wallet,
} from "lucide-react";
import {
  calculateZakat, daysUntil, EARLIEST_ZAKAT_DATE, fillFromAccounts, GOLD_KARATS, isInvalidAmount, itemCents, needsShare, nextZakatDate, NISAB_GRAMS, nisabRatioLabel, SILVER_PURITIES, SUPER_ESTIMATE_PERCENT, SUPER_PRESERVATION_AGE, toNumber, zakatDateError,
  type ZakatInput, type ZakatItem, type ZakatResult,
} from "../../../../../shared/zakat.mjs";
import { PageHeader } from "@/components/maal/page/PageHeader";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { supabaseAuth } from "@/integrations/api";
import { zakatDraftKey } from "@/lib/advisor-drafts.mjs";
import { ApiError, getMetalPrices, getPrefill, listRecords, saveRecord, type MetalPrices, type Prefill, type ZakatRecord } from "./api";
import { aud, audWhole, grams, niceDate, pct, priceDate, todayIso } from "./format";
import { Choice, EmailOffText, Field, ItemRow, lineNote, Note, noteShowsMoney, RadioCards, Row, Section, useEmailOff, ZkDialog } from "./parts";
import "./zakat.css";

type Str = string;
type Group = { items: ZakatItem[]; extra: Str };
type State = {
  zakatDate: Str;
  cash: Group;
  gold: { by: "weight" | "value"; grams: Str; karat: number; value: Str };
  silver: { by: "weight" | "value"; grams: Str; purity: number; value: Str };
  shares: Group & { holding: "investor" | "trader"; proxy: "estimate" | "known"; knownPercent: Str };
  crypto: Group;
  super: Group & { method: "estimate" | "full" | "withdrawable" | "leave_out"; withdrawable: Str };
  business: Str; owed: Str;
  debts: Group;
  nisabMetal: "silver" | "gold"; yearBasis: "lunar" | "gregorian";
  goldPrice: Str; silverPrice: Str; goldEdited: boolean; silverEdited: boolean;
  filledAt: Str | null;
  /** Loans left out when filling in from accounts, because they have no repayment. */
  noRepayment: Str[];
};

const emptyGroup = (): Group => ({ items: [], extra: "" });
const initial = (): State => ({
  zakatDate: todayIso(),
  cash: emptyGroup(),
  gold: { by: "weight", grams: "", karat: 22, value: "" },
  silver: { by: "weight", grams: "", purity: 925, value: "" },
  shares: { ...emptyGroup(), holding: "investor", proxy: "estimate", knownPercent: "" },
  crypto: emptyGroup(),
  super: { ...emptyGroup(), method: "estimate", withdrawable: "" },
  business: "", owed: "",
  debts: emptyGroup(),
  nisabMetal: "silver", yearBasis: "lunar",
  goldPrice: "", silverPrice: "", goldEdited: false, silverEdited: false,
  filledAt: null, noRepayment: [],
});

// The draft belongs to one member: another person using this browser tab must
// never see it. It is also cleared on log-out (integrations/api.ts).
function loadDraft(memberId: string): State | null {
  try { const raw = sessionStorage.getItem(zakatDraftKey(memberId)); return raw ? { ...initial(), ...JSON.parse(raw) } : null; } catch { return null; }
}

/** The calculator's inputs in the shape shared/zakat.mjs reads. */
export function toInput(s: State, live: boolean): ZakatInput {
  return {
    zakatDate: s.zakatDate, cash: s.cash, gold: s.gold, silver: s.silver, shares: s.shares, crypto: s.crypto, super: s.super,
    business: s.business, owed: s.owed, debts: s.debts, nisabMetal: s.nisabMetal, yearBasis: s.yearBasis,
    goldPrice: s.goldPrice, silverPrice: s.silverPrice, priceSource: live ? "live" : "entered",
  };
}

const priceText = (n: number | undefined) => (n === undefined ? "" : String(n));

export function ZakatPage() {
  const [memberId, setMemberId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void supabaseAuth.getUser().then(({ data }) => { if (live && data.user) setMemberId(String(data.user.id)); });
    return () => { live = false; };
  }, []);
  if (!memberId) return <div className="mp zk"><PageHeader title="Zakat" /></div>;
  return <ZakatCalculator key={memberId} memberId={memberId} />;
}

function ZakatCalculator({ memberId }: { memberId: string }) {
  const [s, setS] = useState<State>(() => loadDraft(memberId) || initial());
  const [open, setOpen] = useState<Record<string, boolean>>({ cash: true });
  const [prices, setPrices] = useState<MetalPrices | null>(null);
  const [pricesState, setPricesState] = useState<"loading" | "ok" | "failed">("loading");
  const [dialog, setDialog] = useState<null | "prefill" | "silver" | "how" | "save" | "sheet">(null);

  useEffect(() => { try { sessionStorage.setItem(zakatDraftKey(memberId), JSON.stringify(s)); } catch { /* storage off */ } }, [s, memberId]);

  useEffect(() => {
    let live = true;
    getMetalPrices().then((p) => {
      if (!live) return;
      setPrices(p);
      setPricesState(p.gold || p.silver ? "ok" : "failed");
      setS((cur) => ({
        ...cur,
        goldPrice: cur.goldEdited ? cur.goldPrice : priceText(p.gold?.perGram),
        silverPrice: cur.silverEdited ? cur.silverPrice : priceText(p.silver?.perGram),
      }));
    }).catch(() => { if (live) setPricesState("failed"); });
    return () => { live = false; };
  }, []);

  const set = useCallback(<K extends keyof State>(k: K, v: State[K]) => setS((cur) => ({ ...cur, [k]: v })), []);
  const r = useMemo(() => calculateZakat(toInput(s, true)), [s]);
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const line = (k: string) => r.lines.find((l) => l.key === k)!;
  const reset = () => { setS({ ...initial(), goldPrice: priceText(prices?.gold?.perGram), silverPrice: priceText(prices?.silver?.perGram) }); setOpen({ cash: true }); toast("Cleared. Start again whenever you’re ready."); };

  const applyPrefill = (p: Prefill, pick: Record<string, boolean>) => {
    setS((cur) => ({
      ...cur,
      cash: pick.cash ? fillFromAccounts(cur.cash, p.cash) : cur.cash,
      shares: pick.shares ? fillFromAccounts(cur.shares, p.shares) : cur.shares,
      crypto: pick.crypto && p.crypto ? fillFromAccounts(cur.crypto, p.crypto) : cur.crypto,
      super: pick.super ? fillFromAccounts(cur.super, p.super) : cur.super,
      debts: pick.debts ? fillFromAccounts(cur.debts, p.debts, cur.debts.items.length > 0 || cur.noRepayment.length > 0) : cur.debts,
      noRepayment: pick.debts ? p.noRepayment ?? [] : cur.noRepayment,
      filledAt: todayIso(),
    }));
    setOpen((o) => ({ ...o, cash: true, shares: !!(pick.shares && p.shares.length), crypto: !!(pick.crypto && p.crypto?.length), super: !!(pick.super && p.super.length) }));
    setDialog(null);
  };

  const toggleItem = (g: "cash" | "shares" | "crypto" | "super" | "debts", key: string) =>
    setS((cur) => ({ ...cur, [g]: { ...cur[g], items: cur[g].items.map((i) => (i.key === key ? { ...i, included: i.included === false } : i)) } }));

  const setShare = (g: "cash" | "shares" | "crypto" | "super" | "debts", key: string, share: string) =>
    setS((cur) => ({ ...cur, [g]: { ...cur[g], items: cur[g].items.map((i) => (i.key === key ? { ...i, share } : i)) } }));

  const goldLine = line("gold"), silverLine = line("silver"), sharesLine = line("shares"), cryptoLine = line("crypto"), superLine = line("super");
  const sectionRight = (cents: number | null | undefined, entered: boolean) =>
    !entered ? "Add" : cents === null ? "Needs a price" : audWhole(cents ?? 0);
  // A section with an amount we can't read says so, even when it is closed.
  const checkOr = (typed: string[], right: string) => (typed.some(isInvalidAmount) ? "Check amount" : right);
  const today = todayIso();
  const dateError = s.zakatDate ? zakatDateError(s.zakatDate, today) : null;
  const tone = (entered: boolean) => (entered ? "value" : "add") as "value" | "add";
  const goldPriceN = toNumber(s.goldPrice), silverPriceN = toNumber(s.silverPrice);

  return (
    <div className="mp zk">
      <PageHeader title="Zakat" />
      <div className="mp-body zk-body">
        <h1 className="zk-page-title">Zakat</h1>
        <div className="zk-lede-row">
          <p className="mp-lede">Add what you own on your zakat date, take off debts due now, and see your zakat. Open only the sections you need.</p>
          <Link to="/app/services/zakat/past-years" className="mh-btn-outline zk-btn zk-btn--outline"><CalendarDays aria-hidden />Past years</Link>
        </div>

        <div className="zk-grid">
          <div className="zk-main">
            {/* Header card: date and prefill */}
            <div className="mp-card zk-headcard">
              <div className="zk-eyebrow-row">
                <p className="zk-eyebrow">Zakat calculator</p>
                <span className="zk-badge zk-badge--quiet">Estimate · not a fatwa</span>
              </div>
              <h2 className="zk-h2">What you own on your zakat date</h2>
              <div className="zk-head-grid">
                <div className="zk-field">
                  <label htmlFor="zk-date" className="zk-label">Your zakat date</label>
                  <div className="zk-input zk-input--date">
                    <CalendarDays aria-hidden className="zk-affix-icon" />
                    <input id="zk-date" type="date" min={EARLIEST_ZAKAT_DATE} max={today} value={s.zakatDate} onChange={(e) => set("zakatDate", e.target.value)}
                      aria-invalid={dateError ? true : undefined} aria-describedby={dateError ? "zk-date-err zk-date-hint" : "zk-date-hint"} />
                  </div>
                  {dateError && <p id="zk-date-err" className="zk-field-err" role="alert">{dateError}</p>}
                  <p id="zk-date-hint" className="zk-hint">Pick one date and use it every {s.yearBasis === "lunar" ? "lunar" : ""} year.</p>
                </div>
                {s.filledAt ? (
                  <div className="zk-callout">
                    <p><CircleCheck aria-hidden className="zk-callout-icon" />Filled in from your accounts {s.filledAt === todayIso() ? "today" : `on ${niceDate(s.filledAt)}`}. Untick any line that doesn’t count.</p>
                    <button type="button" className="zk-textlink" onClick={() => setDialog("prefill")}><RefreshCw aria-hidden />Refresh balances</button>
                  </div>
                ) : (
                  <div className="zk-callout">
                    <p>Have accounts in HelloMaal? We can fill in your balances for you to check.</p>
                    <button type="button" className="zk-textlink" onClick={() => setDialog("prefill")}><Link2 aria-hidden />Fill in from my accounts</button>
                  </div>
                )}
              </div>
            </div>

            {/* What you own */}
            <div className="mp-card zk-group">
              <p className="zk-eyebrow zk-eyebrow--muted">What you own</p>

              <Section id="zk-cash" icon={Wallet} title="Cash and bank" sub="Bank accounts, e-wallets and cash at home"
                right={checkOr([s.cash.extra], needsShare(s.cash) ? "Add your share" : sectionRight(line("cash").cents, line("cash").entered))} rightTone={tone(line("cash").entered)}
                open={!!open.cash} onToggle={() => toggle("cash")}>
                {s.cash.items.map((i) => (
                  <ItemRow key={i.key} icon={Landmark} item={i} onToggle={() => toggleItem("cash", i.key)} onShare={(v) => setShare("cash", i.key, v)} />
                ))}
                <Field label={s.cash.items.length ? "Cash at home and in e-wallets" : "Cash, bank and savings"} prefix="A$"
                  value={s.cash.extra} onChange={(v) => set("cash", { ...s.cash, extra: v })}
                  hint={<>{s.cash.items.length ? "" : "Every bank account, e-wallet and cash at home. "}Leave out interest you earned and give that away separately.</>} />
              </Section>

              <Section id="zk-gold" icon={Gem} title="Gold" sub="Jewellery, coins and bars"
                right={checkOr([s.gold.by === "value" ? s.gold.value : s.gold.grams], sectionRight(goldLine.cents, goldLine.entered))} rightTone={tone(goldLine.entered)}
                open={!!open.gold} onToggle={() => toggle("gold")}>
                <Choice label="Enter your gold by" value={s.gold.by} onChange={(v) => set("gold", { ...s.gold, by: v })}
                  options={[{ value: "weight", label: "Weight", meta: "grams" }, { value: "value", label: "Value", meta: "A$" }]} />
                {s.gold.by === "weight" ? (
                  <>
                    <div className="zk-row2">
                      <Field label="Total weight" suffix="g" value={s.gold.grams} onChange={(v) => set("gold", { ...s.gold, grams: v })} money={false} />
                      <SelectField label="Karat" value={s.gold.karat} onChange={(v) => set("gold", { ...s.gold, karat: v })}
                        options={GOLD_KARATS.map((k) => ({ value: k, label: `${k}k` }))} />
                    </div>
                    {goldLine.pureGrams != null && (
                      <p className="zk-hint zk-hint--calc">
                        {grams(goldLine.pureGrams)} of pure gold
                        {goldPriceN ? <> × A${goldPriceN} a gram = <span className="mh-amount">{aud(goldLine.cents)}</span></> : " (add the gold price below to value it)"}
                      </p>
                    )}
                  </>
                ) : (
                  <Field label="Resale value" prefix="A$" value={s.gold.value} onChange={(v) => set("gold", { ...s.gold, value: v })}
                    hint="Ask a jeweller what they would pay for it today." />
                )}
                <Note icon={Scale}>Most scholars leave out jewellery you wear regularly, so you can leave it out. Hanafi scholars count it. Count jewellery you only wear on special occasions to be safe.</Note>
              </Section>

              <Section id="zk-silver" icon={CircleDollarSign} title="Silver" sub="Jewellery, coins and bars"
                right={checkOr([s.silver.by === "value" ? s.silver.value : s.silver.grams], sectionRight(silverLine.cents, silverLine.entered))} rightTone={tone(silverLine.entered)}
                open={!!open.silver} onToggle={() => toggle("silver")}>
                <Choice label="Enter your silver by" value={s.silver.by} onChange={(v) => set("silver", { ...s.silver, by: v })}
                  options={[{ value: "weight", label: "Weight", meta: "grams" }, { value: "value", label: "Value", meta: "A$" }]} />
                {s.silver.by === "weight" ? (
                  <>
                    <div className="zk-row2">
                      <Field label="Total weight" suffix="g" value={s.silver.grams} onChange={(v) => set("silver", { ...s.silver, grams: v })} money={false} />
                      <SelectField label="Purity" value={s.silver.purity} onChange={(v) => set("silver", { ...s.silver, purity: v })}
                        options={SILVER_PURITIES.map((p) => ({ value: p.value, label: p.label }))} />
                    </div>
                    {silverLine.pureGrams != null && (
                      <p className="zk-hint zk-hint--calc">
                        {grams(silverLine.pureGrams)} of pure silver
                        {silverPriceN ? <> × A${silverPriceN} a gram = <span className="mh-amount">{aud(silverLine.cents)}</span></> : " (add the silver price below to value it)"}
                      </p>
                    )}
                  </>
                ) : (
                  <Field label="Resale value" prefix="A$" value={s.silver.value} onChange={(v) => set("silver", { ...s.silver, value: v })}
                    hint="Ask a dealer what they would pay for it today." />
                )}
              </Section>

              <Section id="zk-shares" icon={ChartLine} title="Shares and ETFs" sub="Shares, ETFs and managed funds"
                right={checkOr([s.shares.extra], sharesLine.entered && sharesLine.cents === null ? "Needs a %" : sectionRight(sharesLine.cents, sharesLine.entered))} rightTone={tone(sharesLine.entered)}
                open={!!open.shares} onToggle={() => toggle("shares")}>
                {s.shares.items.map((i) => (
                  <ItemRow key={i.key} icon={ChartLine} item={i} onToggle={() => toggleItem("shares", i.key)} onShare={(v) => setShare("shares", i.key, v)} />
                ))}
                <Field label={s.shares.items.length ? "Other shares and funds" : "Value of your shares and funds"} prefix="A$"
                  value={s.shares.extra} onChange={(v) => set("shares", { ...s.shares, extra: v })} />
                <RadioCards label="Why do you hold them?" value={s.shares.holding} onChange={(v) => set("shares", { ...s.shares, holding: v })}
                  options={[
                    { value: "investor", title: "Long-term investor", text: "You plan to keep them, usually for years.", eyebrow: "Zakat on part of the value" },
                    { value: "trader", title: "Active trader", text: "You bought them to sell soon for a profit.", eyebrow: "Zakat on the full value" },
                  ]} />
                {s.shares.holding === "investor" && (
                  <>
                    <RadioCards label="How much of each holding counts" value={s.shares.proxy} onChange={(v) => set("shares", { ...s.shares, proxy: v })}
                      options={[
                        { value: "estimate", title: "Use the 25% estimate", text: "A common estimate for listed shares when you don’t know the figure." },
                        { value: "known", title: "I know the figure", text: "From the company, the fund or your scholar." },
                      ]} />
                    {s.shares.proxy === "known" && (
                      <Field label="Share of each holding that counts" suffix="%" money={false} value={s.shares.knownPercent}
                        onChange={(v) => set("shares", { ...s.shares, knownPercent: v })}
                        hint={r.warnings.includes("needs_shares_percent") ? "Add the % to count your shares." : undefined} />
                    )}
                  </>
                )}
                <p className="zk-hint">You pay zakat on your share of each company’s cash, money owed to it and stock for sale. Holdings are assumed to be halal.</p>
              </Section>

              <Section id="zk-crypto" icon={Bitcoin} title="Crypto" sub="Bitcoin, Ethereum and other coins"
                right={checkOr([s.crypto.extra], sectionRight(cryptoLine.cents, cryptoLine.entered))} rightTone={tone(cryptoLine.entered)}
                open={!!open.crypto} onToggle={() => toggle("crypto")}>
                {s.crypto.items.map((i) => (
                  <ItemRow key={i.key} icon={Bitcoin} item={i} onToggle={() => toggleItem("crypto", i.key)} onShare={(v) => setShare("crypto", i.key, v)} />
                ))}
                <Field label={s.crypto.items.length ? "Other crypto" : "Market value of your crypto"} prefix="A$"
                  value={s.crypto.extra} onChange={(v) => set("crypto", { ...s.crypto, extra: v })}
                  hint="Use the price on your zakat date, across every exchange and wallet." />
                <Note icon={Info}>Coins you can buy and sell on an exchange count at their full market value, however long you plan to hold them. Tokens you hold only to use a service, like utility or governance tokens, don’t count.</Note>
              </Section>

              <Section id="zk-super" icon={PiggyBank} title="Super" sub="Your super fund balance"
                right={checkOr([superLine.method === "withdrawable" ? s.super.withdrawable : s.super.extra], superLine.method === "leave_out" ? (superLine.entered ? "Left out" : "Add") : sectionRight(superLine.cents, superLine.entered))}
                rightTone={superLine.entered ? "value" : "add"}
                open={!!open.super} onToggle={() => toggle("super")}>
                {s.super.items.map((i) => (
                  <ItemRow key={i.key} icon={PiggyBank} item={i} onToggle={() => toggleItem("super", i.key)} onShare={(v) => setShare("super", i.key, v)} />
                ))}
                <Field label={s.super.items.length ? "Other super" : "Super balance"} prefix="A$" value={s.super.extra} onChange={(v) => set("super", { ...s.super, extra: v })} />
                <RadioCards label="How should we count your super?" value={s.super.method} onChange={(v) => set("super", { ...s.super, method: v })}
                  options={[
                    { value: "estimate", title: `Count ${SUPER_ESTIMATE_PERCENT}% of the balance`, text: "For super invested in shares, like most balanced and growth options." },
                    { value: "full", title: "Count the full balance", text: "For super held in cash." },
                    { value: "withdrawable", title: "Count what I can withdraw now", text: "Zakat on what you could take out today, after tax." },
                    { value: "leave_out", title: "Leave it out for now", text: "Until you reach preservation age and can access it." },
                  ]} />
                {s.super.method === "withdrawable" && (
                  <Field label="What you could withdraw today, after tax" prefix="A$" value={s.super.withdrawable}
                    onChange={(v) => set("super", { ...s.super, withdrawable: v })}
                    hint="Before preservation age most people can’t withdraw super, so this is usually A$0. Your fund can tell you the figure." />
                )}
                <Note icon={Lock}>Super counts like a long-term share holding, even though it’s usually locked until your preservation age ({SUPER_PRESERVATION_AGE}). Property funds and defined benefit super don’t count until you receive them.</Note>
              </Section>

              <Section id="zk-business" icon={BriefcaseBusiness} title="Business assets" sub="Business cash, stock for sale, money customers owe"
                right={checkOr([s.business], sectionRight(line("business").cents, line("business").entered))} rightTone={tone(line("business").entered)}
                open={!!open.business} onToggle={() => toggle("business")}>
                <Field label="Business assets" prefix="A$" value={s.business} onChange={(v) => set("business", v)}
                  hint="Business cash, stock at its sale price, raw materials and money customers owe you. Not buildings or equipment." />
              </Section>

              <Section id="zk-owed" icon={HandCoins} title="Money owed to you" sub="Loans you expect to be repaid"
                right={checkOr([s.owed], sectionRight(line("owed").cents, line("owed").entered))} rightTone={tone(line("owed").entered)}
                open={!!open.owed} onToggle={() => toggle("owed")}>
                <Field label="Money owed to you" prefix="A$" value={s.owed} onChange={(v) => set("owed", v)}
                  hint="Only count loans you expect to get back." />
              </Section>
            </div>

            {/* What you owe now */}
            <div className="mp-card zk-group">
              <p className="zk-eyebrow zk-eyebrow--muted">What you owe now</p>
              {s.debts.items.map((i) => (
                <ItemRow key={i.key} icon={CreditCard} item={i} onToggle={() => toggleItem("debts", i.key)} onShare={(v) => setShare("debts", i.key, v)} />
              ))}
              <Field label={s.debts.items.length ? "Other debts and bills due" : "Debts and bills due"} prefix="A$"
                value={s.debts.extra} onChange={(v) => set("debts", { ...s.debts, extra: v })} />
              {s.noRepayment.length > 0 && (
                <Note icon={Info}>{listNames(s.noRepayment)} {s.noRepayment.length === 1 ? "isn’t" : "aren’t"} included, because there’s no monthly repayment saved. Add what’s due above.</Note>
              )}
              <Note icon={Info}>Take off debts and bills due now, and up to 12 months of repayments on longer loans. Don’t take off your whole mortgage.</Note>
            </div>

            {/* Nisab and rate */}
            <div className="mp-card zk-group">
              <p className="zk-eyebrow zk-eyebrow--muted">Nisab and rate</p>
              <Choice label="Measure the nisab in" value={s.nisabMetal} onChange={(v) => set("nisabMetal", v)}
                info={<button type="button" className="zk-info" aria-label="Why we suggest silver" onClick={() => setDialog("silver")}><Info aria-hidden /></button>}
                options={[
                  { value: "silver", label: "Silver", badge: "Preferred", meta: `${NISAB_GRAMS.silver} g` },
                  { value: "gold", label: "Gold", meta: `${NISAB_GRAMS.gold} g` },
                ]} />
              <p className="zk-hint zk-hint--tight">We suggest silver. It’s the lower threshold, and the usual advice when your wealth is a mix of things. You can use gold if your scholar does.</p>
              <div className="zk-row2 zk-row2--even">
                <Field label="Silver price per gram (pure)" prefix="A$" suffix="/ g" value={s.silverPrice} placeholder="0.00"
                  onChange={(v) => setS((c) => ({ ...c, silverPrice: v, silverEdited: true }))}
                  hint={priceHint("silver", s.silverEdited, pricesState, prices, s.zakatDate, today)} />
                <Field label="Gold price per gram (24k)" prefix="A$" suffix="/ g" value={s.goldPrice} placeholder="0.00"
                  onChange={(v) => setS((c) => ({ ...c, goldPrice: v, goldEdited: true }))}
                  hint={priceHint("gold", s.goldEdited, pricesState, prices, s.zakatDate, today)} />
              </div>
              <Choice label="Your zakat year" value={s.yearBasis} onChange={(v) => set("yearBasis", v)}
                options={[{ value: "lunar", label: "Lunar (Hijri)", meta: "2.5%" }, { value: "gregorian", label: "Gregorian", meta: "2.577%" }]} />
              <p className="zk-hint zk-hint--tight">A Gregorian year is about 11 days longer, so the rate goes up to 2.577%.</p>
            </div>
          </div>

          {/* Summary */}
          <aside className="zk-side" aria-label="Zakat due">
            <div className="mp-card zk-summary">
              <Summary r={r} s={s} onSave={() => setDialog("save")} onReset={reset} onHow={() => setDialog("how")} />
            </div>
            <AskCard />
          </aside>
        </div>

        <p className="zk-fine">Zakat estimates use the values you confirm and today’s metal prices. They are general information only and not a religious ruling (fatwa). Scholars differ on some assets, so ask a qualified scholar about your situation.</p>
      </div>

      {/* Floating Zakat due bar (phones) */}
      <div className="zk-float" role="region" aria-label="Zakat due">
        <div>
          <p className="zk-eyebrow">Zakat due</p>
          <p className="zk-float-amt mh-amount">{r.status === "above" ? aud(r.dueCents) : r.status === "below" ? aud(0) : "—"}</p>
        </div>
        <button type="button" className="mh-btn-outline zk-btn zk-btn--outline" onClick={() => setDialog("sheet")}>Breakdown</button>
      </div>

      <PrefillDialog askedForDebts={s.noRepayment.length > 0} typed={{ cash: s.cash, shares: s.shares, crypto: s.crypto, super: s.super, debts: s.debts }} open={dialog === "prefill"} onClose={() => setDialog(null)} onApply={applyPrefill} />
      <SilverDialog open={dialog === "silver"} onClose={() => setDialog(null)} goldPrice={goldPriceN} silverPrice={silverPriceN} />
      <HowDialog open={dialog === "how"} onClose={() => setDialog(null)} r={r} />
      <SaveDialog open={dialog === "save"} onClose={() => setDialog(null)} r={r} s={s} live={!s.goldEdited && !s.silverEdited && pricesState === "ok"} />
      <ZkDialog open={dialog === "sheet"} onOpenChange={(o) => setDialog(o ? "sheet" : null)} title="Zakat due">
        <Summary r={r} s={s} onSave={() => setDialog("save")} onReset={() => { reset(); setDialog(null); }} onHow={() => setDialog("how")} inSheet />
      </ZkDialog>
    </div>
  );
}

function priceHint(metal: "gold" | "silver", edited: boolean, state: "loading" | "ok" | "failed", prices: MetalPrices | null, zakatDate: string, today: string) {
  if (edited) return "You entered this price.";
  if (state === "loading") return "Loading today’s price…";
  const q = prices?.[metal];
  if (!q) return `We couldn’t load today’s ${metal} price. Enter it from a bullion dealer.`;
  if (zakatDate && zakatDate < today) return `Today’s price, ${priceDate(q.asOf)}. Enter the price on ${niceDate(zakatDate)} instead.`;
  return `Live price, ${priceDate(q.asOf)}. You can change it.`;
}

/** "Car loan", "Car loan and Home loan", "A, B and C". */
const listNames = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** What to fill in before there is a result, one line each. */
function missingText(r: ZakatResult): string[] {
  const has = (w: string) => r.warnings.includes(w);
  return [
    has("invalid_amount") && "One of your amounts isn’t a number we can read. Check it to see your zakat.",
    has("needs_share") && "Enter your share of each joint account, from 0 to 100%.",
    has("needs_gold_price") && "Add the gold price to count your gold.",
    has("needs_silver_price") && "Add the silver price to count your silver.",
    has("needs_shares_percent") && "Add the % of your shares that counts.",
    !r.nisabCents && !has(`needs_${r.nisabMetal}_price`) && `Add today’s ${r.nisabMetal} price to check the nisab.`,
  ].filter((t): t is string => !!t);
}

/** Whether the result leans on today's live price for an earlier date. */
const usesTodaysPrice = (r: ZakatResult, s: State) => !!s.zakatDate && s.zakatDate < todayIso() && (
  !(r.nisabMetal === "gold" ? s.goldEdited : s.silverEdited)
  || r.lines.some((l) => l.pureGrams != null && !(l.key === "gold" ? s.goldEdited : s.silverEdited)));

function SelectField({ label, value, onChange, options }: { label: string; value: number; onChange: (v: number) => void; options: { value: number; label: string }[] }) {
  const id = `zk-sel-${label.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <div className="zk-field">
      <label htmlFor={id} className="zk-label">{label}</label>
      <div className="zk-input zk-input--select">
        <select id={id} value={value} onChange={(e) => onChange(Number(e.target.value))}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
    </div>
  );
}

function Summary({ r, s, onSave, onReset, onHow, inSheet }: { r: ZakatResult; s: State; onSave: () => void; onReset: () => void; onHow: () => void; inSheet?: boolean }) {
  const shown = r.lines.filter((l) => l.entered);
  const nisabLabel = `${r.nisabMetal === "silver" ? "Silver" : "Gold"} nisab ${r.nisabCents ? audWhole(r.nisabCents) : "—"}`;
  const fill = r.nisabCents ? Math.min(1, r.zakatableCents / Math.max(r.nisabCents, 1)) : 0;
  const formula = `(what you own − debts due now) × ${pct(r.ratePercent)}`;
  const canSave = (r.status === "above" || r.status === "below") && !zakatDateError(s.zakatDate, todayIso());
  // Whole dollars can round a near miss up to the nisab itself, so show cents then.
  const near = r.nisabCents !== null && audWhole(r.zakatableCents) === audWhole(r.nisabCents);
  const under = near ? aud : audWhole;

  const copy = async () => {
    const rows = [
      `Zakat estimate · ${niceDate(s.zakatDate)}`,
      ...shown.map((l) => `+ ${l.label}: ${l.cents === null ? "—" : aud(l.cents)}${lineNote(l) ? ` (${lineNote(l)})` : ""}`),
      `− Debts due now: ${aud(r.debtsCents)}`,
      `= Zakatable wealth: ${aud(r.zakatableCents)}`,
      `Nisab: ${r.nisabGrams} g of ${r.nisabMetal} = ${r.nisabCents ? aud(r.nisabCents) : "—"} (silver A$${s.silverPrice || "—"}/g, gold A$${s.goldPrice || "—"}/g)`,
      `× Zakat rate: ${pct(r.ratePercent)} (${r.yearBasis === "lunar" ? "lunar year" : "Gregorian year"})`,
      `= Zakat due: ${r.status === "above" ? aud(r.dueCents) : r.status === "below" ? "A$0.00 (below nisab)" : "—"}`,
      "",
      "Nisab and rates: AAOIFI Shariah Standard No. 35. An estimate, not a fatwa. Ask a qualified scholar about your situation.",
    ];
    try { await navigator.clipboard.writeText(rows.join("\n")); toast.success("Copied your calculation."); }
    catch { toast.error("Couldn’t copy. Select the breakdown and copy it instead."); }
  };

  return (
    <div className="zk-sum">
      {!inSheet && <p className="zk-eyebrow">Zakat due</p>}
      <p className="zk-big mh-amount" aria-live="polite">
        {r.status === "above" ? aud(r.dueCents) : r.status === "below" ? aud(0) : r.status === "empty" ? aud(0) : "—"}
      </p>
      {r.status === "empty" && <p className="zk-sum-text">Add what you own to see your zakat.</p>}
      {r.status === "needs_price" && missingText(r).map((t) => <p key={t} className="zk-sum-text">{t}</p>)}
      {r.status === "above" && (
        <p className="zk-sum-status"><span className="zk-badge">Above nisab</span>{canSave && <span>Due by {niceDate(s.zakatDate)}</span>}</p>
      )}
      {r.status === "below" && (
        <>
          <p className="zk-sum-status"><span className="zk-badge zk-badge--quiet">Below nisab</span><span>No zakat due this year</span></p>
          <p className="zk-sum-text">Your zakatable wealth of <span className="mh-amount">{under(r.zakatableCents)}</span> is under the {under(r.nisabCents)} nisab, so no zakat is due.</p>
        </>
      )}
      {(r.status === "above" || r.status === "below") && (
        <div className="zk-bar-wrap">
          <div className="zk-bar-labels"><span>Zakatable wealth vs nisab</span><span>{nisabLabel}</span></div>
          <div className="zk-bar" role="img" aria-label={nisabRatioLabel(r.nisabRatio) || ""}><span style={{ width: `${Math.round(fill * 100)}%` }} /></div>
          <p className="zk-hint mh-amount">{nisabRatioLabel(r.nisabRatio)}</p>
        </div>
      )}
      {r.status !== "empty" && r.status !== "needs_price" && usesTodaysPrice(r, s) && (
        <Note icon={Info}>This uses today’s metal price, not the price on {niceDate(s.zakatDate)}. Enter that day’s price under Nisab and rate if you have it.</Note>
      )}

      <dl className="zk-breakdown">
        {r.status === "empty" ? (
          <>
            <Row label="What you own" value="—" />
            <Row sign="−" label="Debts due now" value="—" />
            <Row sign="=" label="Zakatable wealth" value="—" strong />
          </>
        ) : (
          <>
            {shown.map((l, i) => (
              <Row key={l.key} sign={i === 0 ? undefined : "+"} label={l.label} note={lineNote(l)} noteMoney={noteShowsMoney(l)}
                value={l.key === "super" && l.method === "leave_out" ? "—" : l.cents === null ? "—" : aud(l.cents)} />
            ))}
            <Row sign="−" label="Debts due now" value={aud(r.debtsCents)} />
            <Row sign="=" label="Zakatable wealth" value={r.status === "needs_price" && r.warnings.length ? "—" : aud(r.zakatableCents)} strong />
          </>
        )}
        <Row sign="×" label="Zakat rate" note={r.yearBasis === "lunar" ? "Lunar year" : "Gregorian year"} value={pct(r.ratePercent)} plain />
        {r.status === "below" ? (
          <>
            <Row sign="=" label="Zakat due" value={aud(r.rawDueCents)} strong struck />
            <Row label="Below nisab, not due" value={aud(0)} strong />
          </>
        ) : (
          <Row sign="=" label="Zakat due" value={r.status === "above" ? aud(r.dueCents) : "—"} strong />
        )}
      </dl>
      <p className="zk-hint">{formula}</p>

      <button type="button" className="mh-btn-ink zk-btn zk-btn--primary" disabled={!canSave} onClick={onSave}>Save for this year</button>
      <div className="zk-sum-actions">
        <button type="button" className="mh-btn-outline zk-btn zk-btn--outline" onClick={copy} disabled={r.status === "empty" || r.status === "needs_price"}><Copy aria-hidden />Copy</button>
        <button type="button" className="mh-btn-outline zk-btn zk-btn--outline" onClick={onReset}><RefreshCw aria-hidden />Reset</button>
      </div>
      <p className="zk-foot">Follows AAOIFI Shariah Standard No. 35. Zakat is due on wealth that stays above the nisab for a full lunar year. Ask a qualified scholar about your situation.{" "}
        <button type="button" className="zk-textlink zk-textlink--inline" onClick={onHow}>How it’s worked out</button></p>
    </div>
  );
}

function AskCard() {
  return (
    <div className="mp-card zk-ask">
      <p className="zk-ask-title"><Sparkles aria-hidden />Not sure what counts?</p>
      <p className="zk-sum-text">Ask HelloMaal AI about zakat on your super, shares or gold.</p>
      <button type="button" className="mh-btn-outline zk-btn zk-btn--outline" onClick={() => openAdvisorPopup({ question: "How does zakat work on super, shares, crypto and gold in Australia?" })}>
        <Sparkles aria-hidden />Ask about zakat
      </button>
    </div>
  );
}

/* ---------- Dialogs ---------- */

function PrefillDialog({ typed, askedForDebts, open, onClose, onApply }: { typed: Record<string, Group>; askedForDebts: boolean; open: boolean; onClose: () => void; onApply: (p: Prefill, pick: Record<string, boolean>) => void }) {
  const [p, setP] = useState<Prefill | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<Record<string, boolean>>({ cash: true, shares: true, crypto: true, super: true, debts: true });
  useEffect(() => {
    if (!open) return;
    setP(null); setErr(null);
    getPrefill().then(setP).catch((e: Error) => setErr(e.message));
  }, [open]);
  // What filling in will really add: shares and unticked lines already set are kept.
  const merged = (g: { k: string; list: Prefill["cash"] }) => fillFromAccounts(typed[g.k], g.list);
  const sum = (g: { k: string; list: Prefill["cash"] }) => merged(g).items.reduce((a, i) => a + (i.included === false ? 0 : itemCents(i)), 0);
  const groups = p ? ([
    { k: "cash", icon: Wallet, title: "Cash and bank", sub: `${p.cash.length} account${p.cash.length === 1 ? "" : "s"}`, list: p.cash },
    { k: "shares", icon: ChartLine, title: "Shares and ETFs", sub: `${p.shares.length} holding${p.shares.length === 1 ? "" : "s"}`, list: p.shares },
    { k: "crypto", icon: Bitcoin, title: "Crypto", sub: `${(p.crypto ?? []).length} holding${(p.crypto ?? []).length === 1 ? "" : "s"} · full market value`, list: p.crypto ?? [] },
    { k: "super", icon: PiggyBank, title: "Super", sub: `${p.super.length} fund${p.super.length === 1 ? "" : "s"} · you choose how it counts`, list: p.super },
    { k: "debts", icon: CreditCard, title: "Debts due now", sub: p.debts.map((d) => d.label).join(", ") || "None", list: p.debts },
  ] as const).filter((g) => g.list.length || typed[g.k].items.length) : []; // a line that is gone still needs clearing
  const asksShare = groups.some((g) => needsShare(merged(g)));
  const replaced = groups.filter((g) => pick[g.k] && typed[g.k].extra.trim() && !typed[g.k].items.length && !(g.k === "debts" && askedForDebts)).map((g) => g.title.toLowerCase());
  return (
    <ZkDialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} icon={Link2} title="Fill this in from your accounts?"
      description="We can add today’s balances from your accounts in HelloMaal. You can untick any line that doesn’t count."
      footer={<>
        <button type="button" className="zk-btn zk-btn--ghost" onClick={onClose}>I’ll enter it myself</button>
        <button type="button" className="mh-btn-ink zk-btn zk-btn--primary" disabled={!p || !groups.some((g) => pick[g.k])} onClick={() => p && onApply(p, pick)}>Fill it in</button>
      </>}>
      {err && <p className="zk-error" role="alert">{err}</p>}
      {!p && !err && <p className="zk-sum-text">Loading your balances…</p>}
      {p && !groups.length && !p.partner?.length && <p className="zk-sum-text">We couldn’t find any balances yet. Add your accounts first, or enter your figures yourself.</p>}
      {groups.length > 0 && (
        <div className="zk-pick">
          {groups.map((g) => (
            <label key={g.k} className="zk-pick-row">
              <span className="zk-check">
                <input type="checkbox" checked={!!pick[g.k]} onChange={() => setPick((x) => ({ ...x, [g.k]: !x[g.k] }))} />
                <CheckIcon />
              </span>
              <span className="zk-item-icon" aria-hidden><g.icon /></span>
              <span className="zk-item-text"><span className="zk-item-label">{g.title}</span><span className="zk-item-sub">{g.sub}</span></span>
              <span className="zk-item-amt mh-amount">{needsShare(merged(g)) && !sum(g) ? "—" : aud(sum(g))}</span>
            </label>
          ))}
        </div>
      )}
      {replaced.length > 0 && <p className="zk-hint">This replaces the amounts you typed for {listNames(replaced)}, so nothing counts twice.</p>}
      {asksShare && <p className="zk-hint">Joint accounts aren’t in these totals yet. Zakat is on what you own yourself, so we’ll ask how much of each one is yours.</p>}
      {!!p?.partner?.length && <p className="zk-hint">{listNames(p.partner)} {p.partner.length === 1 ? "belongs" : "belong"} to your partner, so {p.partner.length === 1 ? "it isn’t" : "they aren’t"} included. They work out their own zakat.</p>}
      {!!p?.noRepayment?.length && <p className="zk-hint">{listNames(p.noRepayment)} {p.noRepayment.length === 1 ? "has" : "have"} no monthly repayment saved, so {p.noRepayment.length === 1 ? "it isn’t" : "they aren’t"} included. Add what’s due yourself.</p>}
      <p className="zk-hint">Gold, silver, business assets and money owed to you aren’t in your accounts, so you add those yourself.{p?.left.length ? ` Property doesn’t count unless you bought it to sell, so it isn’t included.` : ""}</p>
    </ZkDialog>
  );
}

const CheckIcon = () => <svg viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>;

function SilverDialog({ open, onClose, goldPrice, silverPrice }: { open: boolean; onClose: () => void; goldPrice: number | null; silverPrice: number | null }) {
  const nis = (g: number, p: number | null) => (p ? audWhole(Math.round(g * p * 100)) : "—");
  return (
    <ZkDialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} icon={Scale} title="Why we suggest silver"
      description="The nisab is the least you need to own before zakat is due. Scholars measure it in silver or gold."
      footer={<button type="button" className="mh-btn-ink zk-btn zk-btn--primary" onClick={onClose}>Got it</button>}>
      <div className="zk-box">
        <div className="zk-box-row"><span className="zk-muted">Silver · {NISAB_GRAMS.silver} g × {silverPrice ? `A$${silverPrice}` : "—"}</span><span className="zk-box-end"><span className="zk-badge">Preferred</span><strong>{nis(NISAB_GRAMS.silver, silverPrice)}</strong></span></div>
        <div className="zk-box-row"><span className="zk-muted">Gold · {NISAB_GRAMS.gold} g × {goldPrice ? `A$${goldPrice}` : "—"}</span><strong>{nis(NISAB_GRAMS.gold, goldPrice)}</strong></div>
      </div>
      <ul className="zk-ticks">
        <li><CheckIcon />Silver gives the lower threshold, so more people who can afford to give, do.</li>
        <li><CheckIcon />It’s the usual advice when your wealth is a mix of cash, shares and gold.</li>
        <li><CheckIcon />Many scholars use gold, especially if all you own is gold. Follow your scholar’s view.</li>
      </ul>
      <p className="zk-hint">Some bodies use 612.36 g of silver and 87.48 g of gold. We use 595 g and 85 g, from AAOIFI Shariah Standard No. 35. Prices update daily.</p>
    </ZkDialog>
  );
}

function HowDialog({ open, onClose, r }: { open: boolean; onClose: () => void; r: ZakatResult }) {
  const steps = [
    ["Pick your zakat date", "Add up what you own on that day, once every lunar year (the hawl)."],
    ["Add what counts", "Cash, gold, silver, shares, crypto, super, business assets and money owed to you. Your home, car and personal things don’t count."],
    ["Take off debts due now", "Bills and debts due now, and up to 12 months of repayments on longer loans."],
    ["Check against the nisab", "If what’s left is at or above the nisab (silver 595 g or gold 85 g), zakat is due."],
    ["Work out the zakat", "2.5% on a lunar year, or 2.577% on a Gregorian year, which is about 11 days longer."],
  ];
  return (
    <ZkDialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} icon={Calculator} title="How your zakat is worked out" wide
      footer={<button type="button" className="mh-btn-ink zk-btn zk-btn--primary" onClick={onClose}>Close</button>}>
      <ol className="zk-steps">
        {steps.map(([t, d], i) => (
          <li key={t}><span className="zk-step-n" aria-hidden>{i + 1}</span><span><strong>{t}</strong><span>{d}</span></span></li>
        ))}
      </ol>
      <div className="zk-box">
        <p className="zk-eyebrow zk-eyebrow--muted">Your numbers</p>
        <p className="zk-muted">(what you own − debts due now) × {pct(r.ratePercent)} = zakat</p>
        {r.status === "above" || r.status === "below" ? (
          <p className="zk-box-strong mh-amount">({aud(r.ownCents)} − {aud(r.debtsCents)}) × {pct(r.ratePercent)} = {aud(r.rawDueCents)}{r.status === "below" ? ", but you’re below the nisab, so none is due" : ""}</p>
        ) : r.status === "needs_price" ? missingText(r).map((t) => <p key={t} className="zk-box-strong">{t}</p>)
          : <p className="zk-box-strong">Add what you own to see your numbers.</p>}
      </div>
      <p className="zk-hint">Based on AAOIFI Shariah Standard No. 35 (Zakah). The people who can receive zakat are named in the Qur’an (9:60). Crypto counts at full market value. Long-term shares and super invested in shares count at 25%. Ask a qualified scholar about your situation.</p>
    </ZkDialog>
  );
}

function SaveDialog({ open, onClose, r, s, live }: { open: boolean; onClose: () => void; r: ZakatResult; s: State; live: boolean }) {
  const [paid, setPaid] = useState(false);
  const [remind, setRemind] = useState(true);
  const [busy, setBusy] = useState(false);
  const emailOff = useEmailOff(open);
  // The year already saved for this date, "none", or null while checking.
  const [existing, setExisting] = useState<ZakatRecord | "none" | null>(null);
  const next = s.zakatDate ? nextZakatDate(s.zakatDate, r.yearBasis) : null;
  const wait = next ? daysUntil(next, todayIso()) : null;
  const passed = wait !== null && wait < 0;
  const findSaved = async () => (await listRecords()).records.find((x) => x.zakat_date === s.zakatDate);
  const show = (found?: ZakatRecord) => {
    setExisting(found ?? "none");
    if (found) { setPaid(!!found.paid_at); setRemind(found.reminder_on); }
  };
  // Start fresh each time it opens: a tick from another year must not carry over.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setPaid(false); setRemind(true); setExisting(null);
    findSaved().then((found) => { if (live) show(found); })
      .catch(() => { if (live) setExisting("none"); }); // the server still checks before replacing
    return () => { live = false; };
  }, [open, s.zakatDate]);
  const replacing = existing !== null && existing !== "none";
  const save = async () => {
    setBusy(true);
    try {
      await saveRecord({ input: toInput(s, live), paid, reminder: remind && !passed, ifExists: replacing ? "replace" : "ask" });
      toast.success("Saved. You’ll find it in Past years.");
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
      // Show the saved year, with its paid status, before offering to replace it.
      if (e instanceof ApiError && e.code === "date_exists") await findSaved().then(show).catch(() => {});
    }
    finally { setBusy(false); }
  };
  return (
    <ZkDialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} icon={CalendarDays} title="Save your zakat for this year"
      footer={<>
        <button type="button" className="zk-btn zk-btn--ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="mh-btn-ink zk-btn zk-btn--primary" onClick={save} disabled={busy || existing === null}>{busy ? "Saving…" : replacing ? "Replace" : "Save"}</button>
      </>}>
      {replacing && (
        <Note icon={Info}>You already saved zakat for {niceDate(s.zakatDate)} (<span className="mh-amount">{aud(Number(existing.due_cents))}</span>{existing.paid_at ? ", paid" : ""}). Saving now replaces it.</Note>
      )}
      <div className="zk-box">
        <div className="zk-box-row"><span className="zk-muted">Zakat date</span><strong>{niceDate(s.zakatDate)}</strong></div>
        <div className="zk-box-row"><span className="zk-muted">Zakat due</span><strong className="mh-amount">{aud(r.dueCents)}</strong></div>
        <div className="zk-box-row"><span className="zk-muted">Nisab and year</span><strong>{r.nisabMetal === "silver" ? "Silver" : "Gold"} · {r.yearBasis === "lunar" ? "lunar" : "Gregorian"} year</strong></div>
      </div>
      <label className="zk-tick">
        <span className="zk-check"><input type="checkbox" checked={paid} onChange={() => setPaid(!paid)} /><CheckIcon /></span>
        <span><strong>I’ve paid it</strong><span className="zk-hint">Tick this once you’ve given it. You can change it later. HelloMaal doesn’t take payments.</span></span>
      </label>
      <div className="zk-remind">
        <Bell aria-hidden />
        <span><strong id="zk-remind-label">Remind me before my next zakat date</strong>
          <span className="zk-hint">{!next || wait === null ? "Pick your zakat date first."
            : passed ? `${niceDate(next)} has already passed, so there’s nothing to remind you about.`
            : <>{niceDate(next)}, one {r.yearBasis === "lunar" ? "lunar" : "Gregorian"} year after this one. {emailOff ? <EmailOffText />
              : wait < 7 ? "That’s less than a week away, so we’ll email you in the next day." : "We’ll email you 7 days before."}</>}</span></span>
        <button type="button" role="switch" aria-checked={remind && !passed} disabled={passed} aria-labelledby="zk-remind-label" className="zk-switch" onClick={() => setRemind(!remind)}><span /></button>
      </div>
      <p className="zk-lock"><Lock aria-hidden />Saved to your account. Only you can see it.</p>
    </ZkDialog>
  );
}
