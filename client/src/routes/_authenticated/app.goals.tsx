import { createFileRoute } from "@tanstack/react-router";

import { useEffect, useMemo, useState } from "react";
import { listGoals, upsertGoal, deleteGoal } from "@/lib/goals.functions";
import { formatAUD } from "@/lib/score";
import { Plus, Target, X } from "lucide-react";
import { PageHeader } from "@/components/maal/page/PageHeader";

export const Route = createFileRoute("/_authenticated/app/goals")({ component: GoalsPage });

type Goal = {
  id: string;
  name: string;
  category: string;
  target_amount: number;
  current_amount: number;
  progress_pct?: number;
  auto_tracked?: boolean;
  source_type?: string;
  target_kind?: string;
  target_pct?: number | null;
  target_date: string | null;
  description?: string | null;
};

const TABS = [
  { id: "all", label: "All Goals", cats: null as null | string[] },
  { id: "grow", label: "Grow", cats: ["retirement"] },
  { id: "save", label: "Save", cats: ["emergency", "home", "education", "travel"] },
  { id: "payoff", label: "Pay Off", cats: ["debt"] },
  { id: "invest", label: "Invest", cats: ["invest"] },
] as const;

const CATEGORY_OPTIONS = [
  { v: "emergency", l: "Emergency fund", tab: "Save" },
  { v: "home", l: "Home deposit", tab: "Save" },
  { v: "education", l: "Education", tab: "Save" },
  { v: "travel", l: "Travel", tab: "Save" },
  { v: "retirement", l: "Retirement / Super", tab: "Grow" },
  { v: "invest", l: "Investing target", tab: "Invest" },
  { v: "debt", l: "Debt payoff", tab: "Pay Off" },
  { v: "other", l: "Other", tab: "—" },
] as const;

