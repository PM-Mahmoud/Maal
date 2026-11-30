// Client for /api/v1/estate-planning (routes/estate-planning.js). Estate planning pages only.
import { handleUnauthenticated } from "@/integrations/api";
import { usageLimitError } from "@/lib/usage-limit.mjs";

export type Tier = "basic" | "full" | "trust";
export type SubmissionStatus = "draft" | "submitted" | "in_review" | "changes_requested" | "ready_to_sign" | "signed";
export type AssetGroup = "cash" | "investments" | "property" | "other" | "super";

export type PlanTier = { key: Tier; name: string; blurb: string; points: string[]; price: string | null };

export type Plan = {
  plan_tier: Tier;
  legal_name: string | null;
  preferred_name: string | null;
  phone: string | null;
  phoneDisplay: string;
  date_of_birth: string | null;
  dobDisplay: string;
  relationship_status: "single" | "married" | "de_facto" | null;
  state: string | null;
  distribution_mode: "equal" | "custom";
  trust_age: number;
  assets_confirmed_at: string | null;
  instructions_wanted: boolean | null;
  funeral_wishes: string | null;
  other_wishes: string | null;
  documents_generated_at: string | null;
  updated_at: string;
};

export type Person = {
  id: number;
  name: string;
  is_executor: boolean;
  is_backup_executor: boolean;
  is_guardian: boolean;
  is_beneficiary: boolean;
  share_bps: number | null;
  email: string | null;
  phone: string | null;
  phoneDisplay: string;
  relationship: string | null;
  roleLabel: string;
};

export type AssetItem = {
  key: string;
  group: AssetGroup;
  name: string;
  institution: string | null;
  value: number;
  selectable: boolean;
  included: boolean;
};

export type Assets = {
  items: AssetItem[];
  totals: { selected: number; byGroup: Record<Exclude<AssetGroup, "super">, number>; selectedCount: number; selectableCount: number };
  segments: { group: AssetGroup; label: string; value: number; percent: number }[];
};

export type Step = { key: "basic" | "executors" | "assets" | "distributions" | "instructions"; label: string; blurb: string; done: boolean };

export type EstateDocument = {
  key: "draft_will" | "signing_guide" | "signed_will";
  title: string;
  section: "plan" | "supporting" | "signed";
  available: boolean;
  filename: string | null;
  signedOn: string | null;
  updatedAt: string | null;
};

export type Submission = {
  status: SubmissionStatus;
  label: string;
  title: string;
  next: string;
  note: string | null;
  timeline: { key: SubmissionStatus; label: string; state: "done" | "current" | "attention" | "upcoming" }[];
  reference: string;
  sandbox: boolean;
  submittedAt: string;
  updatedAt: string;
};

type Base = {
  tiers: PlanTier[];
  states: Record<string, string>;
  legalLine: string;
  draftLabel: string;
  consent: { version: string; items: string[]; purpose: string };
};

export type EstateState = Base & (
  | { plan: null }
  | {
    plan: Plan;
    people: Person[];
    assets: Assets;
    progress: { steps: Step[]; next: Step["key"] | null; complete: boolean };
    draftReady: boolean;
    draftErrors: string[];
    documents: EstateDocument[];
    documentsGeneratedAt: string | null;
    pendingChanges: boolean;
    submission: Submission | null;
    canSubmit: boolean;
    signing: { steps: string[]; stateNote: string };
  }
);

export type ActiveEstate = Extract<EstateState, { plan: Plan }>;

export type DraftClause = { id: string; number: number; heading: string; paragraphs: string[] };
export type Draft = {
  label: string;
  title: string;
  testator: string;
  state: string;
  tier: Tier;
  clauses: DraftClause[];
  schedule: { name: string; group: string; value: number }[];
  scheduleTotal: number;
  notes: string[];
  attestation: { testatorLine: string; witnesses: number };
};

export class EstateApiError extends Error {
  errors?: Record<string, string>;
  constructor(message: string, errors?: Record<string, string>) {
    super(message);
    this.errors = errors;
  }
}

const BASE = "/api/v1/estate-planning";

