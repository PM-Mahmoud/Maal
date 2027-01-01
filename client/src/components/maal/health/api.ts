// Financial health page data (GET /api/v1/financial-health, built by
// services/financial-health.js): score + history, five parts with their
// checks, steps to consider and the profile summary, in one read.
import { useCallback, useEffect, useState } from "react";
import { handleUnauthenticated } from "@/integrations/api";
import type { MaalPillar } from "@/lib/maalScore";
import type { FinancialProfile, SectionKey } from "@/components/maal/settings/api";
import type { RecommendationAction } from "@/lib/recommendation-actions.functions";

export type PartCheck = { key: string; title: string; state: "on_track" | "attention"; body: string };
/** A figure or answer behind a part. `edit` is where it changes, `needed` that the part is left out without it, `minus` that it's taken off, `open` how many of its questions are unanswered. */
export type PartInput = { key: string; label: string; edit: SectionKey | "accounts"; value: number | null; text: string | null; note: string | null; needed: boolean; minus?: boolean; open: number };
/** `score` is null when the part can't be measured yet; it is then left out of the score. */
export type Part = { key: string; label: string; score: number | null; weight: number; lift: number | null; summary: string; checks: PartCheck[]; inputs: PartInput[] };

export type HealthData = {
  updated_at: string;
  score: {
    score: number | null; band: string | null; hasData: boolean; pillars: MaalPillar[]; methodology_version: string;
    history: Array<{ value: number; at: string }>;
    change: { delta: number; since: string; why?: { key: string; label: string; added: boolean; removed: boolean; delta: number | null } | null } | null;
    measured: number; total: number;
    /** Held at 64 while under two weeks of expenses are within reach. */
    capped: boolean;
    /** Something is recorded, even if there isn't enough for a score. */
    started: boolean;
    needs: Array<{ key: string; label: string; add: string[] }>;
    /** The last score from the earlier formula, for 60 days after the change. */
    previous: { score: number; at: string } | null;
  };
  parts: Part[];
  /** About you: the answers that shape every part, in the same shape as a part's figures. */
  about: PartInput[];
  steps: RecommendationAction[];
  /** The member's answers: what they gave, what is already known and what is still open. */
  details: FinancialProfile;
  profile: { completed: number; total: number; missing: string[]; partner: string | null; suburb: string | null; retirement_age: number | null; expenses: number | null; expenses_source: "transactions" | "stated" | "budget" | null };
};

export async function fetchHealth(): Promise<HealthData> {
  const r = await fetch("/api/v1/financial-health", { credentials: "include" });
  if (r.status === 401) handleUnauthenticated();
  const body = await r.json().catch(() => null);
  if (!r.ok || !body) throw new Error((body && body.error) || "Your financial health couldn’t load.");
  return body as HealthData;
}

export function useHealth() {
  const [data, setData] = useState<HealthData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    try { const next = await fetchHealth(); setData(next); setError(null); return next; }
    catch (e) { setError(e instanceof Error ? e.message : "Your financial health couldn’t load."); return null; }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  /** Swap one step in place after a change, without a full reload. */
  const patchStep = useCallback((step: RecommendationAction) => {
    setData((d) => (d ? { ...d, steps: d.steps.map((s) => (s.id === step.id ? { ...s, ...step } : s)) } : d));
  }, []);
  return { data, error, busy, reload: load, patchStep };
}

/** Open steps (To do + In progress) in rank order. */
export function openSteps(steps: RecommendationAction[]) {
  return steps.filter((s) => s.status === "pending" || s.status === "in_progress").sort((a, b) => b.rank_score - a.rank_score);
}

export function doneSteps(steps: RecommendationAction[]) {
  return steps.filter((s) => s.status === "completed")
    .sort((a, b) => String(b.implemented_at ?? "").localeCompare(String(a.implemented_at ?? "")));
}

const LEVEL = (n: number) => (n >= 4 ? "High" : n >= 3 ? "Medium" : "Low");
/** By the points it could add when we know them: +4 or more is high, +2 or +3 medium. */
export const impactLabel = (s: RecommendationAction) => `${s.lift ? (s.lift >= 4 ? "High" : s.lift >= 2 ? "Medium" : "Low") : LEVEL(s.impact_score)} impact`;
export const effortLabel = (s: RecommendationAction) => `${LEVEL(s.effort_score)} effort`;

/** "30 June" from "2027-06-30". */
export function dueLabel(iso: string | null) {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-AU", { day: "numeric", month: "long" });
}
/** Due within roughly half a year: worth a chip. */
export function dueSoon(iso: string | null, now = new Date()) {
  if (!iso) return false;
  const d = new Date(`${iso}T00:00:00`).getTime();
  return Number.isFinite(d) && d - now.getTime() < 200 * 86400000;
}

export function shortDate(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
}

export function updatedLabel(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  const today = new Date().toDateString() === d.toDateString();
  return today ? `Updated today, ${time}` : `Updated ${d.toLocaleDateString("en-AU", { day: "numeric", month: "short" })}, ${time}`;
}

/** Up to five points, oldest first: the last score in each week or month. */
export function historyPoints(history: Array<{ value: number; at: string }>, by: "week" | "month") {
  const buckets = new Map<number, { value: number; at: string }>();
  for (const h of history) {
    const d = new Date(h.at);
    const t = d.getTime();
    if (!Number.isFinite(t)) continue;
    const key = by === "week" ? Math.floor(t / (7 * 86400000)) : d.getFullYear() * 12 + d.getMonth();
    buckets.set(key, h);
  }
  return [...buckets.entries()].sort((a, b) => a[0] - b[0]).slice(-5).map(([, h]) => h);
}
