import { useCallback, useEffect, useMemo, useState } from "react";
import { useToday } from "@/lib/use-today";
import { Trash2 } from "lucide-react";
import { categoryBreakdown } from "../../../../../../shared/spending-overview.mjs";
import { applyRules, deleteRule, listRules, type TxnRule } from "@/lib/transactions-depth.functions";
import { aud } from "@/components/maal/home/format";
import { getSpendingSettings, updateSpendingSettings, type SpendingSettings } from "../settings/api";
import type { SpendTxn } from "../overview/useSpendingData";
import type { CustomCategory } from "../breakdown/api";
import { BUILT_IN_GROUPS, CatIcon, Toast } from "../breakdown/parts";
import { Switch } from "../ui";
import { CreateRuleDialog } from "./CreateRuleDialog";

// Plain-English names and what each of the 19 groups holds (Figma 146:5848).
const GROUP_INFO: Record<string, [string, string]> = {
  "Income": ["Income", "Salary, refunds, other income"],
  "Credit Card Payments": ["Credit card payments", "Repayments to your cards"],
  "Transfers": ["Transfers", "Between your own accounts"],
  "Financial": ["Financial", "Fees, tax, insurance"],
  "Savings & Investments": ["Savings and investments", "Super contributions, brokerage"],
  "Housing": ["Housing", "Rent, strata, council rates, maintenance"],
  "Bills & Utilities": ["Bills and utilities", "Power, water, internet, mobile"],
  "Food & Dining": ["Food and dining", "Groceries, restaurants, cafes, takeaway"],
  "Health & Wellness": ["Health and wellness", "Doctor, dental, pharmacy, fitness"],
  "Auto & Transport": ["Auto and transport", "Public transport, fuel, parking, rego"],
  "Shopping": ["Shopping", "Clothing, electronics, homewares"],
  "Travel & Lifestyle": ["Travel and lifestyle", "Holidays, entertainment, hobbies"],
  "Education": ["Education", "School fees, courses, books"],
  "Children": ["Children", "Childcare, activities, school costs"],
  "Recurring & Subscriptions": ["Recurring and subscriptions", "Streaming, memberships, apps"],
  "Business": ["Business", "Work expenses, business purchases"],
  "Gifts & Donations": ["Gifts and donations", "Gifts, charity, zakat"],
  "Transfers to Others": ["Transfers to others", "Bank transfers, PayID and BPAY to other people"],
  "Other": ["Other", "Pet care and everything else"],
};

const matchLabel = (r: TxnRule) => {
  const how = r.match_type === "equals" ? "is" : r.match_type === "starts_with" ? "starts with" : "contains";
  return `Description ${how} “${r.match_text.toUpperCase()}”`;
};

/**
 * Categories › Settings & rules (Figma 146:5848, mobile 583:206211): which of
 * the 19 groups count towards spending and budget (spending settings
 * excluded_groups), the member's rules, and "Apply rules to past
 * transactions". Turned-off categories stay in the accounts; they just aren't
 * added up.
 */
