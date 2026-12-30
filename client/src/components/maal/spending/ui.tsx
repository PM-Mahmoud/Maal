import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { supabase } from "@/integrations/api";
import { ChevronRight, Sparkles, Upload } from "lucide-react";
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

// Copy from the signed-off locked frames (Figma 144:2923 … 144:4420). Bank
// feeds are not connected yet, so the button adds an account by hand (the
// Add account flow says bank connections are coming) instead of promising one.
const LOCKED: Record<Tab, { title: ReactNode; text: string }> = {
  overview: { title: <><em>Track</em> your spending</>, text: "See where your money goes." },
  transactions: { title: <>See <em>every</em> transaction</>, text: "All your accounts in one list, sorted for you." },
  budget: { title: <>Set a <em>budget</em> that fits</>, text: "Set a monthly limit. See what’s left." },
  recurring: { title: <>Never <em>miss</em> a bill</>, text: "See your bills and subscriptions before they’re due." },
  categories: { title: <>Your spending, <em>sorted</em></>, text: "Choose what counts towards your spending." },
  reports: { title: <>Reports that <em>explain</em> your money</>, text: "Money in and out, over any period." },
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
  return (
    <div className="sp-locked">
      <section className="sp-hero" aria-labelledby="sp-hero-title">
        <h2 id="sp-hero-title" className="sp-hero-title">{c.title}</h2>
        <p className="sp-hero-text">{c.text}</p>
        {/* Held back (space kept) until we know which step comes next. One button; the other way in is a quiet link. */}
        <div className="sp-hero-actions" style={hasAccount === null ? { visibility: "hidden" } : undefined}>
          {hasAccount ? (
            <>
              {onImport ? <button type="button" className="sp-btn sp-btn--light" onClick={onImport}><Upload aria-hidden /> Import CSV</button>
                : <a href="/app/transactions?import=statement" className="sp-btn sp-btn--light"><Upload aria-hidden /> Import CSV</a>}
              {onAdd ? <button type="button" className="sp-hero-link" onClick={onAdd}>Add a transaction</button>
                : <a href="/app/transactions?add=transaction" className="sp-hero-link">Add a transaction</a>}
            </>
          ) : (
            <>
              <Link to="/app/accounts/connect" className="sp-btn sp-btn--light">Add your accounts</Link>
              {onImport && <button type="button" className="sp-hero-link" onClick={onImport}>Import CSV</button>}
            </>
          )}
        </div>
        <div className="sp-hero-preview" aria-hidden>
          {[88, 64, 50, 34].map((w) => (
            <span key={w}><i className="sp-hp-label" /><i><b style={{ width: `${w}%` }} /></i></span>
          ))}
        </div>
      </section>
    </div>
  );
}

