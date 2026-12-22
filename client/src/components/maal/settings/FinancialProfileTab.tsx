// Settings → Financial profile (Figma 127:1006, drawers 127:1402 + spec board
// 127:1852, Complete your details 128:1989; mobile 554:159815 + sheet
// 554:160329). Seven sections; each opens a drawer (sheet on phones). The
// banner opens a full-screen stepper through the sections not done yet.
// Rules and storage: lib/financial-profile.js via /api/v1/financial-profile.
import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Baby, ChartPie, ChevronRight, CircleCheck, CircleDollarSign, CreditCard, PiggyBank, ScrollText, SlidersHorizontal, Sparkles, Umbrella, X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { getConstants } from "@/lib/au-constants";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { RISK_EDUCATION, RiskAssessmentDialog } from "./risk/RiskAssessmentDialog";
import { fetchRiskProfile, type RiskProfileState } from "./risk/api";
import {
  ApiError, EMPLOYMENT_OPTIONS, HOUSING_OPTIONS, TAX_RESIDENCY_OPTIONS, getFinancialProfile, money, saveFinancialSection,
  type FinancialProfile, type SectionKey,
} from "./api";
import { Card, Drawer, LoadError, SelectField, TextField, YesNoField } from "./ui";

const META: Record<SectionKey, { label: string; icon: LucideIcon; eyebrow: string; lede: (p: string | null) => string }> = {
  dependants: { label: "Dependants", icon: Baby, eyebrow: "Dependants", lede: () => "Children or others who rely on you financially." },
  income_tax: {
    label: "Income and tax", icon: CircleDollarSign, eyebrow: "Income and tax",
    lede: (p) => (p ? `Your income and ${p}’s help HelloMaal personalise its answers to you both.` : "Your income helps HelloMaal personalise its answers."),
  },
  super_savings: { label: "Super and savings", icon: PiggyBank, eyebrow: "Super and savings", lede: () => "Your super balance and what goes into it each year." },
  risk: { label: "Risk profile", icon: SlidersHorizontal, eyebrow: "Risk profile", lede: () => "How you feel about investment ups and downs." },
  debt_credit: { label: "Debt and credit", icon: CreditCard, eyebrow: "Debt and credit", lede: () => "Your home situation and the credit you use." },
  insurance: { label: "Insurance", icon: Umbrella, eyebrow: "Insurance", lede: () => "The cover you already have, inside or outside super." },
  estate: { label: "Estate planning", icon: ScrollText, eyebrow: "Estate planning", lede: () => "The documents that protect you and your family." },
};

type Draft = Record<string, unknown>;

/** The super guarantee rate in force today, as a percentage (shared/au-constants.json). */
const sgPercent = () => Math.round(getConstants().super.sgRate * 1000) / 10;

/** Section values → editable strings/booleans for the form. */
function draftFor(fp: FinancialProfile, s: SectionKey): Draft {
  const v = fp.values;
  const num = (n: number | null) => (n === null || n === undefined ? "" : money(n));
  switch (s) {
    case "dependants": return { has_dependants: v.dependants.has_dependants, count: v.dependants.count ? String(v.dependants.count) : "", ages: v.dependants.ages.join(", ") };
    case "income_tax": return {
      ...v.income_tax, annual_income: num(v.income_tax.annual_income), partner_annual_income: num(v.income_tax.partner_annual_income),
      hecs_balance: num(v.income_tax.hecs_balance), employment_status: v.income_tax.employment_status ?? "",
      partner_employment_status: v.income_tax.partner_employment_status ?? "", tax_residency: v.income_tax.tax_residency ?? "",
    };
    case "super_savings": return {
      ...v.super_savings, super_balance: num(v.super_savings.super_balance), salary_sacrifice: num(v.super_savings.salary_sacrifice),
      personal_contributions: num(v.super_savings.personal_contributions), sg_rate: v.super_savings.sg_rate === null ? String(sgPercent()) : String(v.super_savings.sg_rate),
    };
    case "debt_credit": return { ...v.debt_credit, housing: v.debt_credit.housing ?? "" };
    case "insurance": return { ...v.insurance };
    case "estate": return { ...v.estate };
    default: return {};
  }
}

