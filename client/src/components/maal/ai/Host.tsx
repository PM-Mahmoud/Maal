import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "@tanstack/react-router";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  ArrowLeftToLine, ArrowRightFromLine, ArrowUp, ChevronLeft, CircleCheck, CircleAlert, Ellipsis, Landmark,
  Maximize2, Sparkles, X,
} from "lucide-react";
import {
  CLOSE_AI_EVENT, OPEN_AI_EVENT, aiLimit, aiToast, keepQuestion, threads, dismissAiToast, useAiToasts, useThreads, type AiContext, type OpenDetail,
} from "./api";
import { ChatList } from "./ChatList";
import { Conversation } from "./Conversation";
import { ChatMenu } from "./menus";
import { startChat } from "./turns";
import { currentAppPath } from "@/lib/app-url";
import { NoticeSpot } from "@/components/maal/app/Notice";
import "./ai.css";

const DOCK_KEY = "maal.ai.docked";
type View = { kind: "list" } | { kind: "chat"; id: string | null; initial?: { question: string; context?: AiContext | null } | null; key: number };

export const isAiRoute = (path: string) => path === "/app/advisor" || path.startsWith("/app/advisor/");

/**
 * HelloMaal AI everywhere in the app (Figma page 27): the right-hand drawer,
 * the ⌘/ quick ask and the toasts. Mounted once by AppShell. On /app/advisor
 * the open requests go to the full page instead of the drawer.
 */
export function AiHost() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const onPage = isAiRoute(pathname);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>({ kind: "chat", id: null, key: 0 });
  const [docked, setDocked] = useState(() => { try { return localStorage.getItem(DOCK_KEY) === "1"; } catch { return false; } });
  const [quick, setQuick] = useState(false);
  const seq = useRef(1);

  const openChat = useCallback((id: string | null, initial?: { question: string; context?: AiContext | null } | null) => {
    setView({ kind: "chat", id, initial: initial ?? null, key: seq.current++ });
  }, []);

  // Requests from the Ask bar, sparkles, top bar and other pages.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const d: OpenDetail = (e as CustomEvent<OpenDetail>).detail || {};
      if (isAiRoute(currentAppPath())) {
        if (d.question?.trim() && aiLimit().reached) {
          keepQuestion(d.question.trim());
          navigate({ to: "/app/advisor", search: { new: true } });
        } else if (d.question?.trim()) {
          startChat(d.question.trim(), d.context)
            .then((threadId) => navigate({ to: "/app/advisor/$threadId", params: { threadId } }))
            .catch(() => aiToast("Couldn’t start your chat. Check your connection and try again.", "error"));
        } else if (d.threadId) navigate({ to: "/app/advisor/$threadId", params: { threadId: d.threadId } });
        else navigate({ to: "/app/advisor" });
        return;
      }
      if (d.question?.trim()) openChat(null, { question: d.question.trim(), context: d.context ?? null });
      else openChat(d.threadId ?? null);
      setOpen(true);
    };
    window.addEventListener(OPEN_AI_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_AI_EVENT, onOpen);
  }, [navigate, openChat]);

  // A link in an answer that shows something on the page behind the drawer.
  useEffect(() => {
    const onClose = () => setOpen(false);
    window.addEventListener(CLOSE_AI_EVENT, onClose);
    return () => window.removeEventListener(CLOSE_AI_EVENT, onClose);
  }, []);

  // ⌘/ or Ctrl+/ opens the quick ask anywhere in the app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "/") { e.preventDefault(); setQuick((q) => !q); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // The full page replaces the drawer.
  useEffect(() => { if (onPage) setOpen(false); }, [onPage]);

  // Docked: the page moves over instead of sitting under the drawer (desktop only, CSS).
  useEffect(() => {
    const on = open && docked && !onPage;
    if (on) document.documentElement.setAttribute("data-ai-dock", "on");
    else document.documentElement.removeAttribute("data-ai-dock");
    return () => document.documentElement.removeAttribute("data-ai-dock");
  }, [open, docked, onPage]);

  return (
    <>
      {open && !onPage && (
        <AiDrawer
          view={view}
          docked={docked}
          onDock={() => setDocked((d) => { try { localStorage.setItem(DOCK_KEY, d ? "0" : "1"); } catch { /* ignore */ } return !d; })}
          onClose={() => setOpen(false)}
          onList={() => setView({ kind: "list" })}
          onChat={openChat}
          onFullPage={(id) => {
            setOpen(false);
            if (id) navigate({ to: "/app/advisor/$threadId", params: { threadId: id } });
            else navigate({ to: "/app/advisor" });
          }}
        />
      )}
      {quick && <QuickAsk onClose={() => setQuick(false)} />}
      <AiToaster />
    </>
  );
}

