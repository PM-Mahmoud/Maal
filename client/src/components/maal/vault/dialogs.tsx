// Vault pop-ups (Figma page 28): new / rename folder and rename file
// (404:4829, 404:4028), move (404:4286), delete file / folder (404:4575,
// 404:5087), Read figures review (404:3734) and the "From HelloMaal"
// document drawer (404:5308). Modals reuse the app's standard dialog (Goals
// GlDialog: scrim, bg/elevated, sheet on phones).
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Download, ExternalLink, FileText, Folder, FolderOpen, Info, X } from "lucide-react";
import { GlDialog } from "@/components/maal/goals/ui";
import { aud } from "@/components/maal/home/format";
import { baseName, fileCount, formatBytes, MY_DOCUMENTS, shortDate } from "../../../../../shared/vault.mjs";
import type { ExtractField, HmDoc, VaultFile } from "./api";
import { UpdatedPill } from "./parts";

/** One text field: new folder, rename folder, rename file. */
export function NameDialog({ open, eyebrow, title, label, initial, suffix, submit, onClose, onSubmit }: {
  open: boolean; eyebrow: string; title: string; label: string; initial: string; suffix?: string; submit: string;
  onClose: () => void; onSubmit: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setValue(initial); setError(null); setBusy(false); } }, [open, initial]);

  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (!value.trim()) { setError("Enter a name."); return; }
    setBusy(true); setError(null);
    try { await onSubmit(value.trim()); } catch (err) { setError(err instanceof Error ? err.message : "We couldn’t save that."); setBusy(false); }
  }

  return (
    <GlDialog open={open} onOpenChange={(v) => !v && onClose()} size="sm" eyebrow={eyebrow.toUpperCase()} title={title}
      footer={<>
        <button type="button" className="hp-btn hp-btn--muted" onClick={onClose}>Cancel</button>
        <button type="button" className="hp-btn hp-btn--ink" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : submit}</button>
      </>}>
      <form className="gl-form" onSubmit={save}>
        <div className="gl-field" data-error={error ? "" : undefined}>
          <div className="gl-flabel"><label htmlFor="vt-name">{label}</label></div>
          <div className="vt-name-row">
            <input id="vt-name" className="gl-input" value={value} maxLength={120} autoFocus aria-invalid={error ? true : undefined}
              aria-describedby={error ? "vt-name-err" : undefined} onChange={(e) => setValue(e.target.value)} />
            {suffix && <span className="vt-suffix">{suffix}</span>}
          </div>
          {error && <small id="vt-name-err" className="gl-err">{error}</small>}
        </div>
      </form>
    </GlDialog>
  );
}

export function renameFileInitial(file: VaultFile) {
  const ext = file.filename.length > baseName(file.filename).length ? file.filename.slice(baseName(file.filename).length) : "";
  return { base: baseName(file.filename), suffix: ext };
}

/** Move to folder (404:4286): pick a folder; the current one is marked. */
export function MoveDialog({ file, folders, onClose, onMove }: {
  file: VaultFile | null; folders: { id: string | null; name: string; count: number }[];
  onClose: () => void; onMove: (folderId: string | null) => Promise<void>;
}) {
  const current = file?.folder_id ?? null;
  const [pick, setPick] = useState<string | null>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setPick(file?.folder_id ?? null); setBusy(false); setError(null); }, [file]);
  const go = async () => {
    setBusy(true); setError(null);
    try { await onMove(pick); } catch (e) { setError(e instanceof Error ? e.message : "We couldn’t move that file."); setBusy(false); }
  };
  return (
    <GlDialog open={!!file} onOpenChange={(v) => !v && onClose()} size="sm" eyebrow="MOVE TO FOLDER" title={`Move ${file?.filename ?? "file"}`}
      footer={<>
        <button type="button" className="hp-btn hp-btn--muted" onClick={onClose}>Cancel</button>
        <button type="button" className="hp-btn hp-btn--ink" onClick={() => void go()} disabled={busy || pick === current}>{busy ? "Moving…" : "Move here"}</button>
      </>}>
      <div className="vt-pick" role="radiogroup" aria-label="Folder">
        {folders.map((f) => (
          <button key={f.id ?? "mine"} type="button" role="radio" aria-checked={pick === f.id} className="vt-pick-row" onClick={() => setPick(f.id)}>
            <span className="vt-tile vt-tile--sm" aria-hidden>{pick === f.id ? <FolderOpen /> : <Folder />}</span>
            <span className="vt-pick-text"><strong>{f.name}</strong><small>{f.id === current ? "Current folder" : fileCount(f.count)}</small></span>
            <span className="gl-radio" aria-hidden />
          </button>
        ))}
      </div>
      {error && <p className="gl-err vt-mt">{error}</p>}
    </GlDialog>
  );
}

