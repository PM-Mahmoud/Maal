// lib/maalScore.ts
// Fetches the AUTHORITATIVE Maal Score from the backend (GET /api/v1/score),
// computed by lib/maal-score.js over the user's real merged profile — the same
// engine the EJS dashboard uses. This replaces the client-side score reimpl in
// lib/score.ts for anything user-facing (that duplicate should be retired).

import { handleUnauthenticated } from "@/integrations/api";

export type MaalPillar = {
  key: string;
  label: string;
  score: number | null; // 0–100, or null when there isn't enough data for this part
  weight: number;
  lift: number | null; // points the score would gain with this part at 100
  note: string;
};

export type FinancialHealthRule = {
  key: string;
  title: string;
  pillar_weight: number;
  inputs: Record<string, string | number | boolean | null>;
  assumptions: Record<string, string | number | null>;
  formula: string;
  observed: { value: number | null; unit: string };
  target: { operator: string; value: number | null; unit: string };
  status: "healthy" | "attention" | "needs_data";
  explanation: string;
  warnings?: string[];
};

export type MaalScore = {
  score: number; // 0–100; only meaningful when hasData is true
  band: string; // Excellent | Strong | Steady | Stretched | At Risk
  pillars: MaalPillar[];
  rules: FinancialHealthRule[];
  methodologyVersion: string;
  hasData: boolean; // liquidity, debt and one other part can be measured
  measured: number; // parts included, out of `total`
  total: number;
  capped: boolean; // held at 64 while under two weeks of expenses are within reach
  history: Array<{ value: number; at: string }>; // oldest-first
};

export async function fetchMaalScore(): Promise<MaalScore> {
  try {
    const r = await fetch("/api/v1/score", { credentials: "include" });
    if (r.status === 401) handleUnauthenticated();
    if (!r.ok) throw new Error("Could not load your HelloMaal Score.");
    const j = await r.json();
    if (!j || j.ok === false) throw new Error("Could not load your HelloMaal Score.");
    return {
      score: Number(j.score) || 0,
      band: typeof j.band === "string" ? j.band : "",
      pillars: Array.isArray(j.pillars) ? j.pillars : [],
      rules: Array.isArray(j.rules) ? j.rules : [],
      methodologyVersion: typeof j.methodology_version === "string" ? j.methodology_version : "",
      hasData: !!j.hasData,
      measured: Number(j.measured) || 0,
      total: Number(j.total) || 5,
      capped: !!j.capped,
      history: Array.isArray(j.history) ? j.history : [],
    };
  } catch (error) {
    throw error instanceof Error ? error : new Error("Could not load your HelloMaal Score.");
  }
}
