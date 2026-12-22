// Financial profile inside Financial health: every section with what's in it,
// one button for what's still open, and the accounts and personal details the
// score also reads.
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, CircleCheck, Landmark, Sparkles, UserRound } from "lucide-react";
import { money, type FinancialProfile, type SectionKey } from "@/components/maal/settings/api";
import type { HealthData } from "../api";
import { maskMoney } from "../ui";
import { SECTION_META, optionLabel } from "./fields";
import { questions } from "./DetailsFlow";

const join = (parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(" · ");
function ageOf(iso: string | null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return null;
  const now = new Date();
  const birthday = now.getMonth() + 1 > Number(m[2]) || (now.getMonth() + 1 === Number(m[2]) && now.getDate() >= Number(m[3]));
  return now.getFullYear() - Number(m[1]) - (birthday ? 0 : 1);
}

/** What the section holds, in one line. Empty when nothing is in yet. */
function summaryOf(fp: FinancialProfile, section: SectionKey): string {
  const v = fp.values;
  const figure = (key: string, typed: number | null) => {
    const known = fp.known[key];
    // `known` is always the figure in use, so it comes before what was typed.
    if (known && typeof known.value === "number") return money(known.value);
    return typed !== null ? money(typed) : null;
  };
  const labelled = (key: string, typed: number | null, label: (m: string) => string) => { const f = figure(key, typed); return f ? label(f) : null; };
  switch (section) {
    case "dependants": {
      const age = ageOf(v.dependants.date_of_birth);
      const n = v.dependants.count ?? 0;
      return join([age !== null && `Age ${age}`, fp.partner ? `Partner ${fp.partner.name.split(/\s+/)[0]}` : v.dependants.has_partner === false && "No partner",
        v.dependants.has_dependants === false ? "No dependants" : n > 0 && `${n} ${n === 1 ? "dependant" : "dependants"}`]);
    }
    case "income_tax": return join([v.income_tax.annual_income !== null && `${money(v.income_tax.annual_income)} a year`, optionLabel("employment_status", v.income_tax.employment_status),
      labelled("hecs_balance", v.income_tax.hecs_balance, (m) => `${m} HECS-HELP`)]);
    case "cash_spending": return join([labelled("cash_estimate", v.cash_spending.cash_estimate, (m) => `${m} saved`), labelled("monthly_expenses", v.cash_spending.monthly_expenses, (m) => `${m} spent a month`)]);
    case "super_savings": return join([figure("super_balance", v.super_savings.super_balance), v.super_savings.sg_rate !== null && `${v.super_savings.sg_rate}% from your employer`]);
    case "debt_credit": {
      const d = v.debt_credit;
      const none = !fp.known.debt_estimate && d.credit_card === false && d.bnpl === false && d.car_loan === false;
      return join([optionLabel("housing", d.housing), d.housing === "mortgage" && labelled("home_loan", d.home_loan, (m) => `${m} home loan`),
        none ? "No cards or loans" : (fp.known.debt_estimate || d.credit_card || d.bnpl || d.car_loan) && labelled("debt_estimate", d.debt_estimate, (m) => `${m} on cards and loans`)]);
    }
    case "insurance": return covers(v.insurance, { income_protection: "Income protection", life_cover: "Life", tpd: "TPD", private_hospital: "Private hospital", home_contents: "Home and contents" }, "No cover yet");
    case "estate": return covers({ ...v.estate, will: fp.known.will ? true : v.estate.will }, { will: "Will", epoa: "Power of attorney", bdbn: "Super nomination", enduring_guardian: "Guardian" }, "None in place yet");
    case "risk": return v.risk.label ?? "";
  }
}
function covers(answers: Record<string, boolean | null>, labels: Record<string, string>, none: string) {
  const has = Object.keys(labels).filter((k) => answers[k] === true).map((k) => labels[k]);
  return has.length ? has.join(" · ") : Object.values(answers).some((x) => x === false) ? none : "";
}

export function DetailsSection({ data, onEdit }: { data: HealthData; onEdit: (section: SectionKey | "all") => void }) {
  const fp = data.details;
  return (
    <div className="fh-grid">
      <section className="mh-card fh-pad" aria-labelledby="fd-list-h">
        <div className="fd-top">
          <div>
            <h3 className="fh-h3" id="fd-list-h">{fp.missingCount ? `${questions(fp.missingCount)} left` : "Everything your score needs is in"}</h3>
            <p className="fh-muted">{fp.completedCount} of {fp.total} sections done</p>
          </div>
          {fp.missingCount > 0 && <button type="button" className="hp-btn hp-btn--ink" onClick={() => onEdit("all")}>Answer {fp.missingCount === 1 ? "it" : "them"} now</button>}
        </div>
        <ul className="fd-list">
          {fp.sections.map((s) => {
            const M = SECTION_META[s];
            const summary = summaryOf(fp, s);
            const open = fp.missing[s].length;
            return (
              <li key={s}>
                <button type="button" aria-haspopup="dialog" onClick={() => onEdit(s)}>
                  <span className="fh-tile fh-tile--sm"><M.icon aria-hidden /></span>
                  <span className="fd-text"><b>{M.label}</b>{summary && <small>{maskMoney(summary)}</small>}</span>
                  <span className="fd-state">{open ? s === "risk" ? "Optional" : `${open} left` : <><CircleCheck aria-hidden /><span className="sr-only">Done</span></>}</span>
                  <ChevronRight aria-hidden className="fh-chev" />
                </button>
              </li>
            );
          })}
        </ul>
        <p className="fh-fine">Balances in Accounts are used ahead of amounts you type here. Your score, your steps and HelloMaal AI all use the same details.</p>
      </section>
      <div className="fh-side"><SideCards data={data} /></div>
    </div>
  );
}

function SideCards({ data }: { data: HealthData }) {
  const [acc, setAcc] = useState<{ count: number; names: string[] } | null>(null);
  const [name, setName] = useState<string>("");
  useEffect(() => {
    let live = true;
    import("@/components/maal/home/useHomeData").then((m) => m.loadAccounts()).then((r) => {
      if (!live) return;
      // Banks, super funds and lenders by name; investments as one group.
      const added = r.accounts.filter((a) => a.source !== "profile"); // typed here, not an account
      const names = [...new Set(added.filter((a) => a.kind !== "investment" && a.kind !== "other" && a.kind !== "property")
        .map((a) => a.institution || a.name).filter(Boolean) as string[])];
      if (added.some((a) => a.kind === "investment")) names.push("your investments");
      setAcc({ count: added.length, names });
    }).catch(() => live && setAcc({ count: 0, names: [] }));
    fetch("/api/v1/profile", { credentials: "include" }).then((r) => r.json()).then((p) => live && setName(p.legal_name || p.display_name || "")).catch(() => {});
    return () => { live = false; };
  }, []);
  const p = data.profile;
  const list = acc ? (acc.names.length > 3 ? `${acc.names.slice(0, 3).join(", ")} and ${acc.names.length - 3} more` : acc.names.join(", ")) : "";
  return (
    <>
      <section className="mh-card fh-pad fd-side">
        <h3 className="fh-h3 fh-iconhead"><span className="fh-tile fh-tile--sm"><Landmark aria-hidden /></span>Accounts</h3>
        {acc ? <p className="fh-muted">{acc.count ? `${acc.count} added${list ? `: ${list}` : ""}` : "Add your bank, super and other accounts."}</p>
          : <div className="mh-skel" style={{ height: 20 }} />}
        <Link to="/app/accounts" className="hp-link">Manage accounts <ChevronRight aria-hidden /></Link>
      </section>
      <section className="mh-card fh-pad fd-side">
        <h3 className="fh-h3 fh-iconhead"><span className="fh-tile fh-tile--sm"><UserRound aria-hidden /></span>Personal details</h3>
        <p className="fh-muted">{[name, p.partner ? `Partner ${p.partner}` : null, p.suburb].filter(Boolean).join(" · ") || "Add your name, partner and address"}</p>
        <Link to="/app/settings/profile" className="hp-link">Edit details <ChevronRight aria-hidden /></Link>
      </section>
      <section className="mh-card fh-pad fd-side">
        <h3 className="fh-h3 fh-iconhead"><span className="fh-tile fh-tile--sm"><Sparkles aria-hidden /></span>HelloMaal AI memory</h3>
        <p className="fh-muted">What HelloMaal AI remembers from your chats. You can see it and change it.</p>
        <Link to="/app/advisor/personalise" className="hp-link">Personalise your answers <ChevronRight aria-hidden /></Link>
      </section>
    </>
  );
}