/** Only send what the form shows (partner fields only with a partner). */
function bodyFor(s: SectionKey, d: Draft, hasPartner: boolean): Draft {
  if (s === "dependants") return d.has_dependants === false ? { has_dependants: false } : d;
  if (s === "income_tax" && !hasPartner) {
    const { partner_employment_status: _a, partner_annual_income: _b, ...rest } = d;
    return rest;
  }
  return d;
}

const moneyInput = (v: string) => {
  const n = v.replace(/[^\d]/g, "").slice(0, 9);
  return n ? "$" + Number(n).toLocaleString("en-AU") : "";
};

/** The fields of one section. Shared by the drawer and the stepper. */
function SectionFields({ section, draft, set, errors, partner, risk, onRisk }: {
  section: SectionKey; draft: Draft; set: (k: string, v: unknown) => void; errors: Record<string, string>;
  partner: string | null; risk: RiskProfileState | null; onRisk: () => void;
}) {
  const str = (k: string) => (draft[k] as string) ?? "";
  const yn = (k: string) => (typeof draft[k] === "boolean" ? (draft[k] as boolean) : null);
  const P = partner ?? "Partner";
  switch (section) {
    case "dependants":
      return (
        <>
          <YesNoField label="Do you have dependants?" value={yn("has_dependants")} onChange={(v) => set("has_dependants", v)} error={errors.has_dependants} />
          {yn("has_dependants") && (
            <>
              <TextField label="Number of dependants" inputMode="numeric" value={str("count")} onChange={(v) => set("count", v.replace(/\D/g, "").slice(0, 2))} error={errors.count} />
              <TextField label="Ages" value={str("ages")} onChange={(v) => set("ages", v.replace(/[^\d,\s]/g, ""))} placeholder="For example 4, 7" error={errors.ages} hint="Separate ages with commas." />
            </>
          )}
        </>
      );
    case "income_tax":
      return (
        <>
          <SelectField label="Your employment status" value={str("employment_status")} onChange={(v) => set("employment_status", v)} options={EMPLOYMENT_OPTIONS} error={errors.employment_status} />
          {partner && <SelectField label={`${P}’s employment status`} value={str("partner_employment_status")} onChange={(v) => set("partner_employment_status", v)} options={EMPLOYMENT_OPTIONS} error={errors.partner_employment_status} />}
          <TextField label="Your annual income before tax" inputMode="numeric" value={str("annual_income")} onChange={(v) => set("annual_income", moneyInput(v))} error={errors.annual_income} />
          {partner && <TextField label={`${P}’s annual income before tax`} inputMode="numeric" value={str("partner_annual_income")} onChange={(v) => set("partner_annual_income", moneyInput(v))} error={errors.partner_annual_income} />}
          <SelectField label="Tax residency" value={str("tax_residency")} onChange={(v) => set("tax_residency", v)} options={TAX_RESIDENCY_OPTIONS} error={errors.tax_residency} />
          <YesNoField label="Do you have private hospital cover?" value={yn("private_hospital")} onChange={(v) => set("private_hospital", v)} error={errors.private_hospital} />
          <p className="st-note">Private hospital cover can affect the Medicare levy surcharge.</p>
          <YesNoField label="Do you have a HECS-HELP debt?" value={yn("has_hecs")} onChange={(v) => set("has_hecs", v)} error={errors.has_hecs} />
          {yn("has_hecs") && <TextField label="HECS-HELP balance" inputMode="numeric" value={str("hecs_balance")} onChange={(v) => set("hecs_balance", moneyInput(v))} error={errors.hecs_balance} />}
        </>
      );
    case "super_savings":
      return (
        <>
          <TextField label="Super balance" inputMode="numeric" value={str("super_balance")} onChange={(v) => set("super_balance", moneyInput(v))} error={errors.super_balance} />
          <TextField label="Employer super guarantee (% of salary)" inputMode="decimal" value={str("sg_rate")} onChange={(v) => set("sg_rate", v.replace(/[^\d.]/g, "").slice(0, 5))} error={errors.sg_rate} hint={`The legal minimum is ${sgPercent()}%.`} />
          <TextField label="Salary sacrifice per year" inputMode="numeric" value={str("salary_sacrifice")} onChange={(v) => set("salary_sacrifice", moneyInput(v))} error={errors.salary_sacrifice} />
          <TextField label="Personal (after-tax) contributions per year" inputMode="numeric" value={str("personal_contributions")} onChange={(v) => set("personal_contributions", moneyInput(v))} error={errors.personal_contributions} />
          <YesNoField label="Are you saving with the First Home Super Saver scheme?" value={yn("fhss")} onChange={(v) => set("fhss", v)} />
          <YesNoField label="Do you have a self-managed super fund?" value={yn("smsf")} onChange={(v) => set("smsf", v)} />
        </>
      );
    case "risk": {
      // Risk profile drawer (Figma page 33: taken 493:4399, not taken 493:4521).
      const result = risk?.result ?? null;
      const taken = result?.completed_at ? new Date(result.completed_at) : null;
      return (
        <>
          <div className="rk-current">
            <span className="st-flabel">Your risk profile</span>
            <div className="rk-current-row">
              <b>{result ? result.label : "Not started"}</b>
              {taken && !Number.isNaN(taken.getTime()) && (
                <span className="st-badge" data-tone="quiet">Taken {taken.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}</span>
              )}
            </div>
            {result && <p className="st-note">{result.summary}</p>}
          </div>
          <button type="button" className={`st-btn st-btn--lg st-btn--block${result ? " st-btn--secondary" : ""}`} disabled={!risk} onClick={onRisk}>
            {result ? "Retake the assessment" : "Take the assessment"}
          </button>
          <div className="rk-used">
            <span className="st-flabel">Where it’s used</span>
            <p><ChartPie aria-hidden />Shown next to your allocation on Investments</p>
            <p><Sparkles aria-hidden />Helps HelloMaal AI explain things in context</p>
          </div>
          <p className="st-note rk-edu">{RISK_EDUCATION}</p>
        </>
      );
    }
    case "debt_credit":
      return (
        <>
          <SelectField label="Do you rent or own your home?" value={str("housing")} onChange={(v) => set("housing", v)} options={HOUSING_OPTIONS} error={errors.housing} />
          <YesNoField label="Do you have a credit card?" value={yn("credit_card")} onChange={(v) => set("credit_card", v)} />
          <YesNoField label="Do you use buy now, pay later?" value={yn("bnpl")} onChange={(v) => set("bnpl", v)} />
          <YesNoField label="Do you have a car loan?" value={yn("car_loan")} onChange={(v) => set("car_loan", v)} />
        </>
      );
    case "insurance":
      return (
        <>
          <YesNoField label="Do you have life cover (inside or outside super)?" value={yn("life_cover")} onChange={(v) => set("life_cover", v)} />
          <YesNoField label="Do you have income protection?" value={yn("income_protection")} onChange={(v) => set("income_protection", v)} />
          <YesNoField label="Do you have TPD cover?" value={yn("tpd")} onChange={(v) => set("tpd", v)} />
          <YesNoField label="Do you have private health cover?" value={yn("private_health")} onChange={(v) => set("private_health", v)} />
          <YesNoField label="Do you have home and contents insurance?" value={yn("home_contents")} onChange={(v) => set("home_contents", v)} />
        </>
      );
    case "estate":
      return (
        <>
          <YesNoField label="Do you have a valid will?" value={yn("will")} onChange={(v) => set("will", v)} />
          <YesNoField label="Have you made a binding death benefit nomination for your super?" value={yn("bdbn")} onChange={(v) => set("bdbn", v)} />
          <YesNoField label="Do you have an enduring power of attorney?" value={yn("epoa")} onChange={(v) => set("epoa", v)} />
          <YesNoField label="Have you appointed an enduring guardian?" value={yn("enduring_guardian")} onChange={(v) => set("enduring_guardian", v)} />
        </>
      );
  }
}

