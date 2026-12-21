// Vault page parts (Figma page 28): file rows, folder tiles, the file and
// folder ⋯ menus, "From HelloMaal" rows and the right-column cards.
import type { ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Filed } from "@/components/maal/motion/Marks";
import {
  ArrowUp, Check, ChevronDown, ChevronRight, CircleAlert, Download, FileImage, FileSpreadsheet, FileText, Folder, FolderInput,
  FolderOpen, Lock, MoreHorizontal, Pencil, Plus, ScrollText, Sparkles, Trash2, Upload, X,
} from "lucide-react";
import { AskSparkButton } from "@/components/maal/home/HomeCard";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import {
  askAboutFile, extensionOf, fileCount, formatBytes, shortDate, type FolderSummary,
} from "../../../../../shared/vault.mjs";
import type { HmDoc, VaultFile } from "./api";

export type FileAction = "ask" | "figures" | "download" | "rename" | "move" | "delete";
export type FolderAction = "upload" | "rename" | "delete";

export function FileIcon({ name }: { name: string }) {
  const ext = extensionOf(name);
  const Icon = ["xls", "xlsx", "csv"].includes(ext) ? FileSpreadsheet : ["png", "jpg", "jpeg", "gif", "webp", "heic"].includes(ext) ? FileImage : FileText;
  return <span className="vt-tile" aria-hidden><Icon /></span>;
}

export function AppliedChip() {
  return <span className="vt-chip"><Check aria-hidden />Figures applied</span>;
}

