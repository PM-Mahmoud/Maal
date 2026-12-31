import { handleUnauthenticated } from "@/integrations/api";
import type { Asset, DocInfo, Will, WillType } from "../../../../../shared/estate-will.mjs";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isForm = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const res = await fetch(path, {
    credentials: "include", ...init,
    headers: isForm ? init?.headers : { "Content-Type": "application/json", ...(init?.headers || {}) },
  }).catch(() => { throw new Error("We couldn’t reach HelloMaal. Check your connection, then try again."); });
  if (res.status === 401) handleUnauthenticated();
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((body as { error?: string }).error || "Something went wrong. Please try again.") as Error & { problems?: unknown };
    err.problems = (body as { problems?: unknown }).problems;
    throw err;
  }
  return body as T;
}

export type DocStatus = "to_sign" | "ready" | "signed";
export type WillDoc = DocInfo & { status: DocStatus; signedCopy: { uploadedAt: string; vaultFileId: string } | null };
export type SavedWill = {
  status: "draft" | "created" | "signed";
  willType: WillType;
  /** The latest answers. */
  data: Will;
  /** The answers the documents were created from; null if they weren’t kept. */
  created: Will | null;
  createdAt: string | null;
  changedSinceCreated: boolean;
  signedOn: string | null;
  nextReview: string | null;
  updatedAt: string;
  documents: WillDoc[];
};

export const getWill = () => request<{ will: SavedWill | null }>("/api/v1/estate/will");
export const saveWill = (data: Will) => request<{ will: SavedWill }>("/api/v1/estate/will", { method: "PUT", body: JSON.stringify({ data }) });
export const createWill = () => request<{ will: SavedWill }>("/api/v1/estate/will/create", { method: "POST", body: "{}" });
export const markSigned = (signedOn: string, version: string | null) => request<{ will: SavedWill }>("/api/v1/estate/will/signed", { method: "POST", body: JSON.stringify({ signedOn, version, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }) });
export const deleteWill = () => request<{ ok: true }>("/api/v1/estate/will", { method: "DELETE" });
export const getAssets = () => request<{ assets: Asset[] }>("/api/v1/estate/assets");
export const docUrl = (key: string, download = false) => `/api/v1/estate/documents/${encodeURIComponent(key)}.pdf${download ? "?download=1" : ""}`;
export function uploadSigned(key: string, file: File, version: string | null) {
  const fd = new FormData();
  fd.append("file", file);
  return request<{ will: SavedWill }>(`/api/v1/estate/documents/${encodeURIComponent(key)}/signed?on=${todayIso()}&version=${encodeURIComponent(version || "")}`, { method: "POST", body: fd });
}

const localIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const todayIso = () => localIso(new Date());
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const niceDate = (iso: string | null | undefined) => {
  if (!iso) return "";
  // A timestamp is UTC: show the day it was here, not the UTC day.
  const day = iso.length > 10 ? localIso(new Date(iso)) : iso;
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};
export const newId = () => Math.random().toString(36).slice(2, 10);
export const tidyWishes = (text: string) => request<{ text: string }>("/api/v1/estate/wishes/tidy", { method: "POST", body: JSON.stringify({ text }) });
