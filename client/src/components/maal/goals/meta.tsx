// Goals page building blocks: goal types (New goal step 1), icons, source and
// status wording, owner chips. Display only; maths is shared/goals.mjs.
import type { ReactNode } from "react";
import {
  ChartLine, CircleCheck, Clock, Flag, GraduationCap, HousePlus, Landmark, Layers, Palmtree, PencilLine,
  Shield, Square, Tag, Target, TrendingDown, type LucideIcon,
} from "lucide-react";
import { aud } from "@/components/maal/home/format";
import { goalStatus, isPastDue, toDate, type GoalStatus } from "../../../../../shared/goals.mjs";
import type { Goal, GoalAccount, GoalContext, Owner, OwnerNames, SourceType } from "./api";

export type GoalKind = "emergency" | "home" | "debt" | "retirement" | "education" | "travel" | "net_worth" | "other";

export const GOAL_TYPES: { kind: GoalKind; label: string; sub: string; icon: LucideIcon; name: string }[] = [
  { kind: "emergency", label: "Emergency fund", sub: "A safety net for surprises", icon: Shield, name: "Emergency fund" },
  { kind: "home", label: "Home deposit", sub: "Save towards your first or next home", icon: HousePlus, name: "Home deposit" },
  { kind: "debt", label: "Pay off a debt", sub: "Clear HECS-HELP, a car loan or a card", icon: TrendingDown, name: "Pay off a debt" },
  { kind: "retirement", label: "Retirement", sub: "Reach a super balance by an age", icon: Palmtree, name: "Comfortable retirement" },
  { kind: "education", label: "Education", sub: "School, uni or courses", icon: GraduationCap, name: "Education" },
  { kind: "travel", label: "Holiday or big purchase", sub: "Travel, a car, a wedding", icon: Flag, name: "Holiday" },
  { kind: "net_worth", label: "Grow net worth", sub: "Reach a net worth by a date", icon: ChartLine, name: "Net worth target" },
  { kind: "other", label: "Something else", sub: "Name your own goal", icon: Square, name: "" },
];

export function kindOf(category: string | null | undefined): GoalKind {
  if (category === "invest") return "net_worth";
  return (GOAL_TYPES.find((t) => t.kind === category)?.kind ?? "other");
}

export function goalIcon(category: string | null | undefined): LucideIcon {
  if (!category || category === "other") return Target;
  return GOAL_TYPES.find((t) => t.kind === kindOf(category))?.icon ?? Target;
}

export const TOTALS: { value: Exclude<SourceType, "manual" | "account" | "category">; label: string }[] = [
  { value: "cash", label: "Total cash" },
  { value: "investments", label: "Total investments" },
  { value: "super", label: "Total super" },
  { value: "debts", label: "Total debts" },
  { value: "net_worth", label: "Net worth" },
];

export function totalLabel(source: string) {
  return TOTALS.find((t) => t.value === source)?.label ?? "Total";
}

export function accountLabel(a: GoalAccount) {
  if (a.kind === "debt") return a.name;
  const inst = a.institution && a.institution !== a.name && !a.name.toLowerCase().includes(a.institution.toLowerCase()) ? `${a.institution} ` : "";
  return `${inst}${a.name}`;
}

/** What the goal tracks, for the card footer and detail ("CommBank Saver", "Home deposit category"). */
export function sourceText(goal: Goal, ctx: GoalContext | null): { icon: LucideIcon; text: string } {
  switch (goal.source_type) {
    case "account": {
      const a = ctx?.accounts.find((x) => x.key === goal.source_ref);
      return { icon: a?.kind === "debt" || goal.source_ref?.startsWith("debt:") ? TrendingDown : Landmark, text: a ? accountLabel(a) : "An account you removed" };
    }
    case "category": return { icon: Tag, text: `${goal.source_ref} category` };
    case "manual": return { icon: PencilLine, text: "Updated by you" };
    default: return { icon: Layers, text: totalLabel(goal.source_type) };
  }
}