async function send<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const r = await fetch(BASE + path, {
    credentials: "include",
    ...init,
    headers: isForm || !init.body ? init.headers : { "Content-Type": "application/json", ...init.headers },
  });
  if (r.status === 401) {
    handleUnauthenticated();
    throw new EstateApiError("Your session has expired. Please sign in again.");
  }
  const json = await r.json().catch(() => null);
  const limit = usageLimitError(r.status, json);
  if (limit) throw limit;
  if (!r.ok) {
    const errors = json && typeof json.errors === "object" && !Array.isArray(json.errors) ? json.errors : undefined;
    throw new EstateApiError(json?.error || "Something went wrong. Please try again.", errors);
  }
  return json as T;
}

const put = <T = { ok: true }>(path: string, body: unknown) => send<T>(path, { method: "PUT", body: JSON.stringify(body) });

export const estateApi = {
  load: () => send<EstateState>(""),
  choosePlan: (tier: Tier) => send<EstateState>("/plan", { method: "POST", body: JSON.stringify({ tier }) }),
  saveBasic: (body: Record<string, string | null>) => put("/basic", body),
  saveExecutors: (body: { executors: string[]; backups: string[]; guardians: string[] }) => put("/executors", body),
  saveAssets: (selections: Record<string, boolean>) => put("/assets", { selections }),
  saveDistributions: (body: { mode: "equal" | "custom"; beneficiaries: { name: string; percent?: string }[] }) => put("/distributions", body),
  saveInstructions: (body: { wanted: boolean; funeral_wishes?: string; other_wishes?: string; trust_age?: number }) => put("/instructions", body),
  polish: (text: string) => send<{ text: string }>("/instructions/polish", { method: "POST", body: JSON.stringify({ text }) }),
  saveContact: (id: number, body: { email: string; phone: string; relationship: string }) =>
    send<{ person: Person }>(`/people/${id}/contact`, { method: "PATCH", body: JSON.stringify(body) }),
  draft: () => send<{ ok: boolean; errors: string[]; draft: Draft | null }>("/draft"),
  generate: () => send<EstateState>("/documents/generate", { method: "POST" }),
  submit: (consentVersion: string) => send<EstateState>("/submit", { method: "POST", body: JSON.stringify({ consent: true, consentVersion }) }),
  uploadSigned: (file: File, signedOn: string) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("signed_on", signedOn);
    fd.append("witnessed", "true");
    return send<EstateState>("/documents/signed", { method: "POST", body: fd });
  },
  documentUrl: (key: EstateDocument["key"]) => `${BASE}/documents/${key}`,
};

/** Formats AUD whole dollars: 12400 → "$12,400". */
export function aud(n: number): string {
  const v = Math.round(Number(n) || 0);
  return `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-AU")}`;
}

/** 3333 → "33.33". */
export function bpsToPercent(bps: number | null | undefined): string {
  const n = Math.round(Number(bps) || 0);
  const frac = n % 100;
  return frac ? `${Math.floor(n / 100)}.${String(frac).padStart(2, "0").replace(/0$/, "")}` : String(Math.floor(n / 100));
}

/** Equal split in basis points (mirrors lib/estate-plan.js equalShares). */
export function equalShares(n: number): number[] {
  if (n < 1) return [];
  const base = Math.floor(10000 / n);
  const extra = 10000 - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

/** "12.5" → 1250, invalid → null (mirrors percentToBps). */
export function percentToBps(input: string): number | null {
  const s = input.trim().replace(/%$/, "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const bps = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return bps > 10000 ? null : bps;
}

export function initials(name: string | null | undefined): string {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

export const ESTATE_PATH = "/app/services/estate-planning";
export const WIZARD_PATH = "/app/services/estate-planning/plan";

export const WIZARD_STEPS = [
  "choose", "basic", "relationship", "state", "basic-review", "hub",
  "executors", "backup", "guardians", "executors-review",
  "assets", "assets-review",
  "beneficiaries", "split", "distributions-review",
  "instructions-ask", "instructions", "instructions-review",
  "reviewing", "ready", "consent", "done",
] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

/** First wizard screen for each plan section. */
export const SECTION_START: Record<Step["key"], WizardStep> = {
  basic: "basic",
  executors: "executors",
  assets: "assets",
  distributions: "beneficiaries",
  instructions: "instructions-ask",
};