function AiDrawer({ view, docked, onDock, onClose, onList, onChat, onFullPage }: {
  view: View; docked: boolean; onDock: () => void; onClose: () => void; onList: () => void;
  onChat: (id: string | null) => void; onFullPage: (id: string | null) => void;
}) {
  useThreads();
  const ref = useRef<HTMLElement>(null);
  const chatId = view.kind === "chat" ? view.id : null;
  const thread = threads.find(chatId);

  // Escape closes, unless a menu or dialog inside handles it first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[role=dialog][data-state=open], [role=menu]")) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <aside ref={ref} className="mh ai ai-drawer" data-docked={docked || undefined} role="dialog" aria-modal="false" aria-label="HelloMaal AI">
      <header className="ai-drawer-head">
        {view.kind === "chat"
          ? <button type="button" className="ai-icon-btn" onClick={onList} aria-label="Recent chats" title="Recent chats"><ChevronLeft aria-hidden /></button>
          : <span className="ai-kicker ai-drawer-title">HelloMaal AI</span>}
        <span className="ai-grow" />
        <button type="button" className="ai-icon-btn" onClick={() => onFullPage(chatId)} aria-label="Open full page" title="Open full page"><Maximize2 aria-hidden /></button>
        {thread && (
          <ChatMenu thread={thread} withDownload onDeleted={onList}
            trigger={<button type="button" className="ai-icon-btn" aria-label="Chat actions" title="Chat actions"><Ellipsis aria-hidden /></button>} />
        )}
        <button type="button" className="ai-icon-btn ai-dock-btn" onClick={onDock} aria-pressed={docked}
          aria-label={docked ? "Float over the page" : "Dock to side"} title={docked ? "Float over the page" : "Dock to side"}>
          {docked ? <ArrowRightFromLine aria-hidden /> : <ArrowLeftToLine aria-hidden />}
        </button>
        <button type="button" className="ai-icon-btn" onClick={onClose} aria-label="Close HelloMaal AI" title="Close"><X aria-hidden /></button>
      </header>
      <div className="ai-drawer-body">
        {view.kind === "list"
          ? <ChatList activeId={null} onNew={() => onChat(null)} onOpen={(id) => onChat(id)} />
          : <Conversation key={`${view.key}:${view.id ?? "new"}`} threadId={view.id} initial={view.initial}
              onOpen={(id) => onChat(id)} autoFocus />}
      </div>
    </aside>,
    document.body,
  );
}

/** ⌘/ quick ask (Figma 379:7090). */
function QuickAsk({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  function send() {
    const question = q.trim();
    if (!question) return;
    onClose();
    window.dispatchEvent(new CustomEvent<OpenDetail>(OPEN_AI_EVENT, { detail: { question } }));
  }
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="as-scrim ai-quick-scrim" />
        <DialogPrimitive.Content className="mh ai-quick" aria-describedby={undefined}>
          <DialogPrimitive.Title className="sr-only">Ask HelloMaal AI</DialogPrimitive.Title>
          <form onSubmit={(e) => { e.preventDefault(); send(); }}>
            <div className="ai-quick-row">
              <Sparkles aria-hidden className="ai-quick-icon" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} maxLength={2000}
                placeholder="Ask HelloMaal anything…" aria-label="Ask HelloMaal anything" />
            </div>
            <div className="ai-quick-foot">
              <span className="ai-quick-chip"><Landmark aria-hidden />Uses your HelloMaal data</span>
              <span className="ai-grow" />
              <span className="ai-quick-hint"><kbd>{mac ? "⌘" : "Ctrl"}</kbd> <kbd>/</kbd> to open · <kbd>Esc</kbd> to close</span>
              <button type="submit" className="ai-send ai-send--sm" disabled={!q.trim()} aria-label="Send"><ArrowUp aria-hidden /></button>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** HelloMaal AI notices (Figma 378:3649), top right like every other. */
function AiToaster() {
  const toasts = useAiToasts();
  if (!toasts.length) return null;
  return (
    <NoticeSpot>
      {toasts.map((t) => (
        <div key={t.id} className="mh-toast" data-tone={t.tone} role={t.tone === "error" ? "alert" : undefined}>
          <span className="mh-toast-icon">{t.tone === "error" ? <CircleAlert aria-hidden /> : <CircleCheck aria-hidden />}</span>
          <div className="mh-toast-text">{t.text}</div>
          <button type="button" className="mh-toast-x" onClick={() => dismissAiToast(t.id)} aria-label="Dismiss"><X aria-hidden /></button>
        </div>
      ))}
    </NoticeSpot>
  );
}