/** File ⋯ menu (Figma 403:2159). */
export function FileMenu({ file, onAction }: { file: VaultFile; onAction: (a: FileAction) => void }) {
  const item = (a: FileAction, icon: ReactNode, text: string, opts: { danger?: boolean; disabled?: boolean } = {}) => (
    <DropdownMenu.Item className="gl-mitem" data-danger={opts.danger ? "" : undefined} disabled={opts.disabled} onSelect={() => onAction(a)}>
      {icon}{text}
    </DropdownMenu.Item>
  );
  const readable = file.has_text;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="vt-iconbtn" aria-label={`More options for ${file.filename}`}><MoreHorizontal aria-hidden /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="mh gl-menu vt-menu" align="end" sideOffset={6} collisionPadding={12}>
          {item("ask", <Sparkles aria-hidden />, "Ask HelloMaal AI", { disabled: !readable })}
          {item("figures", <FileText aria-hidden />, file.figures_applied_at ? "Read figures again" : "Read figures", { disabled: !readable })}
          {item("download", <Download aria-hidden />, "Download")}
          {!readable && <p className="vt-menu-note">HelloMaal AI can’t read this file. A PDF, Word or CSV copy works best.</p>}
          <DropdownMenu.Separator className="gl-msep" />
          {item("rename", <Pencil aria-hidden />, "Rename")}
          {item("move", <FolderInput aria-hidden />, "Move to folder")}
          <DropdownMenu.Separator className="gl-msep" />
          {item("delete", <Trash2 aria-hidden />, "Delete", { danger: true })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Folder ⋯ menu (Figma 403:2697). My Documents can't be renamed or deleted. */
export function FolderMenu({ name, fixed, onAction }: { name: string; fixed: boolean; onAction: (a: FolderAction) => void }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="vt-iconbtn vt-iconbtn--line" aria-label={`More options for ${name}`}><MoreHorizontal aria-hidden /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="mh gl-menu vt-menu" align="end" sideOffset={6} collisionPadding={12}>
          <DropdownMenu.Item className="gl-mitem" onSelect={() => onAction("upload")}><Upload aria-hidden />Upload to this folder</DropdownMenu.Item>
          {!fixed && <>
            <DropdownMenu.Item className="gl-mitem" onSelect={() => onAction("rename")}><Pencil aria-hidden />Rename folder</DropdownMenu.Item>
            <DropdownMenu.Separator className="gl-msep" />
            <DropdownMenu.Item className="gl-mitem" data-danger="" onSelect={() => onAction("delete")}><Trash2 aria-hidden />Delete folder</DropdownMenu.Item>
          </>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * One file. `layout="list"` (overview, Recent files: folder · size · added on
 * one line) or `"table"` (folder view: Added and Size columns on desktop).
 */
export function FileRow({ file, folder, layout, onAction }: {
  file: VaultFile; folder: string; layout: "list" | "table"; onAction: (f: VaultFile, a: FileAction) => void;
}) {
  const applied = !!file.figures_applied_at;
  return (
    <li className="vt-file" data-layout={layout}>
      <FileIcon name={file.filename} />
      <div className="vt-file-main">
        <p className="vt-file-name" title={file.filename}>{file.filename}</p>
        {layout === "list"
          ? <p className="vt-file-meta">{folder} · {formatBytes(file.size_bytes)} · Added {shortDate(file.created_at)}</p>
          : <p className="vt-file-meta vt-phone-only">{shortDate(file.created_at)} · {formatBytes(file.size_bytes)}</p>}
        {applied && <span className="vt-chip-wrap" data-layout={layout}><AppliedChip /></span>}
      </div>
      {layout === "list" && applied && <span className="vt-chip-side"><AppliedChip /></span>}
      {layout === "table" && <>
        <span className="vt-col vt-col-date">{shortDate(file.created_at)}</span>
        <span className="vt-col vt-col-size">{formatBytes(file.size_bytes)}</span>
      </>}
      <div className="vt-file-actions">
        {file.has_text && (
          <AskSparkButton label={`Ask HelloMaal AI about ${file.filename}`} question={askAboutFile(file)}
            context={{ label: file.filename, note: `${folder} · ${formatBytes(file.size_bytes)}` }} />
        )}
        <FileMenu file={file} onAction={(a) => onAction(file, a)} />
      </div>
    </li>
  );
}

/** Folder tile (overview grid; list rows on phones). */
export function FolderTile({ folder, onOpen }: { folder: FolderSummary; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="vt-folder" onClick={onOpen}>
        <span className="vt-tile" aria-hidden><FolderOpen /></span>
        <span className="vt-folder-text"><strong>{folder.name}</strong><small>{fileCount(folder.count)}</small></span>
        <ChevronRight aria-hidden className="vt-chev" />
      </button>
    </li>
  );
}

export function NewFolderTile({ onClick }: { onClick: () => void }) {
  return (
    <li>
      <button type="button" className="vt-folder vt-folder--new" onClick={onClick}>
        <span className="vt-tile vt-tile--plain" aria-hidden><Plus /></span>
        <span className="vt-folder-text"><strong>New folder</strong></span>
      </button>
    </li>
  );
}

/** One read-only "From HelloMaal" document row. */
export function HmDocRow({ doc, updated, onView, onDownload }: { doc: HmDoc; updated: boolean; onView: () => void; onDownload: () => void }) {
  return (
    <li className="vt-file vt-hm">
      <span className="vt-tile" aria-hidden><ScrollText /></span>
      <div className="vt-file-main">
        <p className="vt-file-name">{doc.title}</p>
        <p className="vt-file-meta">{doc.note ?? `Updated ${shortDate(`${doc.updated}T12:00:00+10:00`)}`} · PDF</p>
        {updated && <span className="vt-chip-wrap vt-phone-only"><UpdatedPill /></span>}
      </div>
      {updated && <span className="vt-chip-side"><UpdatedPill /></span>}
      <div className="vt-file-actions">
        <button type="button" className="vt-view" onClick={onView}>View<span className="sr-only"> {doc.title}</span></button>
        <button type="button" className="vt-iconbtn" onClick={onDownload} aria-label={`Download ${doc.title} as a PDF`}><Download aria-hidden /></button>
      </div>
    </li>
  );
}

export function UpdatedPill({ date }: { date?: string }) {
  return <span className="vt-chip vt-chip--updated"><CircleAlert aria-hidden />{date ? `Updated ${date}` : "Updated"}</span>;
}

export type UploadItem = { key: string; name: string; status: "uploading" | "done" | "error"; pct: number; error?: string; where?: string };

/** Upload card (Figma 395:449 right column; progress + errors 403:3161; drag-over 403:3839). */
export function UploadCard({ items, dragOver, folderOptions, target, onTarget, onChoose, onDismiss, dropProps }: {
  items: UploadItem[]; dragOver: boolean; folderOptions: { id: string | null; name: string }[]; target: string | null;
  onTarget: (id: string | null) => void; onChoose: () => void; onDismiss: (key: string) => void;
  dropProps: Record<string, unknown>;
}) {
  return (
    <section className="mh-card vt-pad vt-upload" aria-labelledby="vt-upload-h">
      <h2 id="vt-upload-h" className="vt-h3">Upload files</h2>
      <button type="button" className="vt-drop" data-over={dragOver ? "" : undefined} onClick={onChoose} {...dropProps}>
        <span className="vt-drop-icon" aria-hidden><Upload /></span>
        <strong>{dragOver ? "Drop to upload" : "Drop files here"}</strong>
        <small>or choose files from your computer</small>
      </button>
      {items.length > 0 && (
        <ul className="vt-uploads" aria-live="polite">
          {items.map((u) => (
            <li key={u.key} data-status={u.status}>
              <div className="vt-uploads-row">
                {u.status === "error" ? <CircleAlert aria-hidden className="vt-bad" /> : u.status === "done" ? <Filed /> : <FileText aria-hidden />}
                <span className="vt-uploads-name">{u.name}</span>
                {u.status === "uploading" && <span className="vt-uploads-pct">{u.pct}%</span>}
                {u.status === "done" && <span className="vt-uploads-ok">Filed in {u.where}</span>}
                {u.status === "error" && (
                  <button type="button" className="vt-x" onClick={() => onDismiss(u.key)} aria-label={`Dismiss ${u.name}`}><X aria-hidden /></button>
                )}
              </div>
              {u.status === "uploading" && <div className="vt-bar" role="progressbar" aria-label={`Uploading ${u.name}`} aria-valuenow={u.pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${u.pct}%` }} /></div>}
              {u.status === "error" && <p className="vt-uploads-err">{u.error}</p>}
            </li>
          ))}
        </ul>
      )}
      <label className="vt-label" htmlFor="vt-target">Upload to</label>
      <div className="vt-select">
        <Folder aria-hidden />
        <select id="vt-target" value={target ?? ""} onChange={(e) => onTarget(e.target.value || null)}>
          {folderOptions.map((f) => <option key={f.id ?? ""} value={f.id ?? ""}>{f.name}</option>)}
        </select>
        <ChevronDown aria-hidden className="vt-select-chev" />
      </div>
      <p className="vt-fine">PDF, images, Word, Excel or CSV. Up to 10 MB each.</p>
    </section>
  );
}

/** "Ask about your documents" / "Ask about this folder" card. */
export function AskCard({ title, suggestions, empty }: { title: string; suggestions: string[]; empty: boolean }) {
  return (
    <section className="mh-card vt-pad" aria-labelledby="vt-ask-h">
      <div className="vt-card-title">
        <span className="vt-tile" aria-hidden><Sparkles /></span>
        <h2 id="vt-ask-h" className="vt-h3">{title}</h2>
      </div>
      <p className="vt-text">
        {empty
          ? "Once you upload a file, HelloMaal AI can read it and answer questions about it in plain English."
          : "HelloMaal AI can read the files you upload, so you can ask about them in plain English."}
      </p>
      {suggestions.length > 0 && (
        <ul className="vt-asks">
          {suggestions.map((q) => (
            <li key={q}>
              <button type="button" onClick={() => openAdvisorPopup({ question: q })}>
                <span>{q}</span><ArrowUp aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PrivateCard() {
  return (
    <section className="mh-card vt-pad" aria-labelledby="vt-private-h">
      <div className="vt-card-title">
        <span className="vt-tile" aria-hidden><Lock /></span>
        <h2 id="vt-private-h" className="vt-h3">Private to your account</h2>
      </div>
      <p className="vt-text">Only you can see your files. They travel over an encrypted connection, and you can delete them at any time.</p>
      <a className="vt-more" href="/security">How we keep your data safe<ChevronRight aria-hidden /></a>
    </section>
  );
}
