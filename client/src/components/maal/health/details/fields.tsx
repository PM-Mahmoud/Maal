// The fields for the member's answers, shared by the edit panel and the guided flow.
// What to ask and when: shared/profile-fields.mjs. Rules: lib/financial-profile.js.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Baby, CircleDollarSign, CreditCard, PiggyBank, ScrollText, SlidersHorizontal, Umbrella, Wallet, type LucideIcon,
} from "lucide-react";
import { getConstants } from "@/lib/au-constants";
import {
  ApiError, EMPLOYMENT_OPTIONS, HOUSING_OPTIONS, TAX_RESIDENCY_OPTIONS, isoToAu, maskAuDate, money, saveFinancialSection,
  type FinancialProfile, type SectionKey,
} from "@/components/maal/settings/api";
import { NumberField } from "@/components/maal/form/Field";
import { SelectField, TextField, YesNoField } from "@/components/maal/settings/ui";
import { bodyFor, visibleFields, type Draft, type FieldContext, type KnownFigure, type ProfileField } from "../../../../../../shared/profile-fields.mjs";
import { maskMoney } from "../../../../../../shared/typed-money.mjs";
import "./details.css";

export const SECTION_META: Record<SectionKey, { label: string; icon: LucideIcon; lede: string }> = {
  dependants: { label: "You and your family", icon: Baby, lede: "Your age and who relies on you change what your score looks for." },
  income_tax: { label: "Income and tax", icon: CircleDollarSign, lede: "Your debts and super are measured against your income." },
  cash_spending: { label: "Cash and spending", icon: Wallet, lede: "Together these show how many months you could cover. It’s the biggest part of your score." },
  super_savings: { label: "Super", icon: PiggyBank, lede: "Your balance and what goes in each year." },
  debt_credit: { label: "Home and debts", icon: CreditCard, lede: "Where you live and what you owe." },
  insurance: { label: "Insurance", icon: Umbrella, lede: "The cover you already have, inside or outside super." },
  estate: { label: "Estate planning", icon: ScrollText, lede: "The documents that protect you and your family." },
  risk: { label: "Risk profile", icon: SlidersHorizontal, lede: "How you feel about investment ups and downs." },
};

const OPTIONS: Record<string, { value: string; label: string }[]> = {
  employment_status: EMPLOYMENT_OPTIONS, partner_employment_status: EMPLOYMENT_OPTIONS, housing: HOUSING_OPTIONS, tax_residency: TAX_RESIDENCY_OPTIONS,
};
export const optionLabel = (key: string, value: string | null) => OPTIONS[key]?.find((o) => o.value === value)?.label ?? null;

const MONEY_KEYS = new Set([
  "annual_income", "partner_annual_income", "hecs_balance", "cash_estimate", "monthly_expenses", "super_balance", "salary_sacrifice",
  "personal_contributions", "home_value", "home_loan", "debt_estimate",
]);
/** A saved amount as the form shows it: cents only when there are some. */
const moneyText = (n: number) => maskMoney(Number.isInteger(n) ? String(n) : n.toFixed(2));

/** Saved answers as the form edits them: strings, yes/no or null. */
export function draftFor(fp: FinancialProfile, section: SectionKey): Draft {
  const out: Draft = {};
  for (const [k, v] of Object.entries(fp.values[section])) {
    if (Array.isArray(v)) out[k] = v.join(", ");
    else if (k === "date_of_birth") out[k] = isoToAu(v as string | null);
    else if (typeof v === "number") out[k] = MONEY_KEYS.has(k) ? moneyText(v) : String(v);
    else out[k] = v as string | boolean | null;
  }
  return out;
}

export function contextFor(fp: FinancialProfile): FieldContext {
  return {
    known: fp.known,
    partner: fp.partner ? fp.partner.name.trim().split(/\s+/)[0] : null,
    selfEmployed: fp.values.income_tax.employment_status === "self_employed",
    sgPercent: Math.round(getConstants().super.sgRate * 1000) / 10,
  };
}

