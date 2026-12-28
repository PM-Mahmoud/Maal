// Financial health steps (services/financial-health.js). Home's Next steps
// card and the Financial health page share these calls.
import { handleUnauthenticated } from "@/integrations/api";

export type StepStatus = "pending" | "in_progress" | "completed" | "dismissed";
export type StepRow = { label: string; value?: number; text?: string; money?: boolean; public?: boolean };
export type StepLink = { label: string; to?: string; search?: Record<string, string>; action?: "add-account" };

export type RecommendationAction = {
  id: string;
  source_key: string | null;
  title: string;
  description: string;
  category: string;
  status: StepStatus;
  rank_score: number;
  impact_score: number;
  urgency_score: number;
  confidence_score: number;
  effort_score: number;
  part: string | null;
  lift: number | null;
  due: string | null;
  about: string | null;
  rows: StepRow[];
  note: string | null;
  considerations: { title: string; body: string }[];
  link: StepLink | null;
  source: string | null;
  user_context: string | null;
  dismiss_reason: string | null;
  created_at: string | null;
  updated_at: string | null;
  implemented_at: string | null;
  events: Array<{ id: string; from_status: string; to_status: string; occurred_at: string }>;
  outcomes: Array<{ id: string; metric: string; value: number; unit: string; target_met: boolean | null; measured_at: string }>;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: "include", ...init });
  if (response.status === 401) handleUnauthenticated();
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "We couldn’t update your steps.");
  return body as T;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const listRecommendationActions = () => request<RecommendationAction[]>("/api/v1/recommendation-actions");
export const refreshRecommendationActions = () => request<RecommendationAction[]>("/api/v1/recommendation-actions/refresh", { method: "POST" });
export const updateRecommendationAction = (id: string, status: StepStatus, reason?: "not_applicable" | "dismissed") =>
  request<RecommendationAction>(`/api/v1/recommendation-actions/${id}/status`, json("POST", { status, reason }));
export const saveStepContext = (id: string, context: string) =>
  request<RecommendationAction>(`/api/v1/recommendation-actions/${id}/context`, json("PUT", { context }));
