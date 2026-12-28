// Vault page (Figma page 28): typed calls and the data hook.
//   GET    /api/v1/vault                       the member's files (metadata)
//   POST   /api/v1/vault                       upload (multipart: folderId, file)
//   GET    /api/v1/vault/:id                   download
//   PATCH  /api/v1/vault/:id                   rename, move, figures applied
//   DELETE /api/v1/vault/:id                   delete
//   POST   /api/v1/vault/:id/extract           figures HelloMaal AI reads
//   GET/POST/PATCH/DELETE /api/v1/vault/folders[/:id]
//   GET    /api/v1/vault/hellomaal-docs[/:key/pdf]  read-only "From HelloMaal"
// Pure page logic is shared/vault.mjs (tested).
import { accountGuard } from "@/lib/account";
import { CHANGED_HEADER, MEMBER_HEADER } from "@/lib/account-guard.mjs";
import { useCallback, useEffect, useState } from "react";
import { handleUnauthenticated } from "@/integrations/api";

export type VaultFile = {
  id: string;
  filename: string;
  mime: string | null;
  size_bytes: number;
  created_at: string;
  folder_id: string | null;
  has_text: boolean;
  figures_applied_at: string | null;
};
export type VaultFolder = { id: string; name: string; created_at: string };
export type FolderList = { folders: VaultFolder[]; usedBytes: number; quotaBytes: number };
export type HmClause = { id: string; title: string; html: string };
export type HmDoc = {
  key: string; title: string; note: string | null; page: string | null; clauses: HmClause[];
  updated: string; updatedLabel: string; draft: boolean; changedSinceJoin: boolean;
};
export type ExtractField = { field: string; label: string; amount: number };
export type ExtractResult = { fields: ExtractField[]; reason?: string; filename?: string };

export const VAULT_CHANGED_EVENT = "maal:vault-changed";
const changed = () => window.dispatchEvent(new Event(VAULT_CHANGED_EVENT));

async function read<T>(r: Response, fallback: string): Promise<T> {
  if (r.status === 401) handleUnauthenticated();
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error((body && body.error) || fallback);
  return body as T;
}
const send = (method: string, body?: unknown): RequestInit => ({
  method, credentials: "include",
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export async function listFiles(): Promise<VaultFile[]> {
  const j = await read<unknown>(await fetch("/api/v1/vault", { credentials: "include" }), "Your documents couldn’t load.");
  return Array.isArray(j) ? (j as VaultFile[]) : [];
}

export async function listFolders(): Promise<FolderList> {
  return read<FolderList>(await fetch("/api/v1/vault/folders", { credentials: "include" }), "Your folders couldn’t load.");
}

export async function listHellomaalDocs(): Promise<HmDoc[]> {
  const j = await read<unknown>(await fetch("/api/v1/vault/hellomaal-docs", { credentials: "include" }), "HelloMaal’s documents couldn’t load.");
  return Array.isArray(j) ? (j as HmDoc[]) : [];
}

export async function createFolder(name: string): Promise<VaultFolder> {
  const f = await read<VaultFolder>(await fetch("/api/v1/vault/folders", send("POST", { name })), "We couldn’t create that folder.");
  changed();
  return f;
}

export async function renameFolder(id: string, name: string): Promise<VaultFolder> {
  const f = await read<VaultFolder>(await fetch(`/api/v1/vault/folders/${id}`, send("PATCH", { name })), "We couldn’t rename that folder.");
  changed();
  return f;
}

export async function deleteFolder(id: string): Promise<{ moved: number }> {
  const j = await read<{ moved: number }>(await fetch(`/api/v1/vault/folders/${id}`, send("DELETE")), "We couldn’t delete that folder.");
  changed();
  return j;
}

export async function updateFile(id: string, patch: { filename?: string; folderId?: string | null; figuresApplied?: boolean }): Promise<VaultFile> {
  const f = await read<VaultFile>(await fetch(`/api/v1/vault/${id}`, send("PATCH", patch)), "We couldn’t save that change.");
  changed();
  return f;
}

export async function deleteFile(id: string): Promise<void> {
  await read<unknown>(await fetch(`/api/v1/vault/${id}`, send("DELETE")), "We couldn’t delete that file.");
  changed();
}

export async function readFigures(id: string): Promise<ExtractResult> {
  return read<ExtractResult>(await fetch(`/api/v1/vault/${id}/extract`, send("POST")), "We couldn’t read that document.");
}

export const downloadUrl = (id: string) => `/api/v1/vault/${id}`;
export const hellomaalPdfUrl = (key: string) => `/api/v1/vault/hellomaal-docs/${encodeURIComponent(key)}/pdf`;

/** Starts a download without leaving the page. */
export function startDownload(url: string) {
  const a = document.createElement("a");
  a.href = url; a.rel = "noopener"; a.download = "";
  document.body.appendChild(a); a.click(); a.remove();
}

/**
 * Uploads one file with progress (XHR, so the upload list can show a bar).
 * Resolves with the new id; rejects with the server's message.
 */
export function uploadFile(file: File, folderId: string | null, onProgress: (pct: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    if (folderId) fd.append("folderId", folderId);
    fd.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/v1/vault");
    xhr.withCredentials = true;
    const member = accountGuard.member();
    if (member) xhr.setRequestHeader(MEMBER_HEADER, member);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100))); };
    xhr.onload = () => {
      let body: { id?: string; error?: string } | null = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.getResponseHeader(CHANGED_HEADER)) { accountGuard.leave(); return; }
      if (xhr.status === 401) { handleUnauthenticated(); reject(new Error("Your session has expired. Log in again.")); return; }
      if (xhr.status >= 200 && xhr.status < 300 && body?.id) { onProgress(100); resolve(String(body.id)); return; }
      reject(new Error(body?.error || (xhr.status === 413 ? "This file is too large" : "Upload failed")));
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection."));
    xhr.send(fd);
  });
}

export function notifyUploaded() { changed(); }

export type VaultData = {
  files: VaultFile[] | null;
  folders: VaultFolder[] | null;
  usedBytes: number;
  quotaBytes: number;
  docs: HmDoc[] | null;
  error: string | null;
  docsError: string | null;
  reload: () => Promise<void>;
};

/** Files, folders and HelloMaal's documents; reloads on any Vault change. */
export function useVaultData(): VaultData {
  const [files, setFiles] = useState<VaultFile[] | null>(null);
  const [folders, setFolders] = useState<FolderList | null>(null);
  const [docs, setDocs] = useState<HmDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [f, d] = await Promise.all([listFiles(), listFolders()]);
      setFiles(f); setFolders(d); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Your documents couldn’t load."); }
  }, []);

  useEffect(() => {
    void reload();
    listHellomaalDocs().then(setDocs, (e) => setDocsError(e instanceof Error ? e.message : "HelloMaal’s documents couldn’t load."));
    const on = () => { void reload(); };
    window.addEventListener(VAULT_CHANGED_EVENT, on);
    return () => window.removeEventListener(VAULT_CHANGED_EVENT, on);
  }, [reload]);

  return {
    files, folders: folders?.folders ?? null, usedBytes: folders?.usedBytes ?? 0, quotaBytes: folders?.quotaBytes ?? 0,
    docs, error, docsError, reload,
  };
}

// "Updated" pill: shown until the member opens that version of the document.
const SEEN_KEY = "maal.vault.docsSeen";
export function seenDocs(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) || "{}") || {}; } catch { return {}; }
}
export function markDocSeen(doc: HmDoc) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify({ ...seenDocs(), [doc.key]: doc.updated })); } catch { /* storage unavailable */ }
}