/** Form state + save for one section (used by the drawer and the stepper). */
function useSectionForm(fp: FinancialProfile | null, section: SectionKey | null, onSaved: (fp: FinancialProfile) => void) {
  const [draft, setDraft] = useState<Draft>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (fp && section) { setDraft(draftFor(fp, section)); setErrors({}); }
    // Reset only when the section changes, not after every save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);
  const set = (k: string, v: unknown) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setErrors((e) => { const n = { ...e }; delete n[k]; return n; });
  };
  async function save(): Promise<boolean> {
    if (!fp || !section || section === "risk") return true;
    setSaving(true);
    setErrors({});
    try {
      const next = await saveFinancialSection(section, bodyFor(section, draft, !!fp.partner));
      onSaved(next);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      else setErrors({ form: e instanceof Error ? e.message : "Could not save your details." });
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { draft, set, errors, saving, save };
}

export function FinancialProfileTab({ initialSection }: { initialSection?: SectionKey }) {
  const [fp, setFp] = useState<FinancialProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [risk, setRisk] = useState<RiskProfileState | null>(null);
  const [open, setOpen] = useState<SectionKey | null>(initialSection ?? null);
  const [riskOpen, setRiskOpen] = useState(false);
  const [flowOpen, setFlowOpen] = useState(false);

  async function load() {
    setError(null);
    try { setFp(await getFinancialProfile()); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load your financial profile."); }
  }
  useEffect(() => {
    void load();
    fetchRiskProfile().then(setRisk).catch(() => setRisk(null));
  }, []);

  const form = useSectionForm(fp, open, setFp);
  const partnerName = fp?.partner ? fp.partner.name.trim().split(/\s+/)[0] : null;

  async function saveDrawer() {
    if (await form.save()) { setOpen(null); toast.success("Saved."); }
  }

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!fp) return <div className="st-skel" style={{ minHeight: 400 }} aria-busy="true" aria-label="Loading your financial profile" />;

  const complete = fp.completedCount >= fp.total;
  const riskSaved = (r: RiskProfileState["result"]) => {
    setRisk((s) => (s ? { ...s, result: r } : s));
    void load();
  };

  return (
    <div className="st-fp-cols">
      <div className="st-fp-main">
        <button type="button" className="st-forest st-progress" data-complete={complete} onClick={() => { if (!complete) setFlowOpen(true); }}
          aria-label={complete ? `${fp.total} of ${fp.total} complete` : `${fp.completedCount} of ${fp.total} complete. Complete your profile`}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span className="st-eyebrow">{fp.completedCount} of {fp.total} complete</span>
            <strong>{complete ? "Your profile is complete. HelloMaal AI uses it to personalise your answers." : "Complete your profile to personalise your answers"}</strong>
            <span className="st-bar" aria-hidden><span style={{ width: `${(fp.completedCount / fp.total) * 100}%` }} /></span>
          </span>
          {!complete && <ChevronRight aria-hidden />}
        </button>

        <section className="st-card st-sections" aria-label="Profile sections">
          {fp.sections.map((s) => {
            const M = META[s];
            return (
              <button key={s} type="button" className="st-sec" aria-haspopup="dialog" onClick={() => setOpen(s)}>
                <span className="st-sec-tile"><M.icon aria-hidden /></span>
                <span className="st-sec-label">{M.label}</span>
                <span className="st-sec-state">
                  {fp.done[s] ? <><CircleCheck aria-hidden />Done</> : "Not started"}
                </span>
                <ChevronRight aria-hidden />
              </button>
            );
          })}
        </section>
      </div>

      <Card label="HelloMaal AI memory" labelId="st-memory" icon={<Sparkles aria-hidden />} className="st-memory">
        <p>HelloMaal AI keeps a short memory from your chats: details you tell it about yourself, such as your goals and plans. It uses them in future answers, and it doesn’t save questions you only ask about. You can see and edit what it remembers.</p>
        <Link to="/app/advisor" search={{ panel: "personalise" } as never} className="st-btn st-btn--block">Personalise your answers</Link>
      </Card>

      <Drawer
        open={!!open}
        onOpenChange={(o) => { if (!o) setOpen(null); }}
        title={open ? META[open].label : ""}
        footer={open && open !== "risk" ? (
          <>
            {form.errors.form && <p className="st-err" role="alert" style={{ marginBottom: 8 }}>{form.errors.form}</p>}
            <button type="button" className="st-btn st-btn--lg st-btn--block" disabled={form.saving} onClick={() => void saveDrawer()}>
              {form.saving ? "Saving…" : "Save"}
            </button>
          </>
        ) : undefined}
      >
        {open && (
          <SectionFields section={open} draft={form.draft} set={form.set} errors={form.errors} partner={partnerName}
            risk={risk} onRisk={() => { setOpen(null); setRiskOpen(true); }} />
        )}
      </Drawer>

      {riskOpen && risk && (
        <RiskAssessmentDialog
          questionnaire={risk.questions}
          initialAnswers={{ ...(risk.result?.answers ?? {}), ...(risk.ageBand && !risk.result?.answers?.age_band ? { age_band: risk.ageBand } : {}) }}
          onClose={() => setRiskOpen(false)}
          onSaved={riskSaved}
        />
      )}

      {flowOpen && (
        <CompleteDetails fp={fp} partner={partnerName} risk={risk} onSaved={setFp}
          onRisk={() => { setFlowOpen(false); setRiskOpen(true); }} onClose={() => setFlowOpen(false)} />
      )}
    </div>
  );
}

/** Complete your details (128:1989): one section per step, only those not done yet. */
function CompleteDetails({ fp, partner, risk, onSaved, onRisk, onClose }: {
  fp: FinancialProfile; partner: string | null; risk: RiskProfileState | null;
  onSaved: (fp: FinancialProfile) => void; onRisk: () => void; onClose: () => void;
}) {
  // The queue is fixed when the flow opens, so saving a step doesn't reshuffle it.
  const queue = useMemo(() => fp.sections.filter((s) => !fp.done[s]), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [i, setI] = useState(0);
  const section = queue[i] ?? null;
  const form = useSectionForm(fp, section, onSaved);
  const stepNo = section ? fp.sections.indexOf(section) + 1 : fp.total;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);

  async function next() {
    if (section === "risk") return onRisk();
    if (await form.save()) setI((n) => n + 1);
  }

  return (
    <div className="mh st-flow" role="dialog" aria-modal="true" aria-labelledby="st-flow-title">
      <div className="st-flow-top">
        <MaalLogo height={32} />
        <button type="button" className="st-iconbtn st-flow-close" aria-label="Close" onClick={onClose}><X aria-hidden /></button>
      </div>
      {section ? (
        <>
          <div className="st-stepper">
            <span>Step {stepNo} of {fp.total}</span>
            <div className="st-stepper-bars" aria-hidden>
              {fp.sections.map((s, n) => <span key={s} data-on={n < stepNo} />)}
            </div>
          </div>
          <form className="st-flow-form" noValidate onSubmit={(e) => { e.preventDefault(); void next(); }}>
            <p className="st-eyebrow">{META[section].eyebrow}</p>
            <h1 id="st-flow-title">Complete your details</h1>
            <p>{META[section].lede(partner)}</p>
            <SectionFields section={section} draft={form.draft} set={form.set} errors={form.errors} partner={partner} risk={risk} onRisk={onRisk} />
            {form.errors.form && <p className="st-err" role="alert">{form.errors.form}</p>}
            {section !== "risk" && (
              <div className="st-flow-actions">
                <button type="button" className="st-btn st-btn--lg st-btn--secondary" onClick={() => (i === 0 ? onClose() : setI((n) => n - 1))}>Back</button>
                <button type="submit" className="st-btn st-btn--lg" disabled={form.saving}>{form.saving ? "Saving…" : "Save and continue"}</button>
              </div>
            )}
            {section === "risk" && (
              <div className="st-flow-actions">
                <button type="button" className="st-btn st-btn--lg st-btn--secondary" onClick={() => setI((n) => n + 1)}>Skip for now</button>
              </div>
            )}
          </form>
        </>
      ) : (
        <div className="st-flow-form st-flow-done">
          <CircleCheck aria-hidden />
          <h1 id="st-flow-title">You’re all set</h1>
          <p>HelloMaal AI will use these details to personalise its answers. You can change them any time in Settings.</p>
          <button type="button" className="st-btn st-btn--lg" onClick={onClose}>Back to Settings</button>
        </div>
      )}
      <div className="st-flow-foot"><Disclaimer variant="inline" /></div>
    </div>
  );
}
