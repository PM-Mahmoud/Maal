import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, Ellipsis } from "lucide-react";
import { threads, useThreads } from "./api";
import { ChatList } from "./ChatList";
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
      <p className="ai-kicker ai-page-kicker" aria-hidden>HelloMaal AI</p>
      <div className="ai-page-list">
        <ChatList activeId={threadId} onNew={goNew} onOpen={open} onDeleted={(id) => { if (id === threadId) goList(); }} />
      </div>
      <section className="ai-page-card" aria-label={thread?.title || "New chat"}>
        <header className="ai-page-head">
          <button type="button" className="ai-icon-btn ai-page-back" onClick={goList} aria-label="Recent chats"><ChevronLeft aria-hidden /></button>
          <h2 className="ai-page-title">{threadId ? (thread?.title || "Chat") : "New chat"}</h2>
          {thread && (
            <ChatMenu thread={thread} withDownload onDeleted={goList}
              trigger={<button type="button" className="ai-icon-btn" aria-label="Chat actions" title="Chat actions"><Ellipsis aria-hidden /></button>} />
          )}
        </header>
        <Conversation key={threadId ?? "new"} threadId={threadId} onOpen={open} autoFocus={view !== "list"} />
      </section>
    </div>
  );
}