/** Form state and save for one section. `draft` starts from the saved answers. */
export function useSectionForm(fp: FinancialProfile, section: SectionKey) {
  const [draft, setDraft] = useState<Draft>(() => draftFor(fp, section));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const ctx = contextFor(fp);
  const set = (key: string, value: string | boolean) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setDirty(true);
    setErrors((e) => { const next = { ...e }; delete next[key]; delete next.form; return next; });
  };
  /** Saves the questions on screen. Null when something needs fixing. */
  async function save(shown: ProfileField[]): Promise<FinancialProfile | null> {
    setSaving(true);
    setErrors({});
    try {
      return await saveFinancialSection(section, bodyFor(section, draft, ctx, shown));
    } catch (e) {
      const fields = e instanceof ApiError ? e.fields : undefined;
      // An error on a question that isn't on screen still has to be readable.
      const visible = fields && Object.keys(fields).some((k) => shown.some((f) => f.key === k));
      setErrors(visible ? fields : { form: e instanceof Error ? e.message : "We couldn’t save your details. Try again." });
      // The Save button is disabled while it saves, which drops focus. Go to what needs fixing.
      if (visible) requestAnimationFrame(() => document.querySelector<HTMLElement>('[role="dialog"] [aria-invalid="true"], .wc-form [aria-invalid="true"]')?.focus());
      return null;
    } finally {
      setSaving(false);
    }
  }
  return { draft, set, errors, setErrors, saving, dirty, save, ctx, all: visibleFields(section, draft, ctx) };
}

const SOURCE: Record<KnownFigure["from"], { text: string; to: string; link: string }> = {
  accounts: { text: "From your accounts", to: "/app/accounts", link: "Edit in Accounts" },
  transactions: { text: "From your transactions", to: "/app/transactions", link: "See transactions" },
  budget: { text: "From your budget", to: "/app/spending/budget", link: "Open Budget" },
  will: { text: "From Estate planning", to: "/app/services/estate-planning", link: "Open Estate planning" },
};

function KnownRow({ label, value, note, to, link, amount }: { label: string; value: string; note: string; to: string; link: string; amount?: boolean }) {
  return (
    <div className="fd-known">
      <div><span>{label}</span><b className={amount ? "mh-amount" : undefined}>{value}</b><small>{note}</small></div>
      <Link to={to} className="hp-link">{link}</Link>
    </div>
  );
}

export function DetailFields({ fields, draft, set, errors, ctx }: {
  fields: ProfileField[]; draft: Draft; set: (key: string, value: string | boolean) => void; errors: Record<string, string>; ctx: FieldContext;
}) {
  return fields.map((f) => {
    const label = f.label.replace("{partner}", ctx.partner ?? "Your partner");
    const figure = ctx.known[f.key];
    if (f.known && figure) {
      const s = SOURCE[figure.from];
      return <KnownRow key={f.key} label={f.knownLabel ?? label} value={typeof figure.value === "number" ? money(figure.value) : "Signed"} amount={typeof figure.value === "number"} note={s.text} to={s.to} link={s.link} />;
    }
    const value = draft[f.key];
    const text = typeof value === "string" ? value : "";
    const error = errors[f.key];
    const standIn = figure?.editable ? (figure.from === "budget" ? "We use your budget until you add a figure." : "We use your transactions. Add a figure if some of your spending isn’t in HelloMaal.") : null;
    const hint = standIn ?? f.hint?.(draft, ctx);
    const common = { label, error, hint, value: text };
    switch (f.kind) {
      case "yesno": return <YesNoField key={f.key} label={label} error={error} value={typeof value === "boolean" ? value : null} onChange={(v) => set(f.key, v)} />;
      case "select": return <SelectField key={f.key} label={label} error={error} value={text} onChange={(v) => set(f.key, v)} options={OPTIONS[f.key]} />;
      case "money": return <NumberField key={f.key} {...common} dollars value={text.replace(/^\$/, "")} onChange={(v) => set(f.key, maskMoney(v))} />;
      case "percent": return <NumberField key={f.key} {...common} unit="%" decimals={2} digits={3} onChange={(v) => set(f.key, v)} />;
      case "date": return <TextField key={f.key} {...common} only={/[\d/]/} inputMode="numeric" autoComplete="bday" placeholder="DD/MM/YYYY" onChange={(v) => set(f.key, maskAuDate(v))} />;
      case "count": return <NumberField key={f.key} {...common} digits={2} onChange={(v) => set(f.key, v)} />;
      case "ages": return <TextField key={f.key} {...common} only={/[\d,]/} autoComplete="off" onChange={(v) => set(f.key, v)} />;
      default: return <TextField key={f.key} {...common} autoComplete="off" maxLength={120} onChange={(v) => set(f.key, v)} />;
    }
  });
}

/** A detail that Profile holds (birthday, partner): shown here, edited there, so it is never asked twice. */
export function FromProfile({ label, value }: { label: string; value: string }) {
  return <KnownRow label={label} value={value} note="From your profile" to="/app/settings/profile" link="Edit in Profile" />;
}
