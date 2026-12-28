import { Link } from "@tanstack/react-router";
import { ChevronRight, EllipsisVertical, MessageSquare, Plus, ScanFace } from "lucide-react";
import { groupThreads } from "../../../../../shared/ai-chats.mjs";
import { threads as store, useThreads } from "./api";
import { ChatMenu } from "./menus";

/**
 * More options + Recent chats (Figma 370:4387 drawer, 372:1130 page column):
 * New chat, Financial profile, then Favourites / Today / … groups with a ⋯
 * menu on every row.
 */
export function ChatList(props: ChatListProps) {
  return (
    <div className="ai-list">
      <section aria-labelledby="ai-more">
        <h2 id="ai-more" className="ai-kicker ai-section-label">More options</h2>
        <div className="ai-rows">
          <button type="button" className="ai-row ai-row--link" onClick={props.onNew}>
            <Plus aria-hidden /><span>New chat</span><ChevronRight aria-hidden className="ai-row-end" />
          </button>
          <Link to="/app/financial-health" search={{ view: "profile" }} className="ai-row ai-row--link">
            <ScanFace aria-hidden /><span>Financial profile</span><ChevronRight aria-hidden className="ai-row-end" />
          </Link>
        </div>
      </section>
      <section aria-labelledby="ai-recent">
        <h2 id="ai-recent" className="ai-kicker ai-section-label">Recent chats</h2>
        <RecentChats {...props} />
      </section>
    </div>
  );
}

type ChatListProps = {
  activeId: string | null;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDeleted?: (id: string) => void;
};

/** The chats themselves, grouped by when: the drawer's list and the page's panel. */
export function RecentChats({ activeId, onOpen, onDeleted }: Omit<ChatListProps, "onNew">) {
  const { threads, failed } = useThreads();
  const groups = threads ? groupThreads(threads) : [];
  return (
    <>
      {threads === null && !failed && (
        <div className="ai-rows" aria-label="Loading chats">{[0, 1, 2].map((i) => <div key={i} className="ai-row"><span className="mh-skel ai-skel-line" /></div>)}</div>
      )}
      {threads === null && failed && (
        <div className="ai-empty">
          <p>Couldn’t load your chats.</p>
          <button type="button" className="ai-btn ai-btn--sm" onClick={() => store.refresh()}>Try again</button>
        </div>
      )}
      {threads && threads.length === 0 && (
        <div className="ai-empty">
          <MessageSquare aria-hidden />
          <p className="ai-empty-title">Your chats will appear here.</p>
          <p>Start a new chat to ask about your money.</p>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.key} className="ai-group">
          <h3 className="ai-group-label">{g.label}</h3>
          <ul className="ai-rows">
            {g.threads.map((t) => (
              <li key={t.id} className="ai-row ai-row--chat" data-active={t.id === activeId || undefined}>
                <button type="button" className="ai-row-open" onClick={() => onOpen(t.id)} aria-current={t.id === activeId ? "true" : undefined}>
                  {t.title}
                </button>
                <ChatMenu thread={t} onDeleted={() => onDeleted?.(t.id)}
                  trigger={<button type="button" className="ai-icon-btn ai-icon-btn--row" aria-label={`More actions for ${t.title}`}><EllipsisVertical aria-hidden /></button>} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}
