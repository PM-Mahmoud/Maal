import { useEffect, useMemo, useState } from "react";
import { ChartLine, Info, Landmark, Layers, PencilLine, Sparkles, Tag, TrendingDown, Trash2, type LucideIcon } from "lucide-react";
import { aud } from "@/components/maal/home/format";
import { getConstants } from "@/lib/au-constants";
import { createCategory } from "../spending/breakdown/api";
import { defaultAccount, emergencyTarget, goalsOnAccount, neededMonthly } from "../../../../../shared/goals.mjs";
import { createGoal, updateGoal, type Goal, type GoalInput, type GoalsData, type Owner, type SourceType } from "./api";
import { accountLabel, GOAL_TYPES, kindOf, monthYear, TOTALS, totalLabel, type GoalKind } from "./meta";
import { Field, GlDialog, MoneyInput, Segmented, Switch } from "./ui";

type Tracking = "account" | "category" | "total" | "manual";
type Total = (typeof TOTALS)[number]["value"];
const NEW_CATEGORY = "__new__";

export type WizardMode =
  | { kind: "new"; preset?: { kind?: GoalKind; target?: number; tracking?: Tracking } }
  | { kind: "edit"; goal: Goal; startStep?: 2 | 3; newTarget?: boolean };

function trackingOf(s: SourceType): Tracking {
  if (s === "account") return "account";
  if (s === "category") return "category";
  if (s === "manual") return "manual";
  return "total";
}

/**
 * New goal (Figma 280:1851 type, 280:2253 / 280:2635 tracking, 281:2951
 * target) and Edit goal (281:3337). Three steps in one modal; a full-screen
 * sheet on phones (mobile 583:262048…). "Monthly from savings" plans part of
 * the Budget savings target; it never moves money.
 */