/** Delete confirm for a file or a folder. */
export function ConfirmDialog({ open, eyebrow, title, body, action, onClose, onConfirm }: {
  open: boolean; eyebrow: string; title: string; body: string; action: string; onClose: () => void; onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setBusy(false); setError(null); } }, [open]);
  return (
    <GlDialog open={open} onOpenChange={(v) => !v && onClose()} size="sm" eyebrow={eyebrow} title={title} sub={body}
      footer={<>
        <button type="button" className="hp-btn hp-btn--muted" onClick={onClose}>Cancel</button>
        <button type="button" className="hp-btn gl-btn-danger" disabled={busy}
          onClick={async () => { setBusy(true); setError(null); try { await onConfirm(); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); setBusy(false); } }}>
          {busy ? "Deleting…" : action}
        </button>
      </>}>
      {error && <p className="gl-err vt-mt">{error}</p>}
    </GlDialog>
  );
}

/** Read figures review (404:3734): tick the figures to apply to the Financial profile. */
export function FiguresDialog({ file, folder, fields, onClose, onApply }: {
  file: VaultFile | null; folder: string; fields: ExtractField[]; onClose: () => void; onApply: (fields: ExtractField[]) => Promise<void>;
}) {
  const [on, setOn] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setOn(new Set(fields.map((f) => f.field))); setBusy(false); setError(null); }, [fields, file]);
  const chosen = fields.filter((f) => on.has(f.field));
  const toggle = (k: string) => setOn((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <GlDialog open={!!file} onOpenChange={(v) => !v && onClose()} size="sm" eyebrow="READ FIGURES" title="Figures HelloMaal AI read from this document"
      footer={<>
        <button type="button" className="hp-btn hp-btn--muted" onClick={onClose}>Not now</button>
        <button type="button" className="hp-btn hp-btn--ink" disabled={busy || chosen.length === 0}
          onClick={async () => { setBusy(true); setError(null); try { await onApply(chosen); } catch (e) { setError(e instanceof Error ? e.message : "We couldn’t apply those figures."); setBusy(false); } }}>
          {busy ? "Applying…" : `Apply ${chosen.length} figure${chosen.length === 1 ? "" : "s"}`}
        </button>
      </>}>
      {file && (
        <div className="vt-docchip">
          <FileText aria-hidden />
          <span><strong>{file.filename}</strong><small>{folder} · {formatBytes(file.size_bytes)}</small></span>
        </div>
      )}
      <ul className="vt-figures">
        {fields.map((f) => (
          <li key={f.field}>
            <label>
              <input type="checkbox" checked={on.has(f.field)} onChange={() => toggle(f.field)} />
              <span className="vt-figure-text"><strong>{f.label}</strong><small>Updates your Financial profile</small></span>
              <span className="vt-figure-amt mh-amount">{aud(f.amount)}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="gl-note"><Info aria-hidden />Check each figure against your document. Nothing changes until you apply them.</p>
      {error && <p className="gl-err vt-mt">{error}</p>}
    </GlDialog>
  );
}

/** "From HelloMaal" document drawer (404:5308); bottom sheet on phones. */
export function DocDrawer({ doc, showUpdated, onClose, onDownload }: {
  doc: HmDoc | null; showUpdated: boolean; onClose: () => void; onDownload: (doc: HmDoc) => void;
}) {
  return (
    <Dialog.Root open={!!doc} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="gl-scrim gl-scrim--drawer" />
        <Dialog.Content className="mh gl-drawer vt-drawer" aria-describedby={undefined}>
          <span className="gl-grabber" aria-hidden />
          {doc && <>
            <div className="vt-drawer-head">
              <div className="vt-drawer-top">
                <p className="gl-eyebrow">FROM HELLOMAAL</p>
                {doc.page && (
                  <a className="gl-x" href={doc.page} target="_blank" rel="noopener" aria-label={`Open ${doc.title} on hellomaal.com in a new tab`}><ExternalLink aria-hidden /></a>
                )}
                <Dialog.Close className="gl-x" aria-label="Close"><X aria-hidden /></Dialog.Close>
              </div>
              <Dialog.Title className="vt-drawer-title">{doc.title}</Dialog.Title>
              <div className="vt-drawer-pills">
                {showUpdated ? <UpdatedPill date={shortDate(`${doc.updated}T12:00:00+10:00`)} /> : <span className="vt-chip vt-chip--plain">Updated {shortDate(`${doc.updated}T12:00:00+10:00`)}</span>}
                <span className="vt-readonly">Read-only</span>
                {doc.draft && <span className="vt-chip vt-chip--plain">Draft · pending legal review</span>}
              </div>
              <button type="button" className="hp-btn hp-btn--muted vt-drawer-dl" onClick={() => onDownload(doc)}><Download aria-hidden />Download PDF</button>
            </div>
            <div className="vt-drawer-body">
              {doc.clauses.map((c, i) => (
                <section key={c.id} className="vt-clause">
                  <h3>{i + 1}. {c.title}</h3>
                  {/* Trusted template copy from lib/hellomaal-docs.js, never user input. */}
                  <div dangerouslySetInnerHTML={{ __html: c.html }} />
                </section>
              ))}
              <p className="vt-fine">{doc.page
                ? <>The same words HelloMaal publishes on <a href={doc.page} target="_blank" rel="noopener">hellomaal.com</a>.</>
                : "The same disclaimer appears at the foot of every HelloMaal page."}</p>
            </div>
          </>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export { MY_DOCUMENTS };
