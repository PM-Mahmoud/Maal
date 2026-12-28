// Vault page logic (Figma page 28), shared by the client and tests. Pure:
// folder summaries, search, sort, upload checks, sizes and the suggested
// questions for HelloMaal AI. Tested in test/vault.test.js.

export const MY_DOCUMENTS = "My Documents";
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// What the upload accepts (Figma: "PDF, images, Word, Excel or CSV").
export const UPLOAD_EXTENSIONS = ["pdf", "png", "jpg", "jpeg", "gif", "webp", "heic", "doc", "docx", "xls", "xlsx", "csv", "txt"];
export const UPLOAD_ACCEPT = UPLOAD_EXTENSIONS.map((e) => `.${e}`).join(",");

/** "214 KB", "1.2 MB", "6.4 MB" (decimal-free under 1 MB, one decimal above). */
export function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return n === 0 ? "0 KB" : "1 KB";
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1).replace(/\.0$/, "")} GB`;
}

export function extensionOf(name) {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
}

/** Name without its extension (for the rename field). */
export function baseName(name) {
  const ext = extensionOf(name);
  return ext ? String(name).slice(0, -(ext.length + 1)) : String(name || "");
}

/** null when the file can be uploaded, otherwise the message the upload list shows. */
export function uploadProblem(file) {
  if (!UPLOAD_EXTENSIONS.includes(extensionOf(file && file.name))) return "This file type isn’t supported";
  if ((Number(file && file.size) || 0) > MAX_UPLOAD_BYTES) return `${formatBytes(file.size)} is over the 10 MB limit`;
  if ((Number(file && file.size) || 0) === 0) return "This file is empty";
  return null;
}

/** "1 file", "14 files" */
export const fileCount = (n) => `${n} file${n === 1 ? "" : "s"}`;

/**
 * Folder tiles in order: My Documents first, then the member's folders in
 * the order they made them. Files whose folder no longer exists count as
 * My Documents (the server moves them there too).
 */
export function folderSummaries(files, folders) {
  const known = new Set((folders || []).map((f) => String(f.id)));
  const out = [{ id: null, name: MY_DOCUMENTS, count: 0, bytes: 0 }];
  const byId = new Map(out.map((f) => [f.id, f]));
  for (const f of folders || []) {
    const s = { id: String(f.id), name: f.name, count: 0, bytes: 0 };
    out.push(s); byId.set(s.id, s);
  }
  for (const file of files || []) {
    const key = file.folder_id != null && known.has(String(file.folder_id)) ? String(file.folder_id) : null;
    const s = byId.get(key);
    s.count += 1; s.bytes += Number(file.size_bytes) || 0;
  }
  return out;
}

export function folderOf(file, folders) {
  if (file.folder_id == null) return null;
  return (folders || []).find((f) => String(f.id) === String(file.folder_id)) || null;
}

export function folderName(file, folders) {
  const f = folderOf(file, folders);
  return f ? f.name : MY_DOCUMENTS;
}

/** Files in one folder (null = My Documents). */
export function filesIn(files, folders, folderId) {
  return (files || []).filter((f) => {
    const own = folderOf(f, folders);
    return folderId == null ? !own : own && String(own.id) === String(folderId);
  });
}

export const SORTS = { newest: "Newest", oldest: "Oldest", name: "Name", size: "Size" };

export function sortFiles(files, sort = "newest") {
  const t = (f) => new Date(f.created_at).getTime() || 0;
  const list = [...(files || [])];
  if (sort === "oldest") return list.sort((a, b) => t(a) - t(b));
  if (sort === "name") return list.sort((a, b) => String(a.filename).localeCompare(String(b.filename), "en-AU", { numeric: true, sensitivity: "base" }));
  if (sort === "size") return list.sort((a, b) => (Number(b.size_bytes) || 0) - (Number(a.size_bytes) || 0));
  return list.sort((a, b) => t(b) - t(a));
}

/** Every word of the query must appear in the file or folder name. */
export function searchFiles(files, folders, query) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return files || [];
  return (files || []).filter((f) => {
    const hay = `${f.filename} ${folderName(f, folders)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** "14 files in 5 folders · 6.4 MB" */
export function vaultSummary(files, folders) {
  const bytes = (files || []).reduce((s, f) => s + (Number(f.size_bytes) || 0), 0);
  const nFolders = (folders || []).length + 1;
  return `${fileCount((files || []).length)} in ${nFolders} folder${nFolders === 1 ? "" : "s"} · ${formatBytes(bytes)}`;
}

/** The question HelloMaal AI gets for one file. Names the file so it reads that one first. */
export function askAboutFile(file) {
  return `What does my document “${file.filename}” say? Give me the key points.`;
}

/**
 * Up to two starter questions for the "Ask about your documents" card, from
 * the newest files HelloMaal can read (none when it can read nothing).
 */
export function askSuggestions(files, folders, folderId) {
  const pool = sortFiles((files || []).filter((f) => f.has_text), "newest");
  if (folderId !== undefined) {
    const inFolder = filesIn(pool, folders, folderId);
    if (!inFolder.length) return [];
    const name = folderId == null ? MY_DOCUMENTS : (folders || []).find((f) => String(f.id) === String(folderId))?.name || MY_DOCUMENTS;
    return [`Summarise the documents in my ${name} folder`, `What are the key points in “${baseName(inFolder[0].filename)}”?`];
  }
  return pool.slice(0, 2).map((f) => `What are the key points in “${baseName(f.filename)}”?`);
}

/** "2 Dec 2026" */
export function shortDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Sydney" });
}
