import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { useNavigate } from "@tanstack/react-router";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { setFolded, setSectionOpen } from "@/components/maal/app/sides";
import {
  Archive, ChevronDown, ChevronRight, CircleCheck, FolderOpen, FolderPlus, Info, Plus, Search, Trash2, Upload,
} from "lucide-react";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { saveProfile } from "@/lib/profile";
import "@/components/maal/home/home.css";
import "@/components/maal/home/home-page.css";
import "@/components/maal/goals/goals.css";
import "./vault.css";
import {
  askAboutFile, askSuggestions, fileCount, filesIn, folderName, folderSummaries, formatBytes, MY_DOCUMENTS, searchFiles, SORTS,
  sortFiles, uploadProblem, UPLOAD_ACCEPT, vaultSummary, type VaultSort,
} from "../../../../../shared/vault.mjs";
import {
  createFolder, deleteFile, deleteFolder, downloadUrl, hellomaalPdfUrl, markDocSeen, notifyUploaded, readFigures, renameFolder, seenDocs,
  startDownload, updateFile, uploadFile, useVaultData, type ExtractField, type HmDoc, type VaultFile, type VaultFolder,
} from "./api";
import { ConfirmDialog, DocDrawer, FiguresDialog, MoveDialog, NameDialog, renameFileInitial } from "./dialogs";
import {
  AskCard, FileRow, FolderMenu, FolderTile, HmDocRow, PrivateCard, UploadCard, type FileAction, type FolderAction,
  type UploadItem,
} from "./parts";
import { Notices } from "@/components/maal/app/Notice";

const TOASTER = "vault";
const RECENT = 6;
const say = (text: string, icon: ReactNode, extra: Record<string, unknown> = {}) =>
  toast(text, { toasterId: TOASTER, icon, duration: 5000, ...extra });

/** Notices for this page, top right (app/Notice.tsx). */
function VaultToaster() {
  return <Notices id={TOASTER} />;
}

export function VaultFootnote() {
  return (
    <p className="vt-footnote">
      Figures HelloMaal AI reads from a document are only added to your profile after you check and confirm them. Always compare them with the original document. This is general information for educational purposes only and does not consider your objectives, financial situation or needs.
    </p>
  );
}

/** Which list the main card shows: the overview, one folder (null = My Documents) or every file. */
export type VaultView = { kind: "overview" } | { kind: "folder"; id: string | null } | { kind: "all" };

/**
 * Vault (/app/vault, Figma page 28 394:30): the member's own files in
 * folders, plus read-only documents HelloMaal gives them. Overview 395:449,
 * folder open 396:451, empty 396:1142, menus 403:2159 / 403:2697, uploading
 * 403:3161, drag-over 403:3839, Read figures 404:3734, rename / move /
 * delete / new folder 404:4028–404:5087, document drawer 404:5308, toasts
 * 404:5598; mobile 554:147044…; dark +10000.
 */
