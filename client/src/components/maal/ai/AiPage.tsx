import { Link, useNavigate } from "@tanstack/react-router";
import { PanelLayout, PanelSection } from "@/components/maal/app/SidePanel";
import { ChevronLeft, ChevronRight, Ellipsis, MessageSquare, Plus, ScanFace } from "lucide-react";
import { threads, useThreads } from "./api";
import { RecentChats } from "./ChatList";
import { Conversation } from "./Conversation";
import { ChatMenu } from "./menus";
import "./ai.css";

/**
 * HelloMaal AI full page (Figma 372:1130): chat history on the left, the chat
 * in a card on the right. Phones show one at a time (554:142056 list,
 * 554:142438 chat, 554:142191 new chat).
 */
export function AiPage({ threadId, isNew }: { threadId: string | null; isNew: boolean }) {
  const navigate = useNavigate();
  useThreads();
  const thread = threads.find(threadId);
  const view = threadId ? "chat" : isNew ? "new" : "list";
  const goNew = () => navigate({ to: "/app/advisor", search: { new: true } });
  const goList = () => navigate({ to: "/app/advisor" });
  const open = (id: string) => navigate({ to: "/app/advisor/$threadId", params: { threadId: id } });

  return (
    <div className="mh ai ai-page" data-view={view}>
      <h1 className="sr-only">HelloMaal AI</h1>
      <PanelLayout label="Chats" panel={(
        <>
          <button type="button" className="ai-btn ai-btn--primary ai-page-new" onClick={goNew}><Plus aria-hidden />New chat</button>
          <PanelSection id="ai.chats" title="Recent chats" short="Chats" icon={MessageSquare} open>
            <RecentChats activeId={threadId} onOpen={open} onDeleted={(id) => { if (id === threadId) goList(); }} />
          </PanelSection>
          <Link to="/app/financial-health" search={{ view: "profile" }} className="pn-tap ai-page-profile">
            <ScanFace className="pn-icon" aria-hidden strokeWidth={1.75} /><span className="pn-title">Financial profile</span><span className="pn-gap" /><ChevronRight className="pn-chev" aria-hidden />
          </Link>
        </>
      )}>
      <section className="ai-page-card" aria-label={thread?.title || "New chat"}>
        <header className="ai-page-head">
          <button type="button" className="ai-icon-btn ai-page-back" onClick={goList} aria-label="Recent chats"><ChevronLeft aria-hidden /></button>
          <h2 className="ai-page-title">{threadId ? (thread?.title || "Chat") : "New chat"}</h2>
          {threadId && <button type="button" className="ai-icon-btn ai-page-plus" onClick={goNew} aria-label="New chat" title="New chat"><Plus aria-hidden /></button>}
          {thread && (
            <ChatMenu thread={thread} withDownload onDeleted={goList}
              trigger={<button type="button" className="ai-icon-btn" aria-label="Chat actions" title="Chat actions"><Ellipsis aria-hidden /></button>} />
          )}
        </header>
        <Conversation key={threadId ?? "new"} threadId={threadId} onOpen={open} autoFocus={view !== "list"} />
      </section>
      </PanelLayout>
    </div>
  );
}