export function CategorySettings({ transactions, custom, ruleOpen, onRule, onSettingsChanged }: {
  transactions: SpendTxn[];
  custom: CustomCategory[];
  ruleOpen: boolean;
  onRule: (open: boolean) => void;
  onSettingsChanged: () => void;
}) {
  const [settings, setSettings] = useState<SpendingSettings | null>(null);
  const [rules, setRules] = useState<TxnRule[] | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ title: string; text?: string } | null>(null);
  const today = useToday();
  const monthShort = today.toLocaleDateString("en-AU", { month: "long" });

  const refreshRules = useCallback(() => { void listRules().then(setRules).catch(() => setRules([])); }, []);
  useEffect(() => {
    void getSpendingSettings().then(setSettings).catch(() => setToast({ title: "Couldn’t load your settings", text: "Please try again shortly." }));
    refreshRules();
  }, [refreshRules]);

  // This month's spend per group, counted as if every group were on.
  const amounts = useMemo(() => {
    const rows = categoryBreakdown(transactions, today.getFullYear(), today.getMonth(), []) as Array<{ group: string; amount: number }>;
    return new Map(rows.map((r) => [r.group, r.amount]));
  }, [transactions, today]);

  const excluded = new Set(settings?.excluded_groups ?? []);
  async function toggle(group: string, counted: boolean) {
    if (!settings) return;
    const next = new Set(excluded);
    if (counted) next.delete(group); else next.add(group);
    const before = settings;
    setSettings({ ...settings, excluded_groups: [...next] });
    try {
      setSettings(await updateSpendingSettings({ excluded_groups: [...next] }));
      onSettingsChanged();
    } catch (e) {
      setSettings(before);
      setToast({ title: "Couldn’t save that change", text: (e as Error).message });
    }
  }

  async function remove(id: number) {
    setBusy(`rule-${id}`);
    const ok = await deleteRule(id);
    setBusy(null);
    setConfirmId(null);
    if (ok) { setRules((r) => (r ?? []).filter((x) => x.id !== id)); setToast({ title: "Rule deleted", text: "Past categories stay as they are." }); }
    else setToast({ title: "Couldn’t delete that rule", text: "Please try again." });
  }

  async function applyAll() {
    setBusy("apply");
    try {
      const n = await applyRules();
      setToast({ title: "Rules applied", text: n > 0 ? `${n.toLocaleString("en-AU")} past transaction${n === 1 ? "" : "s"} updated.` : "Your past transactions already match your rules." });
      onSettingsChanged();
    } catch {
      setToast({ title: "Couldn’t apply your rules", text: "Please try again shortly." });
    } finally { setBusy(null); }
  }

  const groups = [...BUILT_IN_GROUPS, ...custom.filter((c) => c.kind === "expense").map((c) => c.name)];

  return (
    <div className="ct-settings">
      <div className="ct-set-head">
        <p className="sp-intro">Choose which categories count towards your spending and budget. Turned-off categories stay in your accounts, they just aren’t added up.</p>
        <button type="button" className="sp-btn sp-btn--primary" onClick={() => onRule(true)}>Create rule</button>
      </div>
      <div className="sp-grid">
        <div className="sp-col">
          <section className="mh-card ct-set-card" aria-labelledby="ct-set-h">
            <div className="ct-set-row ct-set-th" aria-hidden>
              <span className="sp-eyebrow" id="ct-set-h">Category</span>
              <span className="sp-eyebrow ct-set-amt">{monthShort}</span>
              <span className="sp-eyebrow ct-set-sw">Counts</span>
            </div>
            <ul className="sp-list" aria-label="Categories">
              {groups.map((g) => {
                const [label, sub] = GROUP_INFO[g] ?? [g, "Your own category"];
                const on = !excluded.has(g);
                return (
                  <li key={g} className="ct-set-row">
                    <span className="ct-set-name">
                      <CatIcon name={g} custom={custom} />
                      <span className="sp-row-main"><span className="sp-row-name">{label}</span><span className="sp-row-sub">{sub}</span></span>
                    </span>
                    <span className="ct-set-amt sp-tab-num">{on ? <span className="mh-amount">{aud(amounts.get(g) ?? 0)}</span> : <span className="sp-muted" aria-label="Not counted">—</span>}</span>
                    <span className="ct-set-sw"><Switch checked={on} disabled={!settings} onChange={(v) => void toggle(g, v)} label={`Count ${label} in spending`} /></span>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
        <aside className="sp-col" aria-label="Rules">
          <section className="mh-card ct-rules" aria-labelledby="ct-rules-h">
            <h2 className="sp-eyebrow" id="ct-rules-h">Rules</h2>
            <p className="sp-small sp-muted ct-rules-intro">Rules sort a merchant the same way every time, including future transactions. If two rules match, the newer one is used.</p>
            {rules === null ? <div className="mh-skel" style={{ height: 64 }} /> : rules.length === 0 ? (
              <p className="sp-small sp-muted m-0">No rules yet.</p>
            ) : (
              <ul className="ct-rule-list">
                {rules.map((r) => (
                  <li key={r.id} className="ct-rule">
                    {confirmId === r.id ? (
                      <div className="ct-rule-confirm">
                        <span className="sp-small">Delete this rule? Past categories stay as they are.</span>
                        <span className="ct-rule-actions">
                          <button type="button" className="sp-btn sp-btn--sm" onClick={() => setConfirmId(null)}>Cancel</button>
                          <button type="button" className="sp-btn sp-btn--sm sp-btn--primary" disabled={busy === `rule-${r.id}`} onClick={() => void remove(r.id)}>
                            {busy === `rule-${r.id}` ? "Deleting…" : "Delete"}
                          </button>
                        </span>
                      </div>
                    ) : (
                      <>
                        <CatIcon name={r.category_group} custom={custom} />
                        <span className="sp-row-main">
                          <span className="ct-rule-match">{matchLabel(r)}</span>
                          <span className="sp-row-sub ct-wrap">{r.category ? `${GROUP_INFO[r.category_group]?.[0] ?? r.category_group} · ${r.category}` : GROUP_INFO[r.category_group]?.[0] ?? r.category_group}</span>
                        </span>
                        <button type="button" className="sp-iconbtn ct-rule-del" onClick={() => setConfirmId(r.id)} aria-label={`Delete rule for ${r.match_text}`}><Trash2 aria-hidden /></button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="sp-btn sp-btn--block" onClick={() => onRule(true)}>Add rule</button>
          </section>
          <section className="mh-card ct-apply">
            <p className="sp-small sp-muted m-0">Apply your rules to all past transactions, for example after adding a new rule.</p>
            <button type="button" className="sp-link ct-apply-btn" onClick={() => void applyAll()} disabled={busy === "apply" || !rules?.length}>
              {busy === "apply" ? "Applying…" : "Apply rules to past transactions"}
            </button>
          </section>
        </aside>
      </div>
      <CreateRuleDialog open={ruleOpen} onClose={() => onRule(false)}
        onCreated={(m) => { setToast({ title: "Rule created", text: m }); refreshRules(); onSettingsChanged(); }} />
      {toast && <Toast title={toast.title} text={toast.text} onClose={() => setToast(null)} />}
    </div>
  );
}
