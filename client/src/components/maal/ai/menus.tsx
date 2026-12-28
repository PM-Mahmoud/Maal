import { useState, type ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Download, Pencil, Star, StarOff, Trash2, X } from "lucide-react";
import { Sheet } from "@/components/maal/app/SettingsMenu";
import { getThreadMessages } from "@/lib/advisor.functions";
import { aiToast, downloadChat, threads, usePhone, type Thread } from "./api";
import { stopTurn } from "./turns";

type Item = { key: string; label: string; icon: ReactNode; danger?: boolean; run: () => void };

/**
 * Chat actions: a menu on desktop (Figma 378:2812 row ⋯, 378:3292 chat ⋯),
 * a bottom sheet on phones (583:247739, 554:144921).
 */
function ActionMenu({ trigger, label, items }: { trigger: ReactNode; label: string; items: Item[] }) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  if (phone) {
    return (
      <Sheet open={open} onOpenChange={setOpen} title={label} hideTitle trigger={trigger}>
        <div className="ai-sheet-list">
          {items.map((it) => (
            <button key={it.key} type="button" className="ai-menu-item" data-danger={it.danger || undefined}
              onClick={() => { setOpen(false); setTimeout(it.run, 0); }}>
              {it.icon}{it.label}
            </button>
          ))}
        </div>
      </Sheet>
    );
  }
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} collisionPadding={12} className="mh ai-menu" aria-label={label}>
          {items.map((it) => (
            <DropdownMenu.Item key={it.key} className="ai-menu-item" data-danger={it.danger || undefined} onSelect={() => setTimeout(it.run, 0)}>
              {it.icon}{it.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** ⋯ for one chat: favourite, rename, (download), delete. Dialogs live with the menu. */
export function ChatMenu({ thread, trigger, withDownload, onDeleted }: {
  thread: Thread; trigger: ReactNode; withDownload?: boolean; onDeleted?: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const items: Item[] = [
    {
      key: "fav",
      label: thread.is_favourite ? "Remove from favourites" : "Add to favourites",
      icon: thread.is_favourite ? <StarOff aria-hidden /> : <Star aria-hidden />,
      run: async () => {
        try {
          await threads.favourite(thread.id, !thread.is_favourite);
          aiToast(thread.is_favourite ? "Chat removed from favourites." : "Chat added to favourites.");
        } catch { aiToast("Couldn’t update favourites. Try again.", "error"); }
      },
    },
    { key: "rename", label: "Rename", icon: <Pencil aria-hidden />, run: () => setRenaming(true) },
  ];
  if (withDownload) {
    items.push({
      key: "download", label: "Download chat", icon: <Download aria-hidden />,
      run: async () => {
        try { downloadChat(thread.title, await getThreadMessages({ threadId: thread.id })); }
        catch { aiToast("Couldn’t download this chat. Try again.", "error"); }
      },
    });
  }
  items.push({ key: "delete", label: "Delete", icon: <Trash2 aria-hidden />, danger: true, run: () => setDeleting(true) });
  return (
    <>
      <ActionMenu trigger={trigger} label={`Actions for ${thread.title}`} items={items} />
      {renaming && <RenameDialog thread={thread} onClose={() => setRenaming(false)} />}
      {deleting && (
        <ConfirmDialog
          title="Delete chat?"
          body={`“${thread.title}” will be deleted. This can’t be undone.`}
          confirm="Delete chat"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await threads.remove(thread.id);
            stopTurn(thread.id);
            aiToast("Chat deleted.");
            onDeleted?.();
          }}
          errorText="Couldn’t delete this chat. Try again."
        />
      )}
    </>
  );
}

function DialogFrame({ title, description, onClose, children, footer }: {
  title: string; description?: string; onClose: () => void; children?: ReactNode; footer: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="as-scrim ai-scrim-top" />
        <DialogPrimitive.Content className="mh as-dialog ai-dialog" {...(description ? {} : { "aria-describedby": undefined })}>
          <div className="as-dhead">
            <div>
              <DialogPrimitive.Title className="as-dtitle">{title}</DialogPrimitive.Title>
              {description && <DialogPrimitive.Description className="ai-dialog-text">{description}</DialogPrimitive.Description>}
            </div>
            <DialogPrimitive.Close aria-label="Close" className="as-dclose"><X aria-hidden /></DialogPrimitive.Close>
          </div>
          {children && <div className="as-dbody">{children}</div>}
          <div className="ai-dfoot">{footer}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Same as TITLE_MAX in lib/advisor-threads.js, so nothing typed is cut off. */
const CHAT_NAME_MAX = 80;

/** Rename chat (Figma 378:3148). */
export function RenameDialog({ thread, onClose }: { thread: Thread; onClose: () => void }) {
  const [value, setValue] = useState(thread.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    const v = value.trim();
    if (!v) { setError("Enter a name for the chat."); return; }
    setBusy(true); setError(null);
    try { await threads.rename(thread.id, v); aiToast("Chat renamed."); onClose(); }
    catch (e) { setError((e as Error)?.message || "Couldn’t rename this chat. Try again."); setBusy(false); }
  }
  return (
    <DialogFrame title="Rename chat" onClose={onClose}
      footer={<>
        <button type="button" className="ai-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="ai-btn ai-btn--primary" onClick={save} disabled={busy}>Save</button>
      </>}>
      <form className="ai-field" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label htmlFor="ai-rename">Chat name</label>
        <input id="ai-rename" value={value} maxLength={CHAT_NAME_MAX} autoFocus onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setValue(e.target.value)} aria-invalid={!!error} aria-describedby={error ? "ai-rename-err" : undefined} />
        {error && <p id="ai-rename-err" className="ai-field-error" role="alert">{error}</p>}
      </form>
    </DialogFrame>
  );
}

/** Delete chat (378:3222) and Forget everything (380:6693). */
export function ConfirmDialog({ title, body, confirm, onClose, onConfirm, errorText }: {
  title: string; body: string; confirm: string; onClose: () => void; onConfirm: () => Promise<void>; errorText: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogFrame title={title} description={body} onClose={onClose}
      footer={<>
        {error && <p className="ai-field-error ai-dfoot-error" role="alert">{error}</p>}
        <button type="button" className="ai-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="ai-btn ai-btn--danger" disabled={busy} onClick={async () => {
          setBusy(true); setError(null);
          try { await onConfirm(); onClose(); } catch { setError(errorText); setBusy(false); }
        }}>{confirm}</button>
      </>} />
  );
}
