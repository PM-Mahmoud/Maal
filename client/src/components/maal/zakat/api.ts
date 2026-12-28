import { handleUnauthenticated } from "@/integrations/api";
import type { ZakatInput, ZakatResult } from "../../../../../shared/zakat.mjs";

export class ApiError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: "include", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  if (res.status === 401) handleUnauthenticated();
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((body as { error?: string }).error || "Something went wrong. Please try again.", (body as { code?: string }).code);
  return body as T;
}

export type MetalQuote = { perGram: number; asOf: string | null } | null;
export type MetalPrices = { gold: MetalQuote; silver: MetalQuote; fetchedAt: string };
export type PrefillItem = { key: string; label: string; sub: string; amount: number; share?: number | null };
export type Prefill = { asOf: string; cash: PrefillItem[]; shares: PrefillItem[]; crypto?: PrefillItem[]; super: PrefillItem[]; debts: PrefillItem[]; left: string[]; noRepayment?: string[]; partner?: string[] };
export type ZakatRecord = {
  id: string; zakat_date: string; nisab_metal: "silver" | "gold"; year_basis: "lunar" | "gregorian";
  input: ZakatInput; result: ZakatResult; zakatable_cents: string; nisab_cents: string | null; due_cents: string;
  paid_at: string | null; reminder_on: boolean; next_zakat_date: string | null; remind_on: string | null;
};

export const getMetalPrices = () => request<MetalPrices>("/api/v1/zakat/metal-prices");
export const getPrefill = () => request<Prefill>("/api/v1/zakat/prefill-accounts");
export const listRecords = () => request<{ records: ZakatRecord[] }>("/api/v1/zakat/records");
export const saveRecord = (body: { input: ZakatInput; paid: boolean; reminder: boolean; ifExists: "ask" | "replace" }) =>
  request<{ record: ZakatRecord }>("/api/v1/zakat/records", { method: "POST", body: JSON.stringify(body) });
export const updateRecord = (id: string, body: { paid?: boolean; reminder?: boolean; zakatDate?: string }) =>
  request<{ record: ZakatRecord }>(`/api/v1/zakat/records/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
export const deleteRecord = (id: string) =>
  request<{ ok: true }>(`/api/v1/zakat/records/${encodeURIComponent(id)}`, { method: "DELETE" });