export function VaultPage({ view, docKey, onView, onDoc }: {
  view: VaultView; docKey?: string; onView: (v: VaultView) => void; onDoc: (key: string | undefined) => void;
}) {
  const data = useVaultData();
  const navigate = useNavigate();
  const files = data.files;
  const folders = data.folders;

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<VaultSort>("newest");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [target, setTarget] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [newFolder, setNewFolder] = useState(false);
  const [renamingFolder, setRenamingFolder] = useState<VaultFolder | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<VaultFolder | null>(null);
  const [renamingFile, setRenamingFile] = useState<VaultFile | null>(null);
  const [movingFile, setMovingFile] = useState<VaultFile | null>(null);
  const [deletingFile, setDeletingFile] = useState<VaultFile | null>(null);
  const [figures, setFigures] = useState<{ file: VaultFile; fields: ExtractField[] } | null>(null);
  const [seen, setSeen] = useState<Record<string, string>>(() => seenDocs());
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  // The folder in view no longer exists (deleted elsewhere): back to the overview.
  const viewKey = view.kind === "folder" ? `folder:${view.id ?? "mine"}` : view.kind;
  const openFolder = view.kind === "folder" && view.id != null ? folders?.find((f) => f.id === view.id) ?? null : null;
  const missingFolder = view.kind === "folder" && view.id != null && !!folders && !openFolder;
  useEffect(() => { if (missingFolder) onView({ kind: "overview" }); }, [missingFolder, onView]);

  // Uploads go to the folder you're looking at.
  useEffect(() => {
    setTarget(view.kind === "folder" ? view.id : null); setQuery("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);

  const summaries = useMemo(() => folderSummaries(files ?? [], folders ?? []), [files, folders]);
  const folderOptions = summaries.map((s) => ({ id: s.id, name: s.name }));
  const nameOf = (f: VaultFile) => folderName(f, folders ?? []);
  const targetName = summaries.find((s) => s.id === target)?.name ?? MY_DOCUMENTS;

  // ─── Uploads ───────────────────────────────────────────────────────────────
  const upload = useCallback(async (list: FileList | File[], folderId: string | null) => {
    const arr = Array.from(list);
    if (!arr.length) return;
    // Progress and errors show in the panel's Upload section, so bring it into view.
    setFolded("right", false);
    setSectionOpen("vault.upload", true);
    const stamp = Date.now();
    const items: UploadItem[] = arr.map((f, i) => {
      const problem = uploadProblem(f);
      return { key: `${stamp}-${i}`, name: f.name, status: problem ? "error" : "uploading", pct: 0, error: problem ?? undefined };
    });
    setUploads((u) => [...items, ...u.filter((x) => x.status !== "done")]);
    const patch = (key: string, p: Partial<UploadItem>) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...p } : x)));
    const where = summaries.find((s) => s.id === folderId)?.name ?? MY_DOCUMENTS;
    let ok = 0;
    let failed = items.filter((x) => x.status === "error").length;
    for (let i = 0; i < arr.length; i++) {
      if (items[i].status === "error") continue;
      try {
        await uploadFile(arr[i], folderId, (pct) => patch(items[i].key, { pct }));
        patch(items[i].key, { status: "done", pct: 100, where }); ok++;
      } catch (e) {
        failed++;
        patch(items[i].key, { status: "error", error: e instanceof Error ? e.message : "Upload failed" });
      }
    }
    if (failed > 0) say(failed === 1 ? "1 file didn’t upload" : `${failed} files didn’t upload`, <Info aria-hidden />);
    if (ok > 0) {
      notifyUploaded();
      say(`${ok === 1 ? "1 file" : `${ok} files`} uploaded to ${where}`, <CircleCheck aria-hidden />);
      setTimeout(() => setUploads((u) => u.filter((x) => !(x.status === "done" && items.some((it) => it.key === x.key)))), 4000);
    }
    if (fileInput.current) fileInput.current.value = "";
  }, [summaries]);

  const choose = (folderId: string | null = target) => { setTarget(folderId); fileInput.current?.click(); };
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const pageDrop = {
    onDragEnter: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current += 1; setDragOver(true); },
    onDragOver: (e: React.DragEvent) => { if (hasFiles(e)) e.preventDefault(); },
    onDragLeave: (e: React.DragEvent) => { if (!hasFiles(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragOver(false); },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); dragDepth.current = 0; setDragOver(false);
      if (e.dataTransfer.files?.length) void upload(e.dataTransfer.files, target);
    },
  };

  // ─── File actions ─────────────────────────────────────────────────────────
  async function runFigures(file: VaultFile) {
    const id = toast(`Reading figures from ${file.filename}…`, { toasterId: TOASTER, icon: <Info aria-hidden />, duration: 60000 });
    try {
      const r = await readFigures(file.id);
      toast.dismiss(id);
      if (r.fields?.length) setFigures({ file, fields: r.fields });
      else if (r.reason === "ai-unavailable") say("Reading figures isn’t available right now. Try again later.", <Info aria-hidden />);
      else say("Couldn’t read figures from this file. Try a clearer copy.", <Info aria-hidden />);
    } catch (e) {
      toast.dismiss(id);
      say(e instanceof Error ? e.message : "We couldn’t read that document.", <Info aria-hidden />);
    }
  }

  function onFile(file: VaultFile, a: FileAction) {
    switch (a) {
      case "ask": openAdvisorPopup({ question: askAboutFile(file), context: { label: file.filename, note: `${nameOf(file)} · ${formatBytes(file.size_bytes)}` } }); break;
      case "figures": void runFigures(file); break;
      case "download": startDownload(downloadUrl(file.id)); break;
      case "rename": setRenamingFile(file); break;
      case "move": setMovingFile(file); break;
      case "delete": setDeletingFile(file); break;
    }
  }

  function onFolder(folder: VaultFolder | null, a: FolderAction) {
    if (a === "upload") choose(folder?.id ?? null);
    else if (a === "rename" && folder) setRenamingFolder(folder);
    else if (a === "delete" && folder) setDeletingFolder(folder);
  }

  async function applyFigures(file: VaultFile, chosen: ExtractField[]) {
    const patch: Record<string, number> = {};
    for (const f of chosen) patch[f.field] = f.amount;
    const saved = await saveProfile(patch);
    if (!saved) throw new Error("We couldn’t update your Financial profile. Try again.");
    try { await updateFile(file.id, { figuresApplied: true }); } catch { /* the profile is updated; the chip is cosmetic */ }
    setFigures(null);
    say(`${chosen.length} figure${chosen.length === 1 ? "" : "s"} applied to your profile`, <CircleCheck aria-hidden />, {
      action: { label: "View profile", onClick: () => navigate({ to: "/app/financial-health", search: { view: "profile" } }) },
    });
  }

  // ─── "From HelloMaal" ─────────────────────────────────────────────────────
  const openDoc = docKey ? data.docs?.find((d) => d.key === docKey) ?? null : null;
  const isUpdated = (d: HmDoc) => d.changedSinceJoin && seen[d.key] !== d.updated;
  const viewDoc = (d: HmDoc) => onDoc(d.key);
  const [drawerUpdated, setDrawerUpdated] = useState(false);
  useEffect(() => {
    if (!openDoc) return;
    setDrawerUpdated(isUpdated(openDoc));
    markDocSeen(openDoc); setSeen(seenDocs());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDoc?.key]);
  const downloadDoc = (d: HmDoc) => { startDownload(hellomaalPdfUrl(d.key)); markDocSeen(d); setSeen(seenDocs()); };

  // ─── Main card ────────────────────────────────────────────────────────────
  let main: ReactNode;
  if (data.error && !files) {
    main = (
      <div className="mh-card vt-pad">
        <p className="vt-text">{data.error} <button type="button" className="hp-link hp-link--u" onClick={() => void data.reload()}>Try again</button></p>
      </div>
    );
  } else if (!files || !folders) {
    main = <div className="mh-card vt-skel" aria-busy="true" aria-label="Loading your documents" />;
  } else if (files.length === 0 && folders.length === 0 && view.kind === "overview") {
    main = (
      <section className="mh-card vt-empty" aria-labelledby="vt-empty-h">
        <span className="vt-tile vt-tile--lg" aria-hidden><Archive /></span>
        <h2 id="vt-empty-h" className="vt-h2">Your Vault is ready</h2>
        <p>Securely house tax returns, super statements, insurance policies and estate records, and ask HelloMaal AI questions about them anytime.</p>
        <button type="button" className="hp-btn hp-btn--ink" onClick={() => choose(null)}>Upload files</button>
        <p className="vt-ideas"><span>Ideas:</span>{["Notice of assessment", "Payslips", "Super statement", "Lease or loan papers"].map((t) => <span key={t} className="vt-idea">{t}</span>)}</p>
      </section>
    );
  } else if (view.kind === "overview") {
    const matches = query.trim() ? sortFiles(searchFiles(files, folders, query), sort) : null;
    const recent = sortFiles(files, sort).slice(0, RECENT);
    main = (
      <section className="mh-card vt-pad vt-docs" aria-labelledby="vt-docs-h">
        <div className="vt-docs-head">
          <div>
            <h2 className="mh-title" id="vt-docs-h">Your documents</h2>
            <p className="vt-meta">{vaultSummary(files, folders)}</p>
          </div>
          <SearchBox value={query} onChange={setQuery} placeholder="Search your documents" />
        </div>
        {matches ? (
          <>
            <ListHead title={`${fileCount(matches.length)} matching “${query.trim()}”`} sort={sort} onSort={setSort} />
            {matches.length
              ? <ul className="vt-files">{matches.map((f) => <FileRow key={f.id} file={f} folder={nameOf(f)} layout="list" onAction={onFile} />)}</ul>
              : <p className="vt-text vt-none">No files match. Try another word, or <button type="button" className="hp-link hp-link--u" onClick={() => setQuery("")}>clear the search</button>.</p>}
          </>
        ) : (
          <>
            <ul className="vt-folders" aria-label="Folders">
              {summaries.map((s) => <FolderTile key={s.id ?? "mine"} folder={s} onOpen={() => onView({ kind: "folder", id: s.id })} />)}
            </ul>
            <ListHead title="Recent files" sort={sort} onSort={setSort} />
            {recent.length
              ? <ul className="vt-files">{recent.map((f) => <FileRow key={f.id} file={f} folder={nameOf(f)} layout="list" onAction={onFile} />)}</ul>
              : <p className="vt-text vt-none">No files yet. Upload one to get started.</p>}
            {files.length > RECENT && (
              <button type="button" className="vt-more" onClick={() => onView({ kind: "all" })}>View all {fileCount(files.length)}<ChevronRight aria-hidden /></button>
            )}
          </>
        )}
      </section>
    );
  } else {
    const isAll = view.kind === "all";
    const folderId = view.kind === "folder" ? view.id : null;
    const title = isAll ? "All files" : openFolder?.name ?? MY_DOCUMENTS;
    const pool = isAll ? files : filesIn(files, folders, folderId);
    const bytes = pool.reduce((s, f) => s + f.size_bytes, 0);
    const list = sortFiles(searchFiles(pool, folders, query), sort);
    main = (
      <section className="mh-card vt-pad vt-docs" aria-labelledby="vt-folder-h">
        <nav className="vt-crumbs" aria-label="Breadcrumb">
          <button type="button" className="vt-crumb" onClick={() => onView({ kind: "overview" })}>Your documents</button>
          <ChevronRight aria-hidden />
          <span aria-current="page">{title}</span>
        </nav>
        <div className="vt-folder-head">
          <span className="vt-tile" aria-hidden><FolderOpen /></span>
          <div className="vt-folder-title">
            <h2 id="vt-folder-h" className="vt-h2">{title}</h2>
            <p className="vt-meta">{fileCount(pool.length)} · {formatBytes(bytes)}</p>
          </div>
          <SearchBox value={query} onChange={setQuery} placeholder={isAll ? "Search all files" : `Search in ${title}`} />
          {!isAll && <FolderMenu name={title} fixed={folderId == null} onAction={(a) => onFolder(openFolder, a)} />}
        </div>
        {pool.length === 0 ? (
          <div className="vt-folder-empty">
            <p className="vt-text">No files in this folder yet.</p>
            <button type="button" className="hp-btn hp-btn--ink" onClick={() => choose(folderId)}><Upload aria-hidden />Upload files</button>
          </div>
        ) : (
          <>
            <div className="vt-thead">
              <span>Name</span>
              <SortMenu sort={sort} onSort={setSort} compact />
              {!isAll && <span className="vt-col vt-col-date">Added</span>}
              {!isAll && <span className="vt-col vt-col-size">Size</span>}
              <span className="vt-col-actions" />
            </div>
            {list.length
              ? <ul className="vt-files">{list.map((f) => <FileRow key={f.id} file={f} folder={nameOf(f)} layout={isAll ? "list" : "table"} onAction={onFile} />)}</ul>
              : <p className="vt-text vt-none">No files match. <button type="button" className="hp-link hp-link--u" onClick={() => setQuery("")}>Clear the search</button></p>}
          </>
        )}
      </section>
    );
  }

  const docs = data.docs;
  const hmCard = (
    <section className="mh-card vt-pad" aria-labelledby="vt-hm-h">
      <h2 id="vt-hm-h" className="mh-title">From HelloMaal</h2>
      <p className="vt-text">Terms and policies, always the latest version.</p>
      {docs ? (
        <ul className="vt-files">
          {docs.map((d) => <HmDocRow key={d.key} doc={d} updated={isUpdated(d)} onView={() => viewDoc(d)} onDownload={() => downloadDoc(d)} />)}
        </ul>
      ) : data.docsError ? <p className="vt-text vt-none">{data.docsError}</p> : <div className="vt-skel vt-skel--sm" aria-busy="true" aria-label="Loading HelloMaal’s documents" />}
    </section>
  );

  // An empty Vault or folder has its own Upload files button.
  const ownUpload = !!files && !!folders && (view.kind === "folder" ? filesIn(files, folders, view.id).length === 0
    : files.length === 0 && (view.kind === "all" || folders.length === 0));
  const emptyVault = !!files && files.length === 0;
  const suggestions = files && folders ? askSuggestions(files, folders, view.kind === "folder" ? view.id : undefined) : [];

  return (
    <div className="mh hp vt" {...pageDrop}>
      <div className="mh-page">
        <h1 className="sr-only">Vault</h1>
        <PanelLayout label="Upload and help" panel={(
          <>
            <UploadCard items={uploads} dragOver={dragOver} folderOptions={folderOptions} target={target} onTarget={setTarget}
              onChoose={() => choose()} onDismiss={(k) => setUploads((u) => u.filter((x) => x.key !== k))} dropProps={{}} />
            <AskCard title={view.kind === "folder" ? "Ask about this folder" : "Ask about your documents"} suggestions={suggestions} empty={emptyVault} />
            <PrivateCard />
          </>
        )}>
          <div className="vt-head">
            <div className="vt-head-actions">
              <button type="button" className="hp-btn" onClick={() => setNewFolder(true)}><FolderPlus aria-hidden className="vt-phone-only" />New folder</button>
              {!ownUpload && <button type="button" className="hp-btn hp-btn--ink" onClick={() => choose()}><Upload aria-hidden className="vt-phone-only" />Upload files</button>}
            </div>
          </div>
          {main}
          {hmCard}
        </PanelLayout>
        <VaultFootnote />
      </div>

      <input ref={fileInput} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden accept={UPLOAD_ACCEPT}
        onChange={(e) => { if (e.target.files?.length) void upload(e.target.files, target); }} />

      <NameDialog open={newFolder} eyebrow="New folder" title="Create a folder" label="Folder name" initial="" submit="Create folder"
        onClose={() => setNewFolder(false)}
        onSubmit={async (name) => {
          const f = await createFolder(name);
          setNewFolder(false);
          say(`Folder created · ${f.name}`, <Plus aria-hidden />, { action: { label: "Open", onClick: () => onView({ kind: "folder", id: f.id }) } });
        }} />
      <NameDialog open={!!renamingFolder} eyebrow="Rename folder" title={`Rename ${renamingFolder?.name ?? "folder"}`} label="Folder name"
        initial={renamingFolder?.name ?? ""} submit="Save" onClose={() => setRenamingFolder(null)}
        onSubmit={async (name) => { await renameFolder(renamingFolder!.id, name); setRenamingFolder(null); say("Folder renamed", <CircleCheck aria-hidden />); }} />
      <NameDialog open={!!renamingFile} eyebrow="Rename" title="Rename file" label="File name"
        initial={renamingFile ? renameFileInitial(renamingFile).base : ""} suffix={renamingFile ? renameFileInitial(renamingFile).suffix : undefined}
        submit="Save" onClose={() => setRenamingFile(null)}
        onSubmit={async (name) => { await updateFile(renamingFile!.id, { filename: name }); setRenamingFile(null); say("File renamed", <CircleCheck aria-hidden />); }} />
      <MoveDialog file={movingFile} folders={summaries} onClose={() => setMovingFile(null)}
        onMove={async (folderId) => {
          await updateFile(movingFile!.id, { folderId });
          setMovingFile(null);
          say(`Moved to ${summaries.find((s) => s.id === folderId)?.name ?? MY_DOCUMENTS}`, <FolderOpen aria-hidden />);
        }} />
      <ConfirmDialog open={!!deletingFile} eyebrow="Delete file" title={`Delete ${deletingFile?.filename ?? "this file"}?`}
        body="It’s removed from your Vault for good, and HelloMaal AI can no longer read it. Figures you already applied stay in your profile."
        action="Delete file" onClose={() => setDeletingFile(null)}
        onConfirm={async () => { const f = deletingFile!; await deleteFile(f.id); setDeletingFile(null); say(`${f.filename} deleted`, <Trash2 aria-hidden />); }} />
      <ConfirmDialog open={!!deletingFolder} eyebrow="Delete folder" title={`Delete the ${deletingFolder?.name ?? ""} folder?`}
        body={(() => {
          const n = deletingFolder ? summaries.find((s) => s.id === deletingFolder.id)?.count ?? 0 : 0;
          return n
            ? `Its ${fileCount(n)} move${n === 1 ? "s" : ""} to My Documents, so nothing is lost. You can delete files one by one if you no longer need them.`
            : "The folder is empty, so no files are affected.";
        })()}
        action="Delete folder" onClose={() => setDeletingFolder(null)}
        onConfirm={async () => {
          const f = deletingFolder!; const r = await deleteFolder(f.id);
          setDeletingFolder(null);
          if (view.kind === "folder" && view.id === f.id) onView({ kind: "overview" });
          say(r.moved ? `${f.name} deleted · ${fileCount(r.moved)} moved to My Documents` : `${f.name} deleted`, <Trash2 aria-hidden />);
        }} />
      <FiguresDialog file={figures?.file ?? null} folder={figures ? nameOf(figures.file) : ""} fields={figures?.fields ?? []}
        onClose={() => setFigures(null)} onApply={(chosen) => applyFigures(figures!.file, chosen)} />
      <DocDrawer doc={openDoc} showUpdated={drawerUpdated} onClose={() => onDoc(undefined)} onDownload={downloadDoc} />
      <VaultToaster />
      <span className="sr-only" aria-live="polite">{dragOver ? `Drop to upload to ${targetName}` : ""}</span>
    </div>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="vt-search">
      <Search aria-hidden />
      <span className="sr-only">{placeholder}</span>
      <input type="search" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function SortMenu({ sort, onSort, compact }: { sort: VaultSort; onSort: (s: VaultSort) => void; compact?: boolean }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="vt-sort" data-compact={compact ? "" : undefined} aria-label={`Sort files: ${SORTS[sort]}`}>
        Sort: {SORTS[sort]}<ChevronDown aria-hidden />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="mh gl-menu" align="end" sideOffset={6} collisionPadding={12}>
          <DropdownMenu.RadioGroup value={sort} onValueChange={(v) => onSort(v as VaultSort)}>
            {(Object.keys(SORTS) as VaultSort[]).map((k) => (
              <DropdownMenu.RadioItem key={k} value={k} className="gl-mitem">
                <span className="vt-check">{sort === k ? <CircleCheck aria-hidden /> : null}</span>{SORTS[k]}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function ListHead({ title, sort, onSort }: { title: string; sort: VaultSort; onSort: (s: VaultSort) => void }) {
  return (
    <div className="vt-list-head">
      <h3 className="vt-h3">{title}</h3>
      <SortMenu sort={sort} onSort={onSort} />
    </div>
  );
}
