import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { supabase } from "@/integrations/api";
import {
  CalendarDays, ChartLine, ChevronRight, CircleDollarSign, FileStack, Filter, Layers, ListChecks, ListFilter,
  Repeat, Search, SlidersHorizontal, Sparkles, Tags, Target, Upload, Wallet, WandSparkles, type LucideIcon,
} from "lucide-react";
import "@/components/maal/home/home.css";
import "./spending.css";

/** Root of every Spending tab: shell tokens (.mh), Spending look (.sp). */
export function SpendingPage({ children, className = "", title }: { children: ReactNode; className?: string; title: string }) {
  return (
    <div className={`mh sp ${className}`}>
      <div className="mh-page">
        {/* The top bar shows "Spending"; the tab name is for screen readers. */}
        <h1 className="sr-only">{title}</h1>
        {children}
      </div>
    </div>
  );
}

/** Opens HelloMaal AI with a question already sent (same as the card sparkle). */
export function useAskHelloMaal() {
  return (question: string) => openAdvisorPopup({ question });
}

/** Small summary strip: label over value, hairline cells (Figma "Total income · …"). */
export function Stats({ items, label }: { items: Array<{ label: ReactNode; value: ReactNode; tone?: "good" | "bad"; amount?: boolean }>; label: string }) {
  return (
    <dl className="sp-stats" aria-label={label} style={{ ["--n" as string]: items.length }}>
      {items.map((it, i) => (
        <div key={i}>
          <dt>{it.label}</dt>
          <dd className={it.amount === false ? undefined : "mh-amount"} data-tone={it.tone}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Sage "Summary" tile written from the member's own figures (never a model). */
export function SummaryTile({ children, onClick, label = "Summary" }: { children: ReactNode; onClick?: () => void; label?: string }) {
  const head = (
    <span className="sp-summary-head"><Sparkles aria-hidden />{label}{onClick && <ChevronRight className="sp-chev" aria-hidden />}</span>
  );
  if (onClick) {
    return (
      <button type="button" className="sp-summary" onClick={onClick} aria-label={`${label}. Ask HelloMaal AI about this`}>
        {head}<p>{children}</p>
      </button>
    );
  }
  return <div className="sp-summary">{head}<p>{children}</p></div>;
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      className="sp-switch" onClick={() => onChange(!checked)}>
      <i aria-hidden />
    </button>
  );
}

type Tab = "overview" | "transactions" | "budget" | "recurring" | "categories" | "reports";
type Benefit = { icon: LucideIcon; title: string; text: string };

// Copy from the signed-off locked frames (Figma 144:2923 … 144:4420). Bank
// feeds are not connected yet, so the button adds an account by hand (the
// Add account flow says bank connections are coming) instead of promising one.
const LOCKED: Record<Tab, { title: ReactNode; text: string; benefits: [Benefit, Benefit, Benefit] }> = {
  overview: {
    title: <><em>Track</em> your spending</>,
    text: "See where your money goes, with HelloMaal AI to help you stay on top of it.",
    benefits: [
      { icon: ChartLine, title: "Understand your cash flow", text: "See what’s coming in and going out, with reports and HelloMaal AI insights." },
      { icon: Target, title: "Build a budget with HelloMaal AI", text: "HelloMaal AI looks at how you spend and suggests a budget that fits." },
      { icon: Repeat, title: "Manage subscriptions", text: "Keep track of every repeating charge in one place." },
    ],
  },
  transactions: {
    title: <>See <em>every</em> transaction</>,
    text: "All your accounts in one searchable list, sorted into categories for you.",
    benefits: [
      { icon: Search, title: "Search and filter", text: "Find any purchase by merchant, amount, account or date." },
      { icon: Tags, title: "Sorted for you", text: "Transactions land in 18 Australian spending categories." },
      { icon: SlidersHorizontal, title: "Rules you control", text: "Tell HelloMaal how to sort a merchant once, and it remembers." },
    ],
  },
  budget: {
    title: <>Set a <em>budget</em> that fits</>,
    text: "HelloMaal AI suggests a monthly budget from what you really spend.",
    benefits: [
      { icon: WandSparkles, title: "Suggested budget", text: "Start from a budget built on your last few months." },
      { icon: Layers, title: "Category limits", text: "Set limits for groceries, transport and more." },
      { icon: Wallet, title: "Know what’s left", text: "See what you have left to spend each month." },
    ],
  },
  recurring: {
    title: <>Never <em>miss</em> a bill</>,
    text: "HelloMaal finds your bills and subscriptions, so you can see what’s coming up.",
    benefits: [
      { icon: CalendarDays, title: "Upcoming calendar", text: "See every bill and subscription due in the next two weeks." },
      { icon: Repeat, title: "Detected subscriptions", text: "Spot repeating charges you may have forgotten about." },
      { icon: CircleDollarSign, title: "Card repayments", text: "Keep an eye on credit card repayments in one place." },
    ],
  },
  categories: {
    title: <>Your spending, <em>sorted</em></>,
    text: "Choose which categories count towards your spending, and set rules for any merchant.",
    benefits: [
      { icon: ListChecks, title: "18 Australian categories", text: "From groceries and rent to school fees and super." },
      { icon: SlidersHorizontal, title: "Rules you control", text: "Tell HelloMaal how to sort a merchant, and apply it to past transactions." },
      { icon: ListFilter, title: "Leave out transfers", text: "Choose what counts, so transfers and repayments don’t skew your spending." },
    ],
  },
  reports: {
    title: <>Reports that <em>explain</em> your money</>,
    text: "Cash flow, expenses and income over any period you choose.",
    benefits: [
      { icon: ChartLine, title: "Cash flow over time", text: "Compare income and expenses month by month." },
      { icon: Filter, title: "Filter any way", text: "By account, category, merchant or person." },
      { icon: FileStack, title: "Save your reports", text: "Keep the views you use most, one tap away." },
    ],
  },
};

/** Whether the member has an account that can hold transactions (cash or a
 *  credit card). null until known; a failed lookup counts as none. */
function useHasSpendingAccount(): boolean | null {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const rows = async (table: "cash_accounts" | "debts") => {
      const res = (await supabase.from(table).select("*")) as { data: unknown };
      return Array.isArray(res.data) ? (res.data as Array<{ kind?: string | null }>) : [];
    };
    Promise.all([rows("cash_accounts"), rows("debts")])
      .then(([cash, debts]) => { if (live) setHas(cash.length > 0 || debts.some((d) => d.kind === "credit_card")); })
      .catch(() => { if (live) setHas(false); });
    return () => { live = false; };
  }, []);
  return has;
}

/** The Forest hero shown on a tab before the member has any transactions. With
 *  no account it asks for one; with an account it asks for transactions. The
 *  Transactions tab passes its own openers, other tabs link to it. */
export function LockedState({ tab, onImport, onAdd }: { tab: Tab; onImport?: () => void; onAdd?: () => void }) {
  const c = LOCKED[tab];
  const hasAccount = useHasSpendingAccount();
  const importClass = `sp-btn ${hasAccount ? "sp-btn--light" : "sp-btn--glass"}`;
  return (
    <div className="sp-locked">
      <section className="sp-hero" aria-labelledby="sp-hero-title">
        <h2 id="sp-hero-title" className="sp-hero-title">{c.title}</h2>
        <p className="sp-hero-text">{c.text}</p>
        {/* Held back (space kept) until we know which step comes next. */}
        <div className="sp-hero-actions" style={hasAccount === null ? { visibility: "hidden" } : undefined}>
          {!hasAccount && <Link to="/app/accounts/connect" className="sp-btn sp-btn--light">Add your accounts</Link>}
          {onImport ? <button type="button" className={importClass} onClick={onImport}><Upload aria-hidden /> Import CSV</button>
            : hasAccount && <a href="/app/transactions?import=statement" className={importClass}><Upload aria-hidden /> Import CSV</a>}
          {hasAccount && (onAdd ? <button type="button" className="sp-btn sp-btn--glass" onClick={onAdd}>Add a transaction</button>
            : <a href="/app/transactions?add=transaction" className="sp-btn sp-btn--glass">Add a transaction</a>)}
        </div>
        <div className="sp-hero-preview" aria-hidden>
          {[88, 64, 50, 34].map((w) => (
            <span key={w}><i className="sp-hp-label" /><i><b style={{ width: `${w}%` }} /></i></span>
          ))}
        </div>
        <p className="sp-hero-note" style={hasAccount === null ? { visibility: "hidden" } : undefined}>
          {hasAccount
            ? "Your account is saved. Import a CSV statement from your bank, or add a transaction by hand, to see your spending here."
            : "Bank connections are coming soon. For now, add your accounts by hand or import a CSV statement from your bank."}
        </p>
      </section>
      <section className="mh-card sp-benefits" aria-labelledby="sp-benefits-h">
        <h2 id="sp-benefits-h" className="sp-eyebrow">Benefits</h2>
        <div className="sp-benefits-grid">
          {c.benefits.map((b) => <BenefitItem key={b.title} {...b} />)}
        </div>
      </section>
    </div>
  );
}

export function BenefitItem({ icon: Icon, title, text }: { icon: ComponentType<{ "aria-hidden"?: boolean }>; title: string; text: string }) {
  return (
    <div className="sp-benefit">
      <span className="sp-tile sp-tile--lg" aria-hidden><Icon aria-hidden /></span>
      <div>
        <p className="sp-title" style={{ margin: 0, fontWeight: 500, fontSize: 15 }}>{title}</p>
        <p>{text}</p>
      </div>
    </div>
  );
}

