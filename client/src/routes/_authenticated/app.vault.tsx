import { createFileRoute } from "@tanstack/react-router";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listVault, uploadVaultFile, deleteVaultDoc, extractVaultDoc } from "@/lib/vault.functions";
import { saveProfile } from "@/lib/profile";
import { ChevronDown, FileText, FolderPlus, Lock, Upload, X } from "lucide-react";
import { PageHeader } from "@/components/maal/page/PageHeader";

type ExtractField = { field: string; label: string; amount: number };
const audFmt = (n: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 }).format(n);

export const Route = createFileRoute("/_authenticated/app/vault")({ component: VaultPage });

type Doc = {
  id: string;
  filename: string;
  storage_path: string;
  size_bytes: number;
  created_at: string;
  collection: string;
  extracted: any;
};

const DEFAULT_COLLECTION = "My Documents";

function VaultPage() {
  const list = listVault;
  const rm = deleteVaultDoc;
  const extract = extractVaultDoc;

  const [docs, setDocs] = useState<Doc[]>([]);
  const [extraCollections, setExtraCollections] = useState<string[]>([]);
  const [target, setTarget] = useState<string>(DEFAULT_COLLECTION);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ [DEFAULT_COLLECTION]: true });
  const [extractResult, setExtractResult] = useState<{ id: string; fields: ExtractField[] } | null>(null);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(false);
  const [applyErr, setApplyErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const collections = useMemo(() => {
    const set = new Set<string>([DEFAULT_COLLECTION, ...extraCollections, ...docs.map((d) => d.collection || DEFAULT_COLLECTION)]);
    return Array.from(set);
  }, [docs, extraCollections]);

  const grouped = useMemo(() => {
    const m: Record<string, Doc[]> = {};
    for (const c of collections) m[c] = [];
    for (const d of docs) {
      const c = d.collection || DEFAULT_COLLECTION;
      (m[c] ??= []).push(d);
    }
    return m;
  }, [docs, collections]);

  // Refresh never rejects — a reload failure surfaces in the aside instead of
  // becoming an unhandled promise rejection.
  async function refresh() {
    try { setDocs((await list()) as Doc[]); }
    catch (e: any) { setErr(e?.message ?? "Couldn't refresh your documents."); }
  }
  useEffect(() => { refresh(); }, []);

  const uploadFiles = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (!arr.length) return;
    setErr(null); setBusy("upload");
    let ok = 0;
    const failures: string[] = [];
    try {
      // Upload per-file and keep going after a failure, so one bad file doesn't
      // strand the rest of the batch; refresh runs either way so successfully
      // uploaded files never leave the list stale.
      for (const file of arr) {
        if (file.size > 10 * 1024 * 1024) { failures.push(`${file.name} exceeds the 10MB limit`); continue; }
        try { await uploadVaultFile(file); ok++; }
        catch (e: any) { failures.push(`${file.name}: ${e?.message ?? "upload failed"}`); }
      }
      if (ok > 0) setExpanded((e) => ({ ...e, [target]: true }));
      await refresh();
      if (failures.length) {
        setErr(ok > 0
          ? `Uploaded ${ok} of ${arr.length} file${arr.length === 1 ? "" : "s"}. Failed — ${failures.join("; ")}`
          : `Upload failed — ${failures.join("; ")}`);
      }
    } finally { setBusy(null); if (fileRef.current) fileRef.current.value = ""; }
  }, [target]);

  async function runExtract(id: string) {
    setBusy(id); setErr(null); setExtractResult(null); setApplied(false); setApplyErr(null);
    try {
      const res: any = await extract({ data: { id } });
      const fields: ExtractField[] = Array.isArray(res?.fields) ? res.fields : [];
      if (fields.length) setExtractResult({ id, fields });
      else setErr("HelloMaal couldn't read any figures from this document. Try a digital PDF, Word, or CSV.");
      await refresh();
    } catch (e: any) { setErr(e?.message ?? "Extraction failed"); }
    finally { setBusy(null); }
  }

  async function applyExtract() {
    if (!extractResult) return;
    setApplying(true); setApplyErr(null);
    try {
      const patch: Record<string, number> = {};
      for (const f of extractResult.fields) patch[f.field] = f.amount;
      const saved = await saveProfile(patch);
      if (!saved) throw new Error("Could not apply figures to your profile.");
      setApplied(true);
      setExtractResult(null);
    } catch (e: any) {
      // Render inside the modal (which stays open) — the page aside is hidden
      // behind the overlay, so the user would never see the error there.
      setApplyErr(e?.message ?? "Could not apply figures.");
    }
    finally { setApplying(false); }
  }

  function closeExtractModal() { setExtractResult(null); setApplyErr(null); }

  async function onDelete(d: Doc) {
    setErr(null);
    try {
      await rm({ data: { id: d.id, storage_path: d.storage_path } });
    } catch (e: any) {
      setErr(e?.message ?? "Couldn't delete the document.");
    } finally {
      // Refresh either way so a partial delete never leaves stale rows shown.
      await refresh();
    }
  }

  function newCollection() {
    const name = window.prompt("Collection name");
    if (!name) return;
    const n = name.trim().slice(0, 80);
    if (!n) return;
    setExtraCollections((c) => (c.includes(n) ? c : [...c, n]));
    setExpanded((e) => ({ ...e, [n]: true }));
    setTarget(n);
  }

  return (
    <div className="mp">
      <PageHeader title="Vault" />
      <div className="mp-body">
        {applied && (
          <p className="mp-alert" data-tone="good" role="status">
            Figures applied to your profile. Your dashboard and HelloMaal Score now reflect them.
          </p>
        )}

        {/* Extract → apply figures to profile (feeds the dashboard) */}
        {extractResult && (
          <div className="mp-overlay" onClick={closeExtractModal}>
            <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="vault-extract-title" className="mp-dialog mp" style={{ maxWidth: 460 }}>
              <div className="mp-dialog-head">
                <h2 id="vault-extract-title" className="mp-h2">Figures HelloMaal read from this document</h2>
                <button type="button" onClick={closeExtractModal} aria-label="Close" className="mp-close"><X aria-hidden /></button>
              </div>
              <div className="mp-dialog-body">
                <p className="mp-hint">Apply them to your profile to update your dashboard and HelloMaal Score. Nothing is saved until you confirm.</p>
                <ul className="mp-list">
                  {extractResult.fields.map((f) => (
                    <li key={f.field} className="mp-row mp-vault-figure">
                      <span className="mp-small">{f.label}</span>
                      <span className="mp-num mp-vault-amount mh-amount">{audFmt(f.amount)}</span>
                    </li>
                  ))}
                </ul>
                {applyErr && <p className="mp-error" role="alert">{applyErr}</p>}
                <div className="mp-dialog-foot">
                  <button type="button" onClick={closeExtractModal} className="mh-btn-outline">Not now</button>
                  <button type="button" onClick={applyExtract} disabled={applying} className="mh-btn-ink">
                    {applying ? "Applying…" : "Apply to my profile"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="mp-vault">
          {/* Left: collections */}
          <div className="mp-vault-main">
            {collections.map((name) => {
              const items = grouped[name] ?? [];
              const open = expanded[name] !== false;
              return (
                <section key={name} className="mp-card mp-card--flush">
                  <header className="mp-card-head">
                    <button type="button" onClick={() => setExpanded((e) => ({ ...e, [name]: !open }))} aria-expanded={open}
                      className="mp-vault-toggle">
                      <ChevronDown aria-hidden className="mp-vault-chev" data-open={open} />
                      <span className="mp-h3">{name}</span>
                      <span className="mp-small mp-num">{items.length}</span>
                    </button>
                    {target === name
                      ? <span className="mp-badge">Upload target</span>
                      : <button type="button" onClick={() => setTarget(name)} className="mp-link mp-link--muted">Set as upload target</button>}
                  </header>

                  {open && (
                    <div className="mp-card-pad">
                      {items.length === 0 ? (
                        <div className="mp-empty" style={{ padding: "28px 12px" }}>
                          <p className="mp-text">This collection has no files yet.</p>
                          <button type="button" onClick={() => { setTarget(name); fileRef.current?.click(); }} className="mh-btn-ink">
                            <Upload aria-hidden /> Upload files
                          </button>
                        </div>
                      ) : (
                        <ul className="mp-list">
                          {items.map((d) => (
                            <li key={d.id} className="mp-row mp-vault-doc">
                              <span className="mp-vault-doc-icon" aria-hidden><FileText /></span>
                              <div className="mp-vault-doc-text">
                                <p className="mp-vault-name">{d.filename}</p>
                                <p className="mp-small mp-num">{(d.size_bytes / 1024).toFixed(1)} KB · {new Date(d.created_at).toLocaleDateString("en-AU")}</p>
                                {d.extracted && <span className="mp-badge" style={{ marginTop: 6 }}>{d.extracted.document_type ?? "Extracted"}</span>}
                              </div>
                              <div className="mp-actions mp-vault-doc-actions">
                                <button type="button" onClick={() => runExtract(d.id)} disabled={busy === d.id} className="mh-btn-outline mp-btn-sm">
                                  {busy === d.id ? "Reading…" : d.extracted ? "Re-extract" : "Extract"}
                                </button>
                                <button type="button" onClick={() => onDelete(d)} className="mp-link mp-link--muted">Delete</button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </section>
              );
            })}

            <button type="button" onClick={newCollection} className="mh-btn-outline mh-btn-wide mp-vault-new">
              <FolderPlus aria-hidden /> New collection
            </button>
          </div>

          {/* Right: uploader */}
          <aside className="mp-vault-aside">
            <div className="mp-card mp-section">
              <div className="mp-field">
                <label htmlFor="vault-upload-collection" className="mp-field-label">Upload files to</label>
                <select id="vault-upload-collection" value={target} onChange={(e) => setTarget(e.target.value)} className="mp-input">
                  {collections.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>

              <label
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files); }}
                className="mp-drop" data-over={dragOver}>
                <input ref={fileRef} type="file" multiple className="sr-only"
                  onChange={(e) => e.target.files && uploadFiles(e.target.files)}
                  accept=".pdf,.png,.jpg,.jpeg,.csv,.txt,.doc,.docx,.xls,.xlsx" />
                <span className="mp-empty-icon"><Upload aria-hidden /></span>
                <span className="mp-h3">{busy === "upload" ? "Uploading…" : "Drop files here"}</span>
                <span className="mp-small">or click to choose files</span>
              </label>

              <p className="mp-hint mp-vault-note"><FileText aria-hidden /> Images, PDF, Word, CSV files. Max 10MB per file.</p>
            </div>

            <div className="mp-card">
              <p className="mp-hint mp-vault-note">
                <Lock aria-hidden />
                <span>
                  Documents are private to your account and sent over an encrypted (HTTPS) connection.{" "}
                  <a href="/security" className="mp-link" style={{ fontSize: "inherit" }}>More on security</a>
                </span>
              </p>
            </div>

            {err && <p className="mp-error" role="alert">{err}</p>}
          </aside>
        </div>
      </div>
    </div>
  );
}