/** Detail "Tracks" row. */
export function tracksText(goal: Goal, ctx: GoalContext | null) {
  switch (goal.source_type) {
    case "account": {
      const a = ctx?.accounts.find((x) => x.key === goal.source_ref);
      if (!a) return "An account you removed";
      const name = accountLabel(a);
      return goal.source_ref?.startsWith("debt:") ? `Paying down ${name}` : `Balance of ${name}`;
    }
    case "category": return `Transfers into ${goal.source_ref}`;
    case "manual": return "Amounts you enter";
    case "debts": return "Paying down your total debts";
    default: return totalLabel(goal.source_type);
  }
}

export function tracksInfo(goal: Goal) {
  switch (goal.source_type) {
    case "account": return goal.source_ref?.startsWith("debt:")
      ? "Progress is how much of this debt you have paid off since you set the goal."
      : "Progress is this account’s balance. Money you move out of it lowers your progress.";
    case "category": return "Progress is the total of transactions tagged with this category. Tag transfers in Transactions, or make a rule to do it for you.";
    case "manual": return "You update the amount saved yourself in Edit goal.";
    case "debts": return "Progress is how much of your total debts you have paid off since you set the goal.";
    default: return "Progress updates by itself from your accounts.";
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Jun 2027" (fixed short months; en-AU locale data writes "July", "Sept"). */
export function monthYear(d: Date | string | null | undefined) {
  const date = d instanceof Date ? d : toDate(d);
  return date ? `${MONTHS[date.getMonth()]} ${date.getFullYear()}` : "";
}

/** "3 Dec 2026" */
export function dayMonthYear(d: Date | string | null | undefined) {
  const date = d instanceof Date ? d : toDate(d);
  return date ? `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}` : "";
}

/** Status chip + its date text ("By Jun 2027", "Was due Jun 2026", "Est. Jun 2029", "Reached 3 Dec 2026"). */
export function statusInfo(goal: Goal, today: Date): GoalStatus & { label: string; when: string; overdue: boolean } {
  const s = goalStatus(goal, today);
  const overdue = s.key === "behind" && isPastDue(goal, today);
  const label = s.key === "reached" ? "Reached" : s.key === "missing" ? "Account removed" : s.key === "not_started" ? "Not started" : overdue ? "Overdue" : s.key === "behind" ? "Behind" : s.key === "on_track" ? "On track" : s.key === "tracking" ? "Tracking" : "No date";
  let when = "";
  if (s.key === "reached") when = goal.reached_at ? `Reached ${dayMonthYear(goal.reached_at)}` : "Target reached";
  else if (goal.target_date) when = `${isPastDue(goal, today) ? "Was due" : "By"} ${monthYear(goal.target_date)}`;
  else if (s.projected) when = `Est. ${monthYear(s.projected)}`;
  else when = "No target date";
  return { ...s, label, when, overdue };
}

export function StatusChip({ status }: { status: { key: string; label: string } }) {
  const Icon = status.key === "behind" ? Clock : CircleCheck;
  return (
    <span className="gl-chip" data-status={status.key}>
      {!["no_date", "tracking", "missing", "not_started"].includes(status.key) && <Icon aria-hidden />}{status.label}
    </span>
  );
}

export function ownerName(owner: Owner, names: OwnerNames) {
  if (owner === "partner") return names.partner || "Partner";
  if (owner === "shared") return "Shared";
  return names.me;
}

function initials(name: string) {
  return name.slice(0, 2).toUpperCase();
}

/** "AL Alex" / "AL SM Shared" owner line. */
export function OwnerTag({ owner, names }: { owner: Owner; names: OwnerNames }) {
  const me = initials(names.me);
  const partner = initials(names.partner || "Partner");
  const marks = owner === "shared" ? [me, partner] : [owner === "partner" ? partner : me];
  return (
    <span className="gl-owner">
      <span className="gl-avatars" aria-hidden>{marks.map((m, i) => <i key={i}>{m}</i>)}</span>
      {ownerName(owner, names)}
    </span>
  );
}

/** Right-hand text of a card footer: "$900/mo", "Through your pay", … */
export function monthlyText(goal: Goal): ReactNode {
  if (goal.monthly_amount != null && goal.monthly_amount > 0) return <><span className="mh-amount">{aud(goal.monthly_amount)}</span>/mo</>;
  if (goal.reached) return <><span className="mh-amount">{aud(0)}</span>/mo</>;
  if (goal.source_type === "manual") return "No monthly amount";
  return "Updates by itself";
}