export function GoalWizard({ mode, data, onClose, onSaved, onDelete }: {
  mode: WizardMode | null; data: GoalsData; onClose: () => void;
  onSaved: (goal: Goal, created: boolean) => void; onDelete: (goal: Goal) => void;
}) {
  const open = mode !== null;
  const edit = mode?.kind === "edit" ? mode.goal : null;
  const accounts = data.ctx?.accounts ?? [];
  const totals = data.ctx?.totals;

  const [step, setStep] = useState(1);
  const [kind, setKind] = useState<GoalKind>("emergency");
  const [tracking, setTracking] = useState<Tracking>("manual");
  const [accountKey, setAccountKey] = useState("");
  const [category, setCategory] = useState(NEW_CATEGORY);
  const [newCategory, setNewCategory] = useState("");
  const [total, setTotal] = useState<Total>("cash");
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [date, setDate] = useState("");
  const [monthly, setMonthly] = useState("");
  const [current, setCurrent] = useState("");
  const [owner, setOwner] = useState<Owner>("me");
  const [forecast, setForecast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  // Reset whenever the dialog opens.
  useEffect(() => {
    if (!mode) return;
    setError(null); setTried(false); setBusy(false);
    if (mode.kind === "edit") {
      const g = mode.goal;
      setStep(mode.startStep ?? (g.source_missing ? 2 : 3));
      setKind(kindOf(g.category));
      setTracking(trackingOf(g.source_type));
      setAccountKey(g.source_type === "account" && !g.source_missing ? g.source_ref || "" : "");
      setCategory(g.source_type === "category" ? g.source_ref || NEW_CATEGORY : NEW_CATEGORY);
      setNewCategory("");
      setTotal(TOTALS.some((t) => t.value === g.source_type) ? (g.source_type as Total) : "cash");
      setName(g.name);
      setTarget(g.target_amount ? String(g.target_amount) : "");
      setDate(g.target_date ? String(g.target_date).slice(0, 10) : "");
      setMonthly(g.monthly_amount != null ? String(g.monthly_amount) : "");
      setCurrent(g.source_type === "manual" ? String(g.current_amount) : "");
      setOwner(g.owner);
      setForecast(g.show_in_forecast);
    } else {
      const p = mode.preset ?? {};
      setStep(p.kind ? 2 : 1);
      setKind(p.kind ?? "emergency");
      setTracking(p.tracking ?? "manual");
      setAccountKey(""); setCategory(NEW_CATEGORY); setNewCategory(""); setTotal("cash");
      setName(p.kind ? GOAL_TYPES.find((t) => t.kind === p.kind)?.name ?? "" : "");
      setTarget(p.target ? String(Math.round(p.target)) : "");
      setDate(""); setMonthly(""); setCurrent(""); setOwner("me"); setForecast(false);
      if (p.kind && !p.tracking) applyDefaults(p.kind);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const cashAccounts = accounts.filter((a) => a.kind === "cash");
  const debtAccounts = accounts.filter((a) => a.kind === "debt");
  const accountChoices = kind === "debt" ? debtAccounts : cashAccounts;

  function applyDefaults(k: GoalKind) {
    const cash = defaultAccount(accounts.filter((a) => a.kind === "cash"), data.goals ?? []);
    const debt = defaultAccount(accounts.filter((a) => a.kind === "debt"), data.goals ?? []);
    if (k === "debt") {
      if (debt) { setTracking("account"); setAccountKey(debt.key); } else { setTracking("total"); setTotal("debts"); }
    } else if (k === "retirement") { setTracking("total"); setTotal("super"); }
    else if (k === "net_worth") { setTracking("total"); setTotal("net_worth"); }
    else if (k === "other") setTracking("manual");
    else if (cash) { setTracking("account"); setAccountKey(cash.key); }
    else setTracking("category");
    setNewCategory(GOAL_TYPES.find((t) => t.kind === k)?.name || "Savings goal");
  }

  function pickKind(k: GoalKind) {
    const prevDefault = GOAL_TYPES.find((t) => t.kind === kind)?.name ?? "";
    setKind(k);
    if (!name || name === prevDefault) setName(GOAL_TYPES.find((t) => t.kind === k)?.name ?? "");
  }

  const chosenAccount = accounts.find((a) => a.key === accountKey) ?? null;
  const sharing = chosenAccount ? goalsOnAccount(data.goals ?? [], chosenAccount.key, edit?.id) : [];
  const sourceType: SourceType = tracking === "account" ? "account" : tracking === "category" ? "category" : tracking === "manual" ? "manual" : total;
  const categoryName = category === NEW_CATEGORY ? newCategory.trim() : category;

  // Value the goal starts from today (for the hint and "needed" maths).
  const liveValue = useMemo(() => {
    if (tracking === "manual") return Number(current) || 0;
    if (tracking === "account") return chosenAccount?.kind === "debt" ? (edit?.source_ref === chosenAccount.key ? edit.current_amount : 0) : chosenAccount?.balance ?? 0;
    if (tracking === "category") return edit && edit.source_type === "category" && edit.source_ref === categoryName ? edit.current_amount : 0;
    if (total === "debts") return edit && edit.source_type === "debts" ? edit.current_amount : 0;
    return totals ? totals[total] : 0;
  }, [tracking, current, chosenAccount, edit, categoryName, total, totals]);

  const trackingText = tracking === "account" && chosenAccount
    ? `${accountLabel(chosenAccount)} · ${aud(chosenAccount.balance)} ${chosenAccount.kind === "debt" ? "owing" : "today"}`
    : tracking === "category" ? `${categoryName || "A spending category"} category`
    : tracking === "total" ? `${totalLabel(total)}${totals ? ` · ${aud(totals[total])} today` : ""}`
    : "Updated by you";

  // Suggested target, from the member's own figures or official sources.
  const hint = useMemo((): { text: string; amount: number } | null => {
    if (kind === "emergency" && data.monthlyExpenses > 0) {
      const t = emergencyTarget(data.monthlyExpenses);
      return { text: `Six months of your ${aud(data.monthlyExpenses)} monthly expenses is ${aud(t)}.`, amount: t };
    }
    if (tracking === "account" && chosenAccount?.kind === "debt") return { text: `${chosenAccount.name} has ${aud(chosenAccount.balance)} owing.`, amount: chosenAccount.balance };
    if (tracking === "total" && total === "debts" && totals) return { text: `Your debts total ${aud(totals.debts)}.`, amount: totals.debts };
    if (kind === "retirement") {
      const a = getConstants().asfa;
      const couple = owner === "shared";
      return {
        text: `ASFA’s comfortable retirement balance is ${aud(couple ? a.comfortableCouple : a.comfortableSingle)} for ${couple ? "a couple" : "a single person"} who owns their home.`,
        amount: couple ? a.comfortableCouple : a.comfortableSingle,
      };
    }
    return null;
  }, [kind, data.monthlyExpenses, tracking, chosenAccount, total, totals, owner]);

  // Pre-fill the target from the hint when moving to step 3 with none set.
  function toStep3() {
    if (!target && hint) setTarget(String(Math.round(hint.amount)));
    setStep(3);
  }

  const targetNum = Number(target) || 0;
  const need = neededMonthly({ target_amount: targetNum, current_amount: liveValue, target_date: date || null }, data.today);
  const otherPlanned = (data.goals ?? []).filter((g) => !g.archived && !g.reached && g.id !== edit?.id)
    .reduce((a, g) => a + (g.monthly_amount || 0), 0);
  const unassigned = data.savings - otherPlanned;
  const monthlyHint = !data.budgetSet
    ? "Set a budget in Spending to get a savings target to plan from."
    : `${need && date ? `Needed to reach ${aud(targetNum)} by ${monthYear(date)}: ${aud(need)} a month. ` : ""}You have ${aud(Math.max(0, unassigned))} unassigned in your ${aud(data.savings)} Budget savings target.`;

  const todayIso = [data.today.getFullYear(), data.today.getMonth() + 1, data.today.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  const errors = {
    name: !name.trim() ? "Give your goal a name." : undefined,
    target: !(targetNum > 0) ? "Enter a target amount." : undefined,
    // A date that has already passed can stay while other details change.
    date: date && date < todayIso && date !== String(edit?.target_date ?? "").slice(0, 10) ? "Choose a date from today on." : undefined,
  };
  const step2Error = tracking === "account" && !chosenAccount ? "Choose an account."
    : tracking === "category" && !categoryName ? "Name the new category."
    : null;

  async function save() {
    setTried(true);
    if (errors.name || errors.target || errors.date) return;
    if (data.ctx && step2Error) { setStep(2); return; }
    setBusy(true); setError(null);
    try {
      if (tracking === "category" && category === NEW_CATEGORY) {
        const exists = data.categories.some((c) => c.name.toLowerCase() === categoryName.toLowerCase());
        if (!exists) await createCategory({ name: categoryName, kind: "expense", color: "#0A8C6E", icon: "piggy-bank" });
        void data.reloadCategories();
      }
      const body: GoalInput = {
        name: name.trim(), category: kind, source_type: sourceType,
        source_ref: tracking === "account" ? accountKey : tracking === "category" ? categoryName : null,
        target_amount: targetNum, target_date: date || null,
        monthly_amount: monthly === "" ? null : Number(monthly),
        owner: data.names.partner ? owner : "me",
        show_in_forecast: !!date && forecast,
        ...(tracking === "manual" ? { current_amount: Number(current) || 0 } : {}),
        ...(mode?.kind === "edit" && mode.newTarget ? { reached: false } : {}),
      };
      const saved = edit ? await updateGoal(edit.id, body) : await createGoal(body);
      onSaved(saved, !edit);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn’t save that.");
    } finally {
      setBusy(false);
    }
  }

  const eyebrow = edit ? edit.name.toUpperCase() : `NEW GOAL · STEP ${step} OF 3`;

  if (step === 1) {
    return (
      <GlDialog open={open} onOpenChange={(v) => !v && onClose()} eyebrow={eyebrow} steps={edit ? undefined : 3} step={1}
        title="What are you working towards?" sub="Pick the closest match. You can rename it next."
        footer={<>
          <button type="button" className="hp-link gl-cancel" onClick={onClose}>Cancel</button>
          <button type="button" className="hp-btn hp-btn--ink" onClick={() => { applyDefaults(kind); setStep(2); }}>Continue</button>
        </>}>
        <div className="gl-types" role="radiogroup" aria-label="Goal type">
          {GOAL_TYPES.map((t) => {
            const Icon = t.icon;
            return (
              <button key={t.kind} type="button" role="radio" aria-checked={kind === t.kind} className="gl-type" onClick={() => pickKind(t.kind)}>
                <span className="gl-tile gl-tile--sm" aria-hidden><Icon aria-hidden /></span>
                <span><strong>{t.label}</strong><small>{t.sub}</small></span>
              </button>
            );
          })}
        </div>
        <p className="gl-note"><Info aria-hidden />You can also set goals from your Budget savings target, a spending category or your Forecast. They all show up here.</p>
      </GlDialog>
    );
  }

  if (step === 2) {
    const option = (value: Tracking, icon: LucideIcon, title: string, sub: string, body?: React.ReactNode, disabled?: string) => {
      const Icon = icon;
      const on = tracking === value;
      return (
        <div className="gl-option" data-on={on ? "" : undefined} data-disabled={disabled ? "" : undefined}>
          <button type="button" role="radio" aria-checked={on} disabled={!!disabled} className="gl-option-head" onClick={() => setTracking(value)}>
            <span className="gl-tile gl-tile--sm" aria-hidden><Icon aria-hidden /></span>
            <span className="gl-option-text"><strong>{title}</strong><small>{disabled || sub}</small></span>
            <span className="gl-radio" aria-hidden />
          </button>
          {on && body && <div className="gl-option-body">{body}</div>}
        </div>
      );
    };
    return (
      <GlDialog open={open} onOpenChange={(v) => !v && onClose()} eyebrow={eyebrow} steps={edit ? undefined : 3} step={2}
        title="How should we track progress?" sub="Progress updates by itself when it is linked to your accounts."
        footer={<>
          <button type="button" className="hp-btn" onClick={() => setStep(edit ? 3 : 1)}>Back</button>
          <button type="button" className="hp-btn hp-btn--ink" disabled={!!step2Error} onClick={toStep3}>Continue</button>
        </>}>
        <div className="gl-options" role="radiogroup" aria-label="How to track progress">
          {option("account", kind === "debt" ? TrendingDown : Landmark, "One account",
            kind === "debt" ? "Count how much of one debt you have paid off." : "Count the balance of a savings account you choose.",
            <Field label="Account" hint={kind === "debt" ? "Progress rises as the balance falls."
              : sharing.length ? `${sharing.map((g) => g.name).join(" and ")} already ${sharing.length === 1 ? "counts" : "count"} this balance, so the same money would show in ${sharing.length === 1 ? "both" : "all of them"}.`
              : "Only this account counts. Money you move out of it lowers your progress."}>
              {(id, d) => (
                <select id={id} className="gl-input" value={accountKey} aria-describedby={d} onChange={(e) => setAccountKey(e.target.value)}>
                  <option value="" disabled>Choose an account</option>
                  {accountChoices.map((a) => <option key={a.key} value={a.key}>{accountLabel(a)} · {aud(a.balance)}</option>)}
                </select>
              )}
            </Field>,
            accountChoices.length ? undefined : kind === "debt" ? "Add a debt in Accounts first." : "Add a bank account in Accounts first.")}
          {kind !== "debt" && option("category", Tag, "A spending category", "Count transfers you tag to a category, like Emergency fund.",
            <>
              <Field label="Category" hint="Tag transfers to this category in Transactions, or make a rule to do it for you. Creating it here adds it to your Categories.">
                {(id, d) => (
                  <select id={id} className="gl-input" value={category} aria-describedby={d} onChange={(e) => setCategory(e.target.value)}>
                    <option value={NEW_CATEGORY}>New category</option>
                    {data.categories.filter((c) => c.kind === "expense").map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
                  </select>
                )}
              </Field>
              {category === NEW_CATEGORY && (
                <Field label="New category name">
                  {(id) => <input id={id} className="gl-input" value={newCategory} maxLength={40} onChange={(e) => setNewCategory(e.target.value)} />}
                </Field>
              )}
            </>)}
          {option("total", Layers, "A total from your accounts", "Cash, investments, super, debts or net worth.",
            <Field label="Total" hint="For debts, progress rises as the balance falls.">
              {(id, d) => (
                <select id={id} className="gl-input" value={total} aria-describedby={d} onChange={(e) => setTotal(e.target.value as Total)}>
                  {TOTALS.map((t) => <option key={t.value} value={t.value}>{t.label}{totals ? ` · ${aud(totals[t.value])}` : ""}</option>)}
                </select>
              )}
            </Field>)}
          {option("manual", PencilLine, "I’ll update it myself", "For goals your accounts can’t see.")}
        </div>
        {step2Error && tracking !== "account" && <p className="gl-err" role="alert">{step2Error}</p>}
      </GlDialog>
    );
  }

  return (
    <GlDialog open={open} onOpenChange={(v) => !v && onClose()} eyebrow={eyebrow} steps={edit ? undefined : 3} step={3}
      title={edit ? (mode?.kind === "edit" && mode.newTarget ? "Set a new target" : "Edit goal") : "Set your target"}
      sub={<>Tracking: {trackingText}{edit && <> · <button type="button" className="hp-link hp-link--u gl-inline" onClick={() => setStep(2)}>Change</button></>}</>}
      footer={edit ? <>
        <button type="button" className="gl-danger" onClick={() => onDelete(edit)}><Trash2 aria-hidden />Delete goal</button>
        <span className="gl-spacer" />
        <button type="button" className="hp-link gl-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="hp-btn hp-btn--ink" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save changes"}</button>
      </> : <>
        <button type="button" className="hp-btn" onClick={() => setStep(2)}>Back</button>
        <button type="button" className="hp-btn hp-btn--ink" disabled={busy} onClick={save}>{busy ? "Creating…" : "Create goal"}</button>
      </>}>
      <div className="gl-form">
        <Field label="Goal name" error={tried ? errors.name : undefined}>
          {(id, d) => <input id={id} className="gl-input" value={name} maxLength={60} aria-describedby={d} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <div className="gl-row2">
          <Field label="Target amount" error={tried ? errors.target : undefined}>
            {(id, d) => <MoneyInput id={id} value={target} onChange={setTarget} describedBy={d} invalid={tried && !!errors.target} />}
          </Field>
          <Field label="Target date" hint={date ? undefined : "Optional"} error={tried ? errors.date : undefined}>
            {(id, d) => <input id={id} type="date" className="gl-input" value={date} aria-describedby={d} aria-invalid={(tried && !!errors.date) || undefined} onChange={(e) => setDate(e.target.value)} />}
          </Field>
        </div>
        {hint && (
          <p className="gl-hint"><Sparkles aria-hidden /><span>{hint.text}{targetNum !== Math.round(hint.amount) && <> <button type="button" className="hp-link hp-link--u gl-inline" onClick={() => setTarget(String(Math.round(hint.amount)))}>Use {aud(hint.amount)}</button></>}</span></p>
        )}
        {tracking === "manual" && (
          <Field label="Saved so far">
            {(id) => <MoneyInput id={id} value={current} onChange={setCurrent} />}
          </Field>
        )}
        <Field label="Monthly from savings" hint={monthlyHint}
          info="The part of your Budget savings target set aside for this goal each month. It plans your money; it doesn’t move it.">
          {(id, d) => <MoneyInput id={id} value={monthly} onChange={setMonthly} describedBy={d} placeholder="Optional" />}
        </Field>
        {data.names.partner && (
          <div className="gl-field">
            <div className="gl-flabel"><span>Whose goal is it?</span></div>
            <Segmented label="Whose goal is it?" value={owner} onChange={setOwner}
              options={[{ value: "me", label: data.names.me }, { value: "partner", label: data.names.partner }, { value: "shared", label: "Shared" }]} />
          </div>
        )}
        <div className="gl-toggle">
          <span className="gl-tile gl-tile--sm" aria-hidden><ChartLine aria-hidden /></span>
          <div><strong>Show in Forecast</strong><small>{date ? "Adds this goal as a marker on your Forecast chart." : "Add a target date to show this goal in your Forecast."}</small></div>
          <Switch label="Show in Forecast" checked={!!date && forecast} disabled={!date} onChange={setForecast} />
        </div>
        {error && <p className="gl-err" role="alert">{error}</p>}
      </div>
    </GlDialog>
  );
}