function GoalsPage() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [tab, setTab] = useState<typeof TABS[number]["id"]>("all");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Goal | null>(null);

  async function refresh() { setGoals((await listGoals()) as Goal[]); }
  useEffect(() => { refresh(); }, []);

  const filtered = useMemo(() => {
    const cats = TABS.find((t) => t.id === tab)?.cats;
    return cats ? goals.filter((g) => (cats as readonly string[]).includes(g.category)) : goals;
  }, [goals, tab]);

  function openCreate() { setEditing(null); setOpen(true); }
  function openEdit(g: Goal) { setEditing(g); setOpen(true); }

  return (
    <div className="mp">
      <PageHeader
        title="Goals"
        actions={<button type="button" onClick={openCreate} className="mh-btn-ink mp-btn-sm"><Plus aria-hidden /> Add goal</button>}
      />
      <div className="mp-body">
        <p className="mp-lede">Set targets and let HelloMaal keep score automatically.</p>

        <div className="mp-pills" role="group" aria-label="Filter goals">
          {TABS.map((t) => {
            const active = tab === t.id;
            const count = t.cats ? goals.filter((g) => (t.cats as readonly string[]).includes(g.category)).length : goals.length;
            return (
              <button key={t.id} type="button" onClick={() => setTab(t.id)} className="mh-tab" data-active={active} aria-pressed={active}>
                {t.label}{count > 0 && <span className="mp-pill-count">{count}</span>}
              </button>
            );
          })}
        </div>

        {filtered.length === 0 ? (
          <div className="mp-card mp-empty">
            <span className="mp-empty-icon"><Target aria-hidden /></span>
            <h2 className="mp-h2">No goals yet</h2>
            <p className="mp-text">You haven't created any financial goals yet. Set your financial goals to track your progress.</p>
            <button type="button" onClick={openCreate} className="mh-btn-ink">Create your first goal</button>
          </div>
        ) : (
          <ul className="mp-list mp-grid">
            {filtered.map((g) => {
              const pct = g.progress_pct ?? (g.target_amount > 0 ? Math.min(100, Math.round((g.current_amount / g.target_amount) * 100)) : 0);
              const remaining = Math.max(0, g.target_amount - g.current_amount);
              const due = g.target_date ? new Date(g.target_date) : null;
              const daysLeft = due ? Math.ceil((due.getTime() - Date.now()) / (1000 * 60 * 60 * 24)) : null;
              return (
                <li key={g.id} className="mp-card mp-goal">
                  <div className="mp-goal-top">
                    <div className="min-w-0">
                      <h2 className="mp-h3">{g.name}</h2>
                      <p className="mp-goal-meta">
                        {categoryLabel(g.category)}
                        {g.auto_tracked && <span className="mp-badge">{sourceLabel(g.source_type)}</span>}
                      </p>
                    </div>
                    <span className="mp-small mp-num">{pct}%</span>
                  </div>
                  <p className="mp-big"><span className="mh-amount">{formatAUD(g.current_amount)}</span> <span className="mp-goal-of">of <span className="mh-amount">{formatAUD(g.target_amount)}</span></span></p>
                  <div className="mp-progress" data-tone="good" role="progressbar" aria-label={`${g.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                    <span style={{ width: `${pct}%` }} />
                  </div>
                  <div className="mp-goal-foot">
                    <span className="mp-small mp-num">{remaining > 0 ? <><span className="mh-amount">{formatAUD(remaining)}</span> to go</> : "Reached"}{daysLeft !== null ? ` · ${daysLeft > 0 ? `${daysLeft} days left` : "due"}` : ""}</span>
                    <div className="mp-actions">
                      <button type="button" onClick={() => openEdit(g)} className="mp-link">Edit</button>
                      <button type="button" onClick={async () => { await deleteGoal({ id: g.id }); refresh(); }} className="mp-link mp-link--muted">Delete</button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <SuggestionsPanel goals={goals} />
      </div>

      {open && (
        <GoalModal
          initial={editing}
          onClose={() => setOpen(false)}
          onSave={async (payload) => {
            await upsertGoal(payload);
            setOpen(false); refresh();
          }}
        />
      )}
    </div>
  );
}

function categoryLabel(v: string) {
  return CATEGORY_OPTIONS.find((c) => c.v === v)?.l ?? v;
}

const SOURCE_OPTIONS = [
  { v: "manual", l: "Manual — I'll update it" },
  { v: "net_worth", l: "Net worth" },
  { v: "cash", l: "Total cash" },
  { v: "super", l: "Super" },
  { v: "investments", l: "Investments" },
  { v: "debts", l: "Total debts" },
] as const;

function sourceLabel(v?: string) {
  return SOURCE_OPTIONS.find((s) => s.v === v)?.l ?? "Live";
}

function SuggestionsPanel({ goals }: { goals: Goal[] }) {
  const suggestions: { title: string; body: string }[] = [];
  if (!goals.some((g) => g.category === "emergency")) {
    suggestions.push({ title: "Build a 3-month emergency fund", body: "A cash buffer covering 3 months of essentials is the foundation of every plan." });
  }
  if (!goals.some((g) => g.category === "retirement")) {
    suggestions.push({ title: "Set a super / retirement target", body: "Aim for an ASFA Comfortable retirement balance by age 67." });
  }
  if (!goals.some((g) => g.category === "debt")) {
    suggestions.push({ title: "Pay off high-interest debt", body: "Credit cards and personal loans usually beat any investment return — clear them first." });
  }

  return (
    <section className="mp-section" aria-labelledby="goal-suggestions">
      <h2 id="goal-suggestions" className="mp-h2">Suggestions</h2>
      {suggestions.length === 0 ? (
        <div className="mp-card mp-empty">
          <h3 className="mp-h3">No suggestions right now</h3>
          <p className="mp-text">Connect more accounts to get personalised suggestions for your financial goals.</p>
        </div>
      ) : (
        <ul className="mp-list mp-grid mp-grid--3">
          {suggestions.map((s) => (
            <li key={s.title} className="mp-card">
              <h3 className="mp-h3">{s.title}</h3>
              <p className="mp-text" style={{ marginTop: 6 }}>{s.body}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const GOAL_TYPES = [
  { v: "grow", label: "Grow", categories: ["retirement", "invest"], sources: ["net_worth", "super", "investments"] },
  { v: "save", label: "Save", categories: ["emergency", "home", "education", "travel"], sources: ["cash", "net_worth"] },
  { v: "payoff", label: "Pay Off", categories: ["debt"], sources: ["debts"] },
  { v: "invest", label: "Invest", categories: ["invest"], sources: ["investments"] },
] as const;
type GoalType = typeof GOAL_TYPES[number]["v"];

function typeForCategory(cat: string): GoalType {
  if (cat === "debt") return "payoff";
  if (cat === "retirement") return "grow";
  if (cat === "invest") return "invest";
  return "save";
}

function GoalModal({ initial, onClose, onSave }: {
  initial: Goal | null;
  onClose: () => void;
  onSave: (p: Record<string, unknown>) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [goalType, setGoalType] = useState<GoalType>(initial ? typeForCategory(initial.category) : "grow");
  const [category, setCategory] = useState(initial?.category ?? "retirement");
  const [sourceType, setSourceType] = useState<string>(initial?.source_type ?? "net_worth");
  const [targetKind, setTargetKind] = useState<"amount" | "percent">(initial?.target_kind === "percent" ? "percent" : "amount");
  const [target, setTarget] = useState(initial?.target_amount ?? 0);
  const [targetPct, setTargetPct] = useState<number>(initial?.target_kind === "percent" && initial?.target_pct != null ? Number(initial.target_pct) : 0);
  const [current, setCurrent] = useState(initial?.current_amount ?? 0);
  const [date, setDate] = useState(initial?.target_date ?? new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);

  const isManual = sourceType === "manual";
  const allowedSources = GOAL_TYPES.find((g) => g.v === goalType)?.sources ?? ["net_worth"];
  const sourceChoices = SOURCE_OPTIONS.filter((s) => s.v === "manual" || allowedSources.includes(s.v as never));

  // Keep category + source in sync when goal type changes.
  function changeType(t: GoalType) {
    setGoalType(t);
    const def = GOAL_TYPES.find((g) => g.v === t);
    if (def) {
      setCategory(def.categories[0]);
      if (!def.sources.includes(sourceType as never) && sourceType !== "manual") setSourceType(def.sources[0]);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      await onSave({
        id: initial?.id,
        name: name.trim(),
        category,
        description: (description ?? "").trim() || null,
        source_type: sourceType,
        target_kind: isManual ? "amount" : targetKind,
        target_pct: !isManual && targetKind === "percent" ? Number(targetPct) : null,
        target_amount: targetKind === "percent" && !isManual ? 0 : Number(target),
        current_amount: isManual ? Number(current) : 0,
        target_date: date || null,
      });
    } finally { setBusy(false); }
  }

  return (
    <div className="mp-overlay" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true"
        aria-labelledby="goal-dialog-title" className="mp-dialog mp">
        <div className="mp-dialog-head">
          <div>
            <h2 id="goal-dialog-title" className="mp-h2">{initial ? "Edit goal" : "Create a goal"}</h2>
            <p className="mp-hint" style={{ marginTop: 4 }}>Set up a goal and let HelloMaal track it against your live position.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="mp-close"><X aria-hidden /></button>
        </div>

        <div className="mp-dialog-body">
          <label className="mp-field" htmlFor="goal-name">
            <span className="mp-field-label">Goal</span>
            <input id="goal-name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="E.g. Emergency fund, grow net worth" className="mp-input" />
          </label>

          <label className="mp-field" htmlFor="goal-description">
            <span className="mp-field-label">Description (optional)</span>
            <textarea id="goal-description" value={description ?? ""} onChange={(e) => setDescription(e.target.value)} placeholder="Add details about your goal" rows={2} className="mp-input" />
          </label>

          <div className="mp-form-grid">
            <label className="mp-field" htmlFor="goal-type">
              <span className="mp-field-label">Goal type</span>
              <select id="goal-type" value={goalType} onChange={(e) => changeType(e.target.value as GoalType)} className="mp-input">
                {GOAL_TYPES.map((g) => <option key={g.v} value={g.v}>{g.label}</option>)}
              </select>
            </label>
            <label className="mp-field" htmlFor="goal-source">
              <span className="mp-field-label">Track against</span>
              <select id="goal-source" value={sourceType} onChange={(e) => setSourceType(e.target.value)} className="mp-input">
                {sourceChoices.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
              </select>
            </label>
            {!isManual && (
              <p className="mp-hint mp-span-2">
                {goalType === "payoff"
                  ? "Progress rises automatically as your total debts fall."
                  : `Progress updates automatically from your live ${sourceLabel(sourceType).toLowerCase()}.`}
              </p>
            )}
          </div>

          <div className="mp-form-grid">
            {isManual && (
              <div className="mp-field">
                <label htmlFor="goal-current" className="mp-field-label">Current amount</label>
                <div className="mp-affix">
                  <span>$</span>
                  <input id="goal-current" type="number" min={0} value={current} onChange={(e) => setCurrent(Number(e.target.value))} className="mp-input mp-input--pre mh-amount" />
                </div>
              </div>
            )}
            <div className={`mp-field${isManual ? "" : " mp-span-2"}`}>
              <label htmlFor={targetKind === "percent" && !isManual ? "goal-target-pct" : "goal-target"} className="mp-field-label">Target</label>
              {!isManual && (
                <div className="mp-seg" role="group" aria-label="Target type">
                  {(["amount", "percent"] as const).map((k) => (
                    <button key={k} type="button" onClick={() => setTargetKind(k)} aria-pressed={targetKind === k}>
                      {k === "amount" ? "$ amount" : "% of source"}
                    </button>
                  ))}
                </div>
              )}
              {targetKind === "percent" && !isManual ? (
                <div className="mp-affix">
                  <input id="goal-target-pct" type="number" min={0} value={targetPct} onChange={(e) => setTargetPct(Number(e.target.value))} className="mp-input mp-input--post" placeholder="e.g. 120" />
                  <span>%</span>
                </div>
              ) : (
                <div className="mp-affix">
                  <span>$</span>
                  <input id="goal-target" type="number" min={0} required value={target} onChange={(e) => setTarget(Number(e.target.value))} className="mp-input mp-input--pre mh-amount" />
                </div>
              )}
            </div>
          </div>

          <label className="mp-field" htmlFor="goal-date">
            <span className="mp-field-label">Target date</span>
            <input id="goal-date" type="date" value={date ?? ""} onChange={(e) => setDate(e.target.value)} className="mp-input" style={{ maxWidth: 220 }} />
          </label>

          <div className="mp-dialog-foot">
            <button type="button" onClick={onClose} className="mh-btn-outline">Cancel</button>
            <button type="submit" disabled={busy || !name.trim()} className="mh-btn-ink">
              {busy ? "Saving…" : initial ? "Save changes" : "Create goal"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
